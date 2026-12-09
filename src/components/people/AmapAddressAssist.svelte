<script lang="ts">
    /**
     * Phase 2B：可选的高德地址搜索补全（默认关闭、隐私优先）。
     * 只把用户主动输入的地址关键词与可选城市发给高德；绝不携带姓名/电话/公司/备注。
     */
    import { MapPin, Search, X } from "@lucide/svelte";
    import { onDestroy } from "svelte";
    import { searchAmapAddressTips } from "../../api/amap";
    import { canUseAmapSearch, formatAmapTipAddress, normalizeAmapWebServiceKey, type AmapTipHit } from "../../domain/amap-search";
    import { translateText } from "../../domain/translation";
    import { readAmapWebServiceKey } from "../../data/amap-key-storage";

    let {
        i18n,
        enabled = false,
        apiKey,
        city = "",
        placeholder,
        disabled = false,
        onPick,
    }: {
        i18n?: Readonly<Record<string, string>>;
        enabled?: boolean;
        /** 可选注入（测试用）；缺省从本机 localStorage 读取，Key 永不进入偏好文件。 */
        apiKey?: string;
        city?: string;
        placeholder?: string;
        disabled?: boolean;
        onPick: (hit: AmapTipHit) => void;
    } = $props();

    const deviceKey = readAmapWebServiceKey();
    const effectiveKey = $derived(apiKey ?? deviceKey);

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    const active = $derived(canUseAmapSearch(enabled, effectiveKey));

    let keyword = $state("");
    let results = $state<AmapTipHit[]>([]);
    let open = $state(false);
    let searching = $state(false);
    let errorText = $state("");
    let rootEl: HTMLDivElement | undefined = $state();
    let inputEl: HTMLInputElement | undefined = $state();
    let seq = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;

    onDestroy(() => {
        seq += 1;
        if (timer) clearTimeout(timer);
        controller?.abort();
    });

    $effect(() => {
        if (!open && !searching) return;
        const closeOnOutside = (event: PointerEvent | FocusEvent) => {
            const target = event.target as Node | null;
            if (rootEl && target && !rootEl.contains(target)) open = false;
        };
        document.addEventListener("pointerdown", closeOnOutside, true);
        document.addEventListener("focusin", closeOnOutside, true);
        return () => {
            document.removeEventListener("pointerdown", closeOnOutside, true);
            document.removeEventListener("focusin", closeOnOutside, true);
        };
    });

    function resetSearch() {
        seq += 1;
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        controller?.abort();
        controller = null;
        searching = false;
        results = [];
        errorText = "";
    }

    function handleInput(value: string) {
        keyword = value;
        resetSearch();
        open = true;
        const query = value.trim();
        if (!query || !active) return;
        searching = true;
        const requestSeq = ++seq;
        timer = setTimeout(async () => {
            timer = null;
            const abort = new AbortController();
            controller = abort;
            try {
                const hits = await searchAmapAddressTips(query, {
                    key: normalizeAmapWebServiceKey(effectiveKey),
                    city,
                    signal: abort.signal,
                });
                if (requestSeq !== seq) return;
                results = hits;
            } catch {
                if (requestSeq !== seq) return;
                results = [];
                errorText = text("amapAddressSearchFailed", "高德搜索失败，请检查网络或 API Key；仍可继续手填");
            } finally {
                if (requestSeq === seq) searching = false;
            }
        }, 320);
    }

    function retry() {
        handleInput(keyword);
    }

    function pick(hit: AmapTipHit) {
        onPick(hit);
        open = false;
        results = [];
        errorText = "";
        keyword = "";
        resetSearch();
    }

    function clearKeyword() {
        keyword = "";
        resetSearch();
        open = false;
    }

    function closeAndRefocus() {
        if (!open && !searching) return;
        resetSearch();
        open = false;
        inputEl?.focus({ preventScroll: true });
    }
</script>

