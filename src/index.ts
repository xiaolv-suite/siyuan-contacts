/**
 * 小驴人脉插件入口（微内核）：生命周期、UI 挂载与门面扩展。
 * 业务编排在 services/，内核交互在 api/，自管数据在 data/，纯函数在 domain/。
 */
import { Plugin, getFrontend, Dialog } from "siyuan";
import * as siyuanNamespace from "siyuan";
import * as svelteNamespace from "svelte";
import * as svelteInternalClientNamespace from "svelte/internal/client";
import * as svelteReactivityNamespace from "svelte/reactivity";
import * as lvNoticeKitNamespace from "./libs/lv-notice-kit";
import { installContactsSharedHost } from "./libs/contacts-shared-host";
import "./libs/shared-kit-shell-share";
import { loadContactsChunk } from "./libs/chunk-loader";
const contactsSharedGlobals = {
    __lvSiyuan: siyuanNamespace,
    __lvContactsNoticeKit: lvNoticeKitNamespace,
    __lvContactsSvelte: svelteNamespace,
    __lvContactsSvelteInternalClient: svelteInternalClientNamespace,
    __lvContactsSvelteInitOperations: {},
    __lvContactsSvelteReactivity: svelteReactivityNamespace,
};
if (typeof window !== "undefined") {
    Object.assign(window, contactsSharedGlobals);
    Object.assign(globalThis, contactsSharedGlobals);
    installContactsSharedHost();
} else {
    Object.assign(globalThis, contactsSharedGlobals);
    installContactsSharedHost();
}
import "./index.scss";
import { installLvNoticeRuntime, lvNotify, lvActivity, lvBackup, lvOmnisearch, lvSnapshotVault } from "./libs/lv-notice-kit";
import { installLvAiGateRuntime } from "./libs/lv-ai-gate";
import { installLvUiPrefsRuntime } from "./libs/lv-ui-prefs";
import { disposeWave4CanaryShim, initWave4CanaryShim } from "./libs/wave4-canary-shim";
import { registerContactsSnapshotVault, scheduleContactsAutoBackup } from "./services/snapshot-vault";
import { LV_CONTACTS_ICONS } from "./libs/plugin-icons";
import { registerRaikiriWidget } from "./panels/raikiri-widget";
import { bindSelfIdentityStorage } from "./data/self-identity";
import { pruneExpiredTrashAndPersist } from "./data/trash";
import { bindOrgMembershipStorage } from "./data/org-membership";
import { bindPeopleProfileStorage } from "./services/people-profiles";
import { bindContactAliasStorage } from "./services/contact-aliases";
import { readSettingsState } from "./services/init";
import { runSyncHotRefresh, type SyncHotRefreshResult } from "./services/sync-hot-refresh";
import { onStorageConflict as subscribeStorageConflict, type StorageConflictInfo } from "./data/storage";
import { registerDoctorBudgetFacts, registerDoctorChecks } from "./libs/lv-en-wire";
import { contactEncryptedNotebooks } from "./services/encrypted-notebook";
import { CADENCE_TIERS } from "./domain/cadence";
import { configureCloseGuardI18n } from "./components/close-guard";
import { probeSettingsAnchor } from "./services/settings-health";
import { initExternalBridge, disposeExternalBridge } from "./bridge/external-bridge";
import { MCP_CONTACTS_CHANGED_EVENT, isMcpContactsChangedNotice } from "./domain/mcp-write";
import { StripController } from "./panels/strip-controller";
import { updateStrip } from "./panels/person-panel";
import { disposeDataEventsBridge, emitDataChanged, emitWorkspaceState, subscribeDataChanged, type DataChangeDetail } from "./libs/data-events";
import { DisposerRegistry } from "./libs/disposer";
import { schedulePersonDocMirror, disposeDocMirrorScheduler } from "./services/doc-mirror";
import { scheduleIdleDataSovereigntyAutoHeal, cancelIdleDataSovereigntyAutoHeal } from "./services/data-sovereignty-backfill";
import { safePerfMark, safePerfMeasure } from "./shared/perf";
import { requestErrorMessage } from "./shared/error-presenter";
import { PLUGIN_VERSION, SETTINGS_STORAGE_KEY, type ContactsSettings } from "./domain/model";
import type { ContactSummary } from "./domain/person";
import { DEFAULT_VIEW_PREFERENCES, VIEW_PREFERENCES_STORAGE_KEY, type ViewPreferences } from "./domain/preferences";
import { createLifecycleToken, type LifecycleToken } from "./domain/lifecycle";
import type { ContactsPluginFacade, WorkbenchView } from "./types";
import type { WorkspaceState } from "./domain/workspace-state";
import { OrganizationService } from "./services/org-service";
import { KinshipService, bindContactKinshipStorage } from "./services/kinship-service";
import { loadViewPreferences as loadViewPreferencesService, saveViewPreferences as saveViewPreferencesService, createPreferenceRequests } from "./services/preferences";
import { invalidateRoster, registerRelatedDocId } from "./services/roster";
if (typeof globalThis !== "undefined") {
    (globalThis as any).__lvCtRegisterRelatedDoc = registerRelatedDocId;
}
import { dismissReminder } from "./data/reminder-dismissals";
import { toLocalDateKey } from "./domain/interactions";
import { ECOSYSTEM_EVENTS, subscribeEcosystemEvent } from "./libs/ecosystem-bridge-kit";
import { clearContactsBridgeCallerProof, initContactsBridgeCallerProof } from "./services/bridge-caller-proof";
import { contactFacadeMethods } from "./services/contact-facade-methods";
import { uiCoordinatorMethods } from "./panels/ui-coordinator";
import { flushPendingCheckinReconcile } from "./services/checkin-reconcile";
import { configureContactsI18n, t as tx } from "./shared/i18n-runtime";

