<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    /**
     * 职业／技能专长编辑器（位于 分组低频分包，按需加载）：
     * 多值增删改、排序、类型（职业/技能专长）、主次/熟练度、备注；
     * 词库外置懒加载联想（最近/常用 → 名册已用 → 内置词库），可自由自填。
     */
    import { onDestroy, onMount, tick } from "svelte";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { translateText } from "../../domain/translation";
    import {
        occupationKey,
        occupationKindLabel,
        occupationLevelLabel,
        OCCUPATION_KINDS,
        OCCUPATION_LEVELS,
        normalizePersonOccupations,
        rankOccupationSuggestions,
        validatePersonOccupations,
        type OccupationDictionaryItem,
        type OccupationKind,
        type OccupationLevel,
        type OccupationSuggestion,
        type PersonOccupation,
    } from "../../domain/occupations";
    import { loadOccupationDictionary } from "../../services/occupation-dictionary-loader";

    let {
        initialItems = [],
        rosterSuggestions = [],
        i18n,
        onSave,
        onClose,
    }: {
        initialItems?: readonly PersonOccupation[];
        rosterSuggestions?: readonly import("../../domain/occupations").OccupationUsage[];
        i18n?: Readonly<Record<string, string>>;
        onSave: (items: PersonOccupation[]) => Promise<PersonOccupation[]>;
        onClose: () => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));
    const RECENT_KEY = "lvct-recent-occupations-v1";

    // svelte-ignore state_referenced_locally
    let items: PersonOccupation[] = $state(initialItems.map((item) => ({ name: item.name, kind: item.kind, ...(item.level ? { level: item.level } : {}), ...(item.note ? { note: item.note } : {}) })));
    let recent: PersonOccupation[] = $state(readRecent());
    let dictionary: OccupationDictionaryItem[] = $state([]);
    let dictState: "loading" | "ready" | "error" = $state("loading");
    let dictError: string = $state("");
    let suggestIndex: number | null = $state(null);
    let highlighted: number = $state(0);
    let composing: boolean = $state(false);
    let saving: boolean = $state(false);
    let errorText: string = $state("");
    let listEl: HTMLDivElement | undefined = $state();
    let alive = true;

    function readRecent(): PersonOccupation[] {
        try {
            if (typeof localStorage === "undefined") return [];
            const raw = localStorage.getItem(RECENT_KEY);
            if (!raw) return [];
            return normalizePersonOccupations(JSON.parse(raw)).slice(0, 12);
        } catch { return []; }
    }

    function writeRecent(saved: readonly PersonOccupation[]): void {
        const merged: PersonOccupation[] = [];
        const seen = new Set<string>();
        for (const item of [...saved, ...recent]) {
            const key = occupationKey(item.kind, item.name);
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push({ name: item.name, kind: item.kind, ...(item.level ? { level: item.level } : {}), ...(item.note ? { note: item.note } : {}) });
            if (merged.length >= 12) break;
        }
        recent = merged;
        try { if (typeof localStorage !== "undefined") localStorage.setItem(RECENT_KEY, JSON.stringify(merged)); } catch {}
    }

    async function ensureDictionary(): Promise<void> {
        dictState = "loading";
        dictError = "";
        try {
            const loaded = await loadOccupationDictionary();
            if (!alive) return;
            dictionary = loaded.items;
            dictState = "ready";
        } catch (err) {
            if (!alive) return;
            dictState = "error";
            dictError = requestErrorMessage(err);
        }
    }

    onMount(() => { void ensureDictionary(); });
    onDestroy(() => { alive = false; });

    function suggestionsFor(query: string): OccupationSuggestion[] {
        return rankOccupationSuggestions(query, { recent, usage: rosterSuggestions, dictionary, limit: 10 });
    }

    function patchItem(index: number, patch: Partial<PersonOccupation>): void {
        items = items.map((item, i) => {
            if (i !== index) return item;
            const next: PersonOccupation = { ...item, ...patch };
            if (!next.level) delete next.level;
            if (!next.note) delete next.note;
            return next;
        });
    }

    function pickSuggestion(index: number, suggestion: OccupationSuggestion): void {
        patchItem(index, { name: suggestion.name, kind: suggestion.kind });
        suggestIndex = null;
    }

    function addItem(): void {
        if (items.length >= 20) {
            errorText = text("occupationsLimit", "职业／技能专长最多 {n} 条", { n: 20 });
            return;
        }
        errorText = "";
        const nextIndex = items.length;
        items = [...items, { name: "", kind: "job" }];
        suggestIndex = null;
        void tick().then(() => {
            listEl?.querySelector<HTMLInputElement>(`input[data-occ-index="${nextIndex}"]`)?.focus();
        });
    }

    function moveItem(index: number, delta: number): void {
        const target = index + delta;
        if (target < 0 || target >= items.length) return;
        const next = [...items];
        [next[index], next[target]] = [next[target], next[index]];
        items = next;
        suggestIndex = null;
    }

    function removeItem(index: number): void {
        items = items.filter((_, i) => i !== index);
        suggestIndex = null;
        errorText = "";
    }

    function handleNameInput(index: number, value: string): void {
        patchItem(index, { name: value });
        suggestIndex = index;
        highlighted = 0;
    }

    function handleNameKeydown(event: KeyboardEvent, index: number): void {
        if (composing || isImeComposing(event)) return;
        const list = suggestionsFor(items[index]?.name ?? "");
        if (event.key === "ArrowDown") {
            event.preventDefault();
            suggestIndex = index;
            highlighted = list.length ? (suggestIndex === index ? (highlighted + 1) % list.length : 0) : 0;
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            suggestIndex = index;
            highlighted = list.length ? (highlighted - 1 + list.length) % list.length : 0;
        } else if (event.key === "Enter" && suggestIndex === index) {
            const pick = list[Math.min(highlighted, list.length - 1)];
            if (pick) {
                event.preventDefault();
                pickSuggestion(index, pick);
            }
        }
    }

    function handleSave(): void {
        if (saving) return;
        errorText = "";
        const cleaned = items
            .map((item) => ({
                name: (item.name ?? "").trim(),
                kind: item.kind,
                ...(item.level ? { level: item.level } : {}),
                ...(item.note?.trim() ? { note: item.note.trim() } : {}),
            }))
            .filter((item) => item.name || item.level || item.note);
        const errors = validatePersonOccupations(cleaned);
        if (errors.length > 0) {
            errorText = errors.join("；");
            return;
        }
        saving = true;
        void (async () => {
            try {
                const saved = await onSave(normalizePersonOccupations(cleaned));
                if (!alive) return;
                writeRecent(saved);
                onClose();
            } catch (err) {
                if (alive) errorText = requestErrorMessage(err);
            } finally {
                if (alive) saving = false;
            }
        })();
    }
