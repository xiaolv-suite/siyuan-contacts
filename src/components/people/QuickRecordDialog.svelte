<script lang="ts">
    /**
     * 文档档案条快捷记互动弹窗：无需跳转人脉主界面，在人物文档直接记录交往事实。
     */
    import type { Plugin } from "siyuan";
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
    import { recordInteractionWithResult, deleteInteraction } from "../../data/interactions";
    import { syncInteractionDocSection, appendPersonFact, updatePersonFacts } from "../../services/doc-section";
    import type { FactCategory } from "../../domain/doc-section";
    import { appendInteractionToDailyNote, DailyNoteAppendError, DailyNoteCreateUnknownError, removeDailyNoteInteractionByEventId } from "../../services/diary";
    import { isEncryptedNotebookError } from "../../services/encrypted-notebook";
    import { revokeCheckinEventForInteraction } from "../../bridge/checkin";
    import { translateText } from "../../domain/translation";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { confirmDialog } from "../../libs/confirm-dialog";
    import { emitDataChanged } from "../../libs/data-events";
    import { syncCheckinEventWithReconcile } from "../../services/checkin-reconcile";
    import { lvNotify, lvActivity, lvLaunchpad } from "../../libs/lv-notice-kit";
    import type { ContactsSettings } from "../../domain/model";
    import { resolveInteractionWritePlan } from "../../domain/interaction-write-target";
    import { onMount } from "svelte";
    import PersonPicker from "./PersonPicker.svelte";
    import { useCloseGuard } from "../close-guard";
    import { Briefcase, Heart, Lightbulb, Mail, MessageCircle, Phone, Pin, Sparkles, Users, Utensils, FileText, Gift } from "@lucide/svelte";

    let {
        plugin,
        person,
        people,
        i18n,
        defaultType = "meeting",
        defaultNote = "",
        onSaved,
        onClose,
        hostCloseChannel,
    }: {
        plugin: Plugin;
        person: ContactSummary;
        /** D4：从罗盘快捷栏直达时提供名册，弹层内可搜索切换联系人；默认预选今日待联络/最近联系人。 */
        people?: readonly ContactSummary[];
        i18n?: Readonly<Record<string, string>>;
        defaultType?: InteractionType;
        defaultNote?: string;
        onSaved?: () => void;
        onClose: () => void;
        hostCloseChannel?: { request?: (close: () => void) => void };
    } = $props();

    // svelte-ignore state_referenced_locally
    let selectedPerson = $state<ContactSummary>(person);
    const personPickerItems = $derived((people ?? []).map((entry) => ({
        id: entry.itemId,
        label: entry.name,
        hint: [entry.group, entry.phone || entry.email, ...entry.tags].filter(Boolean).join(" · ") || undefined,
        docId: entry.docId,
        itemId: entry.itemId,
        person: entry,
    })));
    function selectPerson(itemId: string) {
        const next = (people ?? []).find((entry) => entry.itemId === itemId);
        if (!next || busy || interactionRecorded) return;
        selectedPerson = next;
        errorMessage = "";
    }

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) => translateText(i18n, key, fallback, values));

    // svelte-ignore state_referenced_locally
    let type = $state<InteractionType>(defaultType || "meeting");
    let direction = $state<InteractionDirection | undefined>(undefined);
    function setType(next: InteractionType) {
        type = next;
        if (!supportsInteractionDirection(next)) direction = undefined;
    }
    let date = $state(toLocalDateKey(new Date()));
    const todayStr = toLocalDateKey(new Date());
    const yesterdayStr = toLocalDateKey(new Date(Date.now() - 86400000));
    const dayBeforeYesterdayStr = toLocalDateKey(new Date(Date.now() - 86400000 * 2));
    // svelte-ignore state_referenced_locally
    let note = $state(defaultNote || "");
    let syncToDailyNote = $state(true);
    let saveAsFact = $state(false);
    let factCategory = $state<FactCategory>("quote");
    let busy = $state(false);
    let interactionRecorded = $state(false);
    let factRecorded = $state(false);
    /** P0：与「互动已保存」分离的「要点待重试」态，失败后允许只重试要点段而不重复记互动 */
    let factPendingRetry = $state(false);
    let savedFactId = $state<string | null>(null);
    let errorMessage = $state("");
    let textareaEl: HTMLTextAreaElement | undefined = $state();

    onMount(() => {
        textareaEl?.focus();
    });

    const guardedClose = useCloseGuard({
        busy: () => busy,
        dirty: () => !interactionRecorded && (note.trim().length > 0 || type !== (defaultType || "meeting") || date !== todayStr || Boolean(direction) || saveAsFact),
        save: async () => {
            const ok = await handleSave(false);
            if (!ok) throw new Error("quick-record save failed");
        },
    });

    $effect(() => {
        if (!hostCloseChannel) return;
        const request = (close: () => void) => { void guardedClose(close); };
        hostCloseChannel.request = request;
        return () => {
            if (hostCloseChannel.request === request) hostCloseChannel.request = undefined;
        };
    });

    // 档案同步串行化：保存后的正向同步与撤销回滚若并发，较慢的旧快照可能覆盖新内容。
    let docSyncTail: Promise<void> = Promise.resolve();
    function queueInteractionDocSync(
        options: Parameters<typeof syncInteractionDocSection>[2] = {},
    ): Promise<void> {
        const run = docSyncTail.then(() => syncInteractionDocSection(plugin, selectedPerson.docId, options));
        docSyncTail = run.catch(() => {});
        return run;
    }

    /** Mobile Spec v1 专项 3：互动记录常用快捷模板 chips；仅在备注为空时直填，非空时询问后追加，绝不覆盖长备注 */
    async function applyQuickInteractionChip(itype: InteractionType, chipNote: string) {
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
        textareaEl?.focus();
    }

    type DiaryWriteOutcome =
        | { ok: true; result: { dailyDocId: string; blockId: string } | null }
        | { ok: false; error: unknown };

    async function persistFact(targetDate: string): Promise<unknown | null> {
        if (!saveAsFact || factRecorded || !note.trim() || !selectedPerson?.docId) return null;
        try {
            const saved = await appendPersonFact(plugin, selectedPerson.docId, {
                text: note.trim(),
                category: factCategory,
                date: targetDate,
            });
            savedFactId = saved.item.id;
            factRecorded = true;
            factPendingRetry = false;
            emitDataChanged({ topics: ["people"], docIds: [selectedPerson.docId] });
            await queueInteractionDocSync().catch((factErr: unknown) => {
                lvNotify.capsule({
                    source: "小驴人脉",
                    message: `事实已保存，但档案往来记录同步未完成：${requestErrorMessage(factErr)}`,
                    level: "warn",
                });
            });
            return null;
        } catch (error) {
            return error;
        }
    }

    async function handleSave(closeAfter = true): Promise<boolean> {
        if (busy) return false;
        busy = true;
        errorMessage = "";
        try {
            /* P0：空备注禁存要点——在写互动前显式拒绝，避免互动落盘后要点静默跳过 */
            if (saveAsFact && !factRecorded && !note.trim()) {
                errorMessage = text("quickRecordEmptyNoteCannotFact", "备注为空，不能保存为人物要点；请填写备注，或取消勾选「同时沉淀为事实」。");
                return false;
            }
            const targetDate = date || toLocalDateKey();
            const isToday = targetDate === toLocalDateKey();
            const occurredAt = isToday ? Date.now() : new Date(`${targetDate}T12:00:00`).getTime();
            const alreadyRecorded = interactionRecorded;
            let factWriteError: unknown | null = null;
            if (!alreadyRecorded) {
                const recordDirection = supportsInteractionDirection(type) ? direction : undefined;
                const res = await recordInteractionWithResult(plugin, {
                    personDocId: selectedPerson.docId,
                    note: note.trim() || undefined,
                    type,
                    ...(recordDirection ? { direction: recordDirection } : {}),
                    occurredAt,
                    source: "manual",
                });
                interactionRecorded = true;
                const eventId = res.event?.id || res.store.events[res.store.events.length - 1]?.id;

                const actionLabel = type === "call" ? "电话沟通"
                    : type === "message" ? "线上交流"
                    : type === "email" ? "邮件联络"
                    : type === "meal" ? (recordDirection === "inbound" ? "赴宴" : "请客")
                    : type === "gift" ? (recordDirection === "inbound" ? "收到礼物" : "送出礼物")
                    : "线下会面";
                lvActivity.record({
                    source: "人脉",
                    category: "contact",
                    title: `与 ${selectedPerson.name} ${actionLabel}`,
                    detail: note.trim() || undefined,
                    linkBlockId: selectedPerson.docId,
                });

                const pluginSettings = (plugin as Plugin & { settings?: ContactsSettings }).settings;
                const writePlan = resolveInteractionWritePlan(pluginSettings?.interactionWriteTarget ?? "diary", { source: "manual" });
                const wantDiary = writePlan.daily && syncToDailyNote && Boolean(pluginSettings?.notebookId);

                // 先绑定日记写入 promise 句柄；Undo 时先 await 它完成，再删日记块。
                const diaryWrite: Promise<{ dailyDocId: string; blockId: string } | null> | null = wantDiary
                    ? appendInteractionToDailyNote(pluginSettings!.notebookId!, {
                        eventId,
                        personDocId: selectedPerson.docId,
                        personName: selectedPerson.name,
                        localDate: targetDate,
                        type,
                        direction: recordDirection,
                        note: note.trim() || undefined,
                        occurredAt,
                    })
                    : null;
                let diaryLevel: "success" | "warn" | "error" = "success";
                let diaryMessage = `已记录与「${selectedPerson.name}」的互动`;
                const diaryOutcome: DiaryWriteOutcome | null = diaryWrite
                    ? await diaryWrite.then(
                        (result) => ({ ok: true as const, result }),
                        (error: unknown) => ({ ok: false as const, error }),
                    )
                    : null;
                if (diaryOutcome) {
                    if (!diaryOutcome.ok) {
                        const error = diaryOutcome.error;
                        if (error instanceof DailyNoteCreateUnknownError) {
                            diaryLevel = "warn";
                            diaryMessage = `已记录与「${selectedPerson.name}」的互动；日记创建结果未知，请先核查目标日记，勿重复记录`;
                        } else if (error instanceof DailyNoteAppendError) {
                            diaryLevel = "error";
                            diaryMessage = `已记录与「${selectedPerson.name}」的互动；${error.message}`;
                        } else if (isEncryptedNotebookError(error)) {
                            diaryLevel = "warn";
                            diaryMessage = `已记录与「${selectedPerson.name}」的互动；${error.message}`;
                        } else {
                            diaryLevel = "error";
                            diaryMessage = `已记录与「${selectedPerson.name}」的互动；日记写入失败：${error instanceof Error ? error.message : String(error)}`;
                        }
                    } else if (diaryOutcome.result) {
                        diaryMessage = `已记录与「${selectedPerson.name}」的互动，并写入日记`;
                    } else {
                        diaryLevel = "warn";
                        diaryMessage = `已记录与「${selectedPerson.name}」的互动，但未写入日记：未配置可用的日记本（请先在思源中选择非生态日记本）`;
                    }
                }

                // 打卡引用在发射 Undo 卡片前绑定，撤销时才能精确回滚同一条打卡事件。
                const checkinItemId = pluginSettings?.checkinItemId ?? "";
                const checkinExternalRef = eventId
                    ? `contacts:${selectedPerson.docId}:ev:${eventId}`
                    : `contacts:${selectedPerson.docId}:${targetDate}:${occurredAt}`;

                // 打卡写入句柄必须在撤销卡片发射前绑定：Undo 先 await 它完成，再按 externalRef 回滚，
                // 否则写入尚未落盘时撤销会查到 0 条（或写入在回滚之后落盘，留下“幽灵打卡”）。
                const checkinWrite: Promise<boolean> | null = checkinItemId
                    ? syncCheckinEventWithReconcile(plugin, {
                        itemId: checkinItemId,
                        value: 1,
                        externalRef: checkinExternalRef,
                        note: note.trim() ? `与联系人互动：${note.trim()}` : "与联系人互动跟进",
                        occurredAt,
                        personDocId: selectedPerson.docId,
                        ...(eventId ? { eventId } : {}),
                    }).catch((err: unknown) => {
                        console.warn("[LvContacts] 互动同步小驴打卡未完成:", err);
                        return false;
                    })
                    : null;

                // saveAsFact 必须在发射 Undo 卡片前完成，Undo 才能按 savedFactId 回滚事实段。
                factWriteError = await persistFact(targetDate);

                // 标准库 v1.6.0：capsule 不承载动作按钮，撤销确认改由紧凑卡片承载。
                let undoInFlight = false;
                let undoCommitted = false;
                lvNotify.card({
                    source: "小驴人脉",
                    title: diaryLevel === "success" ? undefined : "日记未写入",
                    message: diaryMessage,
                    level: diaryLevel,
                    duration: diaryLevel === "success" ? 5000 : 8000,
                    actions: eventId ? [
                        {
                            label: "撤销",
                            primary: true,
                            onClick: async () => {
                                // 并发点击只允许第一个进入；本地互动删除后其余点击直接忽略。
                                if (undoInFlight || undoCommitted) return;
                                undoInFlight = true;
                                try {
                                    try {
                                        await deleteInteraction(plugin, eventId, selectedPerson.docId);
                                    } catch (err) {
                                        lvNotify.card({
                                            source: "小驴人脉",
                                            title: "撤销失败",
                                            message: `未能撤销互动记录：${err instanceof Error ? err.message : String(err)}`,
                                            level: "error",
                                        });
                                        return;
                                    }
                                    undoCommitted = true;

                                    const partialIssues: string[] = [];
                                    try {
                                        await queueInteractionDocSync();
                                    } catch (err) {
                                        partialIssues.push(`档案往来记录未同步：${requestErrorMessage(err)}`);
                                    }

                                    if (diaryWrite) {
                                        let diaryResult: { dailyDocId: string; blockId: string } | null = null;
                                        let diaryError: unknown = null;
                                        try {
                                            diaryResult = await diaryWrite;
                                        } catch (err) {
                                            diaryError = err;
                                        }
                                        if (diaryResult) {
                                            try {
                                                const removed = await removeDailyNoteInteractionByEventId(eventId);
                                                if (!removed) partialIssues.push("日记中的互动行未找到，可能已被手动删除");
                                            } catch (err) {
                                                partialIssues.push(`日记互动行未删除：${requestErrorMessage(err)}`);
                                            }
                                        } else if (diaryError) {
                                            partialIssues.push(`日记原本未写入：${requestErrorMessage(diaryError)}`);
                                        }
                                    }

                                    if (savedFactId) {
                                        try {
                                            await updatePersonFacts(plugin, selectedPerson.docId, (existing) => existing.filter((f) => f.id !== savedFactId));
                                        } catch (factErr) {
                                            partialIssues.push(`事实回滚未完成：${requestErrorMessage(factErr)}`);
                                        }
                                    }

                                    if (checkinWrite) {
                                        // 先等打卡写入完成，再按同一个 externalRef 撤销，避免删早于写。
                                        let checkinWritten = false;
                                        try {
                                            checkinWritten = await checkinWrite;
                                        } catch (err) {
                                            partialIssues.push(`打卡写入结果未知：${requestErrorMessage(err)}`);
                                        }
                                        try {
                                            const revokeResult = await revokeCheckinEventForInteraction({
                                                itemId: checkinItemId || undefined,
                                                externalRef: checkinExternalRef,
                                                eventId,
                                                personDocId: selectedPerson.docId,
                                            });
                                            if (!revokeResult.revoked && (checkinWritten || revokeResult.via !== "skipped")) {
                                                partialIssues.push("打卡记录未确认回滚（打卡插件未返回删除成功）");
                                            }
                                        } catch (err) {
                                            partialIssues.push(`打卡记录未回滚：${requestErrorMessage(err)}`);
                                        }
                                    }

                                    emitDataChanged({ topics: ["people"], docIds: [selectedPerson.docId] });
                                    if (partialIssues.length > 0) {
                                        lvNotify.card({
                                            source: "小驴人脉",
                                            title: "已撤销，但部分联动未完成",
                                            message: partialIssues.join("；"),
                                            level: "warn",
                                            duration: 8000,
                                        });
                                    } else {
                                        lvNotify.capsule({
                                            source: "小驴人脉",
                                            message: `已撤销与「${selectedPerson.name}」的互动记录`,
                                            level: "info",
                                        });
                                    }
                                } finally {
                                    undoInFlight = false;
                                }
                            },
                        },
                    ] : undefined,
                });

                emitDataChanged({ topics: ["people"], docIds: [selectedPerson.docId] });
                if (writePlan.doc) {
                    void queueInteractionDocSync({
                        ensureEmbed: writePlan.doc === "sql",
                        mode: writePlan.doc,
                    }).catch((err: unknown) => {
                        lvNotify.capsule({
                            source: "小驴人脉",
                            message: `互动已保存，但人物文档档案同步未完成：${requestErrorMessage(err)}`,
                            level: "warn",
                        });
                    });
                }
            }

            if (alreadyRecorded) factWriteError = await persistFact(targetDate);
            if (factWriteError) {
                factPendingRetry = true;
                onSaved?.();
                errorMessage = `互动已记录，但写入人物事实段未完成（可再次点击保存重试事实段）：${requestErrorMessage(factWriteError)}`;
                return false;
            }
            factPendingRetry = false;
            onSaved?.();
            if (closeAfter) onClose();
            return true;
        } catch (err) {
            errorMessage = requestErrorMessage(err);
            return false;
        } finally {
            busy = false;
        }
    }

    function handleKeydown(event: KeyboardEvent) {
        if (busy || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
            event.preventDefault();
            void handleSave();
        } else if (event.key === "Escape") {
            event.preventDefault();
            void guardedClose(onClose);
        }
    }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="b3-dialog__content lvct-quick-record-dialog" style="padding: 16px; display: flex; flex-direction: column; gap: 14px;">
    {#if interactionRecorded}
        <div class="ft__smaller lvct-text-success" role="status">
            {text("quickRecordInteractionSaved", "互动已保存")}
            {#if factPendingRetry}
                <span class="lvct-text-danger">· {text("quickRecordFactPending", "要点待重试保存")}</span>
            {/if}
        </div>
    {/if}
    {#if errorMessage}
        <div class="b3-snackbar__content b3-snackbar--error" role="alert" style="margin: 0;">
            {errorMessage}
        </div>
    {/if}

    {#if people && people.length > 0}
        <div class="lvct-form__item" style="margin: 0;">
            <span class="ft__smaller ft__on-surface" style="margin-bottom: 4px; display: block;">{text("dialogPerson", "")}</span>
            <PersonPicker
                items={personPickerItems}
                value={selectedPerson.itemId}
                placeholder={text("quickRecordPickPlaceholder", "")}
                emptyText={text("quickRecordPickEmpty", "")}
                searchText={text("quickRecordPickSearch", "")}
                ariaLabel={text("quickRecordPickAria", "")}
                disabled={busy || interactionRecorded}
                i18n={i18n}
                onSelect={selectPerson}
            />
        </div>
    {/if}

    <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
        <label class="lvct-form__item" style="margin: 0;">
            <span class="ft__smaller ft__on-surface" style="margin-bottom: 4px; display: block;">{text("dialogDate", "")}</span>
            <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
                <input
                    class="b3-text-field"
                    type="date"
                    style="width: 135px; border-radius: var(--lv-r-pill, 9999px);"
                    bind:value={date}
                    disabled={busy}
                />
                <div style="display: flex; gap: 3px; align-items: center;">
                    <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px);" class:b3-chip--primary={date === todayStr} disabled={busy} onclick={() => (date = todayStr)}>{text("quickRecordToday", "")}</button>
                    <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px);" class:b3-chip--primary={date === yesterdayStr} disabled={busy} onclick={() => (date = yesterdayStr)}>{text("quickRecordYesterday", "")}</button>
                    <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px);" class:b3-chip--primary={date === dayBeforeYesterdayStr} disabled={busy} onclick={() => (date = dayBeforeYesterdayStr)}>{text("quickRecordDayBefore", "")}</button>
                </div>
            </div>
        </label>
        <div class="lvct-form__item fn__flex-1" style="margin: 0;">
            <span class="ft__smaller ft__on-surface" style="margin-bottom: 4px; display: block;">{text("dialogType", "")}</span>
            <div style="display: flex; gap: 4px; flex-wrap: wrap;">
                {#each INTERACTION_TYPES as itype}
                    <button
                        type="button"
                        class="b3-chip font-size-11"
                        style="border-radius: var(--lv-r-pill, 9999px); gap: 4px;"
                        class:b3-chip--primary={type === itype}
                        disabled={busy}
                        onclick={() => setType(itype)}
                    >
                        {#if itype === "meeting"}<Users size={11} strokeWidth={1.6} />{:else if itype === "call"}<Phone size={11} strokeWidth={1.6} />{:else if itype === "message"}<MessageCircle size={11} strokeWidth={1.6} />{:else if itype === "email"}<Mail size={11} strokeWidth={1.6} />{:else if itype === "meal"}<Utensils size={11} strokeWidth={1.6} />{:else if itype === "gift"}<Gift size={11} strokeWidth={1.6} />{:else}<FileText size={11} strokeWidth={1.6} />{/if}
                        <span>{INTERACTION_TYPE_LABELS[itype].label}</span>
                    </button>
                {/each}
            </div>
        </div>
    </div>

    {#if supportsInteractionDirection(type)}
        {@const directionMeta = INTERACTION_DIRECTION_LABELS[type]}
        {#if directionMeta}
            <div class="lvct-form__item" style="margin: 0; display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
                <span class="ft__smaller ft__on-surface">{text("dialogDirection", "")}</span>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    style="border-radius: var(--lv-r-pill, 9999px);"
                    class:b3-chip--primary={direction === "outbound"}
                    disabled={busy}
                    onclick={() => (direction = direction === "outbound" ? undefined : "outbound")}
                >{directionMeta.outbound}</button>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    style="border-radius: var(--lv-r-pill, 9999px);"
                    class:b3-chip--primary={direction === "inbound"}
                    disabled={busy}
                    onclick={() => (direction = direction === "inbound" ? undefined : "inbound")}
                >{directionMeta.inbound}</button>
            </div>
        {/if}
    {/if}

    <div class="lvct-form__item" style="margin: 0;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
            <span class="ft__smaller ft__on-surface">{text("dialogNote", "")}</span>
            <!-- Mobile Spec v1 专项 3：常用快捷模板 chips -->
            <div class="lvct-quick-template-chips" role="group" aria-label={text("quickRecordTemplatesAria", "")} style="display: flex; gap: 4px; flex-wrap: wrap;">
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    style="border-radius: var(--lv-r-pill, 9999px); cursor: pointer; touch-action: manipulation; padding: 1px 8px; gap: 4px;"
                    disabled={busy}
                    onclick={() => void applyQuickInteractionChip("call", text("quickRecordTemplateCallNote", ""))}
                ><Phone size={11} strokeWidth={1.6} /> {text("quickRecordTemplateCall", "")}</button>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    style="border-radius: var(--lv-r-pill, 9999px); cursor: pointer; touch-action: manipulation; padding: 1px 8px; gap: 4px;"
                    disabled={busy}
                    onclick={() => void applyQuickInteractionChip("message", text("quickRecordTemplateWechat", ""))}
                ><MessageCircle size={11} strokeWidth={1.6} /> {text("quickRecordTemplateWechat", "")}</button>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    style="border-radius: var(--lv-r-pill, 9999px); cursor: pointer; touch-action: manipulation; padding: 1px 8px; gap: 4px;"
                    disabled={busy}
                    onclick={() => void applyQuickInteractionChip("meeting", text("quickRecordTemplateMeeting", ""))}
                ><Users size={11} strokeWidth={1.6} /> {text("quickRecordTemplateMeeting", "")}</button>
            </div>
        </div>
        <textarea
            bind:this={textareaEl}
            class="b3-text-field fn__block"
            style="border-radius: var(--lvct-r-card, 12px);"
            rows="4"
            placeholder={text("dialogNotePlaceholder", "")}
            bind:value={note}
            disabled={busy}
        ></textarea>
        <span class="ft__smaller ft__on-surface lvct-desktop-kbd-hint" style="margin-top: 4px; display: block; opacity: 0.7;">{text("quickRecordHint", "")}</span>
    </div>

    <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 12px; color: var(--lvct-text-2); margin-top: -4px;">
        <input type="checkbox" bind:checked={syncToDailyNote} disabled={busy} />
        <span>{text("quickRecordSyncDiary", "")}</span>
    </label>

    <div style="display: flex; flex-direction: column; gap: 6px; margin-top: -6px;">
        <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 12px; color: var(--lvct-text-2);">
            <input type="checkbox" bind:checked={saveAsFact} disabled={busy} />
            <span style="display: inline-flex; align-items: center; gap: 4px;"><Sparkles size={12} strokeWidth={1.6} /> {text("quickRecordSaveFact", "")}</span>
        </label>
        {#if saveAsFact}
            <div style="display: flex; gap: 4px; padding-left: 20px; flex-wrap: wrap;">
                <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px); gap: 4px;" class:b3-chip--primary={factCategory === "quote"} disabled={busy} onclick={() => (factCategory = "quote")}><Lightbulb size={11} strokeWidth={1.6} /> {text("quickRecordFactQuote", "")}</button>
                <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px); gap: 4px;" class:b3-chip--primary={factCategory === "preference"} disabled={busy} onclick={() => (factCategory = "preference")}><Heart size={11} strokeWidth={1.6} /> {text("quickRecordFactPreference", "")}</button>
                <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px); gap: 4px;" class:b3-chip--primary={factCategory === "background"} disabled={busy} onclick={() => (factCategory = "background")}><Briefcase size={11} strokeWidth={1.6} /> {text("quickRecordFactBackground", "")}</button>
                <button type="button" class="b3-chip font-size-11" style="border-radius: var(--lv-r-pill, 9999px); gap: 4px;" class:b3-chip--primary={factCategory === "fact"} disabled={busy} onclick={() => (factCategory = "fact")}><Pin size={11} strokeWidth={1.6} /> {text("quickRecordFactFact", "")}</button>
            </div>
        {/if}
    </div>

    <div class="fn__flex dialog-actions" style="justify-content: flex-end; gap: 8px; margin-top: 4px;">
        <button
            type="button"
            class="b3-button b3-button--cancel"
            style="border-radius: var(--lv-r-pill, 9999px);"
            disabled={busy}
            onclick={() => void guardedClose(onClose)}
        >{text("commonCancel", "")}</button>
        <button
            type="button"
            class="b3-button b3-button--primary"
            style="border-radius: var(--lv-r-pill, 9999px);"
            disabled={busy}
            onclick={() => void handleSave()}
        >{busy ? text("commonSaving", "") : interactionRecorded && saveAsFact && !factRecorded ? text("quickRecordRetryFact", "重试保存要点") : text("commonSave", "")}</button>
    </div>
</div>

<style>
    .lvct-quick-record-dialog {
        background: var(--lvct-bg-surface);
        border-radius: var(--lvct-r-card, 16px);

        input[type="date"] {
            border-radius: var(--lv-r-pill, 9999px);
        }

        .b3-chip {
            border-radius: var(--lv-r-pill, 9999px);
            min-height: 28px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 2px 10px;
            font-size: 12px;
            cursor: pointer;
            touch-action: manipulation;
        }

        .b3-button {
            border-radius: var(--lv-r-pill, 9999px);
            min-height: 36px;
        }
    }
</style>
