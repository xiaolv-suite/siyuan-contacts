<script module lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    export interface QuickRecordFollowUpDraft {
        title: string;
        dueDate: string;
    }

    export interface QuickRecordPayload {
        person: import("../../domain/person").ContactSummary;
        type: import("../../domain/interactions").InteractionType;
        direction?: import("../../domain/interactions").InteractionDirection;
        date: string;
        note: string;
        syncToDailyNote: boolean;
        saveAsFact: boolean;
        factCategory: import("../../domain/doc-section").FactCategory;
        isTaboo: boolean;
        /** Wave D1：可选在同一次保存里顺带创建下次跟进（传 null 表示本次不创建） */
        followUp?: QuickRecordFollowUpDraft | null;
    }

    export interface QuickRecordSaveResult {
        ok: boolean;
        interactionRecorded?: boolean;
        factRecorded?: boolean;
        factPendingRetry?: boolean;
        followUpRecorded?: boolean;
        followUpPendingRetry?: boolean;
        errorMessage?: string;
        closeAfter?: boolean;
        /** 可选撤销卡片：由 Composer 统一以紧凑卡片呈现，父级提供真实回滚动作 */
        undo?: { message: string; run: () => Promise<void> };
    }

    export interface QuickRecordSaveContext {
        closeAfter: boolean;
        interactionRecorded: boolean;
        factRecorded: boolean;
        followUpRecorded: boolean;
    }
</script>