</script>

<div class="lvct-occ-editor" aria-busy={saving}>
    <p class="lvct-occ-editor__hint">
        {text("occupationsEditorHint", "独立于单位／机构，可留空单位单独填写；可多条，一条一个职业或技能，可标注主次／熟练度（如 泥瓦工（主）、电工（会））。")}
    </p>
    {#if dictState === "error"}
        <div class="lvct-occ-editor__notice" role="status">
            <span>{text("occupationsDictError", "词库加载失败：{msg}；仍可自由填写。", { msg: dictError })}</span>
            <button type="button" class="b3-button b3-button--outline" onclick={() => void ensureDictionary()}>{text("occupationsDictRetry", "重试词库")}</button>
        </div>
    {/if}

    <div class="lvct-occ-editor__list" bind:this={listEl}>
        {#if items.length === 0}
            <p class="lvct-occ-editor__empty">{text("occupationsEditorEmpty", "还没有职业／技能专长，点击下方「添加一条」开始填写。")}</p>
        {/if}
        {#each items as item, index (index)}
            {@const suggestions = suggestIndex === index ? suggestionsFor(item.name ?? "") : []}
            <div class="lvct-occ-editor__row" data-occ-row={index}>
                <div class="lvct-occ-editor__row-main">
                    <label class="lvct-occ-editor__field lvct-occ-editor__field--name">
                        <span>{text("occupationsNameLabel", "名称")}</span>
                        <div class="lvct-occ-editor__combo">
                            <input
                                class="b3-text-field fn__block lvct-occ-editor__input"
                                type="text"
                                maxlength="30"
                                autocomplete="off"
                                role="combobox"
                                aria-expanded={suggestIndex === index}
                                aria-controls={`lvct-occ-suggest-${index}`}
                                aria-autocomplete="list"
                                data-occ-index={index}
                                placeholder={text("occupationsNamePlaceholder", "如：泥瓦工、电工、摄影")}
                                value={item.name}
                                oninput={(event) => handleNameInput(index, event.currentTarget.value)}
                                onfocus={() => { suggestIndex = index; highlighted = 0; }}
                                onblur={() => { if (suggestIndex === index) suggestIndex = null; }}
                                onkeydown={(event) => handleNameKeydown(event, index)}
                                oncompositionstart={() => (composing = true)}
                                oncompositionend={() => (composing = false)}
                            />
                            {#if suggestIndex === index}
                                <div class="lvct-occ-editor__suggest" id={`lvct-occ-suggest-${index}`} role="listbox" aria-label={text("occupationsSuggestLabel", "词库联想")}>
                                    {#if suggestions.length === 0}
                                        <div class="lvct-occ-editor__suggest-empty">
                                            {dictState === "loading" ? text("occupationsDictLoading", "词库加载中…可直接填写") : text("occupationsNoSuggest", "没有匹配词条，可直接使用你填写的名称")}
                                        </div>
                                    {:else}
                                        {#each suggestions as suggestion, sIndex (suggestion.kind + ":" + suggestion.name)}
                                            <button
                                                type="button"
                                                role="option"
                                                aria-selected={highlighted === sIndex}
                                                class="lvct-occ-editor__suggest-item"
                                                class:is-active={highlighted === sIndex}
                                                onmousedown={(event) => event.preventDefault()}
                                                onclick={() => pickSuggestion(index, suggestion)}
                                            >
                                                <span class="lvct-occ-editor__suggest-name">
                                                    {suggestion.name}{#if suggestion.viaAlias}<small>{text("occupationsAliasHit", "（别名：{alias}）", { alias: suggestion.viaAlias })}</small>{/if}
                                                </span>
                                                <span class="lvct-occ-editor__suggest-meta">
                                                    {occupationKindLabel(suggestion.kind, true)} · {suggestion.source === "recent"
                                                        ? text("occupationsSourceRecent", "最近")
                                                        : suggestion.source === "roster"
                                                            ? `${text("occupationsSourceRoster", "名册")}${suggestion.count ? ` ×${suggestion.count}` : ""}`
                                                            : suggestion.category || text("occupationsSourceDict", "词库")}
                                                </span>
                                            </button>
                                        {/each}
                                    {/if}
                                </div>
                            {/if}
                        </div>
                    </label>
                    <label class="lvct-occ-editor__field">
                        <span>{text("occupationsKindLabel", "类型")}</span>
                        <select class="b3-select fn__block lvct-occ-editor__select" value={item.kind} onchange={(event) => patchItem(index, { kind: event.currentTarget.value as OccupationKind })}>
                            {#each OCCUPATION_KINDS as kindItem (kindItem.key)}
                                <option value={kindItem.key}>{occupationKindLabel(kindItem.key, true)}</option>
                            {/each}
                        </select>
                    </label>
                    <label class="lvct-occ-editor__field">
                        <span>{text("occupationsLevelLabel", "主次／熟练度")}</span>
                        <select class="b3-select fn__block lvct-occ-editor__select" value={item.level ?? ""} onchange={(event) => patchItem(index, { level: (event.currentTarget.value || undefined) as OccupationLevel | undefined })}>
                            <option value="">{text("occupationsLevelNone", "未标注")}</option>
                            {#each OCCUPATION_LEVELS as levelItem (levelItem.key)}
                                <option value={levelItem.key}>{occupationLevelLabel(levelItem.key, true)}</option>
                            {/each}
                        </select>
                    </label>
                    <label class="lvct-occ-editor__field lvct-occ-editor__field--note">
                        <span>{text("occupationsNoteLabel", "备注（可选）")}</span>
                        <input
                            class="b3-text-field fn__block lvct-occ-editor__input"
                            type="text"
                            maxlength="120"
                            value={item.note ?? ""}
                            placeholder={text("occupationsNotePlaceholder", "如：红白喜事帮忙、家装电路、可上门")}
                            oninput={(event) => patchItem(index, { note: event.currentTarget.value || undefined })}
                        />
                    </label>
                </div>
                <div class="lvct-occ-editor__row-actions">
                    <button type="button" class="b3-button b3-button--outline lvct-occ-editor__icon-btn" disabled={index === 0} aria-label={text("occupationsMoveUp", "上移")} title={text("occupationsMoveUp", "上移")} onclick={() => moveItem(index, -1)}>↑</button>
                    <button type="button" class="b3-button b3-button--outline lvct-occ-editor__icon-btn" disabled={index === items.length - 1} aria-label={text("occupationsMoveDown", "下移")} title={text("occupationsMoveDown", "下移")} onclick={() => moveItem(index, 1)}>↓</button>
                    <button type="button" class="b3-button b3-button--outline lvct-occ-editor__remove-btn" onclick={() => removeItem(index)}>{text("occupationsRemove", "移除")}</button>
                </div>
            </div>
        {/each}
    </div>

    <div class="lvct-occ-editor__add-row">
        <button type="button" class="b3-button b3-button--outline" disabled={saving || items.length >= 20} onclick={addItem}>＋ {text("occupationsAdd", "添加一条")}</button>
        <span class="lvct-occ-editor__count">{text("occupationsCount", "已填 {n} / 20 条", { n: items.length })}</span>
    </div>

    {#if errorText}
        <div class="lvct-occ-editor__error" role="alert">{errorText}</div>
    {/if}

    <div class="lvct-occ-editor__actions">
        <button type="button" class="b3-button b3-button--cancel" disabled={saving} onclick={onClose}>{text("occupationsCancel", "取消")}</button>
        <button type="button" class="b3-button b3-button--primary" disabled={saving} onclick={handleSave}>
            {saving ? text("occupationsSaving", "保存中…") : text("occupationsSave", "保存职业／技能专长")}
        </button>
    </div>
</div>

<style>
    .lvct-occ-editor {
        display: flex;
        flex-direction: column;
        gap: 12px;
        min-width: 0;
        max-width: 100%;
        box-sizing: border-box;
    }
    .lvct-occ-editor *,
    .lvct-occ-editor *::before,
    .lvct-occ-editor *::after { box-sizing: border-box; }
    .lvct-occ-editor__hint {
        margin: 0;
        font-size: 13px;
        line-height: 1.55;
        color: var(--lvct-text-2, var(--b3-theme-on-surface-variant, #666));
    }
    .lvct-occ-editor__notice {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 8px 10px;
        border: 1px solid var(--lvct-border-subtle, var(--b3-border-color, #ddd));
        border-radius: 8px;
        font-size: 12px;
        color: var(--lvct-text-2, #666);
    }
    .lvct-occ-editor__list {
        display: flex;
        flex-direction: column;
        gap: 10px;
        min-width: 0;
        max-height: min(62vh, 640px);
        overflow-y: auto;
        padding: 2px;
    }
    .lvct-occ-editor__empty {
        margin: 0;
        padding: 16px 12px;
        text-align: center;
        font-size: 13px;
        color: var(--lvct-text-2, #666);
        border: 1px dashed var(--lvct-border-subtle, #ddd);
        border-radius: 10px;
    }
    .lvct-occ-editor__row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: flex-end;
        padding: 10px;
        border: 1px solid var(--lvct-border-subtle, var(--b3-border-color, #e3e3e3));
        border-radius: 10px;
        background: var(--lvct-bg-surface, var(--b3-theme-surface, #fff));
        min-width: 0;
    }
    .lvct-occ-editor__row-main {
        display: grid;
        grid-template-columns: minmax(0, 2.2fr) minmax(96px, 0.9fr) minmax(96px, 0.9fr);
        gap: 8px;
        flex: 1 1 420px;
        min-width: 0;
    }
    .lvct-occ-editor__field {
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 0;
        font-size: 12px;
        color: var(--lvct-text-2, #666);
    }
    .lvct-occ-editor__field--name { position: relative; }
    .lvct-occ-editor__field--note { grid-column: 1 / -1; }
    .lvct-occ-editor__combo { position: relative; min-width: 0; }
    .lvct-occ-editor__input,
    .lvct-occ-editor__select {
        width: 100%;
        min-width: 0;
        min-height: 44px;
        font-size: 14px;
    }
    .lvct-occ-editor__suggest {
        position: absolute;
        z-index: 30;
        left: 0;
        right: 0;
        top: calc(100% + 4px);
        max-height: 248px;
        overflow-y: auto;
        border: 1px solid var(--lvct-border-subtle, #d8d8d8);
        border-radius: 10px;
        background: var(--lvct-bg-surface, var(--b3-theme-background, #fff));
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
        padding: 4px;
    }
    .lvct-occ-editor__suggest-empty {
        padding: 10px;
        font-size: 12px;
        color: var(--lvct-text-2, #666);
    }
    .lvct-occ-editor__suggest-item {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
        width: 100%;
        min-height: 44px;
        padding: 6px 8px;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: var(--lvct-text-1, var(--b3-theme-on-background, #222));
        text-align: left;
        cursor: pointer;
        font-size: 13px;
    }
    .lvct-occ-editor__suggest-item:hover,
    .lvct-occ-editor__suggest-item.is-active {
        background: var(--lvct-bg-hover, var(--b3-theme-surface-lighter, rgba(127, 127, 127, 0.12)));
    }
    .lvct-occ-editor__suggest-name { font-size: 13px; font-weight: 600; }
    .lvct-occ-editor__suggest-name small { font-weight: 400; color: var(--lvct-text-2, #666); }
    .lvct-occ-editor__suggest-meta { font-size: 12px; color: var(--lvct-text-2, #666); }
    .lvct-occ-editor__row-actions {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
        align-items: center;
    }
    .lvct-occ-editor__icon-btn,
    .lvct-occ-editor__remove-btn {
        min-width: 44px;
        min-height: 44px;
        padding: 4px 10px;
        font-size: 13px;
    }
    .lvct-occ-editor__add-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
    }
    .lvct-occ-editor__add-row .b3-button,
    .lvct-occ-editor__notice .b3-button,
    .lvct-occ-editor__actions .b3-button {
        min-height: 44px;
        font-size: 13px;
    }
    .lvct-occ-editor__count { font-size: 12px; color: var(--lvct-text-2, #666); }
    .lvct-occ-editor__error {
        padding: 8px 10px;
        border-radius: 8px;
        font-size: 13px;
        line-height: 1.5;
        color: var(--b3-theme-error, #b91c1c);
        background: rgba(185, 28, 28, 0.08);
    }
    .lvct-occ-editor__actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 8px;
    }
    @media (max-width: 640px) {
        .lvct-occ-editor__row-main { grid-template-columns: 1fr; flex-basis: 100%; }
        .lvct-occ-editor__row-actions { width: 100%; }
        .lvct-occ-editor__remove-btn { flex: 1 1 auto; }
        .lvct-occ-editor__actions .b3-button { flex: 1 1 140px; }
        .lvct-occ-editor__suggest { position: static; margin-top: 4px; box-shadow: none; }
        .lvct-occ-editor__list { max-height: none; }
    }
</style>
