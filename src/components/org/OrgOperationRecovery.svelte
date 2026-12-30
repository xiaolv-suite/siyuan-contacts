<script lang="ts">
    import { onDestroy, untrack } from "svelte";
    import { RefreshCw, Play, ShieldAlert, CheckCircle2 } from "@lucide/svelte";
    import type { ContactsPluginFacade } from "../../types";
    import type { OrganizationOperationReport } from "../../domain/organization-operations";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { translateText } from "../../domain/translation";
    import { confirmDialog } from "../../libs/confirm-dialog";
    import { useCloseGuard } from "../close-guard";

    let { facade, i18n, refreshKey = 0, disabled = false, onRecovered, onBusyChange }: {
        facade: ContactsPluginFacade;
        i18n?: Readonly<Record<string, string>>;
        refreshKey?: number;
        disabled?: boolean;
        onRecovered?: (docId: string) => void | Promise<void>;
        onBusyChange?: (busy: boolean) => void;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));
    let reports = $state<OrganizationOperationReport[]>([]);
    let errorMessage = $state("");
    let busy = $state(false);
    let actingRequestId = $state<string | null>(null);
    let alive = true;
    let request = 0;
    onDestroy(() => { alive = false; request += 1; onBusyChange?.(false); });
    $effect(() => { onBusyChange?.(busy); });
    useCloseGuard({ busy: () => busy || actingRequestId !== null, dirty: () => false });

    function hasPendingStep(entry: OrganizationOperationReport): boolean {
        return entry.operation.kind === "create"
            ? entry.operation.createState === "pending"
            : entry.operation.titleState === "pending" || entry.operation.markerState === "pending";
    }

    function manualConfirmAvailable(entry: OrganizationOperationReport): boolean {
        if (!hasPendingStep(entry)) return false;
        if (entry.operation.kind === "create" && !entry.operation.docId) return false;
        const service = (facade as any).orgService;
        return typeof (facade as any).confirmOrganizationOperation === "function"
            || typeof service?.confirmOrganizationOperation === "function";
    }

    function manualAbandonAvailable(entry: OrganizationOperationReport): boolean {
        if (!hasPendingStep(entry)) return false;
        const service = (facade as any).orgService;
        return typeof (facade as any).abandonOrganizationOperation === "function"
            || typeof service?.abandonOrganizationOperation === "function";
    }

    async function actManual(requestId: string, mode: "confirm" | "abandon"): Promise<void> {
        if (busy || disabled || actingRequestId) return;
        const entry = reports.find((item) => item.operation.requestId === requestId);
        if (!entry) return;
        const service = (facade as any).orgService;
        const action = mode === "confirm"
            ? (typeof (facade as any).confirmOrganizationOperation === "function"
                ? () => (facade as any).confirmOrganizationOperation(requestId)
                : service?.confirmOrganizationOperation
                    ? () => service.confirmOrganizationOperation(requestId)
                    : null)
            : (typeof (facade as any).abandonOrganizationOperation === "function"
                ? () => (facade as any).abandonOrganizationOperation(requestId)
                : service?.abandonOrganizationOperation
                    ? () => service.abandonOrganizationOperation(requestId)
                    : null);
        if (!action) return;
        const confirmed = await confirmDialog({
            title: mode === "confirm"
                ? text("wc2_orgRecoveryConfirmTitle", "人工确认已处理")
                : text("wc2_orgRecoveryAbandonTitle", "放弃未完成操作"),
            message: mode === "confirm"
                ? text("wc2_orgRecoveryConfirmMsg", "请确认你已在思源中人工核对「{name}」的组织文档与标题/标记，并已将断点标记为已处理；此操作不发送任何文档写入。", { name: entry.operation.name })
                : text("wc2_orgRecoveryAbandonMsg", "将只从待处理断点清单移除「{name}」的原请求，不删除组织文档、成员记录或既有正文；确定放弃吗？", { name: entry.operation.name }),
            confirmLabel: mode === "confirm"
                ? text("wc2_orgRecoveryConfirmBtn", "人工确认已处理")
                : text("wc2_orgRecoveryAbandonBtn", "放弃未完成操作"),
            cancelLabel: text("cancel", "取消"),
            danger: mode === "abandon",
        });
        if (!confirmed || !alive) return;
        const currentRequest = ++request;
        actingRequestId = requestId;
        busy = true;
        errorMessage = "";
        try {
            const result = await action();
            if (!alive || currentRequest !== request) return;
            if (mode === "abandon") {
                reports = reports.filter((item) => item.operation.requestId !== requestId);
            } else {
                reports = reports.map((item) => item.operation.requestId === requestId ? result : item);
                if (result.status === "complete" && result.docId) await onRecovered?.(result.docId);
            }
        } catch (error) {
            if (alive && currentRequest === request) errorMessage = requestErrorMessage(error);
        } finally {
            if (alive) {
                actingRequestId = null;
                if (currentRequest === request) busy = false;
            }
        }
    }

    async function readPending(): Promise<void> {
        if (!facade.listPendingOrganizationOperations) return;
        const currentRequest = ++request;
        busy = true;
        try {
            const next = await facade.listPendingOrganizationOperations();
            if (!alive || currentRequest !== request) return;
            reports = next;
            errorMessage = "";
        } catch (error) {
            if (alive && currentRequest === request) errorMessage = requestErrorMessage(error);
        } finally {
            if (alive && currentRequest === request) busy = false;
        }
    }

    $effect(() => {
        void refreshKey;
        untrack(() => { void readPending(); });
    });

    async function act(requestId: string, resume: boolean): Promise<void> {
        if (busy || disabled || actingRequestId) return;
        const action = resume ? facade.resumeOrganizationOperation : facade.inspectOrganizationOperation;
        if (!action) return;
        const currentRequest = ++request;
        actingRequestId = requestId;
        busy = true;
        errorMessage = "";
        try {
            const result = await action.call(facade, requestId);
            if (!alive || currentRequest !== request) return;
            reports = reports.map((entry) => entry.operation.requestId === requestId ? result : entry);
            if (result.status === "complete" && result.docId) await onRecovered?.(result.docId);
        } catch (error) {
            if (alive && currentRequest === request) errorMessage = requestErrorMessage(error);
        } finally {
            if (alive) {
                actingRequestId = null;
                if (currentRequest === request) busy = false;
            }
        }
    }

    function stepInfo(state: string): { label: string; tone: "verified" | "pending" | "rejected" | "idle" } {
        if (state === "verified") return { label: "已核实", tone: "verified" };
        if (state === "pending") return { label: "发送结果未知", tone: "pending" };
        if (state === "rejected") return { label: "明确未执行", tone: "rejected" };
        return { label: "尚未发送", tone: "idle" };
    }
