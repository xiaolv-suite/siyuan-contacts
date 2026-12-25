<script lang="ts">
    import type { ContactsPluginFacade } from "../../types";
    import type { ContactSummary } from "../../domain/person";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { translateText } from "../../domain/translation";
    import { toLocalDateKey } from "../../domain/interactions";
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

    async function handleComposerSave(payload: QuickRecordPayload, ctx: { closeAfter: boolean; interactionRecorded: boolean; factRecorded: boolean }): Promise<QuickRecordSaveResult> {
        const selectedPerson = payload.person;
        const targetDate = payload.date;
        const occurredAt = targetDate === toLocalDateKey(new Date())
            ? Date.now()
            : new Date(`${targetDate}T12:00:00`).getTime();
        if (!ctx.interactionRecorded) {
            let externalRef = pendingExternalRefs.get(selectedPerson.docId);
            if (!externalRef) {
                externalRef = `mqr:${selectedPerson.docId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
                pendingExternalRefs.set(selectedPerson.docId, externalRef);
            }
            await facade.recordInteraction(selectedPerson.docId, payload.note.trim() || undefined, payload.type, {
                occurredAt,
                externalRef,
                ...(payload.direction ? { direction: payload.direction } : {}),
            });
        }
        if (payload.saveAsFact && facade.appendPersonFact) {
            try {
                await facade.appendPersonFact(selectedPerson.docId, {
                    text: payload.note.trim(),
                    category: payload.factCategory,
                    ...(payload.factCategory === "preference" && payload.isTaboo ? { isTaboo: true } : {}),
                    date: targetDate,
                });
            } catch (factErr) {
                /* 互动已落盘，仅要点段失败：保留窗口，拆出待重试态，再次保存只重试要点 */
                return {
                    ok: false,
                    interactionRecorded: true,
                    factPendingRetry: true,
                    errorMessage: `${text("quickRecordFactPending", "要点待重试保存")}：${requestErrorMessage(factErr)}`,
                };
            }
        }
        return { ok: true, interactionRecorded: true, factRecorded: true };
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
