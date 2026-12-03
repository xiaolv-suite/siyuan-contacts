<script lang="ts">
    import { onMount } from "svelte";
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
        onChange,
    }: {
        kind?: ContactLocationKind;
        label?: string;
        value?: ContactLocation;
        people?: readonly Person[];
        disabled?: boolean;
        onChange: (next: ContactLocation | undefined) => void;
    } = $props();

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
                    >清空</button>
                {/if}
            </div>
        </div>
    {/if}
    <div class="lvct-region-picker__selects">
        <select
            class="b3-select lvct-region-picker__select"
            aria-label={`${label} - 省/直辖市`}
            value={selectedProvinceCode}
            {disabled}
            onchange={(e) => handleProvinceChange(e.currentTarget.value)}
        >
            <option value="">选择省/直辖市…</option>
            {#if frequentProvinces.length > 0}
                <optgroup label="常用地区">
                    {#each frequentProvinces as prov (`freq:${prov.code}`)}
                        <option value={prov.code}>{prov.name}</option>
                    {/each}
                </optgroup>
                <optgroup label="全部地区">
                    {#each CHINA_REGIONS as prov (`all:${prov.code}`)}
                        <option value={prov.code}>{prov.name}</option>
                    {/each}
                </optgroup>
            {:else}
                {#each CHINA_REGIONS as prov (prov.code)}
                    <option value={prov.code}>{prov.name}</option>
                {/each}
            {/if}
        </select>

        <select
            class="b3-select lvct-region-picker__select"
            aria-label={`${label} - 城市`}
            value={selectedCityCode}
            disabled={disabled || !selectedProvinceCode}
            onchange={(e) => handleCityChange(e.currentTarget.value)}
        >
            <option value="">{selectedProvinceCode ? "选择城市…" : "请先选省"}</option>
            {#if frequentCities.length > 0}
                <optgroup label="常用地区">
                    {#each frequentCities as city (`freq:${city.code}`)}
                        <option value={city.code}>{city.name}</option>
                    {/each}
                </optgroup>
                <optgroup label="全部地区">
                    {#each cityOptions as city (`all:${city.code}`)}
                        <option value={city.code}>{city.name}</option>
                    {/each}
                </optgroup>
            {:else}
                {#each cityOptions as city (city.code)}
                    <option value={city.code}>{city.name}</option>
                {/each}
            {/if}
        </select>

        <select
            class="b3-select lvct-region-picker__select"
            aria-label={`${label} - 区/县`}
            value={districtSelectValue}
            disabled={disabled || !selectedCityCode}
            onchange={(e) => handleDistrictChange(e.currentTarget.value)}
        >
            <option value="">{districtsLoading && selectedCityCode ? "正在加载区县…" : districtOptions.length > 0 ? "区/县（可选）" : "不限区县"}</option>
            {#if savedFallbackDistrict}
                <option value={savedFallbackDistrict.code}>{savedFallbackDistrict.name}</option>
            {/if}
            {#if frequentDistricts.length > 0}
                <optgroup label="常用地区">
                    {#each frequentDistricts as dist (`freq:${dist.code}`)}
                        <option value={dist.code}>{dist.name}</option>
                    {/each}
                </optgroup>
                <optgroup label="全部地区">
                    {#each districtOptions as dist (`all:${dist.code}`)}
                        <option value={dist.code}>{dist.name}</option>
                    {/each}
                </optgroup>
            {:else}
                {#each districtOptions as dist (dist.code)}
                    <option value={dist.code}>{dist.name}</option>
                {/each}
            {/if}
            {#if selectedCityCode}
                <option value={CUSTOM_DISTRICT_VALUE}>自定义 / 手填区县…</option>
            {/if}
        </select>
    </div>
    {#if districtsError}
        <div class="lvct-region-picker__error" role="alert">
            <span>{districtsError}</span>
            <button type="button" class="b3-button b3-button--text b3-button--small" disabled={disabled || districtsLoading} onclick={() => void ensureFullRegionsLoaded()}>重试</button>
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
            <span class="ft__smaller ft__on-surface">原自由文本：{legacyRawText}</span>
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
        font-size: 11px;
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
    .lvct-region-picker__select optgroup {
        background-color: var(--lvct-bg-surface, var(--b3-theme-surface));
        color: var(--lvct-text-2, var(--b3-theme-on-surface));
        font-weight: 600;
    }
    .lvct-region-picker__select option {
        background-color: var(--lvct-bg-surface, var(--b3-theme-surface));
        color: var(--lvct-text-1, var(--b3-theme-on-background));
        font-weight: 400;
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
        font-size: 11.5px;
    }
    @media (max-width: 520px) {
        .lvct-region-picker__selects {
            grid-template-columns: 1fr;
        }
        .lvct-region-picker__select {
            font-size: 16px;
            min-height: 38px;
        }
    }
</style>
