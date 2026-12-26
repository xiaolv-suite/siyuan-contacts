<script lang="ts">
    /**
     * 文档档案条快捷记互动弹窗：无需跳转人脉主界面，在人物文档直接记录交往事实。
     * Wave B B2：表单与模板/分态逻辑统一复用 QuickRecordComposer；本组件保留插件直写、日记/打卡联动与撤销卡片。
     */
    import type { Plugin } from "siyuan";
    import type { ContactSummary } from "../../domain/person";
    import { toLocalDateKey, type InteractionType } from "../../domain/interactions";
    import { recordInteractionWithResult, deleteInteraction } from "../../data/interactions";
    import { syncInteractionDocSection, appendPersonFact, updatePersonFacts } from "../../services/doc-section";
    import { appendInteractionToDailyNote, DailyNoteAppendError, DailyNoteCreateUnknownError, removeDailyNoteInteractionByEventId } from "../../services/diary";
    import { isEncryptedNotebookError } from "../../services/encrypted-notebook";
    import { revokeCheckinEventForInteraction } from "../../bridge/checkin";
    import { translateText } from "../../domain/translation";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { emitDataChanged } from "../../libs/data-events";
    import { syncCheckinEventWithReconcile } from "../../services/checkin-reconcile";
    import { createFollowUp, newFollowUpRequestId } from "../../services/followups";
    import { lvNotify, lvActivity } from "../../libs/lv-notice-kit";
    import type { ContactsSettings } from "../../domain/model";
    import { resolveInteractionWritePlan } from "../../domain/interaction-write-target";
    import QuickRecordComposer, { type QuickRecordPayload, type QuickRecordSaveResult } from "./QuickRecordComposer.svelte";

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

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) => translateText(i18n, key, fallback, values));

    let activePayload: QuickRecordPayload | null = null;
    let activePersonDocId = "";
    let factRecorded = $state(false);
    let savedFactId = $state<string | null>(null);
    let pendingFollowUpRequestId = "";
    let pendingFollowUpKey = "";

    // 档案同步串行化：保存后的正向同步与撤销回滚若并发，较慢的旧快照可能覆盖新内容。
    let docSyncTail: Promise<void> = Promise.resolve();
    function queueInteractionDocSync(
        docId: string,
        options: Parameters<typeof syncInteractionDocSection>[2] = {},
    ): Promise<void> {
        const run = docSyncTail.then(() => syncInteractionDocSection(plugin, docId, options));
        docSyncTail = run.catch(() => {});
        return run;
    }

    type DiaryWriteOutcome =
        | { ok: true; result: { dailyDocId: string; blockId: string } | null }
        | { ok: false; error: unknown };

    async function persistFact(targetDate: string): Promise<unknown | null> {
        const payload = activePayload;
        if (!payload || !payload.saveAsFact || factRecorded || !payload.note.trim() || !payload.person?.docId) return null;
        try {
            const saved = await appendPersonFact(plugin, payload.person.docId, {
                text: payload.note.trim(),
                category: payload.factCategory,
                ...(payload.factCategory === "preference" && payload.isTaboo ? { isTaboo: true } : {}),
                date: targetDate,
            });
            savedFactId = saved.item.id;
            factRecorded = true;
            emitDataChanged({ topics: ["people"], docIds: [payload.person.docId] });
            await queueInteractionDocSync(payload.person.docId).catch((factErr: unknown) => {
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

    async function handleComposerSave(payload: QuickRecordPayload, ctx: { closeAfter: boolean; interactionRecorded: boolean; factRecorded: boolean; followUpRecorded: boolean }): Promise<QuickRecordSaveResult> {
        const selectedPerson = payload.person;
        if (selectedPerson.docId !== activePersonDocId) {
            activePersonDocId = selectedPerson.docId;
            savedFactId = null;
            factRecorded = false;
            pendingFollowUpKey = "";
            pendingFollowUpRequestId = "";
        }
        activePayload = payload;
        const { syncToDailyNote, note, type, direction, date } = payload;
        const targetDate = date || toLocalDateKey();
        const isToday = targetDate === toLocalDateKey();
        const occurredAt = isToday ? Date.now() : new Date(`${targetDate}T12:00:00`).getTime();
        const alreadyRecorded = ctx.interactionRecorded;
        let factWriteError: unknown | null = null;
        if (!alreadyRecorded) {
            const recordDirection = direction;
            const res = await recordInteractionWithResult(plugin, {
                personDocId: selectedPerson.docId,
                note: note.trim() || undefined,
                type,
                ...(recordDirection ? { direction: recordDirection } : {}),
                occurredAt,
                source: "manual",
            });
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
                                    await queueInteractionDocSync(selectedPerson.docId);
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
                void queueInteractionDocSync(selectedPerson.docId, {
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
        let followUpError: unknown | null = null;
        let followUpDone = !payload.followUp || Boolean(ctx.followUpRecorded);
        if (payload.followUp && !ctx.followUpRecorded) {
            const key = `${selectedPerson.docId}|${payload.followUp.dueDate}|${payload.followUp.title}`;
            if (pendingFollowUpKey !== key) {
                pendingFollowUpKey = key;
                pendingFollowUpRequestId = newFollowUpRequestId();
            }
            try {
                await createFollowUp(plugin, {
                    requestId: pendingFollowUpRequestId,
                    personDocId: selectedPerson.docId,
                    title: payload.followUp.title,
                    dueDate: payload.followUp.dueDate,
                });
                pendingFollowUpKey = "";
                pendingFollowUpRequestId = "";
                followUpDone = true;
                emitDataChanged({ topics: ["people"], docIds: [selectedPerson.docId] });
            } catch (error) {
                followUpError = error;
            }
        }
        if (factWriteError && followUpError) {
            return {
                ok: false,
                interactionRecorded: true,
                factRecorded: Boolean(factRecorded),
                factPendingRetry: true,
                ...(payload.followUp ? { followUpRecorded: followUpDone } : {}),
                followUpPendingRetry: true,
                errorMessage: `${text("quickRecordFactPending", "要点待重试保存")}：${requestErrorMessage(factWriteError)}；${text("wd1_followUpPending", "下次跟进待重试创建")}：${requestErrorMessage(followUpError)}`,
            };
        }
        if (factWriteError) {
            return {
                ok: false,
                interactionRecorded: true,
                factRecorded: Boolean(factRecorded),
                factPendingRetry: true,
                ...(payload.followUp ? { followUpRecorded: followUpDone } : {}),
                followUpPendingRetry: !followUpDone,
                errorMessage: `互动已记录，但写入人物事实段未完成（可再次点击保存重试事实段）：${requestErrorMessage(factWriteError)}`,
            };
        }
        if (followUpError) {
            return {
                ok: false,
                interactionRecorded: true,
                factRecorded: Boolean(factRecorded),
                factPendingRetry: false,
                followUpPendingRetry: true,
                errorMessage: `${text("wd1_followUpFailed", "下次跟进创建失败：{error}", { error: requestErrorMessage(followUpError) })}`,
            };
        }
        return {
            ok: true,
            interactionRecorded: true,
            factRecorded: Boolean(factRecorded),
            factPendingRetry: false,
            ...(payload.followUp ? { followUpRecorded: true, followUpPendingRetry: false } : {}),
        };
    }
</script>

<div class="b3-dialog__content lvct-quick-record-dialog" style="padding: 16px; display: flex; flex-direction: column; gap: 14px;">
    <QuickRecordComposer
        mode="full"
        person={person}
        {people}
        {i18n}
        {defaultType}
        {defaultNote}
        showPersonPicker={Boolean(people && people.length > 0)}
        showDiarySync={true}
        showFactOption={true}
        showTemplates={true}
        submitLabel={text("commonSave", "")}
        onSave={handleComposerSave}
        {onSaved}
        {onClose}
        {hostCloseChannel}
    />
</div>

<style>
    .lvct-quick-record-dialog {
        background: var(--lvct-bg-surface);
        border-radius: var(--lvct-r-card, 16px);
    }
</style>