</script>

{#if facade.listPendingOrganizationOperations && (reports.length || errorMessage)}
    <section class="lvct-org-recovery" aria-label="组织操作续做" aria-busy={busy}>
        <div class="lvct-org-recovery__header">
            <div class="lvct-org-recovery__title-wrap">
                <ShieldAlert size={16} strokeWidth={1.6} class="ft__primary" />
                <strong class="lvct-org-recovery__title">{text("c3_1254_contacts_org_072", "组织操作续做")}</strong>
            </div>
            <button
                type="button"
                class="b3-button b3-button--outline lvct-org-recovery__pill-btn"
                disabled={busy || disabled || !!actingRequestId}
                onclick={() => void readPending()}
            >
                <RefreshCw size={12} strokeWidth={1.6} />
                <span>{busy && !actingRequestId ? "核实中…" : "只读核实待处理操作"}</span>
            </button>
        </div>
        <p class="lvct-org-recovery__desc">{text("c3_1254_contacts_org_073", "重开窗口先只读核实原请求。未知结果不会再次创建或改写；继续只补尚未发送或明确拒绝的步骤。")}</p>
        {#if errorMessage}<p class="lvct-form__error" role="alert">{errorMessage}</p>{/if}
        {#each reports as entry (entry.operation.requestId)}
            {@const isThisActing = actingRequestId === entry.operation.requestId}
            <article class="lvct-org-recovery__entry" data-request-id={entry.operation.requestId}>
                <div class="lvct-org-recovery__entry-header">
                    <strong class="lvct-org-recovery__entry-title">
                        {entry.operation.kind === "create" ? "创建" : "改名"}：{entry.operation.name}
                    </strong>
                    {#if entry.status === "complete"}
                        <span class="lvct-org-step-tag lvct-org-step--verified">
                            <CheckCircle2 size={11} strokeWidth={1.6} />
                            {text("fuStatusDone", "已完成")}
                        </span>
                    {/if}
                </div>
                <details class="lvct-org-recovery__advanced">
                    <summary class="ft__smaller">{text("wc2_advancedDetails", "高级详情：请求与文档 ID")}</summary>
                    <div class="lvct-org-recovery__meta ft__smaller">
                        <span>{text("wc2_orgRecoveryRequestId", "请求：")}<code>{entry.operation.requestId}</code></span>
                        <span>{text("wc2_orgRecoveryDocId", "文档：")}<code>{entry.docId || text("wc2_orgRecoveryDocUnknown", "尚未核实")}</code></span>
                    </div>
                </details>
                <div class="lvct-org-recovery__steps">
                    {#if entry.operation.kind === "create"}
                        {@const step = stepInfo(entry.operation.createState)}
                        <div class="lvct-org-recovery__step-row">
                            <span class="lvct-org-recovery__step-name">{text("c3_1254_contacts_org_074", "创建状态：")}</span>
                            <span class="lvct-org-step-tag lvct-org-step--{step.tone}">{step.label}</span>
                        </div>
                    {:else}
                        <div class="lvct-org-recovery__step-row">
                            <span class="lvct-org-recovery__step-name">{text("c3_1254_contacts_org_075", "原标题：")}</span>
                            <span>{entry.operation.originalName}</span>
                        </div>
                        {@const titleStep = stepInfo(entry.operation.titleState)}
                        {@const markerStep = stepInfo(entry.operation.markerState)}
                        <div class="lvct-org-recovery__step-row">
                            <span class="lvct-org-recovery__step-name">{text("c3_1254_contacts_org_076", "标题状态：")}</span>
                            <span class="lvct-org-step-tag lvct-org-step--{titleStep.tone}">{titleStep.label}</span>
                            <span class="lvct-org-recovery__step-name" style="margin-left: 8px;">{text("c3_1254_contacts_org_077", "标记状态：")}</span>
                            <span class="lvct-org-step-tag lvct-org-step--{markerStep.tone}">{markerStep.label}</span>
                        </div>
                    {/if}
                </div>
                {#if entry.message}
                    <p class="lvct-org-recovery__status-msg" role="status">{entry.message}</p>
                {/if}
                <div class="lvct-org-recovery__entry-actions">
                    <button
                        type="button"
                        class="b3-button b3-button--outline lvct-org-recovery__pill-btn"
                        disabled={busy || disabled || isThisActing}
                        onclick={() => void act(entry.operation.requestId, false)}
                    >
                        <RefreshCw size={12} strokeWidth={1.6} />
                        <span>{isThisActing ? "正在核实…" : "只读核实原请求"}</span>
                    </button>
                    {#if entry.canResume && facade.resumeOrganizationOperation}
                        <button
                            type="button"
                            class="b3-button lvct-org-recovery__pill-btn"
                            disabled={busy || disabled || isThisActing}
                            onclick={() => void act(entry.operation.requestId, true)}
                        >
                            <Play size={12} strokeWidth={1.6} />
                            <span>{isThisActing ? "正在续做…" : "继续未完成步骤"}</span>
                        </button>
                    {/if}
                    {#if manualConfirmAvailable(entry)}
                        <button
                            type="button"
                            class="b3-button b3-button--outline lvct-org-recovery__pill-btn"
                            disabled={busy || disabled || isThisActing}
                            onclick={() => void actManual(entry.operation.requestId, "confirm")}
                        >
                            <CheckCircle2 size={12} strokeWidth={1.6} />
                            <span>{text("wc2_orgRecoveryConfirmBtn", "人工确认已处理")}</span>
                        </button>
                    {/if}
                    {#if manualAbandonAvailable(entry)}
                        <button
                            type="button"
                            class="b3-button b3-button--cancel lvct-org-recovery__pill-btn"
                            disabled={busy || disabled || isThisActing}
                            onclick={() => void actManual(entry.operation.requestId, "abandon")}
                        >
                            <span>{text("wc2_orgRecoveryAbandonBtn", "放弃未完成操作")}</span>
                        </button>
                    {/if}
                </div>
            </article>
        {/each}
    </section>
{/if}

<style>
    .lvct-org-recovery {
        box-sizing: border-box;
        padding: 16px 18px;
        background: var(--lvct-bg-app, rgba(0, 0, 0, 0.02));
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 12px);
        box-shadow: 0 1px 3px rgba(28, 24, 21, 0.02);
        margin-bottom: 16px;
    }
    .lvct-org-recovery__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        margin-bottom: 6px;
    }
    .lvct-org-recovery__title-wrap {
        display: flex;
        align-items: center;
        gap: 6px;
    }
    .lvct-org-recovery__title {
        font-size: 14px;
        font-weight: 600;
        color: var(--lvct-text-1);
    }
    .lvct-org-recovery__desc {
        font-size: 12px;
        color: var(--lvct-text-3);
        line-height: 1.5;
        margin: 0 0 10px 0;
    }
    .lvct-org-recovery__entry {
        box-sizing: border-box;
        padding: 14px 16px;
        margin-top: 12px;
        background: var(--lvct-bg-surface);
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 12px);
        box-shadow: 0 2px 8px rgba(28, 24, 21, 0.03);
        overflow-wrap: anywhere;
    }
    .lvct-org-recovery__entry-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 6px;
    }
    .lvct-org-recovery__entry-title {
        font-size: 13px;
        font-weight: 600;
    }
    .lvct-org-recovery__meta {
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        color: var(--lvct-text-3);
        margin-bottom: 8px;
    }
    .lvct-org-recovery__meta code {
        font-size: 12px;
        padding: 1px 4px;
        border-radius: 4px;
        background: var(--lvct-bg-app, rgba(0, 0, 0, 0.04));
    }
    .lvct-org-recovery__steps {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-bottom: 8px;
    }
    .lvct-org-recovery__step-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        font-size: 12px;
    }
    .lvct-org-recovery__step-name {
        color: var(--lvct-text-3);
    }
    .lvct-org-step-tag {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 8px;
        border-radius: var(--lv-r-pill, 9999px);
        font-size: 12px;
        font-weight: 500;
        background: var(--lvct-bg-canvas, rgba(0, 0, 0, 0.04));
    }
    .lvct-org-step-tag::before {
        content: "";
        display: inline-block;
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: currentColor;
        forced-color-adjust: none;
    }
    .lvct-org-step--verified {
        color: var(--lvct-accent-text);
    }
    .lvct-org-step--pending {
        color: var(--lv-data-amber);
    }
    .lvct-org-step--rejected {
        color: var(--lvct-danger);
    }
    .lvct-org-step--idle {
        color: var(--lvct-text-3);
    }
    .lvct-org-recovery__status-msg {
        font-size: 12px;
        line-height: 1.4;
        margin: 6px 0 10px;
        padding: 6px 10px;
        border-radius: 8px;
        background: var(--lvct-bg-app, rgba(0, 0, 0, 0.03));
        color: var(--lvct-text-2);
    }
    .lvct-org-recovery__entry-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-top: 8px;
    }
    .lvct-org-recovery__advanced {
        margin: 2px 0 8px;
    }
    .lvct-org-recovery__advanced > summary {
        cursor: pointer;
        color: var(--lvct-text-3);
    }
    .lvct-org-recovery__pill-btn {
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        border-radius: var(--lv-r-pill, 9999px) !important;
        padding: 4px 12px;
        min-height: 32px;
        font-size: 12px;
        transition: transform 0.15s ease, background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease, color 0.15s ease, opacity 0.15s ease;
    }
    .lvct-org-recovery__pill-btn::after {
        content: "";
        position: absolute;
        top: 50%;
        left: 0;
        right: 0;
        height: 44px;
        transform: translateY(-50%);
        border-radius: inherit;
    }
</style>
