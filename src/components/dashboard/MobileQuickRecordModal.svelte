<script lang="ts">
    import type { ContactsPluginFacade } from "../../types";
    import type { ContactSummary } from "../../domain/person";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { translateText } from "../../domain/translation";
    import { toLocalDateKey } from "../../domain/interactions";
    import { newFollowUpRequestId } from "../../services/followups";
    import QuickRecordComposer, { type QuickRecordPayload, type QuickRecordSaveResult } from "../people/QuickRecordComposer.svelte";

    let {
        facade,
        people,
        i18n,
        defaultPersonId = "",
        onSaved,
        onClose,
    }: {
        facade: ContactsPluginFacade;
        people: readonly ContactSummary[];
        i18n?: Readonly<Record<string, string>>;
        defaultPersonId?: string;
        onSaved: () => void | Promise<void>;
        onClose: () => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    const pendingExternalRefs = new Map<string, string>();
    let pendingFollowUpKey = "";
    let pendingFollowUpRequestId = "";

    async function handleComposerSave(payload: QuickRecordPayload, ctx: { closeAfter: boolean; interactionRecorded: boolean; factRecorded: boolean; followUpRecorded: boolean }): Promise<QuickRecordSaveResult> {
        const selectedPerson = payload.person;
        const targetDate = payload.date;
        const occurredAt = targetDate === toLocalDateKey(new Date())
            ? Date.now()
            : new Date(`${targetDate}T12:00:00`).getTime();
        let recordedEventId: string | undefined;
        if (!ctx.interactionRecorded) {
            let externalRef = pendingExternalRefs.get(selectedPerson.docId);
            if (!externalRef) {
                externalRef = `mqr:${selectedPerson.docId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
                pendingExternalRefs.set(selectedPerson.docId, externalRef);
            }
            const res = await facade.recordInteraction(selectedPerson.docId, payload.note.trim() || undefined, payload.type, {
                occurredAt,
                externalRef,
                ...(payload.direction ? { direction: payload.direction } : {}),
            });
            if (res && typeof res === "object" && typeof res.eventId === "string") recordedEventId = res.eventId;
        }
        const undo = recordedEventId
            ? {
                message: text("wd1_mobileInteractionRecorded", "已记录与「{name}」的互动", { name: selectedPerson.name }),
                run: async () => { await facade.deleteInteraction(selectedPerson.docId, recordedEventId!); },
            }
            : undefined;
        let factRecorded = ctx.factRecorded;
        if (payload.saveAsFact && !ctx.factRecorded && facade.appendPersonFact) {
            try {
                await facade.appendPersonFact(selectedPerson.docId, {
                    text: payload.note.trim(),
                    category: payload.factCategory,
                    ...(payload.factCategory === "preference" && payload.isTaboo ? { isTaboo: true } : {}),
                    date: targetDate,
                });
                factRecorded = true;
            } catch (factErr) {
                /* 互动已落盘，仅要点段失败：保留窗口，拆出待重试态，再次保存只重试要点 */
                return {
                    ok: false,
                    interactionRecorded: true,
                    factRecorded: ctx.factRecorded,
                    factPendingRetry: true,
                    undo,
                    errorMessage: `${text("quickRecordFactPending", "要点待重试保存")}：${requestErrorMessage(factErr)}`,
                };
            }
        }
        let followUpRecorded = Boolean(ctx.followUpRecorded) || !payload.followUp;
        if (payload.followUp && !ctx.followUpRecorded) {
            const key = `${selectedPerson.docId}|${payload.followUp.dueDate}|${payload.followUp.title}`;
            if (pendingFollowUpKey !== key) {
                pendingFollowUpKey = key;
                pendingFollowUpRequestId = newFollowUpRequestId();
            }
            try {
                await facade.createFollowUp(selectedPerson.docId, payload.followUp.title, payload.followUp.dueDate, pendingFollowUpRequestId);
                pendingFollowUpKey = "";
                pendingFollowUpRequestId = "";
                followUpRecorded = true;
            } catch (followUpErr) {
                return {
                    ok: false,
                    interactionRecorded: true,
                    factRecorded,
                    factPendingRetry: false,
                    followUpPendingRetry: true,
                    undo,
                    errorMessage: text("wd1_followUpFailed", "下次跟进创建失败：{error}", { error: requestErrorMessage(followUpErr) }),
                };
            }
        }
        return {
            ok: true,
            interactionRecorded: true,
            factRecorded,
            ...(payload.followUp ? { followUpRecorded } : {}),
            undo,
        };
    }
</script>

<div class="lvct-form lvct-mobile-quick-record">
    <QuickRecordComposer
        mode="full"
        people={people}
        {i18n}
        {defaultPersonId}
        showPersonPicker={true}
        showDiarySync={false}
        showFactOption={Boolean(facade.appendPersonFact)}
        showTemplates={true}
        submitLabel={text("commonSave", "")}
        onSave={handleComposerSave}
        {onSaved}
        {onClose}
    />
</div>
