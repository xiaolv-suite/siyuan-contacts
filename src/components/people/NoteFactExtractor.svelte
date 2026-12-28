<script lang="ts">
    /**
     * topic#195 ④ 备注提炼入口：点击后才提取候选，逐项勾选并确认后才写入；
     * 未确认或取消零写入。不自动修改单位、生日、关系等其他字段。
     */
    import { Check, Sparkles } from "@lucide/svelte";
    import { onDestroy, untrack } from "svelte";
    import { toLocalDateKey } from "../../domain/interactions";
    import { extractNoteFactCandidates, normalizeSelectedNoteFacts } from "../../domain/note-fact-extract";
    import type { FactCategory, PersonFactItem } from "../../domain/doc-section";
    import { translateText } from "../../domain/translation";
    import { requestErrorMessage } from "../../shared/error-presenter";

    let {
        i18n,
        note = "",
        disabled = false,
        mode = "immediate",
        onConfirm,
        onBusyChange,
    }: {
        i18n?: Readonly<Record<string, string>>;
        note: string;
        disabled?: boolean;
        /** immediate：确认即写入；staged：确认后由调用方随创建联系人一并写入。 */
        mode?: "immediate" | "staged";
        onConfirm: (facts: PersonFactItem[]) => void | Promise<void>;
        onBusyChange?: (busy: boolean) => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    const CATEGORY_TEXT: Record<FactCategory, { key: string; fallback: string }> = {
        quote: { key: "c3_1255_contacts_factCategoryQuote", fallback: "观点" },
        preference: { key: "c3_1255_contacts_factCategoryPreference", fallback: "喜好/忌口" },
        background: { key: "c3_1255_contacts_factCategoryBackground", fallback: "背景经历" },
        fact: { key: "c3_1255_contacts_factCategoryFact", fallback: "关键事实" },
    };
    function categoryLabel(category: FactCategory): string {
        const entry = CATEGORY_TEXT[category] ?? CATEGORY_TEXT.fact;
        return text(entry.key, entry.fallback);
    }

    let candidates = $state<PersonFactItem[]>([]);
    let selectedIds = $state<Record<string, boolean>>({});
    let noCandidates = $state(false);
    let saving = $state(false);
    let error = $state("");
    let confirmedCount = $state(0);
    let alive = true;
    onDestroy(() => { alive = false; });

    const selectedFacts = $derived(candidates.filter((fact) => Boolean(selectedIds[fact.id])));
    const selectedCount = $derived(selectedFacts.length);
    const triggerDisabled = $derived(disabled || saving || !note.trim());

    let lastObservedNote = untrack(() => note.trim());
    $effect(() => {
        const trimmed = note.trim();
        untrack(() => {
            if (trimmed === lastObservedNote) return;
            lastObservedNote = trimmed;
            if (saving) return;
            candidates = [];
            selectedIds = {};
            noCandidates = false;
            error = "";
            confirmedCount = 0;
        });
    });

    function resetPreview(): void {
        candidates = [];
        selectedIds = {};
        noCandidates = false;
        error = "";
    }

    function handleExtract(): void {
        if (disabled || saving) return;
        const trimmed = note.trim();
        if (!trimmed) return;
        error = "";
        confirmedCount = 0;
        const next = extractNoteFactCandidates(trimmed, toLocalDateKey(new Date()));
        if (next.length === 0) {
            candidates = [];
            selectedIds = {};
            noCandidates = true;
            return;
        }
        candidates = next;
        // 默认不勾选：必须逐项勾选并点击确认写入，未确认取消零写入。
        selectedIds = {};
        noCandidates = false;
    }

    function toggleCandidate(id: string, checked: boolean): void {
        if (saving || disabled) return;
        selectedIds = { ...selectedIds, [id]: checked };
        error = "";
    }

    function handleCancel(): void {
        if (saving) return;
        resetPreview();
        confirmedCount = 0;
    }

    async function handleConfirm(): Promise<void> {
        if (disabled || saving) return;
        const toWrite = normalizeSelectedNoteFacts(selectedFacts).map((fact) => ({ ...fact }));
        if (toWrite.length === 0) return;
        saving = true;
        error = "";
        onBusyChange?.(true);
        try {
            await onConfirm(toWrite);
            if (!alive) return;
            candidates = [];
            selectedIds = {};
            noCandidates = false;
            confirmedCount = toWrite.length;
        } catch (err) {
            if (alive) error = requestErrorMessage(err);
        } finally {
            saving = false;
            onBusyChange?.(false);
        }
    }

    const successMessage = $derived.by(() => {
        if (confirmedCount <= 0) return "";
        return mode === "staged"
            ? text("c3_1255_contacts_noteExtractStaged", "已选择 {p0} 条要点，创建联系人后一并写入偏好要点", { p0: confirmedCount })
            : text("c3_1255_contacts_noteExtractWritten", "已写入 {p0} 条要点到偏好要点", { p0: confirmedCount });
    });
</script>

<div class="lvct-note-extract" data-mode={mode}>
    <div class="lvct-note-extract__bar">
        <button
            type="button"
            class="lvct-detail__link-action lvct-note-extract__trigger"
            disabled={triggerDisabled}
            aria-expanded={candidates.length > 0}
            onclick={handleExtract}
        >
            <Sparkles size={12} strokeWidth={1.6} /> {text("c3_1255_contacts_noteExtractTrigger", "从备注提炼要点（可选）")}
        </button>
        {#if saving}
            <span class="lvct-note-extract__saving ft__smaller ft__on-surface" role="status">{text("c3_1255_contacts_noteExtractSaving", "写入中…")}</span>
        {/if}
    </div>
    {#if noCandidates}
        <p class="lvct-note-extract__empty ft__smaller ft__on-surface" role="status">{text("c3_1255_contacts_noteExtractEmpty", "未识别到可提炼的要点，可直接保存备注。")}</p>
    {/if}
    {#if candidates.length > 0}
        <div class="lvct-note-extract__preview" role="region" aria-label={text("c3_1255_contacts_noteExtractPreviewAria", "备注要点提炼候选")}>
            <div class="lvct-note-extract__head">
                <span class="lvct-note-extract__headline">{text("c3_1255_contacts_noteExtractFound", "识别出 {p0} 条要点，请勾选后确认写入", { p0: candidates.length })}</span>
                <span class="lvct-note-extract__count">{text("c3_1255_contacts_noteExtractSelected", "已选 {p0}/{p1}", { p0: selectedCount, p1: candidates.length })}</span>
            </div>
            <p class="lvct-note-extract__hint ft__smaller ft__on-surface">{text("c3_1255_contacts_noteExtractNoAuto", "确认前不会写入任何字段；不会修改单位、生日、关系等资料。")}</p>
            <ul class="lvct-note-extract__list">
                {#each candidates as fact (fact.id)}
                    <li>
                        <label class="lvct-note-extract__row">
                            <input
                                type="checkbox"
                                checked={Boolean(selectedIds[fact.id])}
                                disabled={saving || disabled}
                                onchange={(event) => toggleCandidate(fact.id, event.currentTarget.checked)}
                            />
                            <span class="lvct-chip lvct-note-extract__cat">{categoryLabel(fact.category)}</span>
                            {#if fact.isTaboo}
                                <span class="lvct-chip lvct-chip--error lvct-note-extract__taboo">{text("c3_1255_contacts_noteExtractTaboo", "忌口红线")}</span>
                            {/if}
                            <span class="lvct-note-extract__text">{fact.text}</span>
                        </label>
                    </li>
                {/each}
            </ul>
            {#if error}
                <div class="lvct-form__error lvct-note-extract__error" role="alert">
                    <span>{text("c3_1255_contacts_noteExtractFailed", "写入要点失败：{p0}", { p0: error })}</span>
                    <button
                        type="button"
                        class="b3-button b3-button--text b3-button--small lvct-note-extract__retry"
                        disabled={saving || disabled || selectedCount === 0}
                        onclick={() => void handleConfirm()}
                    >{text("c3_1255_contacts_noteExtractRetry", "重试写入")}</button>
                </div>
            {/if}
            <div class="lvct-note-extract__actions">
                <button
                    type="button"
                    class="b3-button b3-button--primary b3-button--small lvct-note-extract__confirm"
                    disabled={saving || disabled || selectedCount === 0}
                    onclick={() => void handleConfirm()}
                >
                    {#if saving}
                        {text("c3_1255_contacts_noteExtractSaving", "写入中…")}
                    {:else if error}
                        {text("c3_1255_contacts_noteExtractRetry", "重试写入")}
                    {:else}
                        {text("c3_1255_contacts_noteExtractConfirm", "确认写入所选（{p0}）", { p0: selectedCount })}
                    {/if}
                </button>
                <button
                    type="button"
                    class="b3-button b3-button--outline b3-button--small lvct-note-extract__cancel"
                    disabled={saving}
                    onclick={handleCancel}
                >{text("c3_1255_contacts_noteExtractCancel", "取消提炼")}</button>
            </div>
        </div>
    {/if}
    {#if confirmedCount > 0 && candidates.length === 0}
        <p class="lvct-note-extract__done ft__smaller" role="status">
            <Check size={12} strokeWidth={1.7} /> {successMessage}
        </p>
    {/if}
</div>