{#if active}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions — 根容器仅做 Escape 事件委托，交互元素均为内部按钮/输入框 -->
    <div
        class="lvct-amap-assist"
        bind:this={rootEl}
        role="group"
        aria-label={text("amapAddressSearchLabel", "高德地址搜索与精准选点")}
        onkeydown={(event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closeAndRefocus();
            }
        }}
    >
        <div class="lvct-amap-assist__head">
            <span class="lvct-amap-assist__label">
                <MapPin size={12} strokeWidth={1.6} aria-hidden="true" />
                {text("amapAddressSearchLabel", "高德地址搜索与精准选点")}
            </span>
            <span class="ft__smaller ft__on-surface">{text("amapAddressSearchPrivacy", "仅发送地址关键词与可选城市限域，绝不发送姓名、电话等个人信息")}</span>
        </div>
        <div class="lvct-amap-assist__field">
            <Search size={13} strokeWidth={1.6} aria-hidden="true" />
            <input
                type="text"
                class="b3-text-field fn__flex-1 lvct-amap-assist__input"
                bind:this={inputEl}
                placeholder={placeholder ?? text("amapAddressSearchPlaceholder", "输入地址关键词，搜索高德选点…")}
                bind:value={keyword}
                oninput={(event) => handleInput(event.currentTarget.value)}
                onfocus={() => (open = true)}
                onkeydown={(event) => {
                    if (event.key === "Escape" && (open || searching)) {
                        event.preventDefault();
                        event.stopPropagation();
                        closeAndRefocus();
                    }
                }}
                {disabled}
                autocomplete="off"
                spellcheck="false"
            />
            {#if keyword}
                <button
                    type="button"
                    class="b3-button b3-button--text lvct-amap-assist__clear"
                    aria-label={text("clear", "清空")}
                    title={text("clear", "清空")}
                    onclick={clearKeyword}
                    {disabled}
                ><X size={12} strokeWidth={1.6} /></button>
            {/if}
        </div>
        <div class="ft__smaller ft__on-surface lvct-amap-assist__hint">
            {text("amapAddressSearchHint", "选点后将回填详细地址、省/市/区与本地坐标；不包含姓名或其他联系人信息。")}
        </div>
        {#if open && keyword.trim()}
            <ul class="lvct-amap-assist__results" role="listbox" aria-label={text("amapAddressSearchResults", "高德地址搜索结果")}>
                {#if searching}
                    <li class="ft__smaller ft__on-surface lvct-amap-assist__state">{text("amapAddressSearching", "正在搜索…")}</li>
                {:else if errorText}
                    <li class="lvct-amap-assist__state lvct-amap-assist__state--error" role="alert">
                        <span>{errorText}</span>
                        <button type="button" class="b3-button b3-button--text b3-button--small" onclick={retry}>{text("amapAddressSearchRetry", "重试")}</button>
                    </li>
                {:else if results.length === 0}
                    <li class="ft__smaller ft__on-surface lvct-amap-assist__state">{text("amapAddressSearchNoResults", "未找到匹配地点，可继续手填完整地址")}</li>
                {:else}
                    {#each results as hit (hit.id)}
                        <li>
                            <button
                                type="button"
                                class="b3-button b3-button--text fn__block lvct-amap-assist__hit"
                                role="option"
                                aria-selected="false"
                                onclick={() => pick(hit)}
                                {disabled}
                            >
                                <MapPin size={12} strokeWidth={1.6} aria-hidden="true" />
                                <span class="lvct-amap-assist__hit-name">{hit.name || hit.address}</span>
                                <span class="ft__smaller ft__on-surface lvct-amap-assist__hit-address">{formatAmapTipAddress(hit)}</span>
                            </button>
                        </li>
                    {/each}
                {/if}
            </ul>
        {/if}
    </div>
{/if}

<style>
    .lvct-amap-assist {
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
        padding: 8px;
        border: 1px dashed var(--lvct-border-subtle, var(--b3-border-color));
        border-radius: var(--lvct-r-md, 10px);
        background: var(--lvct-bg-surface, var(--b3-theme-surface));
    }
    .lvct-amap-assist__head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
    }
    .lvct-amap-assist__label {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 12px;
        font-weight: 600;
        color: var(--lvct-text-2, var(--b3-theme-on-surface));
    }
    .lvct-amap-assist__field {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
    }
    .lvct-amap-assist__input {
        min-width: 0;
    }
    .lvct-amap-assist__clear {
        flex-shrink: 0;
        min-width: 32px;
        min-height: 32px;
        padding: 0;
    }
    .lvct-amap-assist__hint {
        line-height: 1.5;
    }
    .lvct-amap-assist__results {
        list-style: none;
        margin: 2px 0 0;
        padding: 4px;
        max-height: 220px;
        overflow-y: auto;
        border: 1px solid var(--lvct-border-subtle, var(--b3-border-color));
        border-radius: var(--lvct-r-sm, 8px);
        background: var(--lvct-bg-elevated, var(--b3-theme-surface));
    }
    .lvct-amap-assist__state {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px;
        line-height: 1.5;
    }
    .lvct-amap-assist__state--error {
        color: var(--b3-card-error-color, #d93025);
    }
    .lvct-amap-assist__hit {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 6px;
        width: 100%;
        min-height: 36px;
        padding: 6px 8px;
        text-align: left;
    }
    .lvct-amap-assist__hit-name {
        font-size: 13px;
        font-weight: 600;
        min-width: 0;
        overflow-wrap: anywhere;
    }
    .lvct-amap-assist__hit-address {
        flex-basis: 100%;
        overflow-wrap: anywhere;
    }
    @media (max-width: 520px) {
        .lvct-amap-assist__clear,
        .lvct-amap-assist__hit {
            min-height: 44px;
        }
    }
</style>
