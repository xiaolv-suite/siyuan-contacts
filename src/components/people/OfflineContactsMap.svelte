<script lang="ts">
    /**
     * 离线人脉地图组件（Phase 1：零外网、零 API Key、按需懒加载中国省市矢量图）
     * 支持：一人多址智能主锚点（1人=1点）、4视角切换、跨城虚线轨迹、出差拜访清单与免 Key 高德 URI 导航。
     */
    import { onDestroy, onMount, tick, untrack } from "svelte";
    import { getFocusableElements } from "../../shared/focusable-elements";
    import type { ContactSummary } from "../../domain/person";
    import {
        buildAmapNavigationUri,
        buildCityPrecisePoints,
        buildMapPersonLocationViews,
        buildOfflineMapClusters,
        buildOfflineMapRoleOverlays,
        buildPersonTrajectory,
        buildPersonTrajectoryArcs,
        addressChannelPatternForRole,
        clampOfflineMapZoom,
        DEFAULT_MAP_PRIVACY_LEVEL,
        effectiveMapPrivacyLevel,
        emptyOfflineMapRoleOverlays,
        findMapClusterByCity,
        formatMapRoleLocationText,
        formatPersonMultiLocationNote,
        MAP_PRIVACY_LEVELS,
        MAP_ROLE_ORDER,
        NAV_ROLE_CHANNEL_LABEL,
        nonHomeAddressChannelPattern,
        normalizeMapPerspective,
        pinchZoomFromScale,
        provincePolygonPath,
        resolvePersonNavigationTarget,
        ROLE_LABELS,
        ROLE_SHORT_LABELS,
        toggleMapPrimaryRole,
        type MapAddressRole,
        type MapCityCluster,
        type MapPersonAnchor,
        type MapPerspective,
        type MapPrivacyLevel,
        type OfflineMapDataset,
    } from "../../domain/offline-map";
    import { buildAmapAddressUri } from "../../domain/amap-uri";
    import { applyAmapTipToLocation, buildNavigationContactLocation, channelPreciseCoords, type AmapTipHit } from "../../domain/amap-search";
    import type { ContactLocation, ContactLocations } from "../../domain/china-regions";
    import { upsertAddressChannelMatching, type ContactChannel } from "../../domain/person-channels";
    import LvctDialog from "../LvctDialog.svelte";
    import AmapAddressAssist from "./AmapAddressAssist.svelte";
    import AmapOnlineMap from "./AmapOnlineMap.svelte";
    import {
        clearAmapJsCredentials,
        normalizeAmapJsKey,
        normalizeAmapJsSecurityCode,
        readAmapJsCredentials,
        writeAmapJsCredentials,
    } from "../../data/amap-js-key-storage";
    import { findNearbyOrSameProvinceCities, generateTripPlanMarkdown } from "../../domain/region";
    import { extractCityOrganizations } from "../../domain/city-topic";
    import { createTripItineraryDoc, syncCityTopicDocument } from "../../services/city-topic";
    import { loadOfflineMapDataset } from "../../services/offline-map-loader";
    import { copyPlainText } from "../../shared/clipboard";
    import { toLocalDateKey } from "../../domain/interactions";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { profileText } from "../../domain/people-profiles";
    import { translateText } from "../../domain/translation";
    import {
        Compass,
        Copy,
        Check,
        ExternalLink,
        FileText,
        MapPin,
        Navigation,
        RotateCcw,
        ZoomIn,
        ZoomOut,
        User,
        Clock,
        Layers,
        ChevronDown,
    } from "@lucide/svelte";

    let {
        contacts = [],
        groups = [],
        lastDaysAgoByDocId,
        redlinesByDocId = {},
        notebookId = "",
        settings = null,
        initialCity = "",
        initialPerspective = "smart",
        isMobile = false,
        i18n,
        onOpenDetail,
        onOpenDoc,
        onFilterCity,
        onSaveLocations,
        onLoadChannels,
        onSaveChannels,
        amapEnabled = false,
        onShowCityList,
    }: {
        contacts: readonly ContactSummary[];
        groups?: readonly string[];
        lastDaysAgoByDocId?: ReadonlyMap<string, number>;
        redlinesByDocId?: Record<string, string>;
        notebookId?: string;
        settings?: { notebookName?: string; rootPath?: string } | null;
        initialCity?: string;
        initialPerspective?: MapPerspective;
        isMobile?: boolean;
        /** 词条字典（zh-CN/en）；缺省回退组件内中文兜底文案 */
        i18n?: Readonly<Record<string, string>>;
        onOpenDetail?: (person: ContactSummary) => void;
        onOpenDoc?: (docId: string) => void;
        onFilterCity?: (city: string, perspective?: MapPerspective) => void;
        /** 保存「地图主位置」手动星标（未提供时隐藏该控件，地图保持只读） */
        onSaveLocations?: (docId: string, locations: ContactLocations) => Promise<void>;
        /** Phase 2B：为联系人补充详细地址时读写档案地址渠道 */
        onLoadChannels?: (docId: string) => Promise<ContactChannel[]>;
        onSaveChannels?: (docId: string, channels: ContactChannel[]) => Promise<void>;
        /** 全局是否启用高德地址搜索（Key 仍由 Assist 从本机 localStorage 读取） */
        amapEnabled?: boolean;
        /** 地图数据加载失败时的列表兜底入口（未提供时仅保留重试） */
        onShowCityList?: () => void;
    } = $props();

    const tr = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    const ROLE_KEY_SUFFIX: Record<MapAddressRole, string> = {
        work: "Work",
        home: "Home",
        school: "School",
        hometown: "Hometown",
    };

    function roleLabel(role: MapAddressRole): string {
        return tr(`offlineMapRole${ROLE_KEY_SUFFIX[role] ?? "Work"}`, ROLE_LABELS[role] ?? role);
    }

    function roleShortLabel(role: MapAddressRole): string {
        return tr(`offlineMapRoleShort${ROLE_KEY_SUFFIX[role] ?? "Work"}`, ROLE_SHORT_LABELS[role] ?? role);
    }

    let alive = true;
    let loading = $state(true);
    let loadError = $state("");
    let dataset = $state<OfflineMapDataset | null>(null);

    let perspective = $state<MapPerspective>(untrack(() => normalizeMapPerspective(initialPerspective)));
    let groupFilter = $state("");
    let overdueOnly = $state(false);
    // 隐私显示级别仅是本机当前视图 UI 状态：不写入联系人数据、不持久化、不进导出/备份/云同步。
    let privacyLevel = $state<MapPrivacyLevel>(DEFAULT_MAP_PRIVACY_LEVEL);
    // 叠加角色图层：默认全关，开启后只叠加显示，不改变主气泡人数与 1 人 1 锚点统计。
    let activeRoleLayers = $state<Record<MapAddressRole, boolean>>({
        work: false,
        home: false,
        school: false,
        hometown: false,
    });
    // 可选高德 JS API 2.0 在线底图：默认关闭，不提前加载任何高德脚本；Key/安全密钥只在用户保存后存本机 localStorage。
    const ONLINE_FAILURE_MESSAGE = "高德在线底图加载失败，已自动回退离线示意底图。请检查网络连接、Key/安全密钥或浏览器限制后重试。";
    type OnlineFeedbackTone = "info" | "warn" | "success" | "error";
    type OnlineFeedback = { tone: OnlineFeedbackTone; text: string };
    type OnlineUiState = "unconfigured" | "disabled" | "loading" | "ready" | "fallback";
    type OnlineFailureCode =
        | "network"
        | "timeout"
        | "key-type"
        | "security-code"
        | "domain"
        | "quota"
        | "load-failed"
        | "environment";
    const ONLINE_STATE_META: Record<OnlineUiState, { key: string; fallback: string }> = {
        unconfigured: { key: "offlineMapOnlineStateUnconfigured", fallback: "未配置" },
        disabled: { key: "offlineMapOnlineStateDisabled", fallback: "已关闭" },
        loading: { key: "offlineMapOnlineStateLoading", fallback: "加载中…" },
        ready: { key: "offlineMapOnlineStateReady", fallback: "已开启" },
        fallback: { key: "offlineMapOnlineStateFallback", fallback: "已回退离线" },
    };
    const ONLINE_FAILURE_HINTS: Record<OnlineFailureCode, { key: string; fallback: string }> = {
        network: { key: "offlineMapOnlineHintNetwork", fallback: "请检查网络连接或代理/防火墙是否允许加载高德官方脚本后重试。" },
        timeout: { key: "offlineMapOnlineHintTimeout", fallback: "加载超时，请检查网络后点击重试。" },
        "key-type": { key: "offlineMapOnlineHintKeyType", fallback: "可能是 Key 类型不匹配：在线底图需要「Web 端（JS API）Key」，请确认没有填成「Web 服务 Key」或其它平台 Key。" },
        "security-code": { key: "offlineMapOnlineHintSecurityCode", fallback: "可能是安全密钥缺失或与当前 Key 不匹配：请在配置中填写与当前 Key 配套的安全密钥（2021-12-02 后申请的 Key 通常必填）。" },
        domain: { key: "offlineMapOnlineHintDomain", fallback: "可能是域名白名单限制：请检查高德控制台中该 Key 的安全域名白名单设置。" },
        quota: { key: "offlineMapOnlineHintQuota", fallback: "可能是个人配额或访问频率超限：请稍后重试；商用须获得高德授权。" },
        "load-failed": { key: "offlineMapOnlineHintLoadFailed", fallback: "请检查在线底图 Key、安全密钥或浏览器限制后重试。" },
        environment: { key: "offlineMapOnlineHintEnvironment", fallback: "当前环境无法加载在线地图脚本（缺少 window/document），已保持离线示意底图。" },
    };
    let hasStoredOnlineKey = $state(false);
    let hasStoredOnlineSecurity = $state(false);
    let storedOnlineKeyTail = $state("");
    let onlineRequested = $state(false);
    let onlineStatus = $state<"idle" | "loading" | "ready" | "fallback">("idle");
    let onlineError = $state("");
    let onlineErrorCode = $state<OnlineFailureCode>("load-failed");
    let onlineErrorDetail = $state("");
    let onlineAttempt = $state(0);
    let onlineSession = $state<{ key: string; securityCode: string } | null>(null);
    let onlineConfigOpen = $state(false);
    // 移动端/窄容器默认收起「图层与底图」抽屉，首屏优先露出地图画布
    let layersDrawerOpen = $state(false);
    let layersToggleEl: HTMLButtonElement | undefined = $state();
    let controlsDrawerEl: HTMLElement | undefined = $state();
    let layersDrawerWasOpen = false;
    let onlineKeyDraft = $state("");
    let onlineSecurityDraft = $state("");
    let showOnlineKey = $state(false);
    let showOnlineSecurity = $state(false);
    let replacingOnlineKey = $state(false);
    let confirmClearOnline = $state(false);
    let onlineKeyError = $state("");
    let onlineSecurityError = $state("");
    let onlineFormError = $state("");
    let onlineFormMessage = $state<OnlineFeedback | null>(null);
    let onlineSummaryMessage = $state<OnlineFeedback | null>(null);
    const onlineActive = $derived(onlineRequested && onlineSession !== null);
    // 方案 A：在线底图激活时精确点层禁用（仅离线可用）；关闭在线底图后自动恢复用户所选的精确点级别。
    const effectivePrivacyLevel = $derived<MapPrivacyLevel>(effectiveMapPrivacyLevel(onlineActive, privacyLevel));
    const onlineUiState = $derived.by<OnlineUiState>(() => {
        if (!hasStoredOnlineKey) return "unconfigured";
        if (onlineActive) return onlineStatus === "loading" ? "loading" : "ready";
        if (onlineStatus === "fallback" && onlineError) return "fallback";
        return "disabled";
    });
    const onlineStateLabel = $derived(tr(ONLINE_STATE_META[onlineUiState].key, ONLINE_STATE_META[onlineUiState].fallback));
    const onlineErrorHint = $derived(tr(ONLINE_FAILURE_HINTS[onlineErrorCode].key, ONLINE_FAILURE_HINTS[onlineErrorCode].fallback));
    const onlineToggleDisabled = $derived(onlineActive && onlineStatus === "loading");
    let selectedCityCode = $state("");
    let selectedCityName = $state(untrack(() => initialCity.trim()));
    let selectedPersonDocId = $state("");
    let appliedInitialCity = "";
    let appliedInitialPerspective = untrack(() => normalizeMapPerspective(initialPerspective));

    $effect(() => {
        const next = normalizeMapPerspective(initialPerspective);
        if (next === appliedInitialPerspective) return;
        appliedInitialPerspective = next;
        perspective = next;
        selectedPersonDocId = "";
    });

    // 平移与缩放状态
    let zoom = $state(1);
    let panX = $state(0);
    let panY = $state(0);
    let dragging = $state(false);
    let dragStartX = 0;
    let dragStartY = 0;
    let panOriginX = 0;
    let panOriginY = 0;
    let dragMoved = false;
    // 多指触控：跟踪每个 pointerId 的位置，双指按距离比例缩放；单指仍平移
    const activePointers = new Map<number, { x: number; y: number }>();
    let pinching = false;
    let pinchStartDistance = 0;
    let pinchStartZoom = 1;
    let rootEl: HTMLDivElement | undefined = $state();
    let drawerEl: HTMLElement | undefined = $state();

    // 侧边抽屉操作状态
    let copiedList = $state(false);
    let copyTimer: ReturnType<typeof setTimeout> | null = null;
    let creatingTripDoc = $state(false);
    let lastTripDocId = $state("");
    let syncingCityDoc = $state(false);
    let lastCityDocId = $state("");
    let actionError = $state("");
    let showUnlocated = $state(false);
    let savingPrimaryDocId = $state("");
    // 标星乐观状态：先更新 UI，保存失败回滚；contacts 反射刷新后自动收敛
    let optimisticLocationsByDocId = $state<Record<string, ContactLocations>>({});
    let lastContactsRef: readonly ContactSummary[] | null = null;

    // 单人导航：同城多人先选人；无详细地址时弹窗补充并写回
    let navHint = $state("");
    let navDialogEntry = $state<MapPersonAnchor | null>(null);
    let navDialogAddress = $state("");
    let navDialogPickedLocation = $state<ContactLocation | undefined>(undefined);
    let navDialogRole = $state<MapAddressRole>("home");
    let navDialogChannelId = $state("");
    let navDialogCity = $state("");
    let navDialogSaving = $state(false);
    let navDialogError = $state("");
    let navDialogToken = 0;
    let optimisticNavigationByDocId = $state<Record<string, { address: string; lng?: number; lat?: number; role: MapAddressRole; city?: string; channelId?: string }>>({});

    $effect(() => {
        const snapshot = contacts;
        if (lastContactsRef === snapshot) return;
        const hadPrevious = lastContactsRef !== null;
        lastContactsRef = snapshot;
        if (!hadPrevious) return;
        if (Object.keys(optimisticLocationsByDocId).length > 0) optimisticLocationsByDocId = {};
        if (Object.keys(optimisticNavigationByDocId).length > 0) optimisticNavigationByDocId = {};
    });

    function effectiveLocationsFor(entry: MapPersonAnchor): ContactLocations | undefined {
        return optimisticLocationsByDocId[entry.person.docId] ?? entry.person.locations;
    }

    /** 设置/清除某人的地图主位置星标（乐观更新，失败回滚；再次点击同一角色恢复智能选点） */
    async function handleTogglePrimaryRole(entry: MapPersonAnchor, role: MapAddressRole) {
        if (!onSaveLocations || savingPrimaryDocId) return;
        const docId = entry.person.docId;
        const previous = optimisticLocationsByDocId[docId] ?? entry.person.locations;
        const next = toggleMapPrimaryRole(previous, role);
        savingPrimaryDocId = docId;
        actionError = "";
        optimisticLocationsByDocId = { ...optimisticLocationsByDocId, [docId]: next };
        try {
            await onSaveLocations(docId, next);
        } catch (err) {
            if (alive) {
                const rolledBack = { ...optimisticLocationsByDocId };
                if (previous === undefined) delete rolledBack[docId];
                else rolledBack[docId] = previous;
                optimisticLocationsByDocId = rolledBack;
                actionError = tr("offlineMapSavePrimaryFailed", "保存地图主位置失败：{error}", { error: requestErrorMessage(err) });
            }
        } finally {
            if (alive) savingPrimaryDocId = "";
        }
    }

    async function fetchMapData() {
        loading = true;
        loadError = "";
        try {
            const data = await loadOfflineMapDataset();
            if (!alive) return;
            dataset = data;
        } catch (err) {
            if (!alive) return;
            loadError = requestErrorMessage(err);
        } finally {
            if (alive) loading = false;
        }
    }

    function storedOnlineCredentials(): { key: string; securityCode: string } {
        try {
            return readAmapJsCredentials();
        } catch {
            return { key: "", securityCode: "" };
        }
    }

    function refreshStoredOnlineKey(): void {
        const credentials = storedOnlineCredentials();
        hasStoredOnlineKey = Boolean(credentials.key);
        hasStoredOnlineSecurity = Boolean(credentials.securityCode);
        storedOnlineKeyTail = credentials.key ? credentials.key.slice(-4) : "";
    }

    function cleanCredentialDraft(raw: string): string {
        return String(raw ?? "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
    }

    function closeOnlineConfig(): void {
        onlineConfigOpen = false;
        onlineKeyDraft = "";
        onlineSecurityDraft = "";
        showOnlineKey = false;
        showOnlineSecurity = false;
        replacingOnlineKey = false;
        confirmClearOnline = false;
        onlineKeyError = "";
        onlineSecurityError = "";
        onlineFormError = "";
        onlineFormMessage = null;
    }

    function openOnlineConfig(initialMessage: OnlineFeedback | null = null): void {
        onlineKeyDraft = "";
        onlineSecurityDraft = "";
        showOnlineKey = false;
        showOnlineSecurity = false;
        replacingOnlineKey = false;
        confirmClearOnline = false;
        onlineKeyError = "";
        onlineSecurityError = "";
        onlineFormError = "";
        onlineFormMessage = initialMessage;
        onlineSummaryMessage = null;
        onlineConfigOpen = true;
    }

    function startOnlineMap(): boolean {
        const credentials = storedOnlineCredentials();
        if (!credentials.key) {
            refreshStoredOnlineKey();
            onlineRequested = false;
            onlineStatus = "idle";
            onlineSession = null;
            onlineError = "";
            const notConfigured: OnlineFeedback = {
                tone: "warn",
                text: tr("offlineMapKeyNotConfigured", "尚未配置在线底图 Key（Web 端 JS API）：请先填写并保存；本机保存前不会加载高德脚本或发起网络请求。"),
            };
            onlineSummaryMessage = notConfigured;
            openOnlineConfig(notConfigured);
            return false;
        }
        refreshStoredOnlineKey();
        onlineRequested = true;
        onlineStatus = "loading";
        onlineError = "";
        onlineErrorCode = "load-failed";
        onlineErrorDetail = "";
        onlineSession = { key: credentials.key, securityCode: credentials.securityCode };
        onlineAttempt += 1;
        return true;
    }

    function disableOnlineMap(): void {
        onlineRequested = false;
        onlineStatus = "idle";
        onlineError = "";
        onlineErrorCode = "load-failed";
        onlineErrorDetail = "";
        onlineSession = null;
    }

    function toggleOnlineMap(): void {
        if (!hasStoredOnlineKey) {
            openOnlineConfig();
            return;
        }
        if (onlineActive) {
            if (onlineStatus === "loading") return;
            disableOnlineMap();
            onlineSummaryMessage = { tone: "info", text: tr("offlineMapOnlineDisabledMessage", "已关闭在线底图，回退离线示意底图。") };
            return;
        }
        onlineFormError = "";
        onlineSummaryMessage = null;
        startOnlineMap();
    }

    function retryOnlineMap(): void {
        if (onlineActive && onlineStatus === "loading") return;
        onlineFormError = "";
        onlineSummaryMessage = null;
        startOnlineMap();
    }

    function handleOnlineReady(): void {
        if (!onlineRequested) return;
        onlineStatus = "ready";
    }

    function normalizeOnlineFailureCode(value: unknown): OnlineFailureCode {
        switch (value) {
            case "network":
            case "timeout":
            case "key-type":
            case "security-code":
            case "domain":
            case "quota":
            case "load-failed":
            case "environment":
                return value;
            default:
                return "load-failed";
        }
    }

    function handleOnlineError(_message: string, info?: { code?: string; detail?: string }): void {
        void _message;
        onlineRequested = false;
        onlineStatus = "fallback";
        onlineSession = null;
        onlineErrorCode = normalizeOnlineFailureCode(info?.code);
        onlineErrorDetail = typeof info?.detail === "string" ? info.detail : "";
        onlineError = tr("offlineMapOnlineFailure", ONLINE_FAILURE_MESSAGE);
    }

    function handleSaveOnlineCredentials(enableAfter: boolean): void {
        onlineKeyError = "";
        onlineSecurityError = "";
        onlineFormError = "";
        onlineFormMessage = null;
        const existing = storedOnlineCredentials();
        const rawKey = cleanCredentialDraft(onlineKeyDraft);
        const rawSecurity = cleanCredentialDraft(onlineSecurityDraft);
        let nextKey = existing.key;
        if (rawKey) {
            const normalizedKey = normalizeAmapJsKey(rawKey);
            if (!normalizedKey) {
                onlineKeyError = tr("offlineMapKeyInvalid", "在线底图 Key（Web 端 JS API）格式非法：仅支持 1-128 位字母、数字、下划线或连字符。");
                return;
            }
            nextKey = normalizedKey;
        } else if (!existing.key) {
            onlineKeyError = tr("offlineMapKeyRequired", "请填写在线底图 Key（Web 端 JS API，必填）；尚未保存，不会加载任何在线底图或高德脚本。");
            return;
        }
        let nextSecurity = existing.securityCode;
        let securityClearedByKeyChange = false;
        if (rawSecurity) {
            const normalizedSecurity = normalizeAmapJsSecurityCode(rawSecurity);
            if (!normalizedSecurity) {
                onlineSecurityError = tr("offlineMapSecurityInvalid", "安全密钥格式非法：仅支持 1-128 位字母、数字、下划线或连字符。");
                return;
            }
            nextSecurity = normalizedSecurity;
        } else if (rawKey && nextKey !== existing.key) {
            // 换 Key 且未填新安全密钥：默认安全清除旧安全密钥，不静默沿用给新 Key。
            if (existing.securityCode) securityClearedByKeyChange = true;
            nextSecurity = "";
        }
        const saved = writeAmapJsCredentials(nextKey, nextSecurity);
        if (!saved.ok) {
            if (saved.error === "unavailable") {
                onlineFormError = tr("offlineMapStorageUnavailable", "当前环境不支持本机存储（localStorage 不可用），未保存任何内容。");
            } else if (saved.error === "invalid-key") {
                onlineKeyError = tr("offlineMapKeyInvalid", "在线底图 Key（Web 端 JS API）格式非法：仅支持 1-128 位字母、数字、下划线或连字符。");
            } else if (saved.error === "invalid-security-code") {
                onlineSecurityError = tr("offlineMapSecurityInvalid", "安全密钥格式非法：仅支持 1-128 位字母、数字、下划线或连字符。");
            } else {
                onlineFormError = tr("offlineMapKeySaveFailed", "保存本机 Key 失败，请检查浏览器存储权限后重试。");
            }
            return;
        }
        refreshStoredOnlineKey();
        closeOnlineConfig();
        if (enableAfter) {
            onlineSummaryMessage = securityClearedByKeyChange
                ? { tone: "info", text: tr("offlineMapOnlineSecurityClearedOnKeyChange", "已更换在线底图 Key；旧安全密钥未沿用，已清除。如新 Key 需要安全密钥请重新填写。") }
                : null;
            startOnlineMap();
            return;
        }
        if (onlineRequested) disableOnlineMap();
        onlineSummaryMessage = {
            tone: securityClearedByKeyChange ? "warn" : "success",
            text: securityClearedByKeyChange
                ? tr("offlineMapOnlineSavedKeyOnlySecurityCleared", "已保存在线底图 Key（仅保存，未启用）；更换 Key 后旧安全密钥已清除，如新 Key 需要请重新填写。")
                : tr("offlineMapOnlineSavedKeyOnly", "已保存在线底图 Key 到本机（未启用在线底图，仍使用离线示意底图）。"),
        };
    }

    function handleClearStoredOnlineSecurity(): void {
        onlineFormError = "";
        onlineFormMessage = null;
        const existing = storedOnlineCredentials();
        if (!existing.key || !existing.securityCode) {
            refreshStoredOnlineKey();
            return;
        }
        const saved = writeAmapJsCredentials(existing.key, "");
        if (!saved.ok) {
            onlineFormError = tr("offlineMapKeySaveFailed", "保存本机 Key 失败，请检查浏览器存储权限后重试。");
            return;
        }
        refreshStoredOnlineKey();
        onlineFormMessage = { tone: "success", text: tr("offlineMapOnlineSecurityCleared", "已清除本机保存的安全密钥；在线底图 Key 保留。") };
        if (onlineActive || onlineRequested) startOnlineMap();
    }

    function handleConfirmClearOnlineCredentials(): void {
        if (onlineRequested) disableOnlineMap();
        clearAmapJsCredentials();
        refreshStoredOnlineKey();
        closeOnlineConfig();
        onlineSummaryMessage = { tone: "info", text: tr("offlineMapKeyCleared", "已清除本机保存的 Web 端 JS API Key 与安全密钥（已回退离线示意底图）。") };
    }

    function selectCityByCode(cityCode: string): void {
        const hit = allClusters.find((cluster) => cluster.cityCode === cityCode);
        if (hit) selectCluster(hit);
    }

    function hasBlockingOverlayAboveMap(): boolean {
        if (typeof document === "undefined") return false;
        const root = rootEl;
        if (!root) return false;
        const ownPanel = root.closest(".lvct-dialog-panel");
        const panels = document.querySelectorAll<HTMLElement>(".lvct-dialog-panel");
        if (panels.length > 0) {
            const top = panels[panels.length - 1];
            if (top !== ownPanel && !top.contains(root)) return true;
        }
        const blockers = document.querySelectorAll<HTMLElement>(
            ".b3-dialog, .lvct-confirm-dialog-root, .lvct-closeguard, .lvct-card-viewer-modal",
        );
        for (const blocker of blockers) {
            if (blocker.contains(root)) continue;
            return true;
        }
        return false;
    }

    /** 图层/底图抽屉 Esc：只关闭抽屉并回焦开关；存在更高层弹窗/菜单时让位，避免嵌套浮层串关。 */
    function handleMapWindowKeydown(event: KeyboardEvent): void {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (event.isComposing || event.keyCode === 229) return;
        if (!layersDrawerOpen) return;
        if (hasBlockingOverlayAboveMap()) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target?.closest(".lvct-dialog-panel, .lvct-dialog-mask, .b3-menu, #commonMenu, .protyle-hint, [role='menu'], [role='dialog']")) return;
        event.preventDefault();
        event.stopPropagation();
        layersDrawerOpen = false;
    }

    /** 抽屉展开期间将 Tab 焦点留在抽屉内，避免焦点陷阱泄漏到背后文档。 */
    function handleControlsDrawerKeydown(event: KeyboardEvent): void {
        if (event.key !== "Tab" || !layersDrawerOpen || !controlsDrawerEl) return;
        const items = getFocusableElements(controlsDrawerEl);
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || active === controlsDrawerEl)) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
        }
    }

    $effect(() => {
        const open = layersDrawerOpen;
        untrack(() => {
            if (open === layersDrawerWasOpen) return;
            layersDrawerWasOpen = open;
            if (open) {
                void tick().then(() => {
                    if (!alive || !layersDrawerOpen || !controlsDrawerEl) return;
                    const first = getFocusableElements(controlsDrawerEl)[0] ?? controlsDrawerEl;
                    first.focus({ preventScroll: true });
                });
            } else if (layersToggleEl?.isConnected) {
                layersToggleEl?.focus({ preventScroll: true });
            }
        });
    });

    onMount(() => {
        refreshStoredOnlineKey();
        void fetchMapData();
    });

    onMount(() => {
        if (typeof window === "undefined") return;
        window.addEventListener("keydown", handleMapWindowKeydown);
        return () => window.removeEventListener("keydown", handleMapWindowKeydown);
    });

    onDestroy(() => {
        alive = false;
        if (copyTimer) clearTimeout(copyTimer);
    });

    const PERSPECTIVE_INFO = $derived<Record<MapPerspective, { label: string; hint: string }>>({
        smart: {
            label: tr("offlineMapPerspectiveSmart", "智能主位置"),
            hint: tr("offlineMapPerspectiveSmartHint", "1 人 = 1 主锚点，不重复计人；智能视角职场优先公司、亲友优先住址"),
        },
        work: {
            label: tr("offlineMapPerspectiveWork", "工作与组织"),
            hint: tr("offlineMapPerspectiveWorkHint", "1 人 = 1 主锚点，不重复计人；按工作单位/公司所在地定位"),
        },
        home: {
            label: tr("offlineMapPerspectiveHome", "家庭与常住"),
            hint: tr("offlineMapPerspectiveHomeHint", "1 人 = 1 主锚点，不重复计人；按家庭住址/常住地定位"),
        },
        hometown: {
            label: tr("offlineMapPerspectiveHometown", "籍贯与老家"),
            hint: tr("offlineMapPerspectiveHometownHint", "1 人 = 1 主锚点，不重复计人；按籍贯故乡定位"),
        },
    });

    const PRIVACY_META: Record<MapPrivacyLevel, { labelKey: string; labelFallback: string; hintKey: string; hintFallback: string }> = {
        city: {
            labelKey: "offlineMapPrivacyCity",
            labelFallback: "城市级（默认）",
            hintKey: "offlineMapPrivacyCityHint",
            hintFallback: "只显示城市/省，不显示区县、街道、门牌或精确点位，不渲染同城精确点层",
        },
        district: {
            labelKey: "offlineMapPrivacyDistrict",
            labelFallback: "区县级",
            hintKey: "offlineMapPrivacyDistrictHint",
            hintFallback: "仅对结构化地址显示到区县，不拼街道/原文；仍不渲染精确点层",
        },
        precise: {
            labelKey: "offlineMapPrivacyPrecise",
            labelFallback: "精确点 · 仅本机",
            hintKey: "offlineMapPrivacyPreciseHint",
            hintFallback: "仅本机当前视图启用同城手动选点层；不回显街道门牌、原文或坐标数字",
        },
    };

    const privacyLevels = $derived(
        MAP_PRIVACY_LEVELS.map((level) => {
            const meta = PRIVACY_META[level.id];
            return {
                ...level,
                label: tr(meta.labelKey, meta.labelFallback),
                hint: tr(meta.hintKey, meta.hintFallback),
            };
        }),
    );

    const derivedGroups = $derived.by(() => {
        if (groups.length > 0) return groups;
        return [...new Set(contacts.map((c) => c.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN"));
    });

    const summary = $derived.by(() => {
        if (!dataset) {
            return { clusters: [], overseasClusters: [], unlocatedPeople: [], locatedCount: 0, totalPeople: 0 };
        }
        return buildOfflineMapClusters(contacts, dataset, {
            perspective,
            groupFilter,
            overdueOnly,
            lastDaysAgoByDocId,
        });
    });

    const allClusters = $derived([...summary.clusters, ...summary.overseasClusters]);
    const activePerspective = $derived({ id: perspective, ...PERSPECTIVE_INFO[perspective] });

    const roleOverlays = $derived.by(() => {
        if (!dataset) return emptyOfflineMapRoleOverlays();
        return buildOfflineMapRoleOverlays(contacts, dataset, {
            groupFilter,
            overdueOnly,
            lastDaysAgoByDocId,
        });
    });
    const enabledRoleKeys = $derived(MAP_ROLE_ORDER.filter((role) => activeRoleLayers[role]));
    const enabledRoleLayers = $derived(
        enabledRoleKeys.map((role) => roleOverlays.byRole[role]),
    );
    const hasEnabledRoleLayers = $derived(enabledRoleLayers.length > 0);
    const allEnabledLayersEmpty = $derived(hasEnabledRoleLayers && enabledRoleLayers.every((layer) => layer.count === 0));

    // 选中城市自动落位：传入 initialCity 变化/首次数据就绪时聚焦该城，其次保留当前选中或选人数最多城市
    $effect(() => {
        if (!dataset) return;
        const requested = initialCity.trim();
        if (requested && requested !== appliedInitialCity) {
            const hit = findMapClusterByCity(allClusters, requested);
            if (hit) {
                appliedInitialCity = requested;
                selectedCityCode = hit.cityCode;
                selectedCityName = hit.city;
                showUnlocated = false;
                selectedPersonDocId = "";
                lastTripDocId = "";
                lastCityDocId = "";
                return;
            }
            // 数据已就绪但该城在当前视角下没有主气泡：记录已处理，避免后续筛选变化时突然跳城
            appliedInitialCity = requested;
        }
        if (allClusters.length === 0) {
            selectedCityCode = "";
            return;
        }
        if (selectedCityCode && allClusters.some((c) => c.cityCode === selectedCityCode)) {
            return;
        }
        if (selectedCityName) {
            const hit = findMapClusterByCity(allClusters, selectedCityName);
            if (hit) {
                selectedCityCode = hit.cityCode;
                return;
            }
        }
        selectedCityCode = allClusters[0].cityCode;
        selectedCityName = allClusters[0].city;
    });

    const activeCluster = $derived<MapCityCluster | null>(
        allClusters.find((c) => c.cityCode === selectedCityCode) ?? null,
    );

    const activeAnchor = $derived<MapPersonAnchor | null>(
        selectedPersonDocId
            ? (activeCluster?.entries.find((e) => e.person.docId === selectedPersonDocId)
                ?? allClusters.flatMap((c) => c.entries).find((e) => e.person.docId === selectedPersonDocId)
                ?? null)
            : null,
    );

    const trajectoryArcs = $derived(
        buildPersonTrajectoryArcs(activeAnchor).map((arc) => ({
            ...arc,
            label: tr("offlineMapArcLabel", "{fromRole}·{fromCity} → {toRole}·{toCity}", {
                fromRole: roleLabel(arc.from.role),
                fromCity: arc.from.city,
                toRole: roleLabel(arc.to.role),
                toCity: arc.to.city,
            }),
            shortLabel: tr("offlineMapArcShortLabel", "{fromRole}→{toRole}", {
                fromRole: roleLabel(arc.from.role),
                toRole: roleLabel(arc.to.role),
            }),
        })),
    );

    const preciseGroups = $derived.by(() => {
        // 方案 A：在线底图激活时精确点层禁用（effectivePrivacyLevel 降级为 city），不构建精确点坐标组。
        if (effectivePrivacyLevel !== "precise" || !dataset || !activeCluster) return [];
        return buildCityPrecisePoints(contacts, dataset, {
            city: activeCluster.city,
            groupFilter,
            overdueOnly,
            lastDaysAgoByDocId,
        });
    });
    const preciseTotalPoints = $derived(preciseGroups.reduce((sum, group) => sum + group.count, 0));
    const preciseHomePoints = $derived(
        preciseGroups.reduce((sum, group) => sum + group.people.filter((point) => point.role === "home").length, 0),
    );
    const preciseWorkPoints = $derived(
        preciseGroups.reduce((sum, group) => sum + group.people.filter((point) => point.role === "work").length, 0),
    );

    const nearbyClusterCities = $derived.by(() => {
        if (!activeCluster || activeCluster.isOverseas) return [];
        const nearbyNames = findNearbyOrSameProvinceCities(activeCluster.city);
        return summary.clusters.filter(
            (c) => c.cityCode !== activeCluster.cityCode && nearbyNames.includes(c.city),
        );
    });

    function shouldScrollDrawerIntoView(): boolean {
        if (typeof window === "undefined") return false;
        if (isMobile) return true;
        return rootEl ? rootEl.clientWidth <= 760 : window.innerWidth <= 760;
    }

    /** 移动端/窄容器：选中城市后把下方的人脉抽屉滚动到可见区域（尊重 reduced-motion）。 */
    function scrollDrawerIntoView(): void {
        if (!drawerEl || !shouldScrollDrawerIntoView()) return;
        const reduce = typeof window.matchMedia === "function"
            && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        try {
            drawerEl.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
        } catch {
            // 忽略滚动失败
        }
    }

    function selectCluster(cluster: MapCityCluster) {
        selectedCityCode = cluster.cityCode;
        selectedCityName = cluster.city;
        showUnlocated = false;
        actionError = "";
        navHint = "";
        closeNavigationDialog();
        lastTripDocId = "";
        lastCityDocId = "";
        if (activeAnchor && activeAnchor.primary.cityCode !== cluster.cityCode) {
            selectedPersonDocId = "";
        }
        scrollDrawerIntoView();
    }

    const ROLE_ORDER: readonly MapAddressRole[] = ["work", "home", "school", "hometown"];
    function orderedLocations(entry: MapPersonAnchor) {
        return [...entry.allLocations].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
    }

    function bubbleRadius(count: number): number {
        return Math.min(24, Math.max(9, Math.round(7.5 + Math.sqrt(count) * 3.4)));
    }

    function localizedMultiLocationNote(entry: MapPersonAnchor): string {
        if (!formatPersonMultiLocationNote(entry)) return "";
        const cityKeys = new Set(entry.allLocations.map((loc) => loc.cityCode || loc.city));
        if (cityKeys.size <= 1) {
            const roles = MAP_ROLE_ORDER
                .filter((role) => entry.allLocations.some((loc) => loc.role === role))
                .map((role) => roleLabel(role))
                .join(tr("offlineMapListSeparator", "、"));
            return tr("offlineMapMultiLocationNoteSameCity", "同城多址（{roles}）：不画跨城连线，已在下方列清各角色地址。", {
                roles: roles || tr("offlineMapMultiLocationRoleFallback", "多角色"),
            });
        }
        const segments = buildPersonTrajectory(entry);
        if (segments.length === 0) {
            return tr("offlineMapMultiLocationNoteNoSegments", "多址联系人：当前没有可连接的国内跨城线段（海外地址不绘制）。");
        }
        return tr("offlineMapMultiLocationNoteCrossCity", "跨城多址：按 工作→居住→求学→籍贯 连接不同城市（共 {count} 段），不改变主气泡人数。", {
            count: segments.length,
        });
    }

    function localizedPrecisePeopleList(people: readonly { name: string; role: MapAddressRole }[]): string {
        return people
            .map((point) => tr("offlineMapPrecisePersonItem", "{name}（{role}）", { name: point.name, role: roleLabel(point.role) }))
            .join(tr("offlineMapListSeparator", "、"));
    }

    function localizedLocationViews(entry: MapPersonAnchor) {
        return buildMapPersonLocationViews(entry, effectivePrivacyLevel).map((view) => ({
            ...view,
            roleLabel: roleLabel(view.role),
        }));
    }

    function resetViewport() {
        zoom = 1;
        panX = 0;
        panY = 0;
    }

    function adjustZoom(delta: number) {
        zoom = clampOfflineMapZoom(zoom + delta);
    }

    function nudgePan(dx: number, dy: number) {
        panX = Math.max(-360, Math.min(360, panX + dx));
        panY = Math.max(-280, Math.min(280, panY + dy));
    }

    /** role=application 键盘可达：方向键平移、+/-/= 缩放、0 重置 */
    function handleMapCanvasKeydown(event: KeyboardEvent) {
        if (onlineActive) return;
        if (event.isComposing || event.keyCode === 229) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest("button, a, input, select, textarea, [contenteditable='true']")) return;
        const step = 40 / zoom;
        let handled = true;
        switch (event.key) {
            case "ArrowLeft":
                nudgePan(step, 0);
                break;
            case "ArrowRight":
                nudgePan(-step, 0);
                break;
            case "ArrowUp":
                nudgePan(0, step);
                break;
            case "ArrowDown":
                nudgePan(0, -step);
                break;
            case "+":
            case "=":
                adjustZoom(0.35);
                break;
            case "-":
            case "_":
                adjustZoom(-0.35);
                break;
            case "0":
                resetViewport();
                break;
            default:
                handled = false;
        }
        if (handled) event.preventDefault();
    }

    function handleWheel(event: WheelEvent) {
        if (onlineActive) return;
        event.preventDefault();
        const step = event.deltaY < 0 ? 0.18 : -0.18;
        adjustZoom(step);
    }

    function pointerDistance(): number {
        const points = [...activePointers.values()];
        if (points.length < 2) return 0;
        return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
    }

    function handlePointerDown(event: PointerEvent) {
        if (onlineActive) return;
        if (event.button !== 0 && event.pointerType === "mouse") return;
        const target = event.target as HTMLElement | null;
        if (target?.closest("[data-map-bubble='true']")) return;
        activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        try {
            (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        } catch {}
        if (activePointers.size === 1) {
            pinching = false;
            dragging = true;
            dragMoved = false;
            dragStartX = event.clientX;
            dragStartY = event.clientY;
            panOriginX = panX;
            panOriginY = panY;
            return;
        }
        if (activePointers.size === 2) {
            dragging = false;
            pinching = true;
            dragMoved = true;
            pinchStartDistance = pointerDistance();
            pinchStartZoom = zoom;
        }
    }

    function handlePointerMove(event: PointerEvent) {
        if (onlineActive) return;
        if (!activePointers.has(event.pointerId)) return;
        activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pinching && activePointers.size >= 2) {
            const distance = pointerDistance();
            if (pinchStartDistance > 0 && distance > 0) {
                zoom = pinchZoomFromScale(pinchStartZoom, pinchStartDistance, distance);
            }
            return;
        }
        if (!dragging) return;
        const dx = event.clientX - dragStartX;
        const dy = event.clientY - dragStartY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true;
        panX = Math.max(-360, Math.min(360, panOriginX + dx / zoom));
        panY = Math.max(-280, Math.min(280, panOriginY + dy / zoom));
    }

    function handlePointerUp(event: PointerEvent) {
        if (onlineActive) return;
        activePointers.delete(event.pointerId);
        try {
            (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
        } catch {}
        if (activePointers.size < 2) {
            pinching = false;
            pinchStartDistance = 0;
        }
        if (activePointers.size === 1 && !pinching) {
            // 双指松开一指后继续单指拖拽：用剩余指针重置起点，避免画面跳动
            const remaining = [...activePointers.values()][0];
            dragging = true;
            dragStartX = remaining.x;
            dragStartY = remaining.y;
            panOriginX = panX;
            panOriginY = panY;
            return;
        }
        if (activePointers.size > 0) return;
        dragging = false;
        if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(() => { dragMoved = false; });
        } else {
            dragMoved = false;
        }
    }

    async function handleCopyVisitPlan() {
        if (!activeCluster || activeCluster.entries.length === 0) return;
        const people = activeCluster.entries.map((e) => e.person);
        const md = generateTripPlanMarkdown({
            city: activeCluster.city,
            people: [...people],
            planDate: toLocalDateKey(),
            redlinesByDocId,
            lastDaysAgoByDocId,
        });
        await copyPlainText(md);
        if (!alive) return;
        copiedList = true;
        if (copyTimer) clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
            if (alive) copiedList = false;
        }, 2000);
    }

    async function handleCreateTripDoc() {
        if (!notebookId || !activeCluster || activeCluster.entries.length === 0 || creatingTripDoc) return;
        creatingTripDoc = true;
        actionError = "";
        try {
            const res = await createTripItineraryDoc(notebookId, {
                city: activeCluster.city,
                context: "business",
                contacts: activeCluster.entries.map((e) => e.person),
                date: toLocalDateKey(),
                redlinesByDocId,
            }, settings);
            if (!alive) return;
            if (res?.docId) lastTripDocId = res.docId;
        } catch (err) {
            if (alive) actionError = requestErrorMessage(err);
        } finally {
            if (alive) creatingTripDoc = false;
        }
    }

    async function handleSyncCityTopic() {
        if (!notebookId || !activeCluster || activeCluster.entries.length === 0 || syncingCityDoc) return;
        if (perspective === "hometown") {
            actionError = tr("offlineMapSyncHometownBlocked", "「籍贯与老家」视角仅展示籍贯分布，不会将外地老乡写入《城市》常驻专题；请切回工作/常住或智能视角后再同步。");
            return;
        }
        const people = activeCluster.entries.filter((e) => !e.isHometownOnly).map((e) => e.person);
        if (people.length === 0) {
            actionError = tr("offlineMapSyncNoResidents", "当前城市暂无常驻联系人，未写入《城市》常驻专题。");
            return;
        }
        syncingCityDoc = true;
        actionError = "";
        try {
            const res = await syncCityTopicDocument({
                notebookId,
                city: activeCluster.city,
                contacts: people,
                organizations: extractCityOrganizations(people),
                settings,
            });
            if (!alive) return;
            if (res?.docId) {
                lastCityDocId = res.docId;
            } else {
                actionError = tr("offlineMapSyncCityIncomplete", "同步城市专题「{city}」未完成，请稍后重试", { city: activeCluster.city });
            }
        } catch (err) {
            if (alive) actionError = requestErrorMessage(err);
        } finally {
            if (alive) syncingCityDoc = false;
        }
    }

    function openExternalUri(uri: string): void {
        if (!uri || typeof window === "undefined") return;
        window.open(uri, "_blank", "noopener,noreferrer");
    }

    function navigationTargetFor(entry: MapPersonAnchor) {
        const override = optimisticNavigationByDocId[entry.person.docId];
        if (override) {
            return {
                address: override.address,
                lng: override.lng,
                lat: override.lat,
                hasDetail: true,
                role: override.role,
                roleLabel: ROLE_LABELS[override.role],
                ...(override.channelId ? { channelId: override.channelId } : {}),
                ...(override.city ? { city: override.city } : {}),
            };
        }
        const person = { ...entry.person, locations: effectiveLocationsFor(entry) };
        return resolvePersonNavigationTarget({ ...entry, person }, perspective);
    }

    function isCityOnlyNavigationText(city: string, province: string, text: string): boolean {
        const target = text.replace(/\s+/g, "");
        if (!target) return true;
        const cleanProvince = province.replace(/\s+/g, "");
        const cleanCity = city.replace(/\s+/g, "");
        return [cleanCity, cleanProvince, `${cleanProvince}${cleanCity}`]
            .some((value) => value && target === value);
    }

    /** 直接导航某位联系人：有详细地址/坐标立即外跳，否则打开补充弹窗。 */
    function requestPersonNavigation(entry: MapPersonAnchor) {
        navHint = "";
        const target = navigationTargetFor(entry);
        if (target?.hasDetail) {
            openExternalUri(buildAmapAddressUri(target.address, { lng: target.lng, lat: target.lat }));
            return;
        }
        const city = target?.city || entry.primary.city || "";
        const province = entry.primary.province || "";
        navDialogToken += 1;
        navDialogEntry = entry;
        navDialogRole = target?.role ?? entry.primary.role;
        navDialogChannelId = target?.channelId ?? "";
        navDialogCity = city;
        navDialogAddress = target && !isCityOnlyNavigationText(city, province, target.address) ? target.address : "";
        navDialogPickedLocation = undefined;
        navDialogError = "";
    }

    /** 底栏高德导航：单人自动对准；多人必须先选人，绝不盲跳城市中心。 */
    function openAmapNavigation() {
        if (!activeCluster || activeCluster.entries.length === 0) return;
        if (activeCluster.entries.length === 1) {
            requestPersonNavigation(activeCluster.entries[0]);
            return;
        }
        const selected = activeCluster.entries.find((entry) => entry.person.docId === selectedPersonDocId);
        if (selected) {
            requestPersonNavigation(selected);
            return;
        }
        navHint = tr("offlineMapNavPickPerson", "同城有 {count} 位联系人，请先在卡片上选择要导航的人，或点卡片里的「高德导航」。", { count: activeCluster.entries.length });
    }

    function selectNavigationPerson(entry: MapPersonAnchor): void {
        selectedPersonDocId = selectedPersonDocId === entry.person.docId ? "" : entry.person.docId;
        navHint = "";
    }

    function closeNavigationDialog(): void {
        navDialogToken += 1;
        navDialogEntry = null;
        navDialogAddress = "";
        navDialogPickedLocation = undefined;
        navDialogChannelId = "";
        navDialogCity = "";
        navDialogError = "";
        navDialogSaving = false;
    }

    function handleNavigationAddressInput(value: string): void {
        navDialogAddress = value;
        if (navDialogPickedLocation && value.trim() !== (navDialogPickedLocation.rawText ?? "").trim()) {
            navDialogPickedLocation = undefined;
        }
    }

    function handleNavigationPick(hit: AmapTipHit): void {
        const kind = navDialogRole === "hometown" ? "hometown" : "resident";
        const merged = applyAmapTipToLocation(undefined, hit, kind);
        navDialogAddress = merged.rawText ?? "";
        navDialogPickedLocation = merged;
    }

    function navigationSessionAlive(token: number, docId: string): boolean {
        return alive && token === navDialogToken && navDialogEntry?.person.docId === docId;
    }

    /** 保存并导航：按 target.role 精准写回对应渠道/结构化位置，然后打开高德。 */
    async function saveNavigationAddressAndOpen(): Promise<void> {
        const entry = navDialogEntry;
        if (!entry || navDialogSaving) return;
        const address = navDialogAddress.trim();
        if (!address) {
            navDialogError = tr("offlineMapNavAddressRequired", "请先填写详细地址，或选择「进入市区地图」。");
            return;
        }
        if (!onLoadChannels || !onSaveChannels) {
            navDialogError = tr("offlineMapNavWriteUnsupported", "当前入口无法写回地址，请到人物详情页补充后再导航。");
            return;
        }
        const token = navDialogToken;
        const docId = entry.person.docId;
        const role = navDialogRole;
        const channelId = navDialogChannelId;
        navDialogSaving = true;
        navDialogError = "";
        try {
            const coords = channelPreciseCoords(navDialogPickedLocation, address);
            const kind = role === "hometown" ? "hometown" : "resident";
            const base = effectiveLocationsFor(entry) ?? {};
            const locKey = role === "hometown" ? "hometown" : "resident";
            let nextLocations: ContactLocations = base;
            if (role === "home" || role === "hometown") {
                // 纯手填无新选点时不继承旧坐标/旧区域，避免脏坐标串位。
                const merged = buildNavigationContactLocation(address, coords, kind);
                nextLocations = { ...base, ...(merged ? { [locKey]: merged } : {}) };
                if (onSaveLocations) await onSaveLocations(docId, nextLocations);
                if (!navigationSessionAlive(token, docId)) return;
            }

            const channels = await onLoadChannels(docId);
            const rolePattern = addressChannelPatternForRole(role);
            const nextChannels = upsertAddressChannelMatching(channels, address, coords, {
                ...(channelId ? { channelId } : {}),
                match: rolePattern,
                fallbackPrimary: role === "home",
                fallbackPrimaryExclude: nonHomeAddressChannelPattern(),
                createLabel: NAV_ROLE_CHANNEL_LABEL[role],
                createPrimary: role === "home" && !channels.some((channel) => channel.type === "address" && channel.isPrimary),
            });
            await onSaveChannels(docId, nextChannels);
            if (!navigationSessionAlive(token, docId)) return;
            const savedChannel = (channelId ? nextChannels.find((channel) => channel.id === channelId) : undefined)
                ?? nextChannels.find((channel) => channel.type === "address" && channel.value === address && rolePattern.test(channel.label || ""));

            optimisticLocationsByDocId = { ...optimisticLocationsByDocId, [docId]: nextLocations };
            optimisticNavigationByDocId = {
                ...optimisticNavigationByDocId,
                [docId]: {
                    address,
                    ...(coords ? { lng: coords.lng, lat: coords.lat } : {}),
                    role,
                    ...(savedChannel?.id ? { channelId: savedChannel.id } : {}),
                    ...(navDialogCity ? { city: navDialogCity } : {}),
                },
            };
            closeNavigationDialog();
            openExternalUri(buildAmapAddressUri(address, coords));
        } catch (err) {
            if (navigationSessionAlive(token, docId)) navDialogError = tr("offlineMapNavAddressSaveFailed", "地址保存失败：{error}", { error: requestErrorMessage(err) });
        } finally {
            if (navigationSessionAlive(token, docId)) navDialogSaving = false;
        }
    }

    function openCityMapInstead(): void {
        if (!activeCluster) return;
        const city = activeCluster.city;
        const lng = activeCluster.lng;
        const lat = activeCluster.lat;
        closeNavigationDialog();
        openExternalUri(buildAmapNavigationUri(city, lng, lat));
    }

    const PERSPECTIVES = $derived(
        (["smart", "work", "home", "hometown"] as const).map((id) => ({ id, ...PERSPECTIVE_INFO[id] })),
    );