function notify(msg: string, timeout = 3000, type: "info" | "error" = "info"): void {
    if (type === "error") {
        lvNotify.card({ source: "小驴人脉", title: "小驴人脉提示", message: msg, level: "error", duration: Math.max(timeout, 6000) });
    } else {
        lvNotify.capsule({ source: "小驴人脉", message: msg, duration: timeout });
    }
}

export default class LvContactsPlugin extends Plugin {
    [key: string]: any;

    settings: ContactsSettings | null = null;
    recoverySettings: ContactsSettings | null = null;
    workspaceState: WorkspaceState = { kind: "uninitialized" };
    viewPreferences: ViewPreferences = DEFAULT_VIEW_PREFERENCES;
    isMobile = false;
    lifecycleToken: LifecycleToken = createLifecycleToken();
    followupDueCount = 0;
    lastRosterForCitySync: ContactSummary[] = [];
    topBarElement?: HTMLElement;
    sandboxTopBarElement?: HTMLElement;

    private disposer = new DisposerRegistry();
    ownedDialogDisposers = new Set<() => void>();
    tabDisposers = new Set<() => void>();
    tabMounts = new Map<Element, LifecycleToken>();
    workbenchDialog: Dialog | null = null;
    workbenchDialogToken: LifecycleToken | null = null;
    dialogInstance: any = null;
    requestedWorkbenchView?: WorkbenchView;
    launchpadCleaner?: () => void;
    omnisearchCleaner?: () => void;
    backupCleaner?: () => void;
    vaultCleaner?: () => void;
    noticeHubCleaner?: () => void;
    eventCleanup: (() => void) | null = null;
    viewRequestTimer = 0;
    startupTimer = 0;
    dataChangeTimer = 0;
    dataChangeRequest = 0;
    preferencesActive = true;
    preferencesEpoch = 0;
    preferenceRequests: any = null;
    preferencesVerified = false;
    private layoutReady = false;
    private workspaceStateReloadPromise: Promise<WorkspaceState> | null = null;
    private workspaceStateReloadVersion = 0;
    private syncRetryTimer = 0;
    private syncRetryAttempts = 0;
    private syncRefreshInFlight: Promise<SyncHotRefreshResult> | null = null;
    private lastStorageConflictToastAt = 0;