<script lang="ts">
    /**
     * 统一速记核心（Wave B B2）：QuickRecordDialog / MobileQuickRecordModal / Dashboard 右栏 /
     * PersonDetail 概览与互动页共用同一套表单、模板防覆写、空备注禁存要点与互动/要点分态。
     * 持久化由父级经 onSave 注入，保持各入口既有写入通道与撤销能力不变。
     */
    import type { ContactSummary } from "../../domain/person";
    import {
        INTERACTION_TYPES,
        INTERACTION_TYPE_LABELS,
        INTERACTION_DIRECTION_LABELS,
        supportsInteractionDirection,
        toLocalDateKey,
        type InteractionDirection,
        type InteractionType,
    } from "../../domain/interactions";
    import type { FactCategory } from "../../domain/doc-section";
    import { translateText } from "../../domain/translation";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { confirmDialog } from "../../libs/confirm-dialog";
    import { lvLaunchpad, lvNotify } from "../../libs/lv-notice-kit";
    import { onMount } from "svelte";
    import PersonPicker from "./PersonPicker.svelte";
    import { checkCloseGuardItem, useCloseGuard } from "../close-guard";
    import { Briefcase, Calendar, Heart, Lightbulb, Mail, MessageCircle, Phone, Pin, Sparkles, Users, Utensils, FileText, Gift } from "@lucide/svelte";

    let {
        i18n,
        mode = "full",
        person = null,
        people = [],
        defaultPersonId = "",
        defaultType = "meeting",
        defaultNote = "",
        defaultDate = "",
        showPersonPicker = false,
        showDiarySync = false,
        showFactOption = false,
        showTemplates = true,
        showCancel = true,
        submitLabel = "",
        cancelLabel = "",
        clearOnSuccess = false,
        multiline = true,
        rootClass = "",
        inputWrapClass = "",
        inputClass = "",
        submitClass = "",
        note = $bindable(defaultNote || ""),
        type = $bindable(defaultType || "meeting"),
        direction = $bindable<InteractionDirection | undefined>(undefined),
        date = $bindable(defaultDate || toLocalDateKey(new Date())),
        syncToDailyNote = $bindable(true),
        saveAsFact = $bindable(false),
        factCategory = $bindable<FactCategory>("quote"),
        isTaboo = $bindable(false),
        onPersonChange,
        onNoteInput,
        onSave,
        onSaved,
        onClose,
        hostCloseChannel,
    }: {
        i18n?: Readonly<Record<string, string>>;
        mode?: "full" | "compact";
        person?: ContactSummary | null;
        people?: readonly ContactSummary[];
        defaultPersonId?: string;
        defaultType?: InteractionType;
        defaultNote?: string;
        defaultDate?: string;
        showPersonPicker?: boolean;
        showDiarySync?: boolean;
        showFactOption?: boolean;
        showTemplates?: boolean;
        showCancel?: boolean;
        submitLabel?: string;
        cancelLabel?: string;
        clearOnSuccess?: boolean;
        multiline?: boolean;
        rootClass?: string;
        inputWrapClass?: string;
        inputClass?: string;
        submitClass?: string;
        note?: string;
        type?: InteractionType;
        direction?: InteractionDirection | undefined;
        date?: string;
        syncToDailyNote?: boolean;
        saveAsFact?: boolean;
        factCategory?: FactCategory;
        isTaboo?: boolean;
        onPersonChange?: (person: ContactSummary) => void;
        onNoteInput?: () => void;
        onSave: (payload: QuickRecordPayload, context: QuickRecordSaveContext) => Promise<QuickRecordSaveResult | boolean | void> | QuickRecordSaveResult | boolean | void;
        onSaved?: () => void | Promise<void>;
        onClose?: () => void;
        hostCloseChannel?: { request?: (close: () => void) => void };
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    // svelte-ignore state_referenced_locally
    let selectedPerson = $state<ContactSummary | null>(person ?? null);
    let busy = $state(false);
    let interactionRecorded = $state(false);
    let factRecorded = $state(false);
    let factPendingRetry = $state(false);
    let followUpRecorded = $state(false);
    let followUpPendingRetry = $state(false);
    let followUpOpen = $state(false);
    let followUpEnabled = $state(false);
    let followUpPreset = $state<"3" | "7" | "custom">("3");
    let followUpTitle = $state("");
    let followUpDate = $state("");
    let errorMessage = $state("");
    let inputEl: HTMLInputElement | HTMLTextAreaElement | undefined = $state();

    let todayStr = $state(toLocalDateKey(new Date()));
    let yesterdayStr = $state(toLocalDateKey(new Date(Date.now() - 86400000)));
    let dayBeforeYesterdayStr = $state(toLocalDateKey(new Date(Date.now() - 86400000 * 2)));

    /** 跨午夜防过期：每次聚焦/保存前刷新“今天/昨天/前天”基准，避免把历史日期当成今天或未来。 */
    function refreshToday(): void {
        const now = new Date();
        todayStr = toLocalDateKey(now);
        yesterdayStr = toLocalDateKey(new Date(now.getTime() - 86400000));
        dayBeforeYesterdayStr = toLocalDateKey(new Date(now.getTime() - 86400000 * 2));
    }

    function addDaysKey(days: number): string {
        const next = new Date();
        next.setDate(next.getDate() + days);
        return toLocalDateKey(next);
    }

    function selectFollowUpPreset(preset: "3" | "7" | "custom"): void {
        followUpPreset = preset;
        followUpEnabled = true;
        if (preset === "3") followUpDate = addDaysKey(3);
        else if (preset === "7") followUpDate = addDaysKey(7);
        else if (!followUpDate) followUpDate = addDaysKey(3);
    }

    function clearFollowUp(): void {
        followUpEnabled = false;
        followUpTitle = "";
        followUpDate = "";
        followUpPreset = "3";
    }

    const pickerItems = $derived((people ?? []).map((entry) => ({
        id: entry.itemId,
        label: entry.name,
        hint: [entry.group, entry.phone || entry.email, ...entry.tags].filter(Boolean).join(" · ") || undefined,
        docId: entry.docId,
        itemId: entry.itemId,
        person: entry,
    })));
    const canSwitchPerson = $derived(Boolean(showPersonPicker && people && people.length > 0));

    $effect(() => {
        // Svelte 5.63 的响应式代理与原始对象身份可能不同（state_proxy_equality_mismatch）：
        // 不能用 person !== selectedPerson 比较对象身份，否则每次 effect 都重新赋值自身形成循环；
        // 用稳定业务键 docId 判断父级是否切换到另一位联系人。
        if (person && person.docId !== selectedPerson?.docId) selectedPerson = person;
    });

    function prefersTouchNoAutoFocus(): boolean {
        try {
            if (typeof lvLaunchpad?.isMobileFrontend === "function" && lvLaunchpad.isMobileFrontend()) return true;
        } catch {}
        if (typeof window === "undefined") return false;
        return window.innerWidth <= 680 || window.matchMedia?.("(pointer: coarse)")?.matches === true;
    }

    onMount(() => {
        if (!selectedPerson && people && people.length > 0) {
            const preferred = defaultPersonId ? people.find((entry) => entry.itemId === defaultPersonId || entry.docId === defaultPersonId) : null;
            selectedPerson = preferred ?? (people.length === 1 ? people[0] : null);
        }
        if (mode === "full" && !prefersTouchNoAutoFocus()) inputEl?.focus();
    });

    function selectPerson(itemId: string) {
        const next = (people ?? []).find((entry) => entry.itemId === itemId);
        if (!next || busy || interactionRecorded) return;
        selectedPerson = next;
        errorMessage = "";
        onPersonChange?.(next);
    }

    function setType(next: InteractionType) {
        type = next;
        if (!supportsInteractionDirection(next)) direction = undefined;
    }

    /** 模板芯片仅在备注为空时直填；非空时询问后追加，绝不覆盖长备注 */
    async function applyTemplateChip(itype: InteractionType, chipNote: string) {
        lvLaunchpad.haptic(8);
        setType(itype);
        direction = undefined;
        const existing = note.trim();
        if (!existing) {
            note = chipNote;
        } else if (!existing.includes(chipNote)) {
            const append = await confirmDialog({
                title: text("quickRecordTemplateAppendTitle", "追加模板备注"),
                message: text("quickRecordTemplateAppendMsg", "当前备注非空，模板内容将追加到现有备注末尾，不覆盖已有内容。\n\n模板：{template}", { template: chipNote }),
                confirmLabel: text("quickRecordTemplateAppendBtn", "追加"),
                cancelLabel: text("quickRecordTemplateKeepBtn", "保留原备注"),
            });
            if (append && !busy && !interactionRecorded) {
                note = `${note.trimEnd()}\n${chipNote}`;
            }
        }
        if (!date) date = todayStr;
        inputEl?.focus();
    }

    const isDirty = () => !interactionRecorded && (
        note.trim().length > 0
        || type !== (defaultType || "meeting")
        || date !== (defaultDate || todayStr)
        || Boolean(direction)
        || saveAsFact
        || followUpEnabled
        || followUpTitle.trim().length > 0
    );

    const guardItem = {
        busy: () => busy,
        dirty: isDirty,
        changes: () => [
            ...(note.trim() ? [text("guardNoteDraft", "有未保存的互动备注")] : []),
            ...(saveAsFact ? [text("quickRecordSaveFact", "同时沉淀为要点")] : []),
            ...(followUpEnabled ? [text("wd1_guardFollowUpDraft", "有未保存的下次跟进草稿")] : []),
        ],
        save: async () => {
            const ok = await save(false);
            if (!ok) throw new Error("quick-record save failed");
        },
    };
    const guardedClose = useCloseGuard(guardItem);

    export function requestClose(): Promise<boolean> {
        return checkCloseGuardItem(guardItem);
    }

    export function focusInput(): void {
        inputEl?.focus();
    }

    export function scrollInputIntoView(): void {
        inputEl?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }

    $effect(() => {
        if (!hostCloseChannel) return;
        const request = (close: () => void) => { void guardedClose(close); };
        hostCloseChannel.request = request;
        return () => {
            if (hostCloseChannel.request === request) hostCloseChannel.request = undefined;
        };
    });

    export async function save(closeAfter = true): Promise<boolean> {
        if (busy) return false;
        refreshToday();
        if (!selectedPerson) {
            errorMessage = text("quickRecordPickRequired", "请先选择一位联系人");
            return false;
        }
        /* 空备注禁存要点：在写互动前显式拒绝，避免互动落盘后要点静默跳过 */
        if (saveAsFact && !factRecorded && !note.trim()) {
            errorMessage = text("quickRecordEmptyNoteCannotFact", "备注为空，不能保存为人物要点；请填写备注，或取消勾选「同时沉淀为事实」。");
            return false;
        }
        if (followUpEnabled && !followUpRecorded && !followUpDate) {
            errorMessage = text("wd1_followUpDateRequired", "请选择下次跟进日期，或取消「下次跟进」。");
            return false;
        }
        busy = true;
        errorMessage = "";
        const wasRecorded = interactionRecorded;
        try {
            const followUp = followUpEnabled && followUpDate
                ? {
                    title: followUpTitle.trim() || note.trim().slice(0, 30) || text("wd1_followUpDefaultTitle", "下次跟进"),
                    dueDate: followUpDate,
                }
                : null;
            const payload: QuickRecordPayload = {
                person: selectedPerson,
                type,
                direction: supportsInteractionDirection(type) ? direction : undefined,
                date: date || todayStr,
                note: note.trim(),
                syncToDailyNote,
                saveAsFact,
                factCategory,
                isTaboo,
                ...(followUp ? { followUp } : {}),
            };
            const raw = await onSave(payload, { closeAfter, interactionRecorded, factRecorded, followUpRecorded });
            const result: QuickRecordSaveResult = typeof raw === "boolean"
                ? { ok: raw }
                : (raw && typeof raw === "object" ? raw : { ok: true });
            if (result.interactionRecorded !== undefined) interactionRecorded = result.interactionRecorded;
            if (result.factRecorded !== undefined) factRecorded = result.factRecorded;
            if (result.factPendingRetry !== undefined) factPendingRetry = result.factPendingRetry;
            if (result.followUpRecorded !== undefined) followUpRecorded = result.followUpRecorded;
            if (result.followUpPendingRetry !== undefined) followUpPendingRetry = result.followUpPendingRetry;
            if (result.undo) {
                lvNotify.card({
                    source: "小驴人脉",
                    message: result.undo.message,
                    level: result.ok ? "success" : "warn",
                    duration: 5000,
                    actions: [{
                        label: text("wb2_undo", "撤销"),
                        primary: true,
                        onClick: async () => { await result.undo!.run(); },
                    }],
                });
            }
            if (!result.ok) {
                errorMessage = result.errorMessage || errorMessage || text("wb2_quickRecordSaveFailed", "保存失败，请重试");
                if (!wasRecorded && interactionRecorded) await onSaved?.();
                return false;
            }
            if (result.errorMessage) errorMessage = result.errorMessage;
            factPendingRetry = result.factPendingRetry ?? false;
            followUpPendingRetry = result.followUpPendingRetry ?? false;
            if (clearOnSuccess) {
                note = "";
                if (!followUpPendingRetry) {
                    followUpOpen = false;
                    followUpEnabled = false;
                    followUpTitle = "";
                    followUpDate = "";
                    followUpPreset = "3";
                }
            }
            if (result.ok || (!wasRecorded && interactionRecorded)) await onSaved?.();
            if (closeAfter && result.closeAfter !== false) onClose?.();
            return true;
        } catch (err) {
            errorMessage = requestErrorMessage(err);
            return false;
        } finally {
            busy = false;
        }
    }

    function handleKeydown(event: KeyboardEvent) {
        if (event.defaultPrevented || isImeComposing(event)) return;
        if (event.key === "Escape") {
            if (mode === "full" && onClose) {
                event.preventDefault();
                event.stopPropagation();
                void guardedClose(onClose);
            }
            return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
            event.preventDefault();
            void save();
            return;
        }
        if (mode === "compact" && !multiline && event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void save();
        }
    }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="lvct-quick-composer lvct-quick-composer--{mode} {rootClass}" role="group" onkeydown={handleKeydown}>
    {#if interactionRecorded}
        <div class="ft__smaller lvct-text-success" role="status">
            {text("quickRecordInteractionSaved", "互动已保存")}
            {#if factPendingRetry}
                <span class="lvct-text-danger">· {text("quickRecordFactPending", "要点待重试保存")}</span>
            {/if}
            {#if followUpPendingRetry}
                <span class="lvct-text-danger">· {text("wd1_followUpPending", "下次跟进待重试创建")}</span>
            {/if}
        </div>
    {/if}
    {#if errorMessage}
        <div class="lvct-form__error" role="alert">{errorMessage}</div>
    {/if}

    {#if canSwitchPerson}
        <div class="lvct-form__item" style="margin: 0;">
            <span class="ft__smaller ft__on-surface" style="margin-bottom: 4px; display: block;">{text("dialogPerson", "")}</span>
            <PersonPicker
                items={pickerItems}
                value={selectedPerson?.itemId ?? ""}
                placeholder={text("quickRecordPickPlaceholder", "")}
                emptyText={text("quickRecordPickEmpty", "")}
                searchText={text("quickRecordPickSearch", "")}
                ariaLabel={selectedPerson
                    ? `${text("quickRecordPickAria", "")}：${selectedPerson.name}`
                    : `${text("quickRecordPickAria", "")}：${text("quickRecordPickPlaceholder", "")}`}
                disabled={busy || interactionRecorded}
                i18n={i18n}
                onSelect={selectPerson}
            />
        </div>
    {/if}

    {#if mode === "full"}
        <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
            <label class="lvct-form__item" style="margin: 0;">
                <span class="ft__smaller ft__on-surface" style="margin-bottom: 4px; display: block;">{text("dialogDate", "")}</span>
                <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
                    <input class="b3-text-field" type="date" max={todayStr} style="width: 135px; border-radius: var(--lv-r-pill, 9999px);" bind:value={date} disabled={busy} onfocus={refreshToday} />
                    <div style="display: flex; gap: 3px; align-items: center;">
                        <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px);" class:b3-chip--primary={date === todayStr} disabled={busy} onclick={() => { refreshToday(); date = todayStr; }}>{text("quickRecordToday", "")}</button>
                        <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px);" class:b3-chip--primary={date === yesterdayStr} disabled={busy} onclick={() => { refreshToday(); date = yesterdayStr; }}>{text("quickRecordYesterday", "")}</button>
                        <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px);" class:b3-chip--primary={date === dayBeforeYesterdayStr} disabled={busy} onclick={() => { refreshToday(); date = dayBeforeYesterdayStr; }}>{text("quickRecordDayBefore", "")}</button>
                    </div>
                </div>
            </label>
            <div class="lvct-form__item fn__flex-1" style="margin: 0;">
                <span class="ft__smaller ft__on-surface" style="margin-bottom: 4px; display: block;">{text("dialogType", "")}</span>
                <div style="display: flex; gap: 4px; flex-wrap: wrap;">
                    {#each INTERACTION_TYPES as itype (itype)}
                        <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px); gap: 4px;" class:b3-chip--primary={type === itype} disabled={busy} onclick={() => setType(itype)}>
                            {#if itype === "meeting"}<Users size={11} strokeWidth={1.6} />{:else if itype === "call"}<Phone size={11} strokeWidth={1.6} />{:else if itype === "message"}<MessageCircle size={11} strokeWidth={1.6} />{:else if itype === "email"}<Mail size={11} strokeWidth={1.6} />{:else if itype === "meal"}<Utensils size={11} strokeWidth={1.6} />{:else if itype === "gift"}<Gift size={11} strokeWidth={1.6} />{:else}<FileText size={11} strokeWidth={1.6} />{/if}
                            <span>{INTERACTION_TYPE_LABELS[itype].label}</span>
                        </button>
                    {/each}
                </div>
            </div>
        </div>
    {:else}
        <div class="lvct-quick-composer__compact-controls">
            <div class="lvct-quick-composer__chips" role="group" aria-label={text("dialogType", "")}>
                {#each INTERACTION_TYPES as itype (itype)}
                    <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={type === itype} disabled={busy} onclick={() => setType(itype)}>
                        {INTERACTION_TYPE_LABELS[itype].label}
                    </button>
                {/each}
            </div>
            <div class="lvct-quick-composer__date-row">
                <span class="ft__smaller ft__on-surface">{text("detailRecordDateLabel", "")}</span>
                <input class="b3-text-field b3-text-field--small" type="date" max={todayStr} aria-label={text("detailInteractionDateAria", "")} bind:value={date} disabled={busy} onfocus={refreshToday} />
                <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={date === todayStr} disabled={busy} onclick={() => { refreshToday(); date = todayStr; }}>{text("quickRecordToday", "")}</button>
                <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={date === yesterdayStr} disabled={busy} onclick={() => { refreshToday(); date = yesterdayStr; }}>{text("quickRecordYesterday", "")}</button>
                <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={date === dayBeforeYesterdayStr} disabled={busy} onclick={() => { refreshToday(); date = dayBeforeYesterdayStr; }}>{text("quickRecordDayBefore", "")}</button>
            </div>
        </div>
    {/if}

    {#if supportsInteractionDirection(type)}
        {@const directionMeta = INTERACTION_DIRECTION_LABELS[type]}
        {#if directionMeta}
            <div class="lvct-form__item lvct-quick-composer__direction-row" role="group" aria-label={text("detailDirectionAria", "")} style="margin: 0; display: flex; flex-direction: row; gap: 6px; align-items: center; flex-wrap: wrap;">
                <span class="ft__smaller ft__on-surface">{text("dialogDirection", "")}</span>
                <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px);" class:b3-chip--primary={direction === "outbound"} disabled={busy} onclick={() => (direction = direction === "outbound" ? undefined : "outbound")}>{directionMeta.outbound}</button>
                <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px);" class:b3-chip--primary={direction === "inbound"} disabled={busy} onclick={() => (direction = direction === "inbound" ? undefined : "inbound")}>{directionMeta.inbound}</button>
            </div>
        {/if}
    {/if}

    <div class="lvct-form__item" style="margin: 0;">
        {#if showTemplates}
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; gap: 6px; flex-wrap: wrap;">
                <span class="ft__smaller ft__on-surface">{text("dialogNote", "")}</span>
                <div class="lvct-quick-template-chips" role="group" aria-label={text("quickRecordTemplatesAria", "")} style="display: flex; gap: 4px; flex-wrap: wrap;">
                    <button type="button" class="b3-chip font-size-11" disabled={busy} onclick={() => void applyTemplateChip("call", text("quickRecordTemplateCallNote", ""))}><Phone size={11} strokeWidth={1.6} /> {text("quickRecordTemplateCall", "")}</button>
                    <button type="button" class="b3-chip font-size-11" disabled={busy} onclick={() => void applyTemplateChip("message", text("quickRecordTemplateWechat", ""))}><MessageCircle size={11} strokeWidth={1.6} /> {text("quickRecordTemplateWechat", "")}</button>
                    <button type="button" class="b3-chip font-size-11" disabled={busy} onclick={() => void applyTemplateChip("meeting", text("quickRecordTemplateMeeting", ""))}><Users size={11} strokeWidth={1.6} /> {text("quickRecordTemplateMeeting", "")}</button>
                </div>
            </div>
        {/if}
        {#if multiline}
            <textarea
                bind:this={inputEl}
                class="b3-text-field fn__block {inputClass}"
                style="border-radius: var(--lvct-r-card, 12px);"
                rows={mode === "full" ? 4 : 3}
                placeholder={text("dialogNotePlaceholder", "")}
                aria-label={text("dialogNote", "")}
                bind:value={note}
                oninput={() => onNoteInput?.()}
                onfocus={refreshToday}
                disabled={busy}
            ></textarea>
        {:else}
            <div class="lvct-quick-composer__input-row {inputWrapClass}">
                <input
                    bind:this={inputEl}
                    type="text"
                    class="b3-text-field fn__flex-1 {inputClass}"
                    placeholder={text("detailRecordPlaceholder", "")}
                    aria-label={text("detailRecordLabel", "")}
                    bind:value={note}
                    oninput={() => onNoteInput?.()}
                    onfocus={refreshToday}
                    disabled={busy}
                />
                <button type="button" class="b3-button b3-button--primary {submitClass}" disabled={busy || !selectedPerson} onclick={() => void save()}>
                    {busy ? text("commonSaving", "") : interactionRecorded && saveAsFact && !factRecorded ? text("quickRecordRetryFact", "重试保存要点") : interactionRecorded && followUpPendingRetry ? text("wd1_retryFollowUp", "重试创建跟进") : (submitLabel || text("commonSave", ""))}
                </button>
            </div>
        {/if}
        {#if mode === "full"}
            <span class="ft__smaller ft__on-surface lvct-desktop-kbd-hint" style="margin-top: 4px; display: block; opacity: 0.7;">{text("quickRecordHint", "")}</span>
        {/if}
    </div>

    {#if showDiarySync}
        <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 12px; color: var(--lvct-text-2); margin-top: -4px;">
            <input type="checkbox" bind:checked={syncToDailyNote} disabled={busy} />
            <span>{text("quickRecordSyncDiary", "")}</span>
        </label>
    {/if}

    {#if showFactOption}
        <div style="display: flex; flex-direction: column; gap: 6px; margin-top: -6px;">
            <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 12px; color: var(--lvct-text-2);">
                <input type="checkbox" bind:checked={saveAsFact} disabled={busy} />
                <span style="display: inline-flex; align-items: center; gap: 4px;"><Sparkles size={12} strokeWidth={1.6} /> {text("quickRecordSaveFact", "")}</span>
            </label>
            {#if saveAsFact}
                <div style="display: flex; gap: 4px; padding-left: 20px; flex-wrap: wrap;">
                    <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={factCategory === "quote"} disabled={busy} onclick={() => (factCategory = "quote")}><Lightbulb size={11} strokeWidth={1.6} /> {text("quickRecordFactQuote", "")}</button>
                    <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={factCategory === "preference"} disabled={busy} onclick={() => (factCategory = "preference")}><Heart size={11} strokeWidth={1.6} /> {text("quickRecordFactPreference", "")}</button>
                    <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={factCategory === "background"} disabled={busy} onclick={() => (factCategory = "background")}><Briefcase size={11} strokeWidth={1.6} /> {text("quickRecordFactBackground", "")}</button>
                    <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={factCategory === "fact"} disabled={busy} onclick={() => (factCategory = "fact")}><Pin size={11} strokeWidth={1.6} /> {text("quickRecordFactFact", "")}</button>
                    {#if factCategory === "preference"}
                        <label style="display: inline-flex; align-items: center; gap: 4px; font-size: 12px;">
                            <input type="checkbox" bind:checked={isTaboo} disabled={busy} />
                            <span>{text("wb2_quickRecordTaboo", "标为忌口红线")}</span>
                        </label>
                    {/if}
                </div>
            {/if}
        </div>
    {/if}

    <div class="lvct-quick-composer__followup">
        <button
            type="button"
            class="b3-chip font-size-11 lvct-quick-composer__followup-toggle"
            class:is-set={followUpEnabled && followUpDate}
            disabled={busy}
            aria-expanded={followUpOpen}
            onclick={() => { refreshToday(); followUpOpen = !followUpOpen; }}
        >
            <Calendar size={11} strokeWidth={1.6} />
            {#if followUpEnabled && followUpDate}
                {text("wd1_followUpChipSet", "下次跟进 {date}", { date: followUpDate })}
            {:else}
                {text("wd1_followUpChip", "下次跟进")}
            {/if}
        </button>
        {#if followUpOpen}
            <div class="lvct-quick-composer__followup-panel" role="group" aria-label={text("wd1_followUpPanelAria", "下次跟进设置")}>
                <div class="lvct-quick-composer__followup-presets">
                    <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={followUpEnabled && followUpPreset === "3"} disabled={busy} onclick={() => selectFollowUpPreset("3")}>{text("wd1_followUp3Days", "3 天后")}</button>
                    <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={followUpEnabled && followUpPreset === "7"} disabled={busy} onclick={() => selectFollowUpPreset("7")}>{text("wd1_followUp7Days", "7 天后")}</button>
                    <button type="button" class="b3-chip font-size-11" class:b3-chip--primary={followUpEnabled && followUpPreset === "custom"} disabled={busy} onclick={() => selectFollowUpPreset("custom")}>{text("wd1_followUpCustom", "自定义日期")}</button>
                    {#if followUpEnabled}
                        <button type="button" class="b3-chip font-size-11" disabled={busy} onclick={clearFollowUp}>{text("wd1_followUpClear", "不添加")}</button>
                    {/if}
                </div>
                {#if followUpEnabled}
                    <div class="lvct-quick-composer__followup-fields">
                        <input class="b3-text-field b3-text-field--small" type="date" min={todayStr} aria-label={text("wd1_followUpDateAria", "下次跟进日期")} bind:value={followUpDate} disabled={busy} onfocus={refreshToday} />
                        <input class="b3-text-field b3-text-field--small fn__flex-1" type="text" maxlength="60" placeholder={text("wd1_followUpTitlePlaceholder", "跟进标题（可选，默认取本次备注）")} aria-label={text("wd1_followUpTitleAria", "下次跟进标题")} bind:value={followUpTitle} disabled={busy} onfocus={refreshToday} />
                    </div>
                {/if}
            </div>
        {/if}
    </div>

    {#if mode === "full"}
        <div class="fn__flex dialog-actions" style="justify-content: flex-end; gap: 8px; margin-top: 4px;">
            {#if showCancel}
                <button type="button" class="b3-button b3-button--cancel" style="border-radius: var(--lv-r-pill, 9999px);" disabled={busy} onclick={() => void guardedClose(onClose ?? (() => {}))}>
                    {cancelLabel || text("commonCancel", "")}
                </button>
            {/if}
            <button type="button" class="b3-button b3-button--primary" style="border-radius: var(--lv-r-pill, 9999px);" disabled={busy} onclick={() => void save()}>
                {busy ? text("commonSaving", "") : interactionRecorded && saveAsFact && !factRecorded ? text("quickRecordRetryFact", "重试保存要点") : interactionRecorded && followUpPendingRetry ? text("wd1_retryFollowUp", "重试创建跟进") : (submitLabel || text("commonSave", ""))}
            </button>
        </div>
    {/if}
</div>

<style>
    .lvct-quick-composer {
        display: flex;
        flex-direction: column;
        gap: 12px;
        min-width: 0;
    }
    .lvct-quick-composer--compact {
        gap: 8px;
    }
    .lvct-quick-composer .b3-chip {
        position: relative;
        border-radius: var(--lv-r-pill, 9999px);
        min-height: 32px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 4px 10px;
        font-size: 12px;
        cursor: pointer;
        touch-action: manipulation;
    }
    .lvct-quick-composer .b3-button {
        border-radius: var(--lv-r-pill, 9999px);
        min-height: 44px;
    }
    .lvct-quick-composer input[type="date"] {
        border-radius: var(--lv-r-pill, 9999px);
    }
    .lvct-quick-composer__compact-controls {
        display: flex;
        flex-direction: column;
        gap: 6px;
    }
    .lvct-quick-composer__chips,
    .lvct-quick-composer__date-row {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        align-items: center;
    }
    .lvct-quick-composer__input-row {
        display: flex;
        gap: 8px;
        align-items: center;
    }
    .lvct-quick-composer__input-row .b3-text-field {
        min-width: 0;
    }
    .lvct-quick-composer__followup {
        display: flex;
        flex-direction: column;
        gap: 6px;
    }
    .lvct-quick-composer__followup-toggle {
        align-self: flex-start;
        gap: 4px;
        background: var(--lvct-bg-surface, var(--lvct-bg-surface));
        border-color: var(--lvct-border-subtle, var(--lvct-border-subtle));
        color: var(--lvct-text-2, var(--lvct-text-2));
        box-shadow: none;
        font-weight: 500;

        &.is-set {
            background: var(--lvct-accent-soft, color-mix(in srgb, var(--lvct-accent, #5459c9) 10%, transparent));
            border-color: transparent;
            color: var(--lvct-accent-text, var(--lvct-accent-text));
            font-weight: 550;
        }

        &:hover:not(:disabled) {
            background: var(--lvct-bg-hover, var(--lvct-border-subtle));
            border-color: color-mix(in srgb, var(--lvct-accent, #5459c9) 24%, var(--lvct-border-subtle, transparent));
            color: var(--lvct-text-1, var(--lvct-text-1));
        }
    }
    .lvct-quick-composer__followup-panel {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px 10px;
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 12px);
        background: var(--lvct-bg-app, rgba(0, 0, 0, 0.02));
    }
    .lvct-quick-composer__followup-presets,
    .lvct-quick-composer__followup-fields {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        align-items: center;
    }
    .lvct-quick-composer__followup-fields input[type="date"] {
        min-width: 135px;
    }
    @media (max-width: 640px) {
        .lvct-quick-composer .b3-button {
            min-height: 44px;
        }
        .lvct-quick-composer .b3-chip {
            min-height: 32px;
        }
        .lvct-quick-composer .b3-chip::after {
            content: "";
            position: absolute;
            top: 50%;
            left: 0;
            right: 0;
            height: 44px;
            transform: translateY(-50%);
            border-radius: inherit;
        }
    }
</style>