</script>

<div class="lvct-offline-map" class:lvct-offline-map--mobile={isMobile} bind:this={rootEl}>
    <!-- 顶部 4 视角与筛选条 -->
    <div class="lvct-offline-map__bar">
        <div class="lvct-offline-map__perspectives" role="group" aria-label={tr("offlineMapPerspectiveGroupLabel", "地图位置视角（单选）")}>
            {#each PERSPECTIVES as p (p.id)}
                <button
                    type="button"
                    class="lvct-offline-map__pill"
                    class:is-active={perspective === p.id}
                    aria-pressed={perspective === p.id}
                    title={p.hint}
                    onclick={() => { perspective = p.id; selectedPersonDocId = ""; }}
                >{p.label}</button>
            {/each}
        </div>
        <div class="lvct-offline-map__filters">
            <button
                type="button"
                class="lvct-offline-map__pill"
                class:is-warn={overdueOnly}
                aria-pressed={overdueOnly}
                onclick={() => (overdueOnly = !overdueOnly)}
            >
                <Clock size={12} strokeWidth={1.6} />
                <span>{tr("offlineMapOverdueFilter", "60天+待重联")}</span>
            </button>
            <select
                class="b3-select lvct-offline-map__group-select"
                aria-label={tr("offlineMapGroupFilterLabel", "按分组筛选地图")}
                bind:value={groupFilter}
            >
                <option value="">{tr("offlineMapAllGroups", "全部分组")}</option>
                {#each derivedGroups as g (g)}
                    <option value={g}>{g}</option>
                {/each}
            </select>
            <span class="lvct-offline-map__stats-text">
                {tr("offlineMapStatsSummary", "已定位 {located}/{total} 人 · {cities} 城", { located: summary.locatedCount, total: summary.totalPeople, cities: allClusters.length })}
                <span class="lvct-offline-map__stats-scope">{tr("offlineMapStatsScope", "口径：1 人 = 1 主锚点，不重复计人")}</span>
                {#if summary.unlocatedPeople.length > 0}
                    <button
                        type="button"
                        class="b3-button b3-button--text b3-button--small"
                        onclick={() => (showUnlocated = !showUnlocated)}
                    >{tr("offlineMapUnlocatedCount", "未定位 {count}", { count: summary.unlocatedPeople.length })}</button>
                {/if}
            </span>
        </div>
    </div>

    <!-- 移动端/窄容器：一行「图层与底图」开关，默认收起显示级别/在线底图/叠加图层/图例，首屏优先露出地图画布 -->
    <button
        type="button"
        class="lvct-offline-map__layers-toggle"
        data-testid="offline-map-layers-toggle"
        bind:this={layersToggleEl}
        aria-expanded={layersDrawerOpen}
        aria-controls="lvct-offline-map-controls"
        onclick={() => (layersDrawerOpen = !layersDrawerOpen)}
    >
        <span class="lvct-offline-map__layers-toggle-main">
            <Layers size={15} strokeWidth={1.6} aria-hidden="true" />
            <span class="lvct-offline-map__layers-toggle-label">{tr("offlineMapLayersToggle", "图层与底图")}</span>
            <span class="lvct-offline-map__layers-toggle-summary">{tr("offlineMapLayersToggleSummary", "显示级别 · 在线底图 · 叠加图层")}</span>
        </span>
        <ChevronDown size={15} strokeWidth={1.6} class="lvct-offline-map__layers-toggle-chevron" aria-hidden="true" />
    </button>

    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -- focus-managed drawer handles Tab wrap only -->
    <div
        id="lvct-offline-map-controls"
        class="lvct-offline-map__controls-drawer"
        class:is-open={layersDrawerOpen}
        data-testid="offline-map-controls-drawer"
        role="region"
        aria-label={tr("offlineMapLayersToggle", "图层与底图")}
        tabindex="-1"
        bind:this={controlsDrawerEl}
        onkeydown={handleControlsDrawerKeydown}
    >
    <!-- 移动端/窄容器：首屏收拢的重联与分组筛选；桌面由顶部 bar 直接显示，本块隐藏 -->
    <div class="lvct-offline-map__drawer-filters" data-testid="offline-map-drawer-filters" role="group" aria-label={tr("offlineMapFiltersGroupLabel", "地图筛选（待重联与分组）")}>
        <span class="lvct-offline-map__control-label">{tr("offlineMapFiltersLabel", "筛选")}</span>
        <div class="lvct-offline-map__drawer-filter-row">
            <button
                type="button"
                class="lvct-offline-map__pill"
                class:is-warn={overdueOnly}
                aria-pressed={overdueOnly}
                onclick={() => (overdueOnly = !overdueOnly)}
            >
                <Clock size={12} strokeWidth={1.6} />
                <span>{tr("offlineMapOverdueFilter", "60天+待重联")}</span>
            </button>
            <select
                class="b3-select lvct-offline-map__group-select"
                aria-label={tr("offlineMapGroupFilterLabel", "按分组筛选地图")}
                bind:value={groupFilter}
            >
                <option value="">{tr("offlineMapAllGroups", "全部分组")}</option>
                {#each derivedGroups as g (g)}
                    <option value={g}>{g}</option>
                {/each}
            </select>
            {#if summary.unlocatedPeople.length > 0}
                <button
                    type="button"
                    class="b3-button b3-button--text b3-button--small"
                    onclick={() => (showUnlocated = !showUnlocated)}
                >{tr("offlineMapUnlocatedCount", "未定位 {count}", { count: summary.unlocatedPeople.length })}</button>
            {/if}
        </div>
    </div>
    <!-- 视角说明 + 显示级别（仅本机 UI 状态） -->
    <div class="lvct-offline-map__meta">
        <p class="lvct-offline-map__perspective-hint">
            <strong>{activePerspective.label}</strong>：{activePerspective.hint}
        </p>
        <div class="lvct-offline-map__privacy" role="group" aria-label={tr("offlineMapPrivacyGroupLabel", "地图地址显示级别（单选）")}>
            <span class="lvct-offline-map__control-label">{tr("offlineMapPrivacyLevelLabel", "显示级别")}</span>
            {#each privacyLevels as level (level.id)}
                {@const preciseDisabledOnline = onlineActive && level.id === "precise"}
                <button
                    type="button"
                    class="lvct-offline-map__privacy-btn"
                    class:is-active={privacyLevel === level.id}
                    aria-pressed={privacyLevel === level.id}
                    disabled={preciseDisabledOnline}
                    title={preciseDisabledOnline
                        ? tr("offlineMapPrivacyPreciseOnlineOfflineOnly", "在线底图开启时精确点仅离线可用；精确点层已暂停，关闭在线底图后恢复。")
                        : level.hint}
                    onclick={() => { if (!preciseDisabledOnline) privacyLevel = level.id; }}
                >{level.label}</button>
            {/each}
        </div>
        <p class="lvct-offline-map__privacy-note">
            {tr("offlineMapPrivacyNote", "默认城市级；精确点仅本机选中城市显示（仅本机当前视图状态，不写入联系人数据、不持久化、不进导出/备份/云同步）。")}
        </p>
        {#if onlineActive && privacyLevel === "precise"}
            <p class="lvct-offline-map__privacy-note lvct-offline-map__privacy-note--online" role="note">
                {tr("offlineMapPrivacyPreciseOnlineOfflineOnly", "在线底图开启时精确点仅离线可用；精确点层已暂停，关闭在线底图后恢复。")}
            </p>
        {/if}
        <p class="lvct-offline-map__meta-scope">{tr("offlineMapStatsScope", "口径：1 人 = 1 主锚点，不重复计人")}</p>
    </div>

    <!-- 可选高德在线底图：摘要态（默认关闭；Key 仅本机；失败自动回退离线示意底图） -->
    <div class="lvct-offline-map__online" data-testid="offline-map-online-summary">
        <div class="lvct-offline-map__online-row">
            <span class="lvct-offline-map__online-name">
                <i class="lvct-offline-map__online-dot" data-state={onlineUiState} aria-hidden="true"></i>
                <span>{tr("offlineMapOnlineTitle", "高德在线底图")}</span>
                <span class="lvct-offline-map__online-state" role="status" aria-live="polite" data-state={onlineUiState}>{onlineStateLabel}</span>
                {#if hasStoredOnlineKey}
                    <span class="lvct-offline-map__online-badge">{tr("offlineMapOnlineLocalOnly", "仅本机")}</span>
                {/if}
            </span>
            <span class="lvct-offline-map__online-actions">
                {#if hasStoredOnlineKey}
                    <button
                        type="button"
                        class="lvct-offline-map__online-toggle"
                        aria-pressed={onlineActive}
                        disabled={onlineToggleDisabled}
                        onclick={toggleOnlineMap}
                        title={tr("offlineMapOnlineToggleTitle", "默认关闭；开启后联网加载高德官方 JS API 2.0 与在线底图，失败自动回退离线示意底图")}
                    >
                        {#if onlineActive}
                            {onlineStatus === "loading"
                                ? tr("offlineMapOnlineStateLoading", "加载中…")
                                : tr("offlineMapOnlineDisable", "关闭")}
                        {:else}
                            {tr("offlineMapOnlineEnable", "开启")}
                        {/if}
                    </button>
                {/if}
                <button
                    type="button"
                    class="lvct-offline-map__online-settings"
                    aria-haspopup="dialog"
                    onclick={() => openOnlineConfig()}
                >
                    {hasStoredOnlineKey ? tr("offlineMapOnlineConfigure", "配置") : tr("offlineMapOnlineConfigureFirst", "去配置…")}
                </button>
            </span>
        </div>
        <p class="lvct-offline-map__online-note">
            {tr("offlineMapOnlineNoteShort", "在线底图 Key（Web 端 JS API）默认关闭 · 开启需联网加载高德 JS API 2.0 · 仅明文存本机 · 失败自动回退离线")}
        </p>
        {#if onlineError}
            <div class="lvct-offline-map__online-alert" role="alert">
                <span>{onlineError}</span>
                <span class="lvct-offline-map__online-alert-hint">{onlineErrorHint}</span>
                <details class="lvct-offline-map__online-error-details">
                    <summary>{tr("offlineMapOnlineErrorDetailToggle", "查看原始错误码")}</summary>
                    <code>{onlineErrorDetail || tr("offlineMapOnlineErrorDetailEmpty", "未返回错误码")}</code>
                </details>
                <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={retryOnlineMap}>
                    {tr("offlineMapOnlineRetry", "重试在线底图")}
                </button>
            </div>
        {/if}
        {#if onlineSummaryMessage && !onlineConfigOpen}
            <p class={`lvct-offline-map__online-feedback lvct-offline-map__online-feedback--${onlineSummaryMessage.tone}`} role="status">{onlineSummaryMessage.text}</p>
        {/if}
    </div>


    <!-- 可叠加角色图层 + 图例（默认全关） -->
    <div class="lvct-offline-map__layers">
        <span class="lvct-offline-map__control-label">{tr("offlineMapLayersLabel", "叠加图层")}</span>
        <div class="lvct-offline-map__layer-chips" role="group" aria-label={tr("offlineMapLayersGroupLabel", "叠加角色图层（可多选）")}>
            {#each MAP_ROLE_ORDER as role (role)}
                {@const layer = roleOverlays.byRole[role]}
                <button
                    type="button"
                    class="lvct-offline-map__layer-chip"
                    class:is-active={activeRoleLayers[role]}
                    data-role={role}
                    aria-pressed={activeRoleLayers[role]}
                    title={tr("offlineMapLayerChipTitle", "{role}叠加图层：当前筛选下 {count} 人、{cities} 城；默认关闭，不改变主气泡人数", { role: roleLabel(role), count: layer.count, cities: layer.cityCount })}
                    onclick={() => (activeRoleLayers = { ...activeRoleLayers, [role]: !activeRoleLayers[role] })}
                >
                    <i class="lvct-map-role-swatch" data-role={role} aria-hidden="true"></i>
                    <span>{roleLabel(role)}</span>
                    <span class="lvct-offline-map__layer-count">{tr("offlineMapPeopleCount", "{count} 人", { count: layer.count })}</span>
                </button>
            {/each}
        </div>
        <p class="lvct-offline-map__layers-note">
            {tr("offlineMapLayersNote", "默认全关；开启后按当前筛选每城每角色去重人数叠加显示，不改变主气泡人数与「1 人 = 1 主锚点」统计。")}
        </p>
        {#if allEnabledLayersEmpty}
            <p class="lvct-offline-map__layers-empty" role="status">
                {tr("offlineMapLayersEmpty", "已开启的叠加图层在当前筛选下暂无可用城市位置；主气泡与统计不受影响。")}
            </p>
        {/if}
    </div>

    {#if hasEnabledRoleLayers}
        <div class="lvct-offline-map__legend" role="group" aria-label={tr("offlineMapLegendGroupLabel", "叠加角色图层图例")}>
            <span class="lvct-offline-map__control-label">{tr("offlineMapLegendLabel", "叠加图例")}</span>
            {#each enabledRoleLayers as layer (layer.role)}
                <span class="lvct-offline-map__legend-item">
                    <i class="lvct-map-role-swatch" data-role={layer.role} aria-hidden="true"></i>
                    {tr("offlineMapLegendItem", "{role} · {count} 人 / {cities} 城", { role: roleLabel(layer.role), count: layer.count, cities: layer.cityCount })}
                </span>
            {/each}
        </div>
    {:else}
        <p class="lvct-offline-map__legend-empty">
            {tr("offlineMapLegendEmpty", "叠加图例：开启上方角色图层后按颜色显示各城去重人数；默认关闭，不改变主气泡。")}
        </p>
    {/if}
    </div>

    <div class="lvct-offline-map__body">
        <!-- 左侧：离线中国矢量地图画布 -->
        <div class="lvct-offline-map__stage">
            {#if loading}
                <div class="lvct-offline-map__state">{tr("offlineMapLoading", "正在按需加载离线中国省市地图…")}</div>
            {:else if loadError}
                <div class="lvct-offline-map__state lvct-offline-map__state--error">
                    <p>{tr("offlineMapLoadFailed", "离线地图加载失败：{error}", { error: loadError })}</p>
                    <div class="lvct-offline-map__state-actions">
                        <button type="button" class="b3-button b3-button--outline" onclick={() => void fetchMapData()}>{tr("offlineMapReload", "重新加载")}</button>
                        {#if onShowCityList}
                            <button type="button" class="b3-button b3-button--text" onclick={onShowCityList}>{tr("offlineMapUseCityList", "改为城市列表")}</button>
                        {/if}
                    </div>
                </div>
            {:else if dataset}
                <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                <!-- svelte-ignore a11y_no_noninteractive_tabindex -- keyboard users pan/zoom the map canvas -->
                <div
                    class="lvct-map-canvas"
                    class:is-dragging={dragging}
                    class:lvct-map-canvas--online={onlineActive}
                    role="application"
                    tabindex="0"
                    aria-label={onlineActive
                        ? tr("offlineMapCanvasAriaOnline", "高德在线底图；联系人标记本地绘制，正文按钮可操作")
                        : tr("offlineMapCanvasAriaOffline", "离线中国省市人脉分布矢量地图；方向键平移，+ 或 - 缩放，0 重置")}
                    aria-keyshortcuts={onlineActive ? undefined : "ArrowLeft ArrowRight ArrowUp ArrowDown + - = 0"}
                    aria-describedby="lvct-map-canvas-help"
                    onwheel={handleWheel}
                    onpointerdown={handlePointerDown}
                    onpointermove={handlePointerMove}
                    onpointerup={handlePointerUp}
                    onpointercancel={handlePointerUp}
                    onkeydown={handleMapCanvasKeydown}
                >
                    {#if onlineActive && onlineSession}
                        {#key onlineAttempt}
                            <AmapOnlineMap
                                clusters={summary.clusters}
                                selectedCityCode={selectedCityCode}
                                roleOverlays={roleOverlays}
                                enabledRoles={enabledRoleKeys}
                                apiKey={onlineSession.key}
                                securityCode={onlineSession.securityCode}
                                i18n={i18n}
                                onSelectCity={selectCityByCode}
                                onReady={handleOnlineReady}
                                onError={handleOnlineError}
                            />
                        {/key}
                    {:else}
                    <svg
                        viewBox={`0 0 ${dataset.projection.width} ${dataset.projection.height}`}
                        class="lvct-map-svg"
                        preserveAspectRatio="xMidYMid meet"
                    >
                        <g transform={`translate(${dataset.projection.width / 2}, ${dataset.projection.height / 2}) scale(${zoom}) translate(${-dataset.projection.width / 2 + panX}, ${-dataset.projection.height / 2 + panY})`}>
                            <!-- 34 省级矢量轮廓 -->
                            <g class="lvct-map-provinces">
                                {#each dataset.provinces as prov (prov.code)}
                                    <path
                                        d={provincePolygonPath(prov.rings, dataset.projection)}
                                        class="lvct-map-province"
                                        fill="var(--lvct-map-land, #E8EDF6)"
                                        stroke="var(--lvct-map-stroke, #C7D1E2)"
                                        stroke-width={1 / Math.pow(zoom, 0.5)}
                                    >
                                        <title>{prov.name}</title>
                                    </path>
                                {/each}
                            </g>

                            <!-- 南海诸岛示意框（合规精简呈现） -->
                            <g transform={`translate(${dataset.projection.width - 96}, ${dataset.projection.height - 108})`}>
                                <rect x="0" y="0" width="84" height="96" rx="4" fill="var(--lvct-bg-surface)" stroke="var(--lvct-border-subtle)" stroke-width={1 / zoom} opacity="0.88" />
                                <path d="M22,22 L28,36 M48,18 L54,32 M64,40 L60,56 M46,66 L36,78 M20,58 L16,46" stroke="var(--lvct-text-3)" stroke-width={1 / zoom} stroke-dasharray="3 3" fill="none" />
                                <text x="42" y="89" text-anchor="middle" fill="var(--lvct-text-3)" font-size="8.5">{tr("offlineMapSouthSeaIslands", "南海诸岛")}</text>
                            </g>

                            <!-- 多址角色间弧形连线（选中联系人时按需绘制；pointer-events:none 不拦截气泡点击、不改变城市人数） -->
                            {#if trajectoryArcs.length > 0}
                                <g class="lvct-map-trajectory" pointer-events="none">
                                    {#each trajectoryArcs as arc, idx (idx)}
                                        {@const arcLabelY = arc.midY + (idx - (trajectoryArcs.length - 1) / 2) * (16 / Math.pow(zoom, 0.45))}
                                        <path
                                            class="lvct-map-trajectory__line"
                                            d={arc.path}
                                            stroke="var(--lvct-accent)"
                                            stroke-width={2.2 / zoom}
                                            stroke-dasharray={`${6 / zoom} ${4 / zoom}`}
                                            stroke-linecap="round"
                                            fill="none"
                                            opacity="0.9"
                                        >
                                            <title>{arc.label}</title>
                                        </path>
                                        <text
                                            class="lvct-map-trajectory__arc-label"
                                            x={arc.midX}
                                            y={arcLabelY}
                                            text-anchor="middle"
                                            fill="var(--lvct-accent)"
                                            font-size={10.5 / Math.pow(zoom, 0.45)}
                                            font-weight="650"
                                            paint-order="stroke"
                                            stroke="var(--lvct-bg-surface)"
                                            stroke-width={3.5 / Math.pow(zoom, 0.45)}
                                            stroke-linejoin="round"
                                        >
                                            <title>{arc.label}</title>
                                            {arc.shortLabel}
                                        </text>
                                    {/each}
                                    {#if activeAnchor}
                                        {#each activeAnchor.allLocations.filter((l) => !l.isOverseas) as loc (loc.role + loc.cityCode)}
                                            {@const hasClusterBubble = summary.clusters.some((c) => c.cityCode === loc.cityCode)}
                                            {@const tagOffsetY = hasClusterBubble ? -17 / Math.pow(zoom, 0.45) : -10 / Math.pow(zoom, 0.45)}
                                            <g transform={`translate(${loc.x}, ${loc.y})`}>
                                                <circle r={4.5 / zoom} fill="var(--lvct-bg-surface)" stroke="var(--lvct-accent)" stroke-width={2 / zoom} />
                                                <text
                                                    y={tagOffsetY}
                                                    text-anchor="middle"
                                                    fill="var(--lvct-accent)"
                                                    font-size={10 / Math.pow(zoom, 0.45)}
                                                    font-weight="650"
                                                    paint-order="stroke"
                                                    stroke="var(--lvct-bg-surface)"
                                                    stroke-width={3.5 / Math.pow(zoom, 0.45)}
                                                    stroke-linejoin="round"
                                                >
                                                    {roleLabel(loc.role)}·{formatMapRoleLocationText(loc, effectivePrivacyLevel)}
                                                </text>
                                            </g>
                                        {/each}
                                    {/if}
                                </g>
                            {/if}

                            <!-- 可叠加角色图层（默认关闭；pointer-events:none 不拦截气泡点击、不改变主气泡计数） -->
                            <g class="lvct-map-role-layers" pointer-events="none" aria-hidden="true">
                                {#each MAP_ROLE_ORDER as role, roleIndex (role)}
                                    {#if activeRoleLayers[role]}
                                        {#each roleOverlays.byRole[role].markers.filter((marker) => !marker.isOverseas) as marker (role + ":" + marker.cityCode)}
                                            {@const markerScale = Math.pow(zoom, 0.45)}
                                            {@const markerX = marker.x + (roleIndex % 2 === 0 ? -19 : 19) / markerScale}
                                            {@const markerY = marker.y + (-22 - Math.floor(roleIndex / 2) * 22) / markerScale}
                                            <g
                                                class="lvct-map-role-marker"
                                                data-role={role}
                                                transform={`translate(${markerX}, ${markerY})`}
                                            >
                                                <rect
                                                    class="lvct-map-role-marker__bg"
                                                    x={-19 / markerScale}
                                                    y={-10 / markerScale}
                                                    width={38 / markerScale}
                                                    height={20 / markerScale}
                                                    rx={10 / markerScale}
                                                    stroke-width={1.4 / markerScale}
                                                />
                                                <text
                                                    class="lvct-map-role-marker__text"
                                                    y={4.3 / markerScale}
                                                    text-anchor="middle"
                                                    font-size={12.5 / markerScale}
                                                    font-weight="700"
                                                >{roleShortLabel(role)}{marker.count}</text>
                                                <title>{tr("offlineMapRoleMarkerTitle", "{role}叠加图层 · {city} · {count} 人（不改变主气泡人数）", { role: roleLabel(role), city: marker.city, count: marker.count })}</title>
                                            </g>
                                        {/each}
                                    {/if}
                                {/each}
                            </g>

                            <!-- 城市聚合气泡 -->
                            <g class="lvct-map-bubbles">
                                {#each summary.clusters as cluster (cluster.cityCode)}
                                    {@const isSelected = activeCluster?.cityCode === cluster.cityCode}
                                    {@const r = bubbleRadius(cluster.totalCount) / Math.pow(zoom, 0.45)}
                                    {@const bubbleAriaLabel = tr("offlineMapCityBubbleAria", "{city} {count} 位联系人", { city: cluster.city, count: cluster.totalCount })
                                        + (cluster.overdueCount > 0 ? tr("offlineMapCityBubbleAriaOverdue", "，其中 {count} 位 60 天+未联", { count: cluster.overdueCount }) : "")
                                        + (isSelected ? tr("offlineMapCityBubbleAriaSelected", "，当前已选中") : "")}
                                    <g
                                        class="lvct-map-bubble"
                                        class:is-selected={isSelected}
                                        class:has-overdue={cluster.overdueCount > 0}
                                        data-map-bubble="true"
                                        role="button"
                                        tabindex="0"
                                        aria-pressed={isSelected}
                                        aria-label={bubbleAriaLabel}
                                        transform={`translate(${cluster.x}, ${cluster.y})`}
                                        onclick={(e) => { e.stopPropagation(); if (!dragMoved) selectCluster(cluster); }}
                                        onkeydown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectCluster(cluster); } }}
                                    >
                                        <circle
                                            r={r}
                                            fill={isSelected ? "var(--lvct-accent)" : "var(--lvct-text-2)"}
                                            stroke={cluster.overdueCount > 0 ? "var(--lvct-warn, #d97706)" : "var(--lvct-bg-surface)"}
                                            stroke-width={(isSelected || cluster.overdueCount > 0 ? 2.4 : 1.5) / Math.pow(zoom, 0.45)}
                                            opacity={isSelected ? 1 : 0.86}
                                        />
                                        <text
                                            y={3.5 / Math.pow(zoom, 0.45)}
                                            text-anchor="middle"
                                            fill={isSelected ? "var(--lvct-on-accent)" : "var(--lvct-bg-surface)"}
                                            font-size={10.5 / Math.pow(zoom, 0.45)}
                                            font-weight="700"
                                        >{cluster.totalCount}</text>
                                        {#if isSelected || cluster.totalCount >= 2 || zoom >= 1.35}
                                            <text
                                                y={r + 11 / Math.pow(zoom, 0.45)}
                                                text-anchor="middle"
                                                fill={isSelected ? "var(--lvct-accent)" : "var(--lvct-text-2)"}
                                                font-size={10 / Math.pow(zoom, 0.45)}
                                                font-weight={isSelected ? "700" : "500"}
                                            >{cluster.city}</text>
                                        {/if}
                                    </g>
                                {/each}
                            </g>
                        </g>
                    </svg>

                    <!-- 右上角缩放按钮 -->
                    <div class="lvct-map-zoom-ctrls" data-map-bubble="true">
                        <button type="button" class="lvct-map-zoom-btn" title={tr("offlineMapZoomInTitle", "放大")} aria-label={tr("offlineMapZoomInAria", "放大地图")} onclick={() => adjustZoom(0.35)}>
                            <ZoomIn size={14} strokeWidth={1.6} />
                        </button>
                        <button type="button" class="lvct-map-zoom-btn" title={tr("offlineMapZoomOutTitle", "缩小")} aria-label={tr("offlineMapZoomOutAria", "缩小地图")} onclick={() => adjustZoom(-0.35)}>
                            <ZoomOut size={14} strokeWidth={1.6} />
                        </button>
                        <button type="button" class="lvct-map-zoom-btn" title={tr("offlineMapResetViewTitle", "重置视图")} aria-label={tr("offlineMapResetViewAria", "重置地图视图")} onclick={resetViewport}>
                            <RotateCcw size={13} strokeWidth={1.6} />
                        </button>
                    </div>

                    <div class="lvct-map-hint">
                        <span>{tr("offlineMapHint", "底图本地绘制，不自动上传通讯录 · 点击「高德导航」会将所选城市/坐标发送给高德 · 示意底图（不作导航/边界依据），滚轮缩放/拖拽平移")}</span>
                        {#if activeAnchor && trajectoryArcs.length > 0}
                            <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (selectedPersonDocId = "")}>
                                {tr("offlineMapClearTrajectory", "清除「{name}」跨城轨迹 ×", { name: activeAnchor.person.name })}
                            </button>
                        {/if}
                    </div>
                    {/if}
                </div>
                <p id="lvct-map-canvas-help" class="lvct-offline-map__canvas-help">
                    {tr("offlineMapCanvasHelp", "键盘操作：Tab 聚焦画布后，方向键平移，+ / - 缩放，0 重置视图；Tab 切换到城市气泡后按 Enter 或空格选中城市。")}
                </p>

                {#if onlineActive}
                    <p class="lvct-offline-map__online-attribution">{tr("offlineMapOnlineAttribution", "在线底图 © 高德地图（版权/审图号以底图标注为准）")}</p>
                {/if}

                {#if summary.overseasClusters.length > 0}
                    <div class="lvct-offline-map__overseas">
                        <span class="lvct-offline-map__overseas-label">{tr("offlineMapOverseasLabel", "海外城市：")}</span>
                        {#each summary.overseasClusters as oc (oc.cityCode)}
                            <button
                                type="button"
                                class="lvct-offline-map__pill"
                                class:is-active={activeCluster?.cityCode === oc.cityCode}
                                onclick={() => selectCluster(oc)}
                            >{oc.city} ({oc.totalCount})</button>
                        {/each}
                    </div>
                {/if}

                {#if summary.totalPeople === 0}
                    <p class="lvct-offline-map__empty-note">{tr("offlineMapEmptyNoContacts", "当前筛选下没有联系人。可关闭「60天+待重联」、切换分组，或改用城市列表查看全部城市。")}</p>
                {:else if summary.locatedCount === 0}
                    <p class="lvct-offline-map__empty-note">{tr("offlineMapEmptyNoLocated", "当前筛选下的 {count} 位联系人都还没有可用城市，已在右侧「未定位」列出，可点开补充地址或组织。", { count: summary.totalPeople })}</p>
                {/if}
            {/if}
        </div>

        <!-- 右侧/下方：选中城市人脉与差旅闭环抽屉 -->
        <aside class="lvct-offline-map__drawer" aria-label={tr("offlineMapDrawerAria", "城市人脉详情")} bind:this={drawerEl}>
            {#if showUnlocated}
                <div class="lvct-offline-map__drawer-head">
                    <div>
                        <h4>{tr("offlineMapUnlocatedTitle", "未定位联系人 ({count})", { count: summary.unlocatedPeople.length })}</h4>
                        <p class="ft__smaller ft__on-surface">{tr("offlineMapUnlocatedDesc", "在当前视角下暂未解析到有效城市；点开可补充地址或组织。")}</p>
                    </div>
                    <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (showUnlocated = false)}>{tr("offlineMapBackToMapSelection", "返回地图选中")}</button>
                </div>
                <div class="lvct-offline-map__people">
                    {#each summary.unlocatedPeople as p (p.docId)}
                        <div class="lvct-offline-map__person-card">
                            <div class="lvct-offline-map__person-top">
                                <strong>{p.name}</strong>
                                {#if p.group}<span class="lvct-chip lvct-chip--group font-size-10">{p.group}</span>{/if}
                            </div>
                            {#if onOpenDetail}
                                <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => onOpenDetail?.(p)}>{tr("offlineMapAddInfo", "补充资料")}</button>
                            {/if}
                        </div>
                    {/each}
                </div>
            {:else if activeCluster}
                <div class="lvct-offline-map__drawer-head">
                    <div>
                        <h4>
                            <MapPin size={15} strokeWidth={1.6} />
                            <span>{activeCluster.city}</span>
                            <span class="lvct-offline-map__count-badge">{tr("offlineMapPeopleCount", "{count} 人", { count: activeCluster.totalCount })}</span>
                        </h4>
                        <p class="ft__smaller ft__on-surface">
                            {activeCluster.province}
                            {#if activeCluster.hometownOnlyCount > 0}{tr("offlineMapHometownOnlyCount", " · 含 {count} 位仅籍贯", { count: activeCluster.hometownOnlyCount })}{/if}
                            {#if activeCluster.overdueCount > 0} · <span class="lvct-text-warn">{tr("offlineMapOverdueCount", "{count} 位 60天+未联", { count: activeCluster.overdueCount })}</span>{/if}
                        </p>
                    </div>
                    {#if onFilterCity}
                        <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => onFilterCity?.(activeCluster.city, perspective)}>
                            {perspective === "hometown" ? tr("offlineMapViewSameHometown", "仅看同乡 ›") : tr("offlineMapViewSameCity", "仅看此城 ›")}
                        </button>
                    {/if}
                </div>

                {#if nearbyClusterCities.length > 0}
                    <div class="lvct-offline-map__nearby">
                        <span class="ft__smaller ft__on-surface">{tr("offlineMapNearbyLabel", "同省周边：")}</span>
                        {#each nearbyClusterCities as nb (nb.cityCode)}
                            <button type="button" class="lvct-offline-map__nearby-chip" onclick={() => selectCluster(nb)}>
                                {nb.city} ({nb.totalCount})
                            </button>
                        {/each}
                    </div>
                {/if}

                <!-- 同城精确点层：仅离线 + 精确模式 + 当前选中城市 + 已手动选点者渲染；城市级/区县级/在线底图激活时完全不渲染此面板 DOM -->
                {#if onlineActive && privacyLevel === "precise"}
                    <p class="lvct-offline-map__precise-paused" role="note">
                        {tr("offlineMapPrivacyPreciseOnlineOfflineOnly", "在线底图开启时精确点仅离线可用；精确点层已暂停，关闭在线底图后恢复。")}
                    </p>
                {/if}
                {#if effectivePrivacyLevel === "precise"}
                    <section class="lvct-offline-map__precise-panel" aria-label={tr("offlineMapPrecisePanelAria", "同城精确点（仅本机）")}>
                        <div class="lvct-offline-map__precise-head">
                            <strong>{tr("offlineMapPreciseTitle", "同城精确点 · 仅本机")}</strong>
                            <span class="lvct-offline-map__precise-badge">{tr("offlineMapLocalOnly", "仅本机")}</span>
                        </div>
                        <p class="lvct-offline-map__precise-note">
                            {tr("offlineMapPreciseNote", "仅显示 {city} 内已手动选点的居住/工作坐标；不自动解析，不回显门牌或坐标数字。", { city: activeCluster.city })}
                        </p>
                        {#if preciseGroups.length === 0}
                            <p class="lvct-offline-map__precise-empty">
                                {tr("offlineMapPreciseEmpty", "该城暂无手动选点坐标，可从联系人详情补充/导航选点；不会自动解析。")}
                            </p>
                        {:else}
                            <div class="lvct-offline-map__precise-legend" role="group" aria-label={tr("offlineMapPreciseLegendAria", "同城精确点图例")}>
                                <span class="lvct-offline-map__precise-legend-item">
                                    <i class="lvct-map-point-dot" data-role="home" aria-hidden="true"></i>
                                    {tr("offlineMapPreciseHomeCount", "居住（家）{count} 点", { count: preciseHomePoints })}
                                </span>
                                <span class="lvct-offline-map__precise-legend-item">
                                    <i class="lvct-map-point-dot" data-role="work" aria-hidden="true"></i>
                                    {tr("offlineMapPreciseWorkCount", "工作（公司）{count} 点", { count: preciseWorkPoints })}
                                </span>
                                <span class="lvct-offline-map__precise-legend-item">
                                    {tr("offlineMapPreciseMerged", "同址合并 {groups} 处 · {points} 点", { groups: preciseGroups.length, points: preciseTotalPoints })}
                                </span>
                            </div>
                            <svg
                                class="lvct-offline-map__precise-svg"
                                viewBox="0 0 240 160"
                                role="img"
                                aria-label={tr("offlineMapPreciseSvgAria", "{city}同城精确点示意，仅本机显示", { city: activeCluster.city })}
                            >
                                <rect x="0" y="0" width="240" height="160" rx="8" class="lvct-offline-map__precise-bg" />
                                <line x1="120" y1="12" x2="120" y2="148" class="lvct-offline-map__precise-grid" />
                                <line x1="12" y1="80" x2="228" y2="80" class="lvct-offline-map__precise-grid" />
                                <text x="230" y="152" text-anchor="end" class="lvct-offline-map__precise-axis">{tr("offlineMapPreciseAxis", "相对城市中心示意 · 无街道底图")}</text>
                                {#each preciseGroups as group (group.key)}
                                    {@const hasHomePoint = group.roles.includes("home")}
                                    {@const hasWorkPoint = group.roles.includes("work")}
                                    <g class="lvct-offline-map__precise-point" transform={`translate(${group.x}, ${group.y})`}>
                                        {#if hasHomePoint}
                                            <circle cx={hasWorkPoint ? -5 : 0} cy="0" r="5.5" class="lvct-map-point-home" />
                                        {/if}
                                        {#if hasWorkPoint}
                                            <circle cx={hasHomePoint ? 5 : 0} cy="0" r="5.5" class="lvct-map-point-work" />
                                        {/if}
                                        <text x="0" y="-10" text-anchor="middle" class="lvct-offline-map__precise-point-count">{tr("offlineMapPrecisePointCount", "{count}人", { count: group.personCount })}</text>
                                        <title>{tr("offlineMapPrecisePointTitle", "{people} · {persons} 人 / {points} 点", { people: localizedPrecisePeopleList(group.people), persons: group.personCount, points: group.count })}</title>
                                    </g>
                                {/each}
                            </svg>
                            <ul class="lvct-offline-map__precise-list">
                                {#each preciseGroups as group, idx (group.key)}
                                    <li class="lvct-offline-map__precise-item">
                                        <div class="lvct-offline-map__precise-item-head">
                                            <span class="lvct-offline-map__precise-item-title">{tr("offlineMapPreciseItemTitle", "同址 #{index}", { index: idx + 1 })}</span>
                                            <span class="lvct-offline-map__precise-item-count">{tr("offlineMapPreciseItemCount", "{persons} 人 · {points} 点", { persons: group.personCount, points: group.count })}</span>
                                        </div>
                                        <div class="lvct-offline-map__precise-item-roles">
                                            {#each group.roles as role (role)}
                                                <span class="lvct-offline-map__precise-role">
                                                    <i class="lvct-map-point-dot" data-role={role} aria-hidden="true"></i>
                                                    {roleLabel(role)}
                                                </span>
                                            {/each}
                                        </div>
                                        <div class="lvct-offline-map__precise-people">
                                            {localizedPrecisePeopleList(group.people)}
                                        </div>
                                    </li>
                                {/each}
                            </ul>
                        {/if}
                    </section>
                {/if}

                <div class="lvct-offline-map__people">
                    {#each activeCluster.entries as entry (entry.person.docId)}
                        {@const workRaw = profileText(entry.person.profile, "work")}
                        {@const work = workRaw === "未填写"
                            ? ""
                            : workRaw === "尚未核实"
                                ? tr("offlineMapProfileUnknown", "尚未核实")
                                : workRaw === "组织归属尚未核实"
                                    ? tr("offlineMapOrgAffiliationUnknown", "组织归属尚未核实")
                                    : workRaw}
                        {@const isTrajectoryActive = selectedPersonDocId === entry.person.docId}
                        {@const hasMultiCity = buildPersonTrajectory(entry).length > 0}
                        {@const locationViews = localizedLocationViews(entry)}
                        {@const multiLocationNote = localizedMultiLocationNote(entry)}
                        {@const hasMultiLocation = locationViews.length > 1}
                        <div
                            class="lvct-offline-map__person-card"
                            class:is-active={isTrajectoryActive}
                        >
                            <div class="lvct-offline-map__person-top">
                                <button
                                    type="button"
                                    class="lvct-offline-map__person-name"
                                    onclick={() => {
                                        if (onOpenDetail) {
                                            onOpenDetail(entry.person);
                                        } else if (hasMultiCity) {
                                            selectedPersonDocId = isTrajectoryActive ? "" : entry.person.docId;
                                        }
                                    }}
                                    title={tr("offlineMapViewDetailTitle", "查看 {name} 详情", { name: entry.person.name })}
                                >
                                    <User size={13} strokeWidth={1.6} />
                                    <span>{entry.person.name}</span>
                                </button>
                                <div class="lvct-offline-map__person-badges">
                                    <span class="lvct-chip font-size-10">
                                        {entry.isHometownOnly ? tr("offlineMapHometownOnly", "仅籍贯") : roleLabel(entry.primary.role)}
                                    </span>
                                    {#if entry.isOverdue}
                                        <span class="lvct-chip lvct-bucket--stale font-size-10">{tr("offlineMapDaysUncontacted", "{days}天未联", { days: entry.overdueDays ?? 0 })}</span>
                                    {/if}
                                </div>
                            </div>
                            <div class="lvct-offline-map__person-sub">
                                {[entry.person.group, work].filter(Boolean).join(" · ") || tr("offlineMapLocated", "已定位")}
                            </div>
                            {#if onSaveLocations && entry.allLocations.length > 1}
                                {@const effectiveLocations = effectiveLocationsFor(entry)}
                                {@const starredRole = effectiveLocations?.mapPrimaryRole}
                                <div class="lvct-offline-map__primary-row">
                                    <span class="lvct-offline-map__primary-label" title={tr("offlineMapPrimaryLocationTitle", "智能视角下优先按此角色定位；再次点击已选项恢复智能选点")}>{tr("offlineMapPrimaryLocationLabel", "地图主位置")}</span>
                                    {#each orderedLocations(entry) as loc (loc.role)}
                                        <button
                                            type="button"
                                            class="lvct-offline-map__role-chip"
                                            class:is-active={starredRole === loc.role}
                                            aria-pressed={starredRole === loc.role}
                                            disabled={savingPrimaryDocId === entry.person.docId}
                                            title={starredRole === loc.role
                                                ? tr("offlineMapRoleChipTitleActive", "{role} · {city}（再次点击恢复智能选点）", { role: roleLabel(loc.role), city: loc.city })
                                                : tr("offlineMapRoleChipTitleInactive", "{role} · {city}（点击设为地图主位置）", { role: roleLabel(loc.role), city: loc.city })}
                                            onclick={() => void handleTogglePrimaryRole(entry, loc.role)}
                                        >
                                            {roleLabel(loc.role)}
                                        </button>
                                    {/each}
                                </div>
                            {/if}
                            {#if isTrajectoryActive && hasMultiLocation}
                                <div class="lvct-offline-map__person-locations" aria-label={tr("offlineMapAllLocationsAria", "{name} 的全部角色地址", { name: entry.person.name })}>
                                    {#if multiLocationNote}
                                        <p class="lvct-offline-map__person-locations-note">{multiLocationNote}</p>
                                    {/if}
                                    <ul class="lvct-offline-map__location-list">
                                        {#each locationViews as view (view.role)}
                                            <li class="lvct-offline-map__location-item" class:is-primary={view.isPrimary}>
                                                {#if view.isPrimary}
                                                    <span class="lvct-offline-map__location-star" title={tr("offlineMapCurrentPrimaryAnchorTitle", "当前主锚点")} aria-label={tr("offlineMapCurrentPrimaryAnchorTitle", "当前主锚点")}>★</span>
                                                {/if}
                                                <span class="lvct-offline-map__location-role">{view.roleLabel}</span>
                                                <span class="lvct-offline-map__location-text">{view.text}</span>
                                                {#if view.isPrimary}
                                                    <span class="lvct-offline-map__location-primary-tag">{tr("offlineMapPrimaryTag", "主锚点")}</span>
                                                {/if}
                                            </li>
                                        {/each}
                                    </ul>
                                </div>
                            {/if}
                            {#if redlinesByDocId[entry.person.docId]}
                                <div class="lvct-offline-map__person-redline" title={redlinesByDocId[entry.person.docId]}>
                                    {redlinesByDocId[entry.person.docId]}
                                </div>
                            {/if}
                            <div class="lvct-offline-map__person-actions">
                                <button
                                    type="button"
                                    class="b3-button b3-button--text b3-button--small lvct-offline-map__select-link"
                                    aria-pressed={isTrajectoryActive}
                                    title={tr("offlineMapSelectLinkTitle", "选中后在图上绘制角色连线并高亮名片，同时作为高德导航的默认联系人")}
                                    onclick={() => selectNavigationPerson(entry)}
                                >
                                    {isTrajectoryActive ? tr("offlineMapCancelSelectedTrajectory", "取消选中（已连线）") : hasMultiLocation ? tr("offlineMapMultiLink", "多址连线") : tr("offlineMapSelectLink", "选中连线")}
                                </button>
                                {#if hasMultiLocation}
                                    <button
                                        type="button"
                                        class="b3-button b3-button--text b3-button--small lvct-offline-map__multi-link"
                                        aria-pressed={isTrajectoryActive}
                                        title={hasMultiCity ? tr("offlineMapMultiLinkTitleMulti", "绘制跨城角色连线，不改变主气泡人数") : tr("offlineMapMultiLinkTitleSameCity", "同城多址不画跨城连线，在名片内列清全部角色地址")}
                                        onclick={() => (selectedPersonDocId = isTrajectoryActive ? "" : entry.person.docId)}
                                    >
                                        {isTrajectoryActive ? tr("offlineMapCollapseLink", "收起连线") : hasMultiCity ? tr("offlineMapCrossCityTrajectory", "跨城轨迹 ({count})", { count: entry.allLocations.length }) : tr("offlineMapSameCityMulti", "同城多址 ({count})", { count: entry.allLocations.length })}
                                    </button>
                                {/if}
                                <button
                                    type="button"
                                    class="b3-button b3-button--outline b3-button--small"
                                    onclick={() => requestPersonNavigation(entry)}
                                    title={tr("offlineMapAmapNavPersonTitle", "仅为该联系人打开高德；不包含姓名/电话")}
                                >
                                    <Navigation size={12} strokeWidth={1.6} /> {tr("offlineMapAmapNav", "高德导航")}
                                </button>
                                {#if onOpenDetail}
                                    <button
                                        type="button"
                                        class="b3-button b3-button--outline b3-button--small"
                                        onclick={() => onOpenDetail?.(entry.person)}
                                    >{tr("offlineMapPreMeetingCard", "会前卡 / 详情")}</button>
                                {/if}
                            </div>
                        </div>
                    {/each}
                </div>

                {#if actionError}
                    <div class="lvct-form__error" role="alert">{actionError}</div>
                {/if}
                {#if navHint}
                    <div class="lvct-offline-map__nav-hint" role="status">{navHint}</div>
                {/if}

                <div class="lvct-offline-map__drawer-actions">
                    <button
                        type="button"
                        class="b3-button b3-button--primary b3-button--small"
                        onclick={handleCopyVisitPlan}
                    >
                        {#if copiedList}
                            <Check size={13} strokeWidth={1.6} /> {tr("offlineMapCopiedVisitList", "已复制拜访清单")}
                        {:else}
                            <Copy size={13} strokeWidth={1.6} /> {tr("offlineMapCopyVisitList", "复制拜访清单")}
                        {/if}
                    </button>
                    {#if notebookId}
                        <button
                            type="button"
                            class="b3-button b3-button--outline b3-button--small"
                            disabled={creatingTripDoc}
                            onclick={handleCreateTripDoc}
                        >
                            <FileText size={13} strokeWidth={1.6} /> {creatingTripDoc ? tr("offlineMapGenerating", "生成中…") : tr("offlineMapGenerateTripNote", "生成行程笔记")}
                        </button>
                        <button
                            type="button"
                            class="b3-button b3-button--outline b3-button--small"
                            disabled={syncingCityDoc || perspective === "hometown"}
                            title={perspective === "hometown" ? tr("offlineMapHometownSyncTitle", "籍贯与老家视角不同步常驻城市专题") : undefined}
                            onclick={handleSyncCityTopic}
                        >
                            <Compass size={13} strokeWidth={1.6} /> {syncingCityDoc ? tr("offlineMapSyncing", "同步中…") : tr("offlineMapSyncCityTopic", "同步城市专题")}
                        </button>
                    {/if}
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        onclick={openAmapNavigation}
                        title={tr("offlineMapAmapNavBottomTitle", "同城多人请先选择具体联系人；仅为所选联系人打开高德，不包含姓名/电话")}
                    >
                        <Navigation size={13} strokeWidth={1.6} /> {tr("offlineMapAmapNavArrow", "高德导航 ↗")}
                    </button>
                </div>

                {#if (lastTripDocId || lastCityDocId) && onOpenDoc}
                    <div class="lvct-offline-map__doc-links">
                        {#if lastTripDocId}
                            <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => onOpenDoc?.(lastTripDocId)}>
                                <ExternalLink size={12} strokeWidth={1.6} /> {tr("offlineMapOpenTripDoc", "打开已生成的行程文档")}
                            </button>
                        {/if}
                        {#if lastCityDocId}
                            <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => onOpenDoc?.(lastCityDocId)}>
                                <ExternalLink size={12} strokeWidth={1.6} /> {tr("offlineMapOpenCityTopicDoc", "打开《{city}》专题文档", { city: activeCluster.city })}
                            </button>
                        {/if}
                    </div>
                {/if}
            {:else}
                <div class="lvct-offline-map__state">
                    <p>{tr("offlineMapNoLocatedCity", "当前筛选下暂无已定位的城市联系人")}</p>
                    {#if summary.unlocatedPeople.length > 0}
                        <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => (showUnlocated = true)}>
                            {tr("offlineMapViewUnlocated", "查看 {count} 位未定位联系人", { count: summary.unlocatedPeople.length })}
                        </button>
                    {/if}
                </div>
            {/if}
        </aside>
    </div>
</div>

    {#if onlineConfigOpen}
        <LvctDialog
            title={tr("offlineMapOnlineConfigTitle", "在线底图配置（Web 端 JS API）")}
            panelClass="lvct-offline-map__online-dialog"
            onClose={closeOnlineConfig}
        >
            <div class="lvct-offline-map__online-config" data-testid="offline-map-online-config">
                <p class="lvct-offline-map__online-config-status">
                    <i class="lvct-offline-map__online-dot" data-state={onlineUiState} aria-hidden="true"></i>
                    <span class="lvct-offline-map__online-config-state">{onlineStateLabel}</span>
                    {#if hasStoredOnlineKey}
                        <span class="lvct-offline-map__online-config-stored">
                            {hasStoredOnlineSecurity
                                ? tr("offlineMapOnlineConfigStoredWithSecurity", "本机已保存在线底图 Key 与安全密钥")
                                : tr("offlineMapOnlineConfigStoredWithoutSecurity", "本机已保存在线底图 Key（未保存安全密钥）")}
                        </span>
                    {/if}
                </p>
                <p class="lvct-offline-map__online-panel-note">
                    {tr("offlineMapOnlinePanelNote", "Key/安全密钥仅明文保存在本机 localStorage，不进导出/备份/云同步；请勿在共用电脑保存；保存前不会加载高德脚本或发起网络请求。")}
                </p>
                <p class="lvct-offline-map__online-note lvct-offline-map__online-config-fullnote">
                    {tr("offlineMapOnlineNote", "默认关闭；开启需联网加载高德官方 JS API 2.0 及底图。自备 Web 端 Key/安全密钥仅明文存本机 localStorage；个人配额有限，商用须获高德授权；版权/审图号以底图标注为准；失败自动回退离线。")}
                </p>
                <div class="lvct-offline-map__online-guide" data-testid="offline-map-key-guide">
                    <p class="lvct-offline-map__online-guide-diff" role="note">
                        {tr("offlineMapOnlineHowToDifference", "注意：地址搜索使用「Web 服务 Key」，在线底图使用「Web 端（JS API）Key」，两者不通用，请勿混填。")}
                    </p>
                    <p class="lvct-offline-map__online-guide-where" role="note">
                        {tr("offlineMapOnlineAddressKeyWhere", "地址搜索 Key（Web 服务 Key）在「设置 → 通用」中配置；两枚 Key 互不通用，请勿混填。")}
                    </p>
                    <details class="lvct-offline-map__online-guide-details">
                        <summary>{tr("offlineMapOnlineHowToTitle", "如何获取高德 Web 端 JS API Key")}</summary>
                        <ol class="lvct-offline-map__online-guide-steps">
                            <li>{tr("offlineMapOnlineHowToStep1", "登录高德开放平台控制台（console.amap.com），在「应用管理 → 我的应用」创建应用。")}</li>
                            <li>{tr("offlineMapOnlineHowToStep2", "在应用下添加 Key，服务平台选择「Web 端（JS API）」，不要选择「Web 服务」。")}</li>
                            <li>{tr("offlineMapOnlineHowToStep3", "2021-12-02 后申请的 Key 通常需要同时配置安全密钥；复制 Key 与安全密钥后粘贴到上方输入框。")}</li>
                        </ol>
                        <p class="lvct-offline-map__online-guide-footnote">
                            {tr("offlineMapOnlineHowToFootnote", "本插件不会自动打开外部网站；请自行在浏览器访问高德开放平台。Key 与安全密钥仅保存在本机。")}
                        </p>
                    </details>
                </div>
                <div class="lvct-offline-map__online-field">
                    <label class="lvct-offline-map__online-field-label" for="lvct-amap-online-key-input">
                        <span>{tr("offlineMapOnlineKeyFieldLabel", "在线底图 Key（Web 端 JS API，必填）")}</span>
                        {#if hasStoredOnlineKey && !replacingOnlineKey}
                            <span class="lvct-offline-map__online-field-badge is-saved">{tr("offlineMapOnlineBadgeSaved", "本机已保存")}</span>
                        {:else}
                            <span class="lvct-offline-map__online-field-badge">{tr("offlineMapOnlineBadgeUnsaved", "未保存")}</span>
                        {/if}
                    </label>
                    {#if hasStoredOnlineKey && !replacingOnlineKey}
                        <div class="lvct-offline-map__online-saved-row">
                            <code class="lvct-offline-map__online-saved-mask" aria-label={tr("offlineMapOnlineKeySavedMaskedAria", "已保存的在线底图 Key（已掩码）")}>••••••••{storedOnlineKeyTail}</code>
                            <button type="button" class="b3-button b3-button--text b3-button--small lvct-offline-map__online-inline-btn" onclick={() => { replacingOnlineKey = true; onlineKeyDraft = ""; onlineKeyError = ""; showOnlineKey = false; }}>
                                {tr("offlineMapOnlineReplaceKey", "替换 Key")}
                            </button>
                        </div>
                    {:else}
                        <div class="lvct-offline-map__online-input-row">
                            <input
                                id="lvct-amap-online-key-input"
                                class="lvct-offline-map__online-input"
                                type={showOnlineKey ? "text" : "password"}
                                autocomplete="off"
                                autocapitalize="off"
                                autocorrect="off"
                                inputmode="text"
                                spellcheck="false"
                                maxlength="128"
                                aria-invalid={onlineKeyError ? "true" : undefined}
                                aria-describedby="lvct-amap-online-key-help lvct-amap-online-key-error"
                                placeholder={hasStoredOnlineKey
                                    ? tr("offlineMapOnlineKeyReplacePlaceholder", "粘贴新的在线底图 Key（留空保持原值）")
                                    : tr("offlineMapOnlineKeyPlaceholderNew", "粘贴在线底图 Key（Web 端 JS API）")}
                                value={onlineKeyDraft}
                                oninput={(event) => { onlineKeyDraft = event.currentTarget.value; onlineKeyError = ""; }}
                            />
                            <button
                                type="button"
                                class="lvct-offline-map__online-eye-btn"
                                aria-label={showOnlineKey ? tr("offlineMapOnlineHideKey", "隐藏在线底图 Key") : tr("offlineMapOnlineShowKey", "显示在线底图 Key")}
                                aria-pressed={showOnlineKey}
                                onclick={() => (showOnlineKey = !showOnlineKey)}
                            >{showOnlineKey ? tr("offlineMapOnlineHide", "隐藏") : tr("offlineMapOnlineShow", "显示")}</button>
                        </div>
                        <p id="lvct-amap-online-key-help" class="lvct-offline-map__online-field-help">
                            {tr("offlineMapOnlineKeyHelper", "仅支持 1-128 位字母、数字、下划线或连字符；自动去掉首尾空白与零宽字符。")}
                        </p>
                        {#if hasStoredOnlineKey && replacingOnlineKey}
                            <button type="button" class="b3-button b3-button--text b3-button--small lvct-offline-map__online-inline-btn" onclick={() => { replacingOnlineKey = false; onlineKeyDraft = ""; onlineKeyError = ""; showOnlineKey = false; }}>
                                {tr("offlineMapOnlineCancelReplace", "取消替换，保留已存 Key")}
                            </button>
                        {/if}
                    {/if}
                    {#if onlineKeyError}
                        <p id="lvct-amap-online-key-error" class="lvct-offline-map__online-field-error" role="alert">{onlineKeyError}</p>
                    {/if}
                </div>
                <div class="lvct-offline-map__online-field">
                    <label class="lvct-offline-map__online-field-label" for="lvct-amap-online-security-input">
                        <span>{tr("offlineMapOnlineSecurityFieldLabel", "安全密钥（可选；2021-12-02 后申请的 Key 通常必填）")}</span>
                        {#if hasStoredOnlineSecurity}
                            <span class="lvct-offline-map__online-field-badge is-saved">{tr("offlineMapOnlineBadgeSaved", "本机已保存")}</span>
                        {:else}
                            <span class="lvct-offline-map__online-field-badge">{tr("offlineMapOnlineBadgeUnsaved", "未保存")}</span>
                        {/if}
                    </label>
                    {#if hasStoredOnlineSecurity}
                        <p class="lvct-offline-map__online-security-saved">
                            <span>{tr("offlineMapOnlineSecuritySavedStatus", "安全密钥已保存在本机（不回显）。")}</span>
                            <button type="button" class="b3-button b3-button--text b3-button--small lvct-offline-map__online-inline-btn" onclick={handleClearStoredOnlineSecurity}>
                                {tr("offlineMapOnlineClearStoredSecurity", "清除已存安全密钥")}
                            </button>
                        </p>
                    {/if}
                    <div class="lvct-offline-map__online-input-row">
                        <input
                            id="lvct-amap-online-security-input"
                            class="lvct-offline-map__online-input"
                            type={showOnlineSecurity ? "text" : "password"}
                            autocomplete="off"
                            autocapitalize="off"
                            autocorrect="off"
                            inputmode="text"
                            spellcheck="false"
                            maxlength="128"
                            aria-invalid={onlineSecurityError ? "true" : undefined}
                            aria-describedby="lvct-amap-online-security-help lvct-amap-online-security-error"
                            placeholder={hasStoredOnlineSecurity
                                ? tr("offlineMapOnlineSecurityKeepPlaceholder", "留空保持已存安全密钥；填写则替换")
                                : tr("offlineMapOnlineSecurityPlaceholder", "可选：填写安全密钥")}
                            value={onlineSecurityDraft}
                            oninput={(event) => { onlineSecurityDraft = event.currentTarget.value; onlineSecurityError = ""; }}
                        />
                        <button
                            type="button"
                            class="lvct-offline-map__online-eye-btn"
                            aria-label={showOnlineSecurity ? tr("offlineMapOnlineHideSecurity", "隐藏安全密钥") : tr("offlineMapOnlineShowSecurity", "显示安全密钥")}
                            aria-pressed={showOnlineSecurity}
                            onclick={() => (showOnlineSecurity = !showOnlineSecurity)}
                        >{showOnlineSecurity ? tr("offlineMapOnlineHide", "隐藏") : tr("offlineMapOnlineShow", "显示")}</button>
                    </div>
                    <p id="lvct-amap-online-security-help" class="lvct-offline-map__online-field-help">
                        {tr("offlineMapOnlineSecurityHelper", "更换在线底图 Key 后旧安全密钥不会沿用，请为新 Key 重新填写安全密钥。")}
                    </p>
                    {#if onlineSecurityError}
                        <p id="lvct-amap-online-security-error" class="lvct-offline-map__online-field-error" role="alert">{onlineSecurityError}</p>
                    {/if}
                </div>
                {#if onlineFormError}
                    <p class="lvct-offline-map__online-feedback lvct-offline-map__online-feedback--error" role="alert">{onlineFormError}</p>
                {/if}
                {#if onlineFormMessage}
                    <p class={`lvct-offline-map__online-feedback lvct-offline-map__online-feedback--${onlineFormMessage.tone}`} role="status">{onlineFormMessage.text}</p>
                {/if}
                <div class="lvct-offline-map__online-panel-actions">
                    <button type="button" class="b3-button b3-button--primary b3-button--small" onclick={() => handleSaveOnlineCredentials(true)}>
                        {tr("offlineMapOnlineSaveEnable", "保存并启用")}
                    </button>
                    <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => handleSaveOnlineCredentials(false)}>
                        {tr("offlineMapOnlineSaveOnly", "仅保存")}
                    </button>
                    <button type="button" class="b3-button b3-button--cancel b3-button--small" onclick={closeOnlineConfig}>
                        {tr("offlineMapCancel", "取消")}
                    </button>
                </div>
                {#if hasStoredOnlineKey}
                    {#if confirmClearOnline}
                        <div class="lvct-offline-map__online-clear-confirm" role="group" aria-label={tr("offlineMapOnlineClearKey", "清除本机 Key")}>
                            <p class="lvct-offline-map__online-field-error" role="alert">
                                {tr("offlineMapOnlineClearConfirmText", "确认清除本机保存的在线底图 Key 与安全密钥？清除后将关闭在线底图并回退离线示意底图。")}
                            </p>
                            <div class="lvct-offline-map__online-panel-actions">
                                <button type="button" class="b3-button b3-button--outline b3-button--small lvct-offline-map__online-danger-btn" onclick={handleConfirmClearOnlineCredentials}>
                                    {tr("offlineMapOnlineClearConfirmAction", "确认清除")}
                                </button>
                                <button type="button" class="b3-button b3-button--cancel b3-button--small" onclick={() => (confirmClearOnline = false)}>
                                    {tr("offlineMapCancel", "取消")}
                                </button>
                            </div>
                        </div>
                    {:else}
                        <div class="lvct-offline-map__online-clear-row">
                            <button type="button" class="b3-button b3-button--outline b3-button--small lvct-offline-map__online-danger-btn" onclick={() => (confirmClearOnline = true)}>
                                {tr("offlineMapOnlineClearKey", "清除本机 Key")}
                            </button>
                        </div>
                    {/if}
                {/if}
            </div>
        </LvctDialog>
    {/if}


{#if navDialogEntry}
    <LvctDialog title={tr("offlineMapNavDialogTitle", "导航到 {name}", { name: navDialogEntry.person.name })} beforeClose={async () => !navDialogSaving} onClose={closeNavigationDialog}>
        <div class="lvct-map-nav-dialog">
            <p class="ft__smaller ft__on-surface">
                {tr("offlineMapNavDialogIntro", "该联系人当前「{role}」只有城市/区域信息。补充详细地址后可打开高德精确点位；仅本次发送地址，不包含姓名、电话。", { role: roleLabel(navDialogRole) })}
            </p>
            <label class="lvct-form__item">
                <span>{tr("offlineMapNavDetailLabel", "详细地址（街道 / 门牌 / 地点名）")}</span>
                <input
                    class="b3-text-field fn__block"
                    type="text"
                    maxlength="200"
                    placeholder={tr("offlineMapNavDetailPlaceholder", "例如：{city}市 … 路 1 号", { city: navDialogCity || navDialogEntry.primary.city })}
                    value={navDialogAddress}
                    oninput={(event) => handleNavigationAddressInput(event.currentTarget.value)}
                    disabled={navDialogSaving}
                />
            </label>
            <AmapAddressAssist
                i18n={i18n}
                enabled={amapEnabled}
                city={navDialogCity}
                disabled={navDialogSaving}
                onPick={handleNavigationPick}
            />
            {#if navDialogError}
                <p class="lvct-form__error" role="alert">{navDialogError}</p>
            {/if}
            <div class="lvct-map-nav-dialog__actions">
                <button type="button" class="b3-button b3-button--primary b3-button--small" disabled={navDialogSaving} onclick={() => void saveNavigationAddressAndOpen()}>
                    {navDialogSaving ? tr("offlineMapSaving", "保存中…") : tr("offlineMapSaveAndNavigate", "保存并导航")}
                </button>
                <button type="button" class="b3-button b3-button--outline b3-button--small" disabled={navDialogSaving} onclick={openCityMapInstead}>
                    {tr("offlineMapNoDetailUseCityMap", "暂无详细地址，进入市区地图")}
                </button>
                <button type="button" class="b3-button b3-button--cancel b3-button--small" disabled={navDialogSaving} onclick={closeNavigationDialog}>
                    {tr("offlineMapCancel", "取消")}
                </button>
            </div>
            <p class="ft__smaller ft__on-surface">
                {tr("offlineMapNavDialogFootnote", "保存会按当前视角对应角色写回地址/坐标；取消不写任何数据、不打开外链。")}
            </p>
        </div>
    </LvctDialog>
{/if}