    /** 写前乐观锁冲突：自动触发 sync-end 指纹热刷新，并节流提示用户已拦截旧数据覆盖。 */
    private readonly onStorageConflict = (info: StorageConflictInfo): void => {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive) return;
        void this.handleSyncEnd().catch((err) => console.warn("[LvContacts] 冲突后热刷新失败:", err));
        const now = Date.now();
        if (now - this.lastStorageConflictToastAt > 5000) {
            this.lastStorageConflictToastAt = now;
            lvNotify.capsule({
                source: "小驴人脉",
                message: `检测到另一设备已更新「${info.key}」，已拦截本次旧数据写入并自动刷新`,
                duration: 3800,
            });
        }
    };

    /** 同步结束/失败后的业务级热刷新：只对磁盘指纹确实变化的键刷新，无变化 0 重载 0 广播。 */
    handleSyncEnd(): Promise<SyncHotRefreshResult> {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive) {
            return Promise.resolve({ refreshedKeys: [], unchangedKeys: [] });
        }
        if (this.syncRefreshInFlight) return this.syncRefreshInFlight;
        const run = runSyncHotRefresh(this, {
            isActive: () => this.isLifecycleActive(lifecycleToken) && this.preferencesActive,
            onRefresh: async (_changes, changedKeys) => {
                if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive) return;
                invalidateRoster();
                const changedSet = new Set(changedKeys);
                if (changedSet.has(SETTINGS_STORAGE_KEY)) {
                    await this.reloadWorkspaceState();
                }
                if (changedSet.has(VIEW_PREFERENCES_STORAGE_KEY)) {
                    await this.loadViewPreferences();
                }
                if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive) return;
                this.emitDataChanged({ topics: ["all"], preferencesRevision: this.viewPreferences.revision });
            },
        }).finally(() => {
            if (this.syncRefreshInFlight === run) this.syncRefreshInFlight = null;
        });
        this.syncRefreshInFlight = run;
        return run;
    }

    emitDataChanged(payload: Omit<DataChangeDetail, "revision"> = {}) {
        if (this.isLifecycleActive(this.lifecycleToken)) emitDataChanged(payload, this.lifecycleToken);
    }

    /** 受控写入 MCP 写/回滚后的内核广播监听：失效名册缓存并通知窗口内页面重读。 */
    private readonly onMcpContactsChanged = (notice: unknown): void => {
        if (!isMcpContactsChangedNotice(notice)) return;
        if (!this.isLifecycleActive(this.lifecycleToken)) return;
        try { invalidateRoster(); } catch { /* ignore */ }
        this.emitDataChanged({ topics: ["people"], docIds: [notice.docId] });
    };

    bindMcpWriteSync() {
        try {
            const rpc = (this as any).kernel?.rpc;
            if (rpc && typeof rpc.bind === "function") rpc.bind(MCP_CONTACTS_CHANGED_EVENT, this.onMcpContactsChanged);
        } catch { /* 广播绑定失败不影响插件其余生命周期 */ }
    }

    unbindMcpWriteSync() {
        try {
            const rpc = (this as any).kernel?.rpc;
            if (rpc && typeof rpc.unbind === "function") rpc.unbind(MCP_CONTACTS_CHANGED_EVENT, this.onMcpContactsChanged);
        } catch { /* ignore */ }
    }

    private createServiceHost() {
        const plugin = this;
        return {
            plugin,
            get settings() { return plugin.settings; },
            get lifecycleToken() { return plugin.lifecycleToken; },
            isLifecycleActive: (token?: LifecycleToken) => plugin.isLifecycleActive(token),
            getWorkspaceStateKind: () => plugin.workspaceState.kind,
            emitDataChanged: (payload: Omit<DataChangeDetail, "revision">) => plugin.emitDataChanged(payload),
        };
    }

    readonly orgService = new OrganizationService(this.createServiceHost());
    readonly kinshipService = new KinshipService(this.createServiceHost());
    stripController!: StripController;

    private createPreferenceRequests(token: LifecycleToken): any {
        return createPreferenceRequests({
            load: () => loadViewPreferencesService(this),
            save: (preferences, baseline) => saveViewPreferencesService(this, preferences, baseline),
            apply: (preferences) => {
                if (!this.isLifecycleActive(token)) return;
                this.viewPreferences = preferences;
                this.preferencesVerified = true;
            },
            saved: (preferences) => emitDataChanged({ preferencesRevision: preferences.revision }, token),
        });
    }

    private isLifecycleActive(token: LifecycleToken = this.lifecycleToken): boolean {
        return this.lifecycleToken === token && token.isAlive();
    }

    /** EN-wire Wave 1b：只读 Doctor 探针 + 预算事实，不改动任何业务数据。 */
    private registerEnwireDoctor(settings: ContactsSettings): void {
        const statusOf = (ok: boolean, skipped = false): "ok" | "fail" | "skipped" => (skipped ? "skipped" : ok ? "ok" : "fail");
        registerDoctorChecks([
            {
                id: "contacts-greeting-scope",
                title: "待问候口径",
                run: () => ({
                    id: "contacts-greeting-scope", title: "待问候口径",
                    status: Number.isInteger(this.followupDueCount) && this.followupDueCount >= 0 ? "ok" : "warn",
                    summary: `待问候/跟进 ${this.followupDueCount} 人 · 逾期≥14 天或从未联系计入`,
                    details: [`周期档位：${CADENCE_TIERS.map((tier) => `${tier.key}=${tier.days}天`).join("、")}`],
                    safeForExport: true,
                }),
            },
            {
                id: "contacts-encrypted-target",
                title: "加密本写入目标",
                run: () => {
                    const cached = contactEncryptedNotebooks.encryptedNotebookIDs();
                    const hit = cached.includes(settings.notebookId);
                    return {
                        id: "contacts-encrypted-target", title: "加密本写入目标",
                        status: statusOf(!hit, cached.length === 0),
                        summary: cached.length === 0 ? "加密本缓存未加载，暂无法判定" : hit ? "写入目标指向加密本" : "写入目标不是加密本",
                        details: [`已缓存加密本：${cached.length} 个`],
                        safeForExport: true,
                    };
                },
            },
            {
                id: "contacts-graph-chunk",
                title: "图谱分包",
                run: () => {
                    const loaded = Boolean((window as any).__lvChunks?.["siyuan-contacts:relation-graph"]);
                    return {
                        id: "contacts-graph-chunk", title: "图谱分包",
                        status: loaded ? "ok" : "skipped",
                        summary: loaded ? "关系图谱分包已装载" : "关系图谱分包未装载（按需懒加载）",
                        safeForExport: true,
                    };
                },
            },
        ]);
        const entry = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
            .find((item) => item.name.includes("/plugins/siyuan-contacts/") && item.name.endsWith("index.js"));
        const gzipBytes = Number(entry?.encodedBodySize || entry?.transferSize || 0);
        if (gzipBytes > 0) {
            // 与 bundle-budget.json 同源（发布脚本会校验 dist 体积；此处仅供 Doctor 展示余量）。
            const hardMaxBytes = 760000;
            /* 与 bundle-budget.json ratchetBaselineBytes(686065) × (1 + 2%) 对齐，避免 Doctor 展示过期基线 */
            const ratchetBytes = Math.floor(686065 * 1.02);
            registerDoctorBudgetFacts([{ name: "siyuan-contacts/index.js", gzipBytes, hardMaxBytes, ratchetBytes }]);
        }
    }

    async onload() {
        if (typeof document !== "undefined" && document.head && typeof document.head.appendChild === "function") {
            void loadContactsChunk("diary-footprint").catch(() => undefined);
        }
        safePerfMark("lvct-onload-start");
        configureContactsI18n(this.i18n);
        this.disposeLifecycle();
        initContactsBridgeCallerProof(this);
        this.disposer = new DisposerRegistry();
        // KIT-10：共享 kit 显式 owner 安装（随 disposer 统一释放）
        this.disposer.add(installLvAiGateRuntime("siyuan-contacts"));
        this.disposer.add(installLvUiPrefsRuntime("siyuan-contacts"));
        this.disposer.add(installLvNoticeRuntime("siyuan-contacts"));
        // 启动接入不阻塞 onload：有 runtime 共享、缺失/异常静默降级。
        void initWave4CanaryShim({
            pluginId: this.name || "siyuan-contacts",
            pluginVersion: PLUGIN_VERSION,
            kitVersion: PLUGIN_VERSION,
        }).catch(() => undefined);
        this.disposer.add(() => disposeWave4CanaryShim());
        this.stripController = new StripController(
            () => ({ plugin: this, settings: this.settings, i18n: this.i18n, lifecycleToken: this.lifecycleToken, stripController: this.stripController }),
            updateStrip,
        );
        this.disposer.add(() => this.stripController.dispose());
        this.disposer.add(() => this.kinshipService.dispose());
        this.lifecycleToken = createLifecycleToken();
        const lifecycleToken = this.lifecycleToken;
        this.requestedWorkbenchView = undefined;
        this.preferencesActive = true;
        this.preferencesVerified = false;
        const preferencesEpoch = ++this.preferencesEpoch;
        this.preferenceRequests = this.createPreferenceRequests(lifecycleToken);
        const frontend = getFrontend();
        this.isMobile = frontend === "mobile" || frontend === "browser-mobile";
        bindSelfIdentityStorage(this);
        bindOrgMembershipStorage(this);
        lifecycleToken.onDispose(bindPeopleProfileStorage(this));
        lifecycleToken.onDispose(bindContactAliasStorage(this));
        lifecycleToken.onDispose(bindContactKinshipStorage(this));
        lifecycleToken.onDispose(() => disposeDocMirrorScheduler());

        const handleOpenManagedSectionReview = () => {
            if (!this.isLifecycleActive(lifecycleToken)) return;
            this.openWorkbench("settings");
        };
        window.addEventListener("lvct:managed-section-review-open", handleOpenManagedSectionReview);
        lifecycleToken.onDispose(() => window.removeEventListener("lvct:managed-section-review-open", handleOpenManagedSectionReview));

        // T-P0-02c：写前乐观锁冲突回调 + sync-end / sync-fail 指纹热刷新（eventBus 与 window 双入口）。
        lifecycleToken.onDispose(subscribeStorageConflict(this, this.onStorageConflict));
        const onSyncSettled = () => {
            if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive) return;
            void this.handleSyncEnd().catch((err) => console.warn("[LvContacts] 同步结束热刷新异常", err));
        };
        for (const eventName of ["sync-end", "sync-fail"] as const) {
            if (typeof this.eventBus?.on === "function") this.eventBus.on(eventName, onSyncSettled);
            if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
                window.addEventListener(eventName, onSyncSettled);
            }
            lifecycleToken.onDispose(() => {
                try { this.eventBus?.off?.(eventName, onSyncSettled); } catch { /* ignore */ }
                try { if (typeof window !== "undefined") window.removeEventListener(eventName, onSyncSettled); } catch { /* ignore */ }
            });
        }

        this.backupCleaner = lvBackup.register("siyuan-contacts", async () => this.dumpData(), async (data) => this.restoreData(data));
        lifecycleToken.onDispose(() => { this.backupCleaner?.(); this.backupCleaner = undefined; });
        this.vaultCleaner = registerContactsSnapshotVault(this, {
            onMerged: () => {
                invalidateRoster();
                void this.reloadWorkspaceState().catch(() => {});
                this.emitDataChanged({ topics: ["all"] });
            },
        });
        lifecycleToken.onDispose(() => { this.vaultCleaner?.(); this.vaultCleaner = undefined; });
        this.registerLaunchpad();
        lifecycleToken.onDispose(() => { this.launchpadCleaner?.(); this.launchpadCleaner = undefined; });
        this.omnisearchCleaner = lvOmnisearch.registerProvider("siyuan-contacts", async (keyword) => this.searchOmniContacts(keyword));
        lifecycleToken.onDispose(() => { this.omnisearchCleaner?.(); this.omnisearchCleaner = undefined; });
        lvActivity.getTodayRecords();

        lifecycleToken.onDispose(subscribeDataChanged((change) => {
            if (change.docIds) change.docIds.forEach((docId) => schedulePersonDocMirror(this, docId));
            if (change.topics?.length || change.docIds?.length) scheduleContactsAutoBackup(60000);
            if (this.isLifecycleActive(lifecycleToken) && this.preferencesActive
                && this.settings && this.workspaceState.kind === "ready"
                && (change.docIds?.length || change.topics?.some((topic) => topic === "people" || topic === "all"))) {
                this.scheduleFollowupBadgeRefresh?.();
            }
        }));

        this.addIcons(LV_CONTACTS_ICONS);
        configureCloseGuardI18n(this.i18n);

        await this.reloadWorkspaceState();
        if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive || preferencesEpoch !== this.preferencesEpoch) return;
        if (this.settings && this.workspaceState.kind === "ready") {
            this.registerEnwireDoctor(this.settings);
            this.onWorkspaceReadyRefreshed();
            const cancelAutoHeal = scheduleIdleDataSovereigntyAutoHeal(this, this.settings, 180_000);
            lifecycleToken.onDispose(cancelAutoHeal);
            this.disposer.add(cancelAutoHeal);
            const cancelFamilyInit = this.kinshipService.scheduleDefaultFamilyInit(this.settings, 3000);
            lifecycleToken.onDispose(cancelFamilyInit);
            this.disposer.add(cancelFamilyInit);
        }

        safePerfMark("lvct-view-prefs-start");
        try {
            await this.loadViewPreferences();
        } catch (error) {
            if (this.isLifecycleActive(lifecycleToken) && this.preferencesActive && preferencesEpoch === this.preferencesEpoch) {
                const errMsg = requestErrorMessage(error);
                notify(tx("toast.prefReadFailed", "偏好读取失败，当前值尚未核实：${err}").replace("${err}", errMsg), 6000, "error");
            }
        }
        safePerfMark("lvct-view-prefs-end");
        safePerfMeasure("lvct-view-prefs", "lvct-view-prefs-start", "lvct-view-prefs-end");
        if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive || preferencesEpoch !== this.preferencesEpoch) return;

        this.registerWorkbenchTab(lifecycleToken);

        this.addCommand({
            langKey: "openWorkbench",
            callback: () => { if (this.isLifecycleActive(lifecycleToken)) this.openWorkbench(); },
        });
        this.addCommand({
            langKey: "captureFromNote",
            callback: () => { if (this.isLifecycleActive(lifecycleToken)) this.captureFromCurrentNote(); },
        });

        const onMenuContent = (event: any) => { if (this.isLifecycleActive(lifecycleToken)) this.onMenuContent(event); };
        const onProtyleEvent = (event: any) => { if (this.isLifecycleActive(lifecycleToken)) this.onProtyleEvent(event); };
        const onProtyleDestroyed = (event: any) => { if (this.isLifecycleActive(lifecycleToken)) this.onProtyleDestroyed(event); };
        this.eventBus.on("open-menu-content", onMenuContent);
        this.eventBus.on("loaded-protyle-static", onProtyleEvent);
        this.eventBus.on("loaded-protyle-dynamic", onProtyleEvent);
        this.eventBus.on("switch-protyle", onProtyleEvent);
        this.eventBus.on("destroy-protyle", onProtyleDestroyed as any);

        initExternalBridge(this, () => this.settings);
        this.bindMcpWriteSync();
        const unsubs = [
            subscribeEcosystemEvent(ECOSYSTEM_EVENTS.CHECKIN_RECORDED, () => {
                if (this.isLifecycleActive(lifecycleToken) && this.preferencesActive) this.onDataChanged();
            }),
            subscribeEcosystemEvent<Record<string, unknown>>("checkin:occasion-completed", (detail) => {
                if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive) return;
                const payload = (detail?.payload && typeof detail.payload === "object" ? detail.payload : detail) as Record<string, unknown>;
                const docId = typeof payload?.contextBlockId === "string" ? payload.contextBlockId.trim()
                    : typeof payload?.personDocId === "string" ? payload.personDocId.trim() : "";
                const completed = payload?.completed !== false;
                const occurrenceDate = typeof payload?.occurrenceDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.occurrenceDate)
                    ? payload.occurrenceDate
                    : toLocalDateKey(new Date());
                if (completed && /^\d{14}-[0-9a-z]{7}$/.test(docId)) {
                    void dismissReminder(this, docId, "birthday", occurrenceDate)
                        .then(() => {
                            this.emitDataChanged({ topics: ["people"], docIds: [docId] });
                        })
                        .catch(() => {});
                }
            }),
        ];
        this.eventCleanup = () => {
            this.eventBus.off("open-menu-content", onMenuContent);
            this.eventBus.off("loaded-protyle-static", onProtyleEvent);
            this.eventBus.off("loaded-protyle-dynamic", onProtyleEvent);
            this.eventBus.off("switch-protyle", onProtyleEvent);
            this.eventBus.off("destroy-protyle", onProtyleDestroyed as any);
            this.unbindMcpWriteSync();
            unsubs.forEach(u => { try { u(); } catch {} });
        };
        safePerfMark("lvct-onload-end");
        safePerfMeasure("lvct-onload-total", "lvct-onload-start", "lvct-onload-end");
    }

    /** T-P1-09：沙盒激活时在宿主顶栏常驻「一键清空」入口，未激活时移除。 */
    async syncSandboxTopbar(): Promise<void> {
        try {
            const active = await (this as any).hasDemoContacts?.();
            if (active && !this.sandboxTopBarElement && this.isLifecycleActive()) {
                this.sandboxTopBarElement = this.addTopBar({
                    icon: "iconLvContacts",
                    title: this.i18n.sandboxTopbarClear ?? "30 秒体验沙盒进行中 · 点击一键彻底清空",
                    position: "right",
                    callback: () => { void this.clearSandboxFromTopbar(); },
                });
                this.sandboxTopBarElement?.setAttribute?.("data-lvct-sandbox-clear", "true");
            } else if (!active && this.sandboxTopBarElement) {
                try { this.sandboxTopBarElement.remove?.(); } catch { /* ignore */ }
                this.sandboxTopBarElement = undefined;
            }
        } catch { /* 顶栏同步失败不影响沙盒主流程 */ }
    }

    private async clearSandboxFromTopbar(): Promise<void> {
        try {
            const res = await (this as any).clearSandbox?.();
            if (res && Array.isArray(res.warnings) && res.warnings.length > 0) {
                notify(String(this.i18n.sandboxClearFailed ?? "清空体验沙盒未完全成功，请重试"), 3600, "error");
            } else {
                notify(String(this.i18n.sandboxCleared ?? "体验沙盒已彻底清空，真实数据未受影响"), 2600);
            }
        } catch (e) {
            notify(String(this.i18n.sandboxClearFailed ?? "清空体验沙盒失败，请重试"), 3600, "error");
        } finally {
            void this.syncSandboxTopbar();
        }
    }

    onLayoutReady() {
        if (!this.isLifecycleActive() || !this.preferencesActive) return;
        const lifecycleToken = this.lifecycleToken;
        if (!this.layoutReady) {
            this.topBarElement = this.addTopBar({
                icon: "iconLvContacts",
                title: this.i18n.openWorkbench ?? "小驴人脉",
                position: "right",
                callback: () => { if (this.isLifecycleActive(lifecycleToken)) this.openWorkbench(); },
            });
            this.registerLaunchpad();
        }
        void this.syncSandboxTopbar();
        this.layoutReady = true;
        const unregisterRaikiri = registerRaikiriWidget(this as unknown as ContactsPluginFacade);
        const currentCleanup = this.eventCleanup;
        this.eventCleanup = () => {
            currentCleanup?.();
            try { unregisterRaikiri?.(); } catch {}
        };
        this.noticeHubCleaner?.();
        this.noticeHubCleaner = lvNotify.registerPlugin("siyuan-contacts");

        window.clearTimeout(this.startupTimer);
        if (this.preferencesVerified && this.viewPreferences.openOnStartup) {
            const epoch = this.preferencesEpoch;
            this.startupTimer = window.setTimeout(() => {
                if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive || epoch !== this.preferencesEpoch) return;
                this.startupTimer = 0;
                this.openWorkbench();
            }, 0);
        }

        this.registerLayoutHooks(lifecycleToken);

        if (this.settings && this.workspaceState.kind === "ready") {
            void pruneExpiredTrashAndPersist(this).catch(() => {});
            // 补写上次未成功同步到小驴打卡的互动/跟进留底（CT-03）。
            void flushPendingCheckinReconcile(this).catch((err: unknown) => {
                console.warn("[LvContacts] 启动补写打卡对账队列未完成:", err);
            });
            void this.refreshFollowupDueCount();
            if (this.viewPreferences.syncOccasionsToCheckin === true) {
                void (this as any).syncOccasionsToCheckin?.().catch((err: unknown) => {
                    console.warn("[LvContacts] 启动推送生日/纪念日到小驴打卡未完成:", err);
                });
            }
        }
    }

    async onunload() {
        this.disposeLifecycle();
    }

    async uninstall() {
        this.disposeLifecycle();
    }

    private disposeLifecycle(): void {
        try { disposeWave4CanaryShim(); } catch { /* ignore */ }
        const d = this.disposer;
        if (d.isDisposed) {
            this.layoutReady = false;
            return;
        }
        d.add(() => this.cleanupUiResources());
        d.add(() => {
            this.layoutReady = false;
            try { this.topBarElement?.remove?.(); } catch {}
            this.topBarElement = undefined;
            try { this.sandboxTopBarElement?.remove?.(); } catch {}
            this.sandboxTopBarElement = undefined;
            this.preferencesActive = false;
            this.preferencesEpoch += 1;
            this.preferenceRequests?.invalidate();
            this.workspaceStateReloadPromise = null;
            this.workspaceStateReloadVersion += 1;
            clearTimeout(this.startupTimer);
            clearTimeout(this.viewRequestTimer);
            clearTimeout(this.dataChangeTimer);
            clearTimeout(this.syncRetryTimer);
            this.startupTimer = 0;
            this.viewRequestTimer = 0;
            this.dataChangeTimer = 0;
            this.syncRetryTimer = 0;
            this.syncRetryAttempts = 0;
            this.syncRefreshInFlight = null;
            disposeExternalBridge();
            disposeDataEventsBridge();
            this.unbindMcpWriteSync();
            clearContactsBridgeCallerProof(this);
            this.eventCleanup?.();
            this.eventCleanup = null;
            this.lifecycleToken.invalidate();
            this.noticeHubCleaner?.();
            this.noticeHubCleaner = undefined;
            this.backupCleaner?.();
            this.backupCleaner = undefined;
            this.vaultCleaner?.();
            this.vaultCleaner = undefined;
            try { lvSnapshotVault.unregister("siyuan-contacts"); } catch {}
            this.launchpadCleaner?.();
            this.launchpadCleaner = undefined;
            this.omnisearchCleaner?.();
            this.omnisearchCleaner = undefined;
            cancelIdleDataSovereigntyAutoHeal();
            invalidateRoster();
        });
        d.dispose();
    }

    onDataChanged(reason?: "sync" | "overwrite") {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive) return;
        const epoch = this.preferencesEpoch;
        const request = ++this.dataChangeRequest;
        this.preferenceRequests?.invalidate();
        invalidateRoster();
        if (this.dataChangeTimer) window.clearTimeout(this.dataChangeTimer);
        this.dataChangeTimer = window.setTimeout(async () => {
            if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive || epoch !== this.preferencesEpoch || request !== this.dataChangeRequest) return;
            this.dataChangeTimer = 0;
            try {
                await this.reloadWorkspaceState();
                await this.loadViewPreferences();
                if (reason !== "overwrite" && this.isLifecycleActive(lifecycleToken) && this.workspaceState.kind === "ready") {
                    void this.triggerCityTopicsAutoRebase().catch(() => {});
                }
                if (this.isLifecycleActive(lifecycleToken) && this.preferencesActive && epoch === this.preferencesEpoch && request === this.dataChangeRequest) {
                    this.emitDataChanged({ topics: ["all"], preferencesRevision: this.viewPreferences.revision });
                }
            } catch (err) {
                console.warn("[LvContacts] 数据变更响应重载异常", err);
                if (this.isLifecycleActive(lifecycleToken) && this.preferencesActive && epoch === this.preferencesEpoch && request === this.dataChangeRequest) {
                    this.emitDataChanged({ preferencesError: err instanceof Error ? err.message : String(err) });
                }
            }
        }, 120);
    }

    async reloadWorkspaceState(): Promise<WorkspaceState> {
        this.workspaceStateReloadVersion += 1;
        if (this.workspaceStateReloadPromise) return this.workspaceStateReloadPromise;
        const lifecycleToken = this.lifecycleToken;
        const reloadPromise = (async (): Promise<WorkspaceState> => {
            while (this.isLifecycleActive(lifecycleToken)) {
                const observedVersion = this.workspaceStateReloadVersion;
                const read = await readSettingsState(this);
                if (!this.isLifecycleActive(lifecycleToken)) return this.workspaceState;
                let next: WorkspaceState;
                let nextSettings: ContactsSettings | null;
                let nextRecoverySettings: ContactsSettings | null;
                if (read.status === "valid" && read.settings) {
                    const anchor = await probeSettingsAnchor(read.settings);
                    if (!this.isLifecycleActive(lifecycleToken)) return this.workspaceState;
                    if (anchor.status === "verified") {
                        this.resetSyncRetry();
                        nextRecoverySettings = null;
                        nextSettings = read.settings;
                        next = { kind: "ready" };
                    } else if (anchor.status === "syncing") {
                        // 同步期不是锚点损坏：保留已就绪工作区，退避自动重读；
                        // 首次加载就撞上同步时只显示非阻断的同步页，不要求重建锚点。
                        this.scheduleSyncRetry(lifecycleToken);
                        if (this.workspaceState.kind === "ready" && this.settings) {
                            nextRecoverySettings = null;
                            nextSettings = this.settings;
                            next = { kind: "ready" };
                        } else {
                            nextRecoverySettings = read.settings;
                            nextSettings = null;
                            next = { kind: "syncing", message: anchor.message ?? "思源正在应用同步改动，稍后自动重试。" };
                        }
                    } else {
                        nextRecoverySettings = read.settings;
                        nextSettings = null;
                        next = { kind: anchor.status === "missing" ? "anchor-missing" : "anchor-unknown", message: anchor.message };
                    }
                } else if (read.status === "missing") {
                    nextRecoverySettings = null;
                    nextSettings = null;
                    next = { kind: "uninitialized" };
                } else if (read.status === "invalid") {
                    nextRecoverySettings = null;
                    nextSettings = null;
                    next = { kind: "settings-invalid", message: "联系人设置文件格式无效，原文件已保留" };
                } else {
                    nextRecoverySettings = null;
                    nextSettings = null;
                    next = { kind: "settings-read-failed", message: read.error?.message ?? "联系人设置文件读取失败" };
                }
                if (observedVersion !== this.workspaceStateReloadVersion) continue;
                this.recoverySettings = nextRecoverySettings;
                this.settings = nextSettings;
                this.workspaceState = next;
                emitWorkspaceState(next);
                return next;
            }
            return this.workspaceState;
        })();
        this.workspaceStateReloadPromise = reloadPromise;
        try {
            return await reloadPromise;
        } finally {
            if (this.workspaceStateReloadPromise === reloadPromise) this.workspaceStateReloadPromise = null;
        }
    }

    /** 同步期锚点探测的退避重读：最多 6 次，任意一次核验通过后归零。 */
    private scheduleSyncRetry(lifecycleToken: LifecycleToken): void {
        if (!this.isLifecycleActive(lifecycleToken) || this.syncRetryTimer) return;
        if (this.syncRetryAttempts >= 6) return;
        const delay = Math.min(6000, 1200 + this.syncRetryAttempts * 800);
        this.syncRetryAttempts += 1;
        this.syncRetryTimer = window.setTimeout(() => {
            this.syncRetryTimer = 0;
            if (!this.isLifecycleActive(lifecycleToken)) return;
            void this.reloadWorkspaceState().catch((err) => console.warn("[LvContacts] 同步期重读失败", err));
        }, delay);
    }

    private resetSyncRetry(): void {
        if (this.syncRetryTimer) window.clearTimeout(this.syncRetryTimer);
        this.syncRetryTimer = 0;
        this.syncRetryAttempts = 0;
    }

    openWorkbench(view?: WorkbenchView) {
        // visualViewport 移动端全屏容器与软键盘同步: lvct-mobile-dialog, --lvct-vv-h
        this.openWorkbenchDelegated(view);
    }

    async loadViewPreferences(): Promise<ViewPreferences> {
        return this.preferenceRequests.load();
    }

    async saveViewPreferences(preferences: ViewPreferences, baseline: ViewPreferences = this.viewPreferences): Promise<ViewPreferences> {
        return this.preferenceRequests.save(preferences, baseline);
    }
}

Object.assign(LvContactsPlugin.prototype, contactFacadeMethods, uiCoordinatorMethods);
