<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    import { tick, type Snippet } from "svelte";
    import { Check, Copy, Pencil, RefreshCw, ChevronDown, ChevronUp } from "@lucide/svelte";
    import type { LegacyPersonNoteSnapshot } from "../../domain/person-note";
    import { countPersonNoteLines, PERSON_NOTE_CLAMP_LINES, PERSON_NOTE_OVERVIEW_CLAMP_LINES, shouldClampPersonNote } from "../../domain/detail-sections";
    import { copyPlainText } from "../../shared/clipboard";
    import { translateText } from "../../domain/translation";
    import { getContactsI18nMessages } from "../../shared/i18n-runtime";

    let {
        title = "个人备注 · 情况与履历",
        note = "",
        draft = "",
        editing = false,
        loading = false,
        saving = false,
        saved = false,
        error = "",
        errorKind = "",
        dirty = false,
        reloadConfirm = false,
        latestVisible = false,
        legacySnapshot = null,
        legacyBusy = false,
        legacyError = "",
        legacyDetached = false,
        canInspectLegacy = false,
        maxLength = 5000,
        placeholder = "例如：职业履历、性格偏好、家庭背景，或下次见面前需要记住的长期备忘…",
        extraClass = "",
        compact = false,
        onDraftChange,
        onEditingChange,
        onSave,
        onCancelEdit,
        onReloadRequest,
        onReloadConfirm,
        onReloadCancel,
        onInspectLegacy,
        onDetachLegacy,
        editorBelow,
    }: {
        title?: string;
        note: string;
        draft: string;
        editing?: boolean;
        loading?: boolean;
        saving?: boolean;
        saved?: boolean;
        error?: string;
        errorKind?: "load" | "save" | "";
        dirty?: boolean;
        reloadConfirm?: boolean;
        latestVisible?: boolean;
        legacySnapshot?: LegacyPersonNoteSnapshot | null;
        legacyBusy?: boolean;
        legacyError?: string;
        legacyDetached?: boolean;
        canInspectLegacy?: boolean;
        maxLength?: number;
        placeholder?: string;
        extraClass?: string;
        /** 概览摘要模式：仅显示 4 行，可展开全文。 */
        compact?: boolean;
        onDraftChange: (next: string) => void;
        onEditingChange: (next: boolean) => void;
        onSave: () => void | Promise<void>;
        onCancelEdit: () => void;
        onReloadRequest: () => void;
        onReloadConfirm: (keepDraft: boolean) => void;
        onReloadCancel: () => void;
        onInspectLegacy?: () => void;
        onDetachLegacy?: () => void;
        /** topic#195 ④：编辑态备注框下方附加区（如从备注提炼要点）。 */
        editorBelow?: Snippet;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(getContactsI18nMessages(), key, fallback, values));

    let expanded = $state(false);
    let copied = $state(false);
    let copyTimer: ReturnType<typeof setTimeout> | null = null;
    let bodyEl: HTMLElement | undefined = $state();
    let textareaEl: HTMLTextAreaElement | undefined = $state();
    let visualOverflow = $state(false);

    const displayNote = $derived(dirty ? draft : note);
    const lineCount = $derived(countPersonNoteLines(displayNote));
    const clampLines = $derived(compact ? PERSON_NOTE_OVERVIEW_CLAMP_LINES : PERSON_NOTE_CLAMP_LINES);
    const isClamped = $derived(shouldClampPersonNote(displayNote, expanded, visualOverflow, clampLines));
    const showExpandToggle = $derived(
        Boolean(displayNote.trim()) && (lineCount > clampLines || visualOverflow),
    );

    function autoGrow(el: HTMLTextAreaElement | undefined): void {
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${Math.max(148, el.scrollHeight + 4)}px`;
    }

    $effect(() => {
        if (editing && textareaEl) {
            void draft;
            autoGrow(textareaEl);
        }
    });

    $effect(() => {
        if (!editing && !expanded && bodyEl && displayNote.trim()) {
            const overflow = bodyEl.scrollHeight > (compact ? 92 : 258);
            if (overflow !== visualOverflow) visualOverflow = overflow;
        } else if (!displayNote.trim() && visualOverflow) {
            visualOverflow = false;
        }
    });

    async function enterEdit(): Promise<void> {
        if (loading || saving || legacyBusy) return;
        onEditingChange(true);
        await tick();
        if (textareaEl) {
            autoGrow(textareaEl);
            textareaEl.focus();
            const len = textareaEl.value.length;
            try {
                textareaEl.setSelectionRange(len, len);
            } catch {}
        }
    }

    async function handleCopy(): Promise<void> {
        const val = displayNote.trim();
        if (!val) return;
        try {
            await copyPlainText(val);
            copied = true;
            if (copyTimer) clearTimeout(copyTimer);
            copyTimer = setTimeout(() => { copied = false; }, 1600);
        } catch {}
    }

    function handleTextareaKeydown(event: KeyboardEvent): void {
        if (isImeComposing(event)) return;
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
            event.preventDefault();
            if (!saving && !legacyBusy && !legacySnapshot && !reloadConfirm && dirty) {
                void onSave();
            }
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (!dirty && !saving) {
                onCancelEdit();
            }
        }
    }
</script>

<section
    class="lvct-person-note-card {extraClass}"
    class:is-editing={editing}
    aria-label={title}
>
    <div class="lvct-person-note-card__head">
        <div class="lvct-person-note-card__title">
            <span>{title}</span>
            {#if dirty}
                <span class="lvct-chip lvct-chip--warn font-size-10">{text("offlineMapOnlineBadgeUnsaved", "未保存")}</span>
            {:else if saved && !editing}
                <span class="lvct-chip lvct-chip--success font-size-10">{text("c3_1254_contacts_c2_030", "已保存")}</span>
            {/if}
        </div>
        <div class="lvct-person-note-card__actions">
            {#if editing}
                <span class="lvct-person-note-card__mode-tag">{text("c3_1254_contacts_c2_031", "编辑态 · 自适应撑高")}</span>
            {:else}
                {#if displayNote.trim()}
                    <button
                        type="button"
                        class="lvct-detail__link-action lvct-person-note-card__btn"
                        onclick={() => void handleCopy()}
                        title="复制个人备注全文"
                    >
                        {#if copied}
                            <Check size={12} strokeWidth={1.7} /> {text("copied", "已复制")}
                        {:else}
                            <Copy size={12} strokeWidth={1.6} /> {text("topicsCopy", "复制")}
                        {/if}
                    </button>
                {/if}
                <button
                    type="button"
                    class="lvct-detail__link-action lvct-person-note-card__btn"
                    disabled={loading || saving || legacyBusy}
                    onclick={onReloadRequest}
                    title="从人物文档重新读取个人备注"
                >
                    <RefreshCw size={12} strokeWidth={1.6} class={loading ? "fn__rotate" : ""} /> {text("c3_1254_contacts_c2_032", "重读")}
                </button>
                <button
                    type="button"
                    class="lvct-detail__link-action lvct-person-note-card__btn lvct-person-note-card__edit-btn"
                    disabled={loading || saving || legacyBusy}
                    onclick={() => void enterEdit()}
                >
                    <Pencil size={12} strokeWidth={1.6} /> {text("detailEdit", "编辑")}
                </button>
            {/if}
        </div>
    </div>

    {#if loading}
        <p class="ft__smaller ft__on-surface" role="status" style="margin: 4px 0;">{text("c3_1254_contacts_c2_033", "正在读取个人备注…")}</p>
    {:else if editing}
        <textarea
            bind:this={textareaEl}
            class="b3-text-field lvct-person-note-card__textarea"
            maxlength={maxLength}
            aria-label="个人备注"
            {placeholder}
            value={draft}
            oninput={(event) => {
                onDraftChange(event.currentTarget.value);
                autoGrow(event.currentTarget);
            }}
            onkeydown={handleTextareaKeydown}
            disabled={saving || legacyBusy}
        ></textarea>
        <div class="lvct-person-note-card__edit-footer">
            <span class="ft__smaller ft__on-surface">
                {draft.length} / {maxLength} {text("c3_1254_contacts_c2_034", "· Ctrl+Enter 保存")}
                {#if saved}<span class="lvct-chip lvct-chip--success" style="margin-left: 6px;">{text("c3_1254_contacts_c2_030", "已保存")}</span>{/if}
            </span>
            <div class="lvct-person-note-card__edit-btns">
                <button
                    type="button"
                    class="b3-button b3-button--outline b3-button--small"
                    disabled={loading || saving || legacyBusy || reloadConfirm}
                    onclick={onReloadRequest}
                >{text("retryLoad", "重新读取")}</button>
                <button
                    type="button"
                    class="b3-button b3-button--cancel b3-button--small"
                    disabled={saving || legacyBusy}
                    onclick={onCancelEdit}
                >{text("dashCancel", "取消")}</button>
                <button
                    type="button"
                    class="b3-button b3-button--primary b3-button--small"
                    disabled={saving || legacyBusy || Boolean(legacySnapshot) || reloadConfirm || !dirty}
                    onclick={() => void onSave()}
                >{saving ? "保存中…" : "保存备注"}</button>
            </div>
        </div>
        {#if editorBelow}
            <div class="lvct-person-note-card__editor-below">{@render editorBelow()}</div>
        {/if}
    {:else if displayNote.trim()}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div
            bind:this={bodyEl}
            class="lvct-person-note-card__body"
            class:is-clamped={isClamped}
            class:is-compact={compact}
            role="region"
            aria-label="个人备注内容（点击可编辑）"
            title="点击正文原地编辑"
            onclick={() => void enterEdit()}
        >{displayNote}</div>
        {#if showExpandToggle}
            <div class="lvct-person-note-card__expand-bar">
                <span class="ft__smaller ft__on-surface">{text("c3_1254_contacts_c2_035", "共")} {lineCount} {text("c3_1254_contacts_c2_036", "行 ·")} {displayNote.length} {text("c3_1254_contacts_c2_037", "字")}</span>
                <button
                    type="button"
                    class="lvct-detail__link-action lvct-person-note-card__expand-btn"
                    onclick={() => (expanded = !expanded)}
                >
                    {#if expanded}
                        {text("c3_1254_contacts_c2_038", "收起部分行")} <ChevronUp size={13} strokeWidth={1.7} />
                    {:else}
                        {text("c3_1254_contacts_c2_039", "展开全文（")}{lineCount} {text("c3_1254_contacts_c2_040", "行）")} <ChevronDown size={13} strokeWidth={1.7} />
                    {/if}
                </button>
            </div>
        {/if}
    {:else}
        <button
            type="button"
            class="lvct-person-note-card__empty"
            disabled={loading || saving || legacyBusy}
            onclick={() => void enterEdit()}
        >
            <span>{text("c3_1254_contacts_c2_041", "暂无个人备注 · 点击记录职业履历、性格偏好或长期备忘…")}</span>
        </button>
    {/if}

    {#if reloadConfirm}
        <div class="lvct-person-fields__confirm" role="group" style="margin-top: 8px;">
            <p>{text("c3_1254_contacts_c2_042", "个人备注有未保存草稿。如何处理？")}</p>
            <button type="button" class="b3-button b3-button--outline" onclick={() => onReloadConfirm(true)}>{text("c3_1254_contacts_c2_043", "保留草稿读取最新")}</button>
            <button type="button" class="b3-button b3-button--cancel" onclick={() => onReloadConfirm(false)}>{text("c3_1254_contacts_c2_044", "放弃草稿读取最新")}</button>
            <button type="button" class="b3-button b3-button--text" onclick={onReloadCancel}>{text("dashCancel", "取消")}</button>
        </div>
    {/if}
    {#if latestVisible && dirty}
        <div class="lvct-detail__person-note-latest" style="margin-top: 8px;">
            <span class="ft__smaller ft__on-surface">{text("c3_1254_contacts_c2_045", "文档最新已存内容：")}</span>
            <pre style="white-space:pre-wrap;margin:4px 0">{note || "（空）"}</pre>
        </div>
    {/if}
    {#if error}
        <div class="lvct-form__error" role="alert" style="margin-top: 8px;">
            {text("c3_personDetailPersonalNotes", "个人备注")}{errorKind === "load" ? "读取" : "保存"}{text("c3_1254_contacts_c2_046", "失败：")}{error}
        </div>
        {#if canInspectLegacy && errorKind === "load" && !legacyDetached && onInspectLegacy}
            <button type="button" class="b3-button b3-button--outline" style="margin-top: 6px;" onclick={onInspectLegacy}>{text("c3_1254_contacts_c2_047", "核对旧备注")}</button>
        {/if}
    {/if}
    {#if legacySnapshot}
        <div class="lvct-person-fields__confirm" role="group" style="margin-top: 8px;">
            <pre style="white-space:pre-wrap;margin:4px 0">{legacySnapshot.content}</pre>
            {#if onDetachLegacy}
                <button type="button" class="b3-button b3-button--outline" disabled={legacyBusy} onclick={onDetachLegacy}>{text("c3_1254_contacts_c2_048", "保留原文并解除旧备注关联")}</button>
            {/if}
        </div>
    {/if}
    {#if legacyError}<p class="lvct-form__error" role="alert" style="margin-top: 6px;">{legacyError}</p>{/if}
    {#if legacyDetached}<p class="ft__smaller" role="status" style="margin-top: 6px;">{text("c3_1254_contacts_c2_049", "已解除旧备注关联，全部原文仍在人物文档中。")}</p>{/if}
</section>
