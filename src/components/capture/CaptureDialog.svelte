<script lang="ts">
    /** 从笔记捕获人脉：识别出链联系人 + 新人收编 + 共同交集（互动事件）+ 参与人区块 */
    import { toLocalDateKey } from "../../domain/interactions";
    import type { CapturePreview, CaptureResult } from "../../services/capture";
    import type { ContactsPluginFacade } from "../../types";
    import ViewState from "../ViewState.svelte";
    import { useCloseGuard } from "../close-guard";
    import { CheckCircle2, Sparkles } from "@lucide/svelte";
    import { translateText } from "../../domain/translation";
    import { onDestroy } from "svelte";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { AI_CANDIDATE_FIELDS } from "../../domain/ai-extract";
    import type { AiCandidateField } from "../../domain/ai-extract";
    import { AiExtractionError } from "../../domain/ai-preflight";
    import type { AiPreflight, AiSourceKind } from "../../domain/ai-preflight";
    import { acceptAiCandidateInCapture, aiCandidateCanAccept, captureAiCandidateEffect, decideAiCandidate, resetAiCandidate, restoreAiCandidateInCapture } from "../../domain/ai-candidates";
    import type { AiCandidateCaptureEffect, AiCandidateDraft, AiCaptureDraft } from "../../domain/ai-candidates";
    import { applyAcceptedAiDrafts } from "../../services/ai-extract";
    import type { ContactSummary } from "../../domain/person";
    import { mountLvAiThinkingCard } from "../../libs/lv-notice-kit";
    import { resolveLvAiDestinationLabel } from "../../libs/lv-ai-gate";

    let {
        facade,
        i18n,
        docId,
        hostCloseChannel,
        onClose,
    }: {
        facade: ContactsPluginFacade;
        i18n?: Readonly<Record<string, string>>;
        docId: string;
        /** D-40：libs/dialog 注入的宿主关闭通道（X/Esc/遮罩经守卫路由）；缺省保持宿主原行为 */
        hostCloseChannel?: { request?: (close: () => void) => void };
        onClose: () => void;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let preview: CapturePreview | null = $state(null);
    let checked: Record<string, boolean> = $state({});
    let linkedDocIds: string[] = $state([]);
    let mentionedDocIds: string[] = $state([]);
    let newNamesText: string = $state("");
    let date: string = $state(toLocalDateKey());
    let place: string = $state("");
    let note: string = $state("");
    let factText: string = $state("");
    let factCategory: import("../../domain/doc-section").FactCategory = $state("quote");
    let factsWrittenCount = $state(0);
    let factFailures: string[] = $state([]);
    let loading: boolean = $state(true);
    let running: boolean = $state(false);
    let errorText: string = $state("");
    let result: CaptureResult | null = $state(null);
    let loadError: string = $state("");
    let aiRunning: boolean = $state(false);
    let aiThinkingHost: HTMLElement | undefined = $state();
    $effect(() => {
        const host = aiThinkingHost;
        if (!aiRunning || !host) return;
        const handle = mountLvAiThinkingCard(host, {
            scenario: "extract-contacts",
            defaultIcon: "👥",
            compact: true,
            stages: [
                { afterSec: 0, icon: "🔍", text: "正在通读上下文并识别文本段落…" },
                { afterSec: 3, icon: "👥", text: "正在智能识别人名、企业职位、联系方式与称谓…" },
                { afterSec: 8, icon: "🏷️", text: "正在归纳关键互动场景、约定事项与标签…" },
                { afterSec: 16, icon: "✨", text: "正在结构化生成人脉候选卡片，马上就好…" },
            ],
            cancelLabel: text("captureCancelAi", "取消 AI，忽略结果"),
            onCancel: cancelAi,
        });
        return () => {
            handle.destroy();
        };
    });
    let aiError: string = $state("");
    let aiDone: boolean = $state(false);
    let aiMatchedIds: string[] = $state([]);
    let aiCandidates: AiCandidateDraft[] = $state([]);
    const aiProfileCandidates = $derived(aiCandidates.filter((candidate) => candidate.kind === "profile"));
    const aiFollowUpCandidates = $derived(aiCandidates.filter((candidate) => candidate.kind === "followup"));
    let aiAvailableTargets: ContactSummary[] = $state([]);
    let aiPreflight: AiPreflight | null = $state.raw(null);
    let aiPreflightOpen = $state(false);
    let aiSourceKind: AiSourceKind = $state("document");
    let aiSourceText = $state("");
    let aiSourceProvided = $state(false);
    let aiRejected = $state(0);
    let aiRemoveContacts = $state(true);
    let aiFields: AiCandidateField[] = $state([...AI_CANDIDATE_FIELDS]);
    let aiSequence = 0;
    let aiController: AbortController | null = null;
    let disposed = false;
    const aiDraftEffects = new Map<string, AiCandidateCaptureEffect>();
    let extrasError: string = $state("");
    let aiExtrasApplied: boolean = $state(false);
    let step: 1 | 2 | 3 = $state(1);
    onDestroy(() => {
        disposed = true;
        aiSequence += 1;
        aiController?.abort();
    });
    $effect(() => {
        if (!facade.viewPreferences.aiEnabled) {
            cancelAi();
            aiCandidates = [];
            aiPreflightOpen = false;
        }
    });
    /* CODE-02.1：捕获挂起（主流程/AI 分析）期间关闭按钮静默阻断——失败草稿与步骤保持可见 */
    /* V-19：关闭守卫的真实脏态——与载入完成时的基线比对（识别勾选/新人名单/日期/地点/备注）。
       AI 回填与手工修改都使当前值偏离基线（关闭需经守卫确认放弃）；主捕获成功后草稿已被
       消费（result 就绪），关闭不再拦截。 */
    let dirtyBaseline = { checkedIds: [] as string[], newNames: "", date: toLocalDateKey(), place: "", note: "" };
    function markClean(): void {
        dirtyBaseline = {
            checkedIds: Object.entries(checked).filter(([, on]) => on).map(([id]) => id),
            newNames: newNamesText,
            date,
            place,
            note,
        };
    }
    function hasUnsavedDraft(): boolean {
        if (result) return false;
        const baseIds = new Set(dirtyBaseline.checkedIds);
        if (checkedIds.length !== dirtyBaseline.checkedIds.length) return true;
        if (checkedIds.some((id) => !baseIds.has(id))) return true;
        return newNamesText.trim() !== dirtyBaseline.newNames.trim()
            || date !== dirtyBaseline.date
            || place.trim() !== dirtyBaseline.place.trim()
            || note.trim() !== dirtyBaseline.note.trim();
    }
    /* CODE-02.1：捕获挂起（主流程/AI 分析）期间关闭按钮静默阻断——失败草稿与步骤保持可见 */
    const guardedClose = useCloseGuard({
        busy: () => loading || running || aiRunning,
        dirty: () => hasUnsavedDraft(),
    });
    function closeIfIdle(): void {
        void guardedClose(onClose);
    }
    /* D-40：宿主 X/Esc/遮罩经同一守卫路由（通道由 libs/dialog 注入）；
       返回 Promise 供拦截层做重入门（三选一期间不再重复拦截） */
    $effect(() => {
        if (hostCloseChannel) hostCloseChannel.request = (close) => guardedClose(close);
    });

    function openOptionalDoc(docId: string | undefined): void {
        if (docId) {
            void facade.openDoc(docId);
            onClose();
        }
    }

    const checkedIds = $derived(Object.entries(checked).filter(([, on]) => on).map(([id]) => id));
    const hasTarget = $derived(checkedIds.length > 0 || newNamesText.trim().length > 0);
    const createdPeople = $derived.by(() => {
        const current = result;
        if (!current) return [] as { name: string; docId: string }[];
        return current.createdNames
            .map((name: string, index: number) => ({ name, docId: current.createdDocIds[index] }))
            .filter((item): item is { name: string; docId: string } => Boolean(item.docId));
    });

    async function load() {
        loading = true;
        loadError = "";
        try {
            preview = await facade.previewCapture(docId);
            const initial: Record<string, boolean> = {};
            for (const person of preview.linked) initial[person.docId] = true;
            for (const person of preview.mentioned ?? []) initial[person.docId] = true;
            checked = initial;
            linkedDocIds = preview.linked.map((person) => person.docId);
            mentionedDocIds = (preview.mentioned ?? []).map((person) => person.docId);
            aiMatchedIds = [];
            aiCandidates = [];
            /* V-19：初始勾选不算草稿——基线在此刻落定（重试重载同样复基线） */
            markClean();
        } catch (error) {
            loadError = requestErrorMessage(error);
        } finally {
            loading = false;
        }
    }

    load();

    function cancelAi(): void {
        aiSequence += 1;
        aiController?.abort();
        aiController = null;
        aiRunning = false;
        aiPreflight = null;
        aiError = "";
    }

    function invalidatePreflight(): void {
        aiPreflight = null;
    }

    function editAiSource(): void {
        aiSourceProvided = true;
        invalidatePreflight();
    }

    async function runAi(): Promise<void> {
        if (aiRunning || !facade.viewPreferences.aiEnabled) return;
        aiPreflightOpen = true;
        aiError = "";
        await refreshPreflight();
    }

    async function refreshPreflight(): Promise<void> {
        if (aiRunning || !facade.viewPreferences.aiEnabled) return;
        const sequence = ++aiSequence;
        aiRunning = true;
        aiError = "";
        try {
            const preflight = await facade.prepareAiExtraction(docId, {
                sourceKind: aiSourceKind,
                ...(aiSourceKind !== "document" || aiSourceProvided ? { sourceText: aiSourceText } : {}),
                removeContacts: aiRemoveContacts, fields: aiFields,
            });
            if (disposed || sequence !== aiSequence || !facade.viewPreferences.aiEnabled) return;
            aiSourceText = preflight.sourceText;
            aiSourceProvided = true;
            aiPreflight = preflight;
        } catch (error) {
            if (sequence === aiSequence && !disposed) aiError = error instanceof AiExtractionError ? error.message : "来源预览失败，未发送。";
        } finally {
            if (sequence === aiSequence) aiRunning = false;
        }
    }

    async function confirmAi(): Promise<void> {
        if (aiRunning || !aiPreflight || !facade.viewPreferences.aiEnabled) return;
        const sequence = ++aiSequence;
        const preflight = aiPreflight;
        aiController = new AbortController();
        aiRunning = true;
        aiError = "";
        aiPreflight = null;
        try {
            const outcome = await facade.aiExtractFromDoc(docId, { preflight, confirmed: true, signal: aiController.signal });
            if (disposed || sequence !== aiSequence || !facade.viewPreferences.aiEnabled || outcome.preflightId !== preflight.id) return;
            if (!outcome.extraction) {
                aiError = outcome.likelyUnconfigured
                    ? text("captureAiUnconfigured", "思源 AI 可能未配置：请到 设置 → 人工智能 中配置模型后重试")
                    : text("captureAiNoResult", "AI 未返回有效结果，请重试或手工填写");
                return;
            }
            const ambiguousPeople = (outcome.ambiguousCandidates ?? []).flatMap((candidate) => candidate.people);
            if (preview) {
                const displayed = new Map(preview.linked.map((person) => [person.docId, person]));
                for (const person of [...outcome.matched, ...ambiguousPeople]) displayed.set(person.docId, person);
                preview = { ...preview, linked: [...displayed.values()] };
            }
            if (ambiguousPeople.length) aiError = text("captureAiNameAmbiguous", "AI 提名含同名候选，请按文档 ID 手动勾选；其资料和跟进未自动指派。");
            aiMatchedIds = [...new Set([...aiMatchedIds, ...outcome.matched.map((person) => person.docId)])];
            aiCandidates = [...aiCandidates, ...outcome.candidates];
            aiRejected = outcome.extraction.rejected;
            if (outcome.candidates.length === 0) aiError = "没有可接受的 AI 候选，请继续手动填写。";
            aiAvailableTargets = [...new Map(outcome.candidates.flatMap((candidate) => candidate.targets).map((person) => [person.docId, person])).values()];
            aiDone = true;
            aiPreflightOpen = false;
        } catch (error) {
            if (!disposed && sequence === aiSequence) aiError = error instanceof AiExtractionError ? error.message : "AI 请求失败，可继续手动捕获。";
        } finally {
            if (sequence === aiSequence) aiRunning = false;
        }
    }

    function decideCandidate(candidate: AiCandidateDraft, decision: "accepted" | "rejected"): void {
        aiCandidates = decideAiCandidate(aiCandidates, candidate.id, decision);
        const updated = aiCandidates.find((entry) => entry.id === candidate.id);
        if (!updated || updated.decision !== decision) return;
        if (decision === "rejected") {
            restoreCandidateEffect(candidate);
            return;
        }
        if (!aiDraftEffects.has(candidate.id)) {
            aiDraftEffects.set(candidate.id, captureAiCandidateEffect(candidate, captureDraftState()));
        }
        applyCaptureDraftState(acceptAiCandidateInCapture(updated, captureDraftState()));
    }

    function captureDraftState(): AiCaptureDraft {
        return { checked, newNamesText, date, place, note };
    }

    function applyCaptureDraftState(draft: AiCaptureDraft): void {
        checked = draft.checked;
        newNamesText = draft.newNamesText;
        date = draft.date;
        place = draft.place;
        note = draft.note;
    }

    function restoreCandidateEffect(candidate: AiCandidateDraft): void {
        const effect = aiDraftEffects.get(candidate.id);
        if (!effect) return;
        applyCaptureDraftState(restoreAiCandidateInCapture(candidate, effect, captureDraftState()));
        aiDraftEffects.delete(candidate.id);
    }

    function editCandidate(candidate: AiCandidateDraft): void {
        restoreCandidateEffect(candidate);
        resetAiCandidate(candidate);
    }

    /** C07/FUNC：主捕获完成后执行勾选的资料补充与建跟进（失败不阻断主结果，单独提示） */
    async function applyAiExtras(): Promise<void> {
        extrasError = "";
        if (!facade.viewPreferences.aiEnabled) return;
        if (aiCandidates.some((candidate) => candidate.checked && (candidate.kind === "profile" || candidate.kind === "followup"))) {
            try { aiAvailableTargets = await facade.listContacts(); }
            catch { extrasError = "人物目标读取失败，保留候选，未写入。"; return; }
        }
        await applyAcceptedAiDrafts(facade, aiCandidates, result?.complete !== false && result !== null);
        const failures = [...aiProfileCandidates, ...aiFollowUpCandidates]
            .filter((candidate) => candidate.checked && candidate.status !== "applied" && candidate.status !== "skipped")
            .map((candidate) => `${candidate.personName}：${candidate.error ?? "尚未核实"}`);
        extrasError = failures.join("；");
    }

    /* D-35：错误出现时焦点迁入错误块 */
    let errorEl: HTMLElement | undefined = $state();
    $effect(() => {
        if (errorText && errorEl) errorEl.focus();
    });

    async function applyFactToTargets(targetDocIds: readonly string[]): Promise<void> {
        if (!factText.trim() || !facade.appendPersonFact) return;
        const unique = [...new Set(targetDocIds.filter(Boolean))];
        for (const targetId of unique) {
            try {
                await facade.appendPersonFact(targetId, {
                    text: factText.trim(),
                    category: factCategory,
                    date: date || toLocalDateKey(),
                    sourceRef: `siyuan://blocks/${docId}`,
                });
                factsWrittenCount += 1;
                factFailures = factFailures.filter((id) => id !== targetId);
            } catch (e) {
                console.warn("[LvContacts] 随路沉淀事实失败：", targetId, e);
                if (!factFailures.includes(targetId)) factFailures = [...factFailures, targetId];
            }
        }
    }

    async function retryFailedFacts(): Promise<void> {
        if (running || factFailures.length === 0) return;
        running = true;
        errorText = "";
        try {
            await applyFactToTargets(factFailures);
        } finally {
            running = false;
        }
    }

    async function submit() {
        if (running || !hasTarget) return;
        running = true;
        errorText = "";
        try {
            const newNames = newNamesText.split(/[，,、\s]+/).map((name) => name.trim()).filter((name) => name.length > 0);
            const input = {
                personDocIds: checkedIds,
                newNames,
                date: date || toLocalDateKey(),
                place: place.trim() || undefined,
                note: note.trim() || undefined,
            };
            const captured = await facade.captureDoc(docId, input);
            result = {
                ...captured,
                complete: captured.complete ?? true,
                occasionLinkFailures: captured.occasionLinkFailures ?? [],
                checkpoint: captured.checkpoint ?? {
                    requestId: "legacy",
                    generation: 1,
                    sourceDocId: docId,
                    anchor: "legacy",
                    input,
                    people: [],
                    projections: [],
                },
            };
            if (result.complete !== false && !aiExtrasApplied) {
                await applyAiExtras();
                aiExtrasApplied = !extrasError;
            }
            /* factText 覆盖本次勾选的已有联系人 + 本次新建联系人，避免只写老联系人漏掉新人 */
            await applyFactToTargets([...checkedIds, ...(result.createdDocIds ?? [])]);
            step = 3;
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            running = false;
        }
    }

    async function retryIncomplete(): Promise<void> {
        if (running || !result || result.complete !== false || !result.checkpoint) return;
        running = true;
        errorText = "";
        try {
            const input = result.checkpoint.input;
            result = await facade.captureDoc(docId, { ...input, checkpoint: result.checkpoint });
            if (result.complete !== false && !aiExtrasApplied) {
                await applyAiExtras();
                aiExtrasApplied = !extrasError;
            }
            if (factFailures.length > 0) await applyFactToTargets(factFailures);
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            running = false;
        }
    }

    function stageText(status: string): string {
        if (status === "applied") return "已完成";
        if (status === "skipped") return "已核实，跳过";
        if (status === "failed") return "失败";
        if (status === "unknown") return "未知，需核实";
        return "待处理";
    }

    function aiExtrasComplete(): boolean {
        return [...aiProfileCandidates, ...aiFollowUpCandidates]
            .filter((candidate) => candidate.checked)
            .every((candidate) => candidate.status === "applied" || candidate.status === "skipped");
    }

    async function retryAiExtras(): Promise<void> {
        if (running || !result || result.complete === false) return;
        running = true;
        extrasError = "";
        try {
            await applyAiExtras();
            aiExtrasApplied = aiExtrasComplete();
        } catch (error) {
            // The primary capture result is already complete; a failed retry
            // must stay visible as a recoverable AI-extra error instead of
            // becoming an unhandled promise rejection with no feedback.
            aiExtrasApplied = false;
            extrasError = requestErrorMessage(error);
        } finally {
            running = false;
        }
    }
const allCandidates = $derived.by<ContactSummary[]>(() => {
    if (!preview) return [];
    const map = new Map<string, ContactSummary>();
    for (const p of preview.linked) map.set(p.docId, p);
    for (const p of preview.mentioned ?? []) {
        if (!map.has(p.docId)) map.set(p.docId, p);
    }
    return Array.from(map.values());
});
</script>

<div class="lvct-form">
    {#if loadError}
        <ViewState compact error title={text("captureLoadFail", "笔记分析失败")} description={loadError}>
            <button class="b3-button b3-button--outline" onclick={load}>{text("captureRetry", "重试")}</button>
            <button class="b3-button b3-button--cancel" onclick={closeIfIdle}>{text("commonClose", "关闭")}</button>
        </ViewState>
    {:else if !preview}
        <ViewState compact loading title={text("captureAnalyzing", "正在分析笔记中的联系人")} />
    {:else if result}
        <nav class="lvct-capture__steps" aria-label="捕获向导步骤">
            <span id="lvct-capture-step-1-done" class="lvct-capture__step--done"><b>1</b> {text("captureStepIdentify", "识别")}</span>
            <i aria-hidden="true">›</i>
            <span id="lvct-capture-step-2-done" class="lvct-capture__step--done"><b>2</b> {text("captureStepConfirm", "确认")}</span>
            <i aria-hidden="true">›</i>
            <span id="lvct-capture-step-3-done" class="lvct-capture__step--active" aria-current="step"><b>3</b> {text("captureStepDone", "完成")}</span>
        </nav>
        <div id="lvct-capture-panel-3" class="lvct-form__hint" role="region" aria-labelledby="lvct-capture-step-3-done">
            <div role="status" aria-live="polite">
                <p class="lvct-capture__done-line"><CheckCircle2 size={14}/> {text("captureDoneInteractions", "已记录 {n} 条互动", { n: result.interactions })}</p>
                {#if result.createdNames.length > 0}<p class="lvct-capture__done-line"><Sparkles size={14}/> {text("captureDoneCreated", "新增联系人：{n}", { n: result.createdNames.join("、") })}</p>{/if}
                {#if result.attendeeBlockWritten}<p class="lvct-capture__done-line"><Sparkles size={14}/> {text("captureDoneBlock", "笔记已写入「参与人员」双链区块")}</p>{/if}
                {#if result.occasionLinksWritten > 0}<p class="lvct-capture__done-line"><Sparkles size={14}/> {text("captureDoneOccasionLinks", "已完成 {n} 个事项双链区块", { n: result.occasionLinksWritten })}</p>{/if}
                {#if result.dateDocId || result.placeDocId}<p class="lvct-capture__done-line"><Sparkles size={14}/> {text("captureDoneOccasionDocuments", "已关联当日人脉事项（快照）与地点文档")}</p>{/if}
                {#if factsWrittenCount > 0}<p class="lvct-capture__done-line"><Sparkles size={14}/> {text("captureDoneFacts", "已为 {n} 位参与人员沉淀关键观点与事实", { n: factsWrittenCount })}</p>{/if}
                {#if factFailures.length > 0}
                    <p class="lvct-capture__done-line lvct-text-danger" role="alert">{text("captureDoneFactFailures", "部分人员事实沉淀未成功（{count} 位），可重试失败事实或稍后在人物详情手动补充", { count: factFailures.length })}</p>
                    <button type="button" class="b3-button b3-button--outline b3-button--small" style="min-height:44px;" onclick={() => void retryFailedFacts()} disabled={running}>
                        {running ? text("captureRetrying", "核实并重试中…") : text("wb2_captureRetryFailedFacts", "重试失败事实")}
                    </button>
                {/if}
            </div>
            {#if result.occasionLinkFailures.length > 0}
                <p class="ft__smaller lvct-text-danger">
                    {text("captureDoneOccasionFailures", "有 {n} 个事项双链投影未完成，可重试捕获：{details}", {
                        n: result.occasionLinkFailures.length,
                        details: result.occasionLinkFailures.map((failure) => `${failure.target}：${failure.message}`).join("；"),
                    })}
                </p>
            {/if}
            {#if result.checkpoint}
            <div class="lvct-capture__checkpoint" aria-live="polite">
                <p class="ft__smaller"><b>{text("captureCheckpointTitle", "逐人处理结果")}</b></p>
                {#each result.checkpoint.people as person (person.key)}
                    <p class="ft__smaller">
                        {person.name}：{text("captureCheckpointContact", "建档 {status}", { status: stageText(person.contact.status) })}，{text("captureCheckpointInteraction", "互动 {status}", { status: stageText(person.interaction.status) })}
                        {#if person.contact.message || person.interaction.message}<span class="lvct-text-danger">（{person.contact.message || person.interaction.message}）</span>{/if}
                    </p>
                {/each}
                {#if result.checkpoint.projections.some((projection) => projection.status === "failed" || projection.status === "unknown")}
                    <p class="ft__smaller lvct-text-danger">{text("captureCheckpointProjection", "事项投影仍有失败或未知项，重试前会先核对原标记区块。")}</p>
                {/if}
            </div>
            {/if}
            {#if aiExtrasComplete() && (aiProfileCandidates.some((c) => c.checked) || aiFollowUpCandidates.some((c) => c.checked))}
                <p class="lvct-capture__done-line"><Sparkles size={14}/> {text("captureAiExtrasDone", "AI 候选的资料补充与建跟进已完成")}</p>
            {/if}
            {#if extrasError}<p class="ft__smaller lvct-text-danger" role="alert">{extrasError}</p>{/if}
            {#each [...aiProfileCandidates, ...aiFollowUpCandidates] as candidate (candidate.id)}
                {#if candidate.checked}
                    <div class="lvct-capture__candidate">
                        <p class="ft__smaller">{text("c3_1254_contacts_c4_037", "AI 已接受草稿 ·")} {candidate.personName} · {candidate.kind === "profile" ? `${candidate.field}：${candidate.value}` : `${candidate.title} · ${candidate.dueDate}`} · {stageText(candidate.status)}</p>
                        {#if candidate.writeCheckpoint}
                            <details class="ft__smaller">
                                <summary>{text("wb2_techDetails", "技术详情")}</summary>
                                <span>{text("c3_1254_contacts_c4_038", "目标")} {candidate.writeCheckpoint.docId} · {candidate.writeCheckpoint.itemId}</span>
                            </details>
                        {/if}
                        {#if !candidate.writeCheckpoint && candidate.status === "pending"}
                            <label class="lvct-form__item">
                                <span>{text("captureSelectTargetTitle", "选择已建立的人物目标（不按姓名自动关联）")}</span>
                                <select class="b3-select" bind:value={candidate.selectedDocId} disabled={running}>
                                    <option value="">{text("wb2_capturePendingTarget", "请选择对应联系人")}</option>
                                    {#each aiAvailableTargets as target (target.docId)}
                                        <option value={target.docId}>{target.name}{target.group ? ` · ${target.group}` : ""}</option>
                                    {/each}
                                </select>
                            </label>
                            <button class="b3-button b3-button--cancel" onclick={() => decideCandidate(candidate, "rejected")} disabled={running}>{text("captureRejectDraft", "拒绝本项")}</button>
                        {/if}
                        {#if candidate.error}<p class="ft__smaller lvct-text-danger" role="alert">{candidate.error}</p>{/if}
                    </div>
                {/if}
            {/each}
            <p class="ft__smaller ft__on-surface">{text("captureDoneIdempotent", "同一篇笔记重复捕获不会重复记录。")}</p>
        </div>
        <div class="lvct-form__actions lvct-capture__result-actions">
            <button class="b3-button b3-button--outline" onclick={() => { void facade.openDoc(docId); onClose(); }} oncontextmenu={(e) => { e.preventDefault(); void facade.openDocMenu?.(docId, e); }} title="点击打开文档（右键呼出原生菜单）">{text("captureOpenNote", "打开原笔记")}</button>
            {#if result.dateDocId}<button class="b3-button b3-button--outline" onclick={() => openOptionalDoc(result?.dateDocId)} oncontextmenu={(e) => { e.preventDefault(); const id = result?.dateDocId; if (id) void facade.openDocMenu?.(id, e); }} title="点击打开文档（右键呼出原生菜单）">{text("captureOpenDiary", "打开当日人脉事项（快照）")}</button>{/if}
            {#if result.placeDocId}<button class="b3-button b3-button--outline" onclick={() => openOptionalDoc(result?.placeDocId)} oncontextmenu={(e) => { e.preventDefault(); const id = result?.placeDocId; if (id) void facade.openDocMenu?.(id, e); }} title="点击打开文档（右键呼出原生菜单）">{text("captureOpenPlace", "打开地点")}</button>{/if}
            {#each createdPeople as person (person.docId)}
                <button class="b3-button b3-button--outline" onclick={() => { void facade.openPersonDoc(person.docId); onClose(); }} oncontextmenu={(e) => { e.preventDefault(); void facade.openDocMenu?.(person.docId, e); }} title="点击打开文档（右键呼出原生菜单）">{text("captureOpenPerson", "打开{nm}", { nm: person.name })}</button>
            {/each}
        </div>
        {#if result.complete === false}
            <div class="lvct-form__actions">
                <button class="b3-button b3-button--outline" style="border-radius: var(--lv-r-pill, 9999px);" onclick={retryIncomplete} disabled={running}>
                    {running ? text("captureRetrying", "核实并重试中…") : text("captureRetryIncomplete", "仅重试未完成项")}
                </button>
            </div>
        {/if}
        {#if !aiExtrasComplete() && (aiProfileCandidates.some((c) => c.checked) || aiFollowUpCandidates.some((c) => c.checked))}
            <div class="lvct-form__actions">
                <button class="b3-button b3-button--outline" style="border-radius: var(--lv-r-pill, 9999px);" onclick={retryAiExtras} disabled={running}>
                    {running ? text("captureRetryingAi", "核实 AI 写入中…") : text("captureRetryAi", "仅重试未核实的 AI 写入")}
                </button>
            </div>
        {/if}
        <div class="lvct-form__actions">
            <button class="b3-button b3-button--text" style="border-radius: var(--lv-r-pill, 9999px);" onclick={closeIfIdle}>{text("captureDone", "完成")}</button>
        </div>
    {:else}
        <nav class="lvct-capture__steps" aria-label="捕获向导步骤">
            <span id="lvct-capture-step-1" class:lvct-capture__step--active={step === 1} class:lvct-capture__step--done={step > 1} aria-current={step === 1 ? "step" : undefined}>
                <b>1</b> {text("captureStepIdentify", "识别")}
            </span>
            <i aria-hidden="true">›</i>
            <span id="lvct-capture-step-2" class:lvct-capture__step--active={step === 2} class:lvct-capture__step--done={step > 2} aria-current={step === 2 ? "step" : undefined}>
                <b>2</b> {text("captureStepConfirm", "确认")}
            </span>
            <i aria-hidden="true">›</i>
            <span id="lvct-capture-step-3" class:lvct-capture__step--active={step === 3} aria-current={step === 3 ? "step" : undefined}>
                <b>3</b> {text("captureStepDone", "完成")}
            </span>
        </nav>
        <p class="ft__smaller ft__on-surface lvct-form__hint">
            {text("captureSourceNote", "笔记：")}{preview.docName || text("captureCurrentNote", "当前笔记")}
        </p>
        <p class="ft__smaller">{text("captureSourceNoteDesc", "基于当前笔记双链自动核对联系人；保留原文，仅追加或更新插件标记区块。")}</p>

        {#if step === 1}
        <div id="lvct-capture-panel-1" role="region" aria-labelledby="lvct-capture-step-1">
        <div class="lvct-form__item">
            <span>{text("captureCandidateCount", "联系人候选（{n}，来源见各项标记）", { n: allCandidates.length })}</span>
            {#if allCandidates.length === 0}
                <p class="ft__smaller ft__on-surface">
                    {text("captureNoLinked", "本笔记没有链接到任何联系人。可先在笔记里用 [[姓名]] 链接联系人，或在下方直接输入新人名单。")}
                </p>
            {:else}
                <div class="lvct-capture__list">
                    {#each allCandidates as person (person.docId)}
                        <label class="lvct-import__row">
                            <input class="b3-switch" type="checkbox" bind:checked={checked[person.docId]} />
                            <span><b>{person.name}</b></span>
                            {#if allCandidates.filter((candidate) => candidate.name === person.name).length > 1}
                                <small>{[person.phone, person.email, person.group].filter(Boolean).join(" · ") || "—"} · {person.docId} · {person.itemId}</small>
                            {/if}
                            <span class="ft__smaller ft__on-surface">{person.group || text("captureUngrouped", "未分组")}</span>
                            {#if linkedDocIds.includes(person.docId)}<span class="lvct-capture__source-badge">{text("captureBadgeLink", "双链")}</span>{/if}
                            {#if mentionedDocIds.includes(person.docId)}<span class="lvct-capture__source-badge lvct-capture__source-badge--ai" style="background: var(--lv-data-amber-soft, color-mix(in srgb, #f59e0b 16%, transparent)); color: var(--lv-data-amber, #d97706);">{text("captureBadgeMention", "正文提及")}</span>{/if}
                            {#if aiMatchedIds.includes(person.docId) || (!linkedDocIds.includes(person.docId) && !mentionedDocIds.includes(person.docId))}<span class="lvct-capture__source-badge lvct-capture__source-badge--ai">{text("captureBadgeAi", "AI 提名")}</span>{/if}
                        </label>
                    {/each}
                </div>
            {/if}
            {#if facade.viewPreferences.aiEnabled}
                <button class="b3-button b3-button--outline" style="margin-top: 6px;" onclick={runAi} disabled={aiRunning}>
                    {aiRunning ? text("captureAiRunning", "AI 分析中…") : aiDone ? text("captureAiDone", "AI 已分析（可再次分析）") : text("captureAiButton", "AI 分析本页（识别未链接的人名/日期/地点）")}
                </button>
                {#if aiRunning}
                    <div bind:this={aiThinkingHost} style="margin-top: 8px;"></div>
                {/if}
                {#if aiError}
                    <p class="ft__smaller lvct-text-danger" role="alert">{aiError}</p>
                {/if}
            {/if}
        </div>

        {#if aiPreflightOpen && facade.viewPreferences.aiEnabled}
            <section class="lvct-capture__preflight" aria-label="AI 外发预检">
                <p><b>{text("captureAiPreflightTitle", "AI 调用前确认")}</b> · {text("captureAiPreflightNotSent", "尚未发送")}</p>
                <label class="lvct-form__item">
                    <span>{text("captureAiSourceScopeLabel", "正文范围与来源")}</span>
                    <select class="b3-select" bind:value={aiSourceKind} onchange={invalidatePreflight} disabled={aiRunning}>
                        <option value="document">{text("captureAiSourceDoc", "当前文档（可编辑缩小）")}</option>
                        <option value="selection">{text("captureAiSourceSelection", "我提供的选段")}</option>
                        <option value="paste">{text("captureAiSourcePaste", "我粘贴的文本")}</option>
                    </select>
                </label>
                <label class="lvct-form__item">
                    <span>{text("captureAiSourceTextLabel", "本次原文（修改后需重新生成预览）")}</span>
                    <textarea class="b3-text-field fn__block" rows="6" bind:value={aiSourceText} oninput={editAiSource} disabled={aiRunning}></textarea>
                </label>
                <label class="lvct-import__row"><input type="checkbox" bind:checked={aiRemoveContacts} onchange={invalidatePreflight} disabled={aiRunning} />{text("captureAiRemoveContactsLabel", "去除可识别电话/邮箱（默认）")}</label>
                <fieldset class="lvct-capture__fields">
                    <legend>{text("captureAiAllowedFieldsLegend", "允许的候选字段")}</legend>
                    {#each AI_CANDIDATE_FIELDS as field (field)}
                        <label><input type="checkbox" value={field} bind:group={aiFields} onchange={invalidatePreflight} disabled={aiRunning} />{field}</label>
                    {/each}
                </fieldset>
                <p class="ft__smaller">{text("captureAiPreflightPrivacyNotice", "只发送下方最终全文，名册仅本地核对。去除策略不能保证识别自由文本中的微信号或秘密，请自行核对。原文/回复不写日志。")}</p>
                {#if aiPreflight}
                    <p class="ft__smaller"><b>{text("c3_1254_contacts_c4_039", "目标通道：")}{resolveLvAiDestinationLabel({ channel: "siyuan", endpoint: aiPreflight.endpoint }).label}</b>{text("captureAiBuiltinOnly", "（均为思源内置 AI，不暗中改道外部网关）")}</p>
                    <p class="ft__smaller">{text("c3_1254_contacts_c4_040", "最终")} {aiPreflight.characters} {text("c3_1254_contacts_c4_041", "字符 /")} {aiPreflight.bytes} {text("c3_1254_contacts_c4_042", "UTF-8 字节；去除联系方式")} {aiPreflight.removed.contacts} {text("c3_1254_contacts_c4_043", "项、元数据")} {aiPreflight.removed.metadata} {text("c3_1254_contacts_c4_044", "项；截断")} {aiPreflight.removed.truncated} {text("c3_1254_contacts_c4_045", "字符")}</p>
                    <details class="ft__smaller">
                        <summary>{text("wb2_techDetails", "技术详情")}</summary>
                        <p>POST {aiPreflight.endpoint}{text("c3_1254_contacts_c4_046", "（旧版宿主自动回退 /api/ai/chatGPT）")}</p>
                        <p>{text("c3_1254_contacts_c4_047", "来源")} {aiPreflight.sourceDocId} · {aiPreflight.sourceKind} {text("c3_1254_contacts_c4_048", "· 字段")} {aiPreflight.fields.join("、")}</p>
                    </details>
                    <label class="lvct-form__item"><span>{text("captureAiFinalPromptLabel", "最终实际发送文本（包含提示词）")}</span><textarea class="b3-text-field fn__block" rows="9" readonly value={aiPreflight.msg}></textarea></label>
                {/if}
                <div class="lvct-form__actions">
                    <button class="b3-button b3-button--cancel" onclick={() => { cancelAi(); aiPreflightOpen = false; }}>{text("captureAiCancelPreflight", "取消，不发送")}</button>
                    <button class="b3-button b3-button--outline" onclick={refreshPreflight} disabled={aiRunning || aiFields.length === 0}>{text("captureAiRegenPreview", "重新生成发送预览")}</button>
                    <button class="b3-button" onclick={confirmAi} disabled={aiRunning || !aiPreflight || aiFields.length === 0}>{text("captureAiConfirmSend", "确认发送本次文本")}</button>
                </div>
            </section>
        {/if}

        <label class="lvct-form__item">
            <span>{text("captureNewNamesLabel", "新人员名单（不在人脉库中，将按名新建；空格/逗号分隔）")}</span>
            <input class="b3-text-field fn__block" type="text" bind:value={newNamesText} placeholder={text("captureNewNamesPlaceholder", "王五 赵六")} />
        </label>

        {#if aiDone && aiCandidates.length > 0}
            <div class="lvct-form__item" aria-label="AI 结构化候选">
                <span><b>{text("captureAiDraftsHeading", "AI 草稿（每项初始未接受，编辑后需再次确认）")}</b></span>
                {#if aiRejected > 0}<p class="ft__smaller">{text("captureAiRejectedNotice", "已丢弃 {n} 个非法或超限候选。", { n: aiRejected })}</p>{/if}
                {#each aiCandidates as candidate (candidate.id)}
                    <section class="lvct-capture__candidate" data-ai-kind={candidate.kind}>
                        <p><b>{candidate.personName || "场合"}</b> · {candidate.kind} / {candidate.field} · {candidate.decision}</p>
                        <details class="ft__smaller">
                            <summary>{text("wb2_techDetails", "技术详情")}</summary>
                            <p>{text("c3_1254_contacts_c4_047", "来源")} {candidate.evidence.sourceKind} · {candidate.evidence.sourceDocId} {text("c3_1254_contacts_c4_049", "· 证据")} {candidate.evidence.status} {text("c3_1254_contacts_c4_050", "· 位置")} {candidate.evidence.start ?? "未知"}</p>
                        </details>
                        <blockquote>{candidate.evidence.quote || "无可核实原文证据；需人工核对。"}</blockquote>
                        {#if candidate.conflict}<p class="ft__smaller lvct-text-danger">{text("c3_1254_contacts_c4_051", "同人同字段存在不同建议，只能接受一项。")}</p>{/if}
                        {#if candidate.kind === "relation"}
                            <p class="ft__smaller">{candidate.personName} ↔ {candidate.personB}（{candidate.value}{text("c3_1254_contacts_c4_052", "）· 仅展示草稿，不写关系或笔记")}</p>
                        {:else}
                            {#if candidate.kind === "followup"}
                                <label class="lvct-form__item"><span>{text("captureFollowUpTitleLabel", "跟进标题")}</span><input class="b3-text-field" bind:value={candidate.title} oninput={() => editCandidate(candidate)} /></label>
                                <label class="lvct-form__item"><span>{text("captureFollowUpDateLabel", "跟进日期")}</span><input class="b3-text-field" type="date" bind:value={candidate.dueDate} oninput={() => editCandidate(candidate)} /></label>
                            {:else}
                                <label class="lvct-form__item"><span>{text("captureSuggestedValueLabel", "建议值")}</span><input class="b3-text-field" bind:value={candidate.value} oninput={() => editCandidate(candidate)} /></label>
                            {/if}
                            {#if candidate.kind !== "occasion" && candidate.targets.length > 0}
                                <label class="lvct-form__item">
                                    <span>{text("wb2_captureTargetLabel", "人物目标")}</span>
                                    <select class="b3-select" bind:value={candidate.selectedDocId} onchange={() => editCandidate(candidate)}>
                                        <option value="">{text("wb2_captureDisambigPending", "待确认，请选择对应联系人")}</option>
                                        {#each candidate.targets as target (target.docId)}
                                            <option value={target.docId}>{target.name}{target.group ? ` · ${target.group}` : ""} · {target.docId} · {target.itemId}</option>
                                        {/each}
                                    </select>
                                </label>
                            {:else if candidate.kind === "profile" || candidate.kind === "followup"}
                                <p class="ft__smaller">{text("wb2_captureUnboundTargetNotice", "新人/未绑定目标草稿会保留，主捕获完成后选择对应联系人才能写入。")}</p>
                            {/if}
                            <button class="b3-button b3-button--outline" onclick={() => decideCandidate(candidate, "accepted")} disabled={!aiCandidateCanAccept(candidate) || candidate.checked}>{text("captureAcceptDraft", "接受本项")}</button>
                        {/if}
                        <button class="b3-button b3-button--cancel" onclick={() => decideCandidate(candidate, "rejected")}>{text("captureRejectDraft", "拒绝本项")}</button>
                    </section>
                {/each}
            </div>
        {/if}
        </div>
        {/if}

        {#if step === 2}
        <div id="lvct-capture-panel-2" role="region" aria-labelledby="lvct-capture-step-2">
        <div class="lvct-form__grid">
            <label class="lvct-form__item">
                <span>{text("captureOccasionDate", "场合日期")}</span>
                <input class="b3-text-field fn__block" type="date" bind:value={date} />
            </label>
            <label class="lvct-form__item">
                <span>{text("capturePlaceLabel", "地点（可选）")}</span>
                <input class="b3-text-field fn__block" type="text" bind:value={place} placeholder={text("capturePlacePlaceholder", "会议室 / 餐厅…")} />
            </label>
        </div>
        <label class="lvct-form__item">
            <span>{text("captureNoteLabel", "备注（可选）")}</span>
            <input class="b3-text-field fn__block" type="text" bind:value={note} placeholder={text("captureNotePlaceholder", "产品发布会")} />
        </label>
        <div class="lvct-form__item">
            <span>{text("captureFactPreserveTitle", "💡 观点或关键事实随路沉淀（可选）")}</span>
            <div style="display: flex; gap: 6px; margin-bottom: 6px; flex-wrap: wrap;">
                <button
                    type="button"
                    class="b3-chip"
                    class:b3-chip--primary={factCategory === "quote"}
                    onclick={() => (factCategory = "quote")}
                >{text("factCatQuote", "💡 观点见解")}</button>
                <button
                    type="button"
                    class="b3-chip"
                    class:b3-chip--primary={factCategory === "preference"}
                    onclick={() => (factCategory = "preference")}
                >{text("factCatPref", "❤️ 喜好忌口")}</button>
                <button
                    type="button"
                    class="b3-chip"
                    class:b3-chip--primary={factCategory === "background"}
                    onclick={() => (factCategory = "background")}
                >{text("factCatBg", "💼 背景经历")}</button>
                <button
                    type="button"
                    class="b3-chip"
                    class:b3-chip--primary={factCategory === "fact"}
                    onclick={() => (factCategory = "fact")}
                >{text("factCatFact", "📌 关键事实")}</button>
            </div>
            <input
                class="b3-text-field fn__block"
                placeholder={text("captureFactPlaceholder", "记录本文提到的核心观点、独到见解或人物事实…")}
                bind:value={factText}
                disabled={running}
            />
            <small class="ft__smaller ft__on-surface">{text("wb2_captureFactHint", "选填。将追加到本次勾选的参与人员及本次新建联系人（带本文来源链接出处）。")}</small>
        </div>

        {#if errorText}
            <!-- D-35：读屏即时播报 + 焦点迁移 -->
            <div class="lvct-form__error" role="alert" tabindex="-1" bind:this={errorEl}>{errorText}</div>
        {/if}

        {#if running}
            <div class="lvct-capture__ai-progress" role="status" aria-live="polite" aria-busy="true">
                <span class="lvct-skeleton" aria-hidden="true"></span>
                {text("captureWritingProgress", "正在写入互动、人脉事项快照、地点和参与人员双链…")}
            </div>
        {/if}

        <div class="lvct-form__actions">
            <button class="b3-button b3-button--cancel" style="border-radius: var(--lv-r-pill, 9999px);" onclick={() => (step = 1)} disabled={running}>{text("captureBackToIdentify", "返回识别")}</button>
            <button class="b3-button b3-button--text" style="border-radius: var(--lv-r-pill, 9999px);" onclick={submit} disabled={running || !hasTarget}>
                {running ? text("captureRecording", "记录中…") : text("captureRecordAndWrite", "记录互动并建立事项双链")}
            </button>
        </div>
        <p class="ft__smaller ft__on-surface lvct-form__hint">
            {text("captureSubmitHint", "将为每位参与者记录一条互动，并关联当日人脉事项（快照）、地点文档、人物文档与本笔记；重复捕获不会重复写入。")}
        </p>
        <p class="ft__smaller ft__on-surface lvct-form__hint">
            {text("captureProjectionPolicy", "变更日期、地点或参与者时，历史互动不改；旧人脉事项快照、旧地点和被移除人物中的插件投影保留，只更新本次目标。纠错请先预览，再删除错误互动并重新记录。")}
        </p>
        </div>
        {:else}
        <div class="lvct-form__actions">
            <button class="b3-button b3-button--cancel" style="border-radius: var(--lv-r-pill, 9999px);" onclick={closeIfIdle}>{text("captureCancel", "取消")}</button>
            <button class="b3-button b3-button--text" style="border-radius: var(--lv-r-pill, 9999px);" onclick={() => (step = 2)} disabled={!hasTarget || aiRunning}>{text("captureNextConfirm", "下一步：确认记录")}</button>
        </div>
        {/if}
    {/if}
</div>

<style>
    .lvct-capture__preflight, .lvct-capture__candidate {
        padding: 12px 14px;
        margin: 8px 0;
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-md, 12px);
        box-shadow: var(--lvct-shadow-1);
        overflow-wrap: anywhere;
    }
    .lvct-capture__preflight {
        border-color: color-mix(in srgb, var(--lv-brand, #ea580c) 35%, var(--lvct-border-subtle));
        border-radius: var(--lvct-r-card, 16px);
        background: var(--lv-brand-soft);
    }
    .lvct-capture__candidate {
        background: var(--lvct-bg-surface);
    }
    .lvct-capture__fields {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-md, 12px);
        padding: 8px 12px;
    }
    .lvct-capture__candidate blockquote {
        margin: 8px 0;
        padding-left: 8px;
        border-left: 2px solid var(--lvct-accent);
        color: var(--lvct-text-2);
    }
</style>
