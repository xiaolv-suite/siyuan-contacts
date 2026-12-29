<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    import { onMount, tick } from "svelte";
    import { attachPopover } from "../../libs/popover";
    import {
        CHINA_REGIONS,
        getChinaRegionsRevision,
        getCitiesByProvinceCode,
        getDistrictsByCityCode,
        isChinaRegionsHydrated,
        normalizeContactLocation,
        parseChinaRegionFromText,
        subscribeChinaRegions,
        type ContactLocation,
        type ContactLocationKind,
    } from "../../domain/china-regions";
    import { loadChinaRegionsDataset } from "../../services/china-regions-loader";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { translateText } from "../../domain/translation";
    import type { Person } from "../../domain/region";
    import {
        MAX_FREQUENT_REGIONS,
        extractRegionUsageCountsFromPeople,
        getRegionUsageRevision,
        incrementPersistedRegionSelection,
        mergeRegionUsageCounts,
        rankFrequentItems,
        readPersistedRegionUsageCounts,
        subscribeRegionUsageChanges,
        type RegionUsageCounts,
    } from "../../domain/region-frequency";

    let {
        kind = "resident",
        label = kind === "resident" ? "常住地" : "籍贯",
        value,
        people = [],
        disabled = false,
        i18n,
        onChange,
    }: {
        kind?: ContactLocationKind;
        label?: string;
        value?: ContactLocation;
        people?: readonly Person[];
        disabled?: boolean;
        i18n?: Readonly<Record<string, string>>;
        onChange: (next: ContactLocation | undefined) => void;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let regionsRevision = $state(getChinaRegionsRevision());
    let usageRevision = $state(getRegionUsageRevision());
    let persistedCounts = $state<RegionUsageCounts>(readPersistedRegionUsageCounts());
    let districtsLoading = $state(!isChinaRegionsHydrated());
    let districtsError = $state("");

    async function ensureFullRegionsLoaded(): Promise<void> {
        if (isChinaRegionsHydrated()) {
            districtsLoading = false;
            districtsError = "";
            return;
        }
        districtsLoading = true;
        districtsError = "";
        try {
            await loadChinaRegionsDataset();
            regionsRevision = getChinaRegionsRevision();
        } catch (err) {
            districtsError = `区县字典加载失败：${requestErrorMessage(err)}；当前保留省市与自定义区县手填。`;
        } finally {
            districtsLoading = false;
        }
    }

    onMount(() => {
        persistedCounts = readPersistedRegionUsageCounts();
        const unsubRegions = subscribeChinaRegions(() => {
            regionsRevision = getChinaRegionsRevision();
        });
        const unsubUsage = subscribeRegionUsageChanges(() => {
            usageRevision = getRegionUsageRevision();
            persistedCounts = readPersistedRegionUsageCounts();
        });
        if (!isChinaRegionsHydrated()) {
            void ensureFullRegionsLoaded();
        }
        return () => {
            unsubRegions();
            unsubUsage();
        };
    });

    const resolvedInitial = $derived.by((): ContactLocation | undefined => {
        void regionsRevision;
        if (!value) return undefined;
        if (value.provinceCode || value.cityCode || value.districtCode) {
            return normalizeContactLocation(value, kind);
        }
        if (value.rawText) {
            return parseChinaRegionFromText(value.rawText, kind) ?? { kind, rawText: value.rawText };
        }
        return undefined;
    });

    const selectedProvinceCode = $derived(resolvedInitial?.provinceCode ?? "");
    const selectedCityCode = $derived(resolvedInitial?.cityCode ?? "");
    const selectedDistrictCode = $derived(resolvedInitial?.districtCode ?? "");
    const customDistrictName = $derived(!selectedDistrictCode ? (value?.districtName?.trim() ?? "") : "");
    const legacyRawText = $derived(value?.rawText?.trim() ?? "");

    const cityOptions = $derived.by(() => {
        void regionsRevision;
        return getCitiesByProvinceCode(selectedProvinceCode);
    });
    const districtOptions = $derived.by(() => {
        void regionsRevision;
        return getDistrictsByCityCode(selectedProvinceCode, selectedCityCode);
    });
    const combinedCounts = $derived.by(() => {
        void regionsRevision;
        void usageRevision;
        return mergeRegionUsageCounts(extractRegionUsageCountsFromPeople(people), persistedCounts);
    });
    const frequentProvinces = $derived.by(() => {
        void regionsRevision;
        return CHINA_REGIONS.length > 1
            ? rankFrequentItems(CHINA_REGIONS, combinedCounts.provinces, MAX_FREQUENT_REGIONS)
            : [];
    });
    const frequentCities = $derived.by(() => {
        void regionsRevision;
        return cityOptions.length > 1
            ? rankFrequentItems(cityOptions, combinedCounts.cities, MAX_FREQUENT_REGIONS)
            : [];
    });
    const frequentDistricts = $derived.by(() => {
        void regionsRevision;
        return districtOptions.length > 1
            ? rankFrequentItems(districtOptions, combinedCounts.districts, MAX_FREQUENT_REGIONS)
            : [];
    });
    const savedFallbackDistrict = $derived(
        selectedDistrictCode && !districtOptions.some((d) => d.code === selectedDistrictCode)
            ? { code: selectedDistrictCode, name: resolvedInitial?.districtName || value?.districtName || selectedDistrictCode }
            : null,
    );
    const CUSTOM_DISTRICT_VALUE = "__custom__";

    let customDistrictMode = $state(false);
    let freeTextMode = $state(false);
    let customDistrictDraft = $state("");
    let freeTextDraft = $state("");

    $effect(() => {
        if (customDistrictName) {
            customDistrictMode = true;
            customDistrictDraft = customDistrictName;
        } else if (selectedDistrictCode) {
            customDistrictMode = false;
            customDistrictDraft = "";
        }
    });

    $effect(() => {
        if (legacyRawText && !selectedProvinceCode && !selectedCityCode && !customDistrictName) {
            freeTextMode = true;
        }
        if (legacyRawText) {
            freeTextDraft = legacyRawText;
        } else if (!value) {
            freeTextDraft = "";
        }
    });

    const districtSelectValue = $derived(
        selectedDistrictCode
            ? selectedDistrictCode
            : (customDistrictMode || customDistrictName) && selectedCityCode
                ? CUSTOM_DISTRICT_VALUE
                : "",
    );

    type RegionLevel = "province" | "city" | "district";
    type RegionOpt = { code: string; name: string };
    let openLevel = $state<RegionLevel | null>(null);
    let highlightedIdx = $state(0);
    let wrapEl: HTMLElement | undefined = $state();
    let panelEl: HTMLElement | undefined = $state();
    let provBtn: HTMLButtonElement | undefined = $state();
    let cityBtn: HTMLButtonElement | undefined = $state();
    let distBtn: HTMLButtonElement | undefined = $state();

    const selectedProvinceName = $derived(CHINA_REGIONS.find((p) => p.code === selectedProvinceCode)?.name ?? "");
    const selectedCityName = $derived(cityOptions.find((c) => c.code === selectedCityCode)?.name ?? "");
    const selectedDistrictName = $derived(
        selectedDistrictCode
            ? (districtOptions.find((d) => d.code === selectedDistrictCode)?.name ?? savedFallbackDistrict?.name ?? "")
            : (customDistrictMode || customDistrictName) && selectedCityCode
                ? "自定义 / 手填区县…"
                : "",
    );

    const activeMenu = $derived.by((): {
        current: string;
        emptyLabel: string;
        frequent: readonly RegionOpt[];
        all: readonly RegionOpt[];
        tail: readonly RegionOpt[];
        flat: readonly RegionOpt[];
    } | null => {
        if (!openLevel) return null;
        if (openLevel === "province") {
            const emptyOpt: RegionOpt = { code: "", name: "选择省/直辖市…" };
            return {
                current: selectedProvinceCode,
                emptyLabel: emptyOpt.name,
                frequent: frequentProvinces,
                all: CHINA_REGIONS,
                tail: [],
                flat: [emptyOpt, ...frequentProvinces, ...CHINA_REGIONS],
            };
        }
        if (openLevel === "city") {
            const emptyOpt: RegionOpt = { code: "", name: selectedProvinceCode ? "选择城市…" : "请先选省" };
            return {
                current: selectedCityCode,
                emptyLabel: emptyOpt.name,
                frequent: frequentCities,
                all: cityOptions,
                tail: [],
                flat: [emptyOpt, ...frequentCities, ...cityOptions],
            };
        }
        const emptyOpt: RegionOpt = {
            code: "",
            name: districtsLoading && selectedCityCode ? "正在加载区县…" : districtOptions.length > 0 ? "区/县（可选）" : "不限区县",
        };
        const tail: RegionOpt[] = [
            ...(savedFallbackDistrict ? [savedFallbackDistrict] : []),
            ...(selectedCityCode ? [{ code: CUSTOM_DISTRICT_VALUE, name: "自定义 / 手填区县…" }] : []),
        ];
        return {
            current: districtSelectValue,
            emptyLabel: emptyOpt.name,
            frequent: frequentDistricts,
            all: districtOptions,
            tail,
            flat: [emptyOpt, ...frequentDistricts, ...districtOptions, ...tail],
        };
    });

    function closeMenu(restoreFocus = false) {
        const level = openLevel;
        openLevel = null;
        if (restoreFocus && level) {
            const btn = level === "province" ? provBtn : level === "city" ? cityBtn : distBtn;
            void tick().then(() => btn?.focus({ preventScroll: true }));
        }
    }

    async function toggleLevel(level: RegionLevel) {
        if (disabled) return;
        if (level === "city" && !selectedProvinceCode) return;
        if (level === "district" && !selectedCityCode) return;
        if (openLevel === level) {
            openLevel = null;
            return;
        }
        openLevel = level;
        highlightedIdx = 0;
        await tick();
        panelEl?.focus({ preventScroll: true });
    }

    function pickOption(code: string) {
        const level = openLevel;
        openLevel = null;
        if (level === "province") handleProvinceChange(code);
        else if (level === "city") handleCityChange(code);
        else if (level === "district") handleDistrictChange(code);
        const btn = level === "province" ? provBtn : level === "city" ? cityBtn : distBtn;
        void tick().then(() => btn?.focus({ preventScroll: true }));
    }

    function onPanelKeydown(event: KeyboardEvent) {
        if (!activeMenu || isImeComposing(event)) return;
        const total = activeMenu.flat.length;
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeMenu(true);
        } else if (event.key === "ArrowDown" && total > 0) {
            event.preventDefault();
            highlightedIdx = (highlightedIdx + 1) % total;
        } else if (event.key === "ArrowUp" && total > 0) {
            event.preventDefault();
            highlightedIdx = (highlightedIdx - 1 + total) % total;
        } else if (event.key === "Enter" && total > 0) {
            event.preventDefault();
            const opt = activeMenu.flat[highlightedIdx];
            if (opt) pickOption(opt.code);
        }
    }

    $effect(() => {
        if (!openLevel || !wrapEl || !panelEl) return;
        const anchor = openLevel === "province" ? provBtn : openLevel === "city" ? cityBtn : distBtn;
        return attachPopover(panelEl, wrapEl, () => closeMenu(false), {
            anchor,
            align: "start",
            matchAnchorWidth: true,
            preferBelow: true,
            closeOnScroll: false,
            closeOnResize: false,
            portalToBody: true,
        });
    });

    function emitSelection(
        provinceCode: string,
        cityCode: string,
        districtCode: string,
        keepRawText?: string,
        customDistrict?: string,
    ) {
        const trimmedCustomDistrict = customDistrict?.trim() || undefined;
        const trimmedRawText = keepRawText?.trim() || undefined;
        if (!provinceCode && !cityCode && !districtCode && !trimmedCustomDistrict && !trimmedRawText) {
            onChange(undefined);
            return;
        }
        const prov = CHINA_REGIONS.find((p) => p.code === provinceCode);
        const city = prov?.cities.find((c) => c.code === cityCode);
        const dist = city?.districts.find((d) => d.code === districtCode);
        onChange({
            kind,
            ...(prov ? { provinceCode: prov.code, provinceName: prov.name } : {}),
            ...(city ? { cityCode: city.code, cityName: city.name } : {}),
            ...(dist
                ? { districtCode: dist.code, districtName: dist.name }
                : trimmedCustomDistrict
                    ? { districtName: trimmedCustomDistrict }
                    : {}),
            ...(trimmedRawText ? { rawText: trimmedRawText } : {}),
        });
    }

    function handleProvinceChange(nextProvCode: string) {
        customDistrictMode = false;
        customDistrictDraft = "";
        if (!nextProvCode) {
            emitSelection("", "", "", freeTextMode ? freeTextDraft : undefined);
            return;
        }
        const cities = getCitiesByProvinceCode(nextProvCode);
        // 直辖市/特区只有单一城市节点时自动带出市级
        const autoCityCode = cities.length === 1 ? cities[0].code : "";
        persistedCounts = incrementPersistedRegionSelection({
            provinceCode: nextProvCode,
            ...(autoCityCode ? { cityCode: autoCityCode } : {}),
        });
        emitSelection(nextProvCode, autoCityCode, "", freeTextMode ? freeTextDraft : undefined);
    }

    function handleCityChange(nextCityCode: string) {
        customDistrictMode = false;
        customDistrictDraft = "";
        if (nextCityCode) {
            persistedCounts = incrementPersistedRegionSelection({ cityCode: nextCityCode });
        }
        emitSelection(selectedProvinceCode, nextCityCode, "", freeTextMode ? freeTextDraft : undefined);
    }

    function handleDistrictChange(nextDistCode: string) {
        if (nextDistCode === CUSTOM_DISTRICT_VALUE) {
            customDistrictMode = true;
            emitSelection(selectedProvinceCode, selectedCityCode, "", freeTextMode ? freeTextDraft : undefined, customDistrictDraft);
            return;
        }
        customDistrictMode = false;
        customDistrictDraft = "";
        if (nextDistCode) {
            persistedCounts = incrementPersistedRegionSelection({ districtCode: nextDistCode });
        }
        emitSelection(selectedProvinceCode, selectedCityCode, nextDistCode, freeTextMode ? freeTextDraft : undefined);
    }

    function handleCustomDistrictInput(nextText: string) {
        customDistrictDraft = nextText;
        emitSelection(selectedProvinceCode, selectedCityCode, "", freeTextMode ? freeTextDraft : undefined, nextText);
    }

    function handleFreeTextInput(nextText: string) {
        freeTextDraft = nextText;
        emitSelection(selectedProvinceCode, selectedCityCode, selectedDistrictCode, nextText, customDistrictMode ? customDistrictDraft : undefined);
    }

    function handleClear() {
        customDistrictMode = false;
        freeTextMode = false;
        customDistrictDraft = "";
        freeTextDraft = "";
        onChange(undefined);
    }
</script>

<div class="lvct-region-picker" data-kind={kind}>
    {#if label}
        <div class="lvct-region-picker__head">
            <span class="lvct-region-picker__label">{label}</span>
            <div class="lvct-region-picker__head-actions">
                <button
                    type="button"
                    class="b3-button b3-button--text b3-button--small lvct-region-picker__clear"
                    {disabled}
                    aria-pressed={freeTextMode}
                    onclick={() => { freeTextMode = !freeTextMode; }}
                >{freeTextMode ? "收起手填" : "手填/海外"}</button>
                {#if selectedProvinceCode || selectedCityCode || customDistrictName || legacyRawText}
                    <button
                        type="button"
                        class="b3-button b3-button--text b3-button--small lvct-region-picker__clear"
                        {disabled}
                        onclick={handleClear}
                    >{text("c3_1254_contacts_regionPicker_clear", "清空")}</button>
                {/if}
            </div>
        </div>
    {/if}
    <div class="lvct-region-picker__selects" bind:this={wrapEl}>
        <button
            type="button"
            bind:this={provBtn}
            class="b3-select lvct-region-picker__select lvct-region-picker__trigger"
            aria-label={`${label} - 省/直辖市`}
            aria-haspopup="listbox"
            aria-expanded={openLevel === "province"}
            {disabled}
            onclick={() => void toggleLevel("province")}
        >
            <span class:is-placeholder={!selectedProvinceName}>{selectedProvinceName || "选择省/直辖市…"}</span>
            <span class="lvct-region-picker__caret" aria-hidden="true">▾</span>
        </button>

        <button
            type="button"
            bind:this={cityBtn}
            class="b3-select lvct-region-picker__select lvct-region-picker__trigger"
            aria-label={`${label} - 城市`}
            aria-haspopup="listbox"
            aria-expanded={openLevel === "city"}
            disabled={disabled || !selectedProvinceCode}
            onclick={() => void toggleLevel("city")}
        >
            <span class:is-placeholder={!selectedCityName}>{selectedCityName || (selectedProvinceCode ? "选择城市…" : "请先选省")}</span>
            <span class="lvct-region-picker__caret" aria-hidden="true">▾</span>
        </button>

        <button
            type="button"
            bind:this={distBtn}
            class="b3-select lvct-region-picker__select lvct-region-picker__trigger"
            aria-label={`${label} - 区/县`}
            aria-haspopup="listbox"
            aria-expanded={openLevel === "district"}
            disabled={disabled || !selectedCityCode}
            onclick={() => void toggleLevel("district")}
        >
            <span class:is-placeholder={!selectedDistrictName}>{selectedDistrictName || (districtsLoading && selectedCityCode ? "正在加载区县…" : districtOptions.length > 0 ? "区/县（可选）" : "不限区县")}</span>
            <span class="lvct-region-picker__caret" aria-hidden="true">▾</span>
        </button>

        {#if activeMenu}
            <div
                class="lvct-region-picker__panel"
                bind:this={panelEl}
                role="listbox"
                tabindex="-1"
                aria-label={`${label} - ${openLevel === "province" ? "省/直辖市" : openLevel === "city" ? "城市" : "区/县"}`}
                onkeydown={onPanelKeydown}
            >
                <button
                    type="button"
                    role="option"
                    aria-selected={activeMenu.current === ""}
                    class="lvct-region-picker__opt"
                    class:is-selected={activeMenu.current === ""}
                    class:is-active={highlightedIdx === 0}
                    onclick={() => pickOption("")}
                >{activeMenu.emptyLabel}</button>

                {#if activeMenu.frequent.length > 0}
                    <div class="lvct-region-picker__group">{text("c3_1254_contacts_regionPicker_frequent", "常用地区")}</div>
                    {#each activeMenu.frequent as opt, idx (`freq:${opt.code}`)}
                        {@const flatIdx = 1 + idx}
                        <button
                            type="button"
                            role="option"
                            aria-selected={activeMenu.current === opt.code}
                            class="lvct-region-picker__opt"
                            class:is-selected={activeMenu.current === opt.code}
                            class:is-active={highlightedIdx === flatIdx}
                            onclick={() => pickOption(opt.code)}
                        >{opt.name}</button>
                    {/each}
                    <div class="lvct-region-picker__group">{text("c3_1254_contacts_regionPicker_all", "全部地区")}</div>
                {/if}

                {#each activeMenu.all as opt, idx (`all:${opt.code}`)}
                    {@const flatIdx = 1 + activeMenu.frequent.length + idx}
                    <button
                        type="button"
                        role="option"
                        aria-selected={activeMenu.current === opt.code}
                        class="lvct-region-picker__opt"
                        class:is-selected={activeMenu.current === opt.code}
                        class:is-active={highlightedIdx === flatIdx}
                        onclick={() => pickOption(opt.code)}
                    >{opt.name}</button>
                {/each}

                {#each activeMenu.tail as opt, idx (`tail:${opt.code}`)}
                    {@const flatIdx = 1 + activeMenu.frequent.length + activeMenu.all.length + idx}
                    <button
                        type="button"
                        role="option"
                        aria-selected={activeMenu.current === opt.code}
                        class="lvct-region-picker__opt"
                        class:is-selected={activeMenu.current === opt.code}
                        class:is-active={highlightedIdx === flatIdx}
                        onclick={() => pickOption(opt.code)}
                    >{opt.name}</button>
                {/each}
            </div>
        {/if}
    </div>
    {#if districtsError}
        <div class="lvct-region-picker__error" role="alert">
            <span>{districtsError}</span>
            <button type="button" class="b3-button b3-button--text b3-button--small" disabled={disabled || districtsLoading} onclick={() => void ensureFullRegionsLoaded()}>{text("c3_1254_contacts_regionPicker_retry", "重试")}</button>
        </div>
    {/if}
    {#if (customDistrictMode || customDistrictName) && selectedCityCode}
        <input
            type="text"
            class="b3-text-field lvct-region-picker__custom-input"
            aria-label={`${label} - 自定义区县/新区/乡镇`}
            placeholder="输入自定义区县 / 开发区 / 新区 / 乡镇…"
            value={customDistrictDraft}
            {disabled}
            oninput={(e) => handleCustomDistrictInput(e.currentTarget.value)}
        />
    {/if}
    {#if freeTextMode}
        <input
            type="text"
            class="b3-text-field lvct-region-picker__custom-input"
            aria-label={`${label} - 手填地址或海外地区`}
            placeholder="手填详细地址、乡镇或海外城市（如：新加坡 / 伦敦）…"
            value={freeTextDraft}
            {disabled}
            oninput={(e) => handleFreeTextInput(e.currentTarget.value)}
        />
    {:else if legacyRawText}
        <div class="lvct-region-picker__legacy" title="兼容旧自由文本值无损回显">
            <span class="ft__smaller ft__on-surface">{text("c3_1254_contacts_regionPicker_legacyPrefix", "原自由文本：")}{legacyRawText}</span>
        </div>
    {/if}
</div>

<style>
    .lvct-region-picker {
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
    }
    .lvct-region-picker__head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }
    .lvct-region-picker__head-actions {
        display: inline-flex;
        align-items: center;
        gap: 4px;
    }
    .lvct-region-picker__custom-input {
        width: 100%;
        box-sizing: border-box;
    }
    .lvct-region-picker__label {
        font-size: 12.5px;
        font-weight: 500;
        color: var(--lvct-text-2, var(--b3-theme-on-surface));
    }
    .lvct-region-picker__clear {
        font-size: 12px;
        padding: 1px 6px;
    }
    .lvct-region-picker__selects {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 6px;
    }
    .lvct-region-picker__select {
        width: 100%;
        min-width: 0;
    }
    .lvct-region-picker__trigger {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        text-align: left;
        cursor: pointer;
    }
    .lvct-region-picker__trigger > span:first-child {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .lvct-region-picker__trigger .is-placeholder {
        color: var(--lvct-text-3, var(--b3-theme-on-surface-light));
    }
    .lvct-region-picker__caret {
        flex-shrink: 0;
        font-size: 12px;
        opacity: 0.7;
    }
    .lvct-region-picker__panel {
        position: fixed;
        z-index: var(--lvct-z-popover, 160);
        display: flex;
        flex-direction: column;
        gap: 2px;
        max-height: 260px;
        max-width: min(320px, calc(100vw - 16px));
        overflow-y: auto;
        padding: 6px;
        box-sizing: border-box;
        background: var(--lvct-bg-elevated, var(--b3-theme-surface));
        border: 1px solid var(--lvct-border-subtle, var(--b3-border-color));
        border-radius: var(--lvct-r-md, 10px);
        box-shadow: var(--lvct-shadow-3, 0 8px 24px rgba(0, 0, 0, 0.14));
        outline: none;
    }
    .lvct-region-picker__group {
        padding: 4px 8px 2px;
        font-size: 12px;
        font-weight: 600;
        color: var(--lvct-text-3, var(--b3-theme-on-surface-light));
    }
    .lvct-region-picker__opt {
        display: flex;
        align-items: center;
        width: 100%;
        min-height: 32px;
        padding: 5px 8px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--lvct-text-1, var(--b3-theme-on-background));
        font: inherit;
        font-size: 13px;
        text-align: left;
        cursor: pointer;
    }
    .lvct-region-picker__opt:hover,
    .lvct-region-picker__opt.is-active {
        background: var(--lvct-bg-hover, var(--b3-list-hover));
    }
    .lvct-region-picker__opt.is-selected {
        color: var(--lvct-accent-text, var(--lv-brand, #ea580c));
        font-weight: 600;
    }
    .lvct-region-picker__legacy {
        padding: 2px 6px;
        border-radius: var(--lvct-r-sm, 6px);
        background: var(--lvct-bg-surface, var(--b3-theme-surface));
        border: 1px dashed var(--lvct-border-subtle, var(--b3-border-color));
        overflow-wrap: anywhere;
    }
    .lvct-region-picker__error {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 4px 8px;
        border-radius: var(--lvct-r-sm, 6px);
        background: color-mix(in srgb, var(--b3-card-error-color, #d93025) 10%, var(--lvct-bg-surface, var(--b3-theme-surface)));
        color: var(--b3-card-error-color, #d93025);
        font-size: 12px;
    }
    @media (max-width: 520px) {
        .lvct-region-picker__selects {
            grid-template-columns: 1fr;
        }
        .lvct-region-picker__select {
            font-size: 16px;
            min-height: 38px;
        }
        .lvct-region-picker__opt {
            min-height: 44px;
            font-size: 14px;
        }
    }
</style>
