<script lang="ts">
    /**
     * 离线人脉地图组件（Phase 1：零外网、零 API Key、按需懒加载中国省市矢量图）
     * 支持：一人多址智能主锚点（1人=1点）、4视角切换、跨城虚线轨迹、出差拜访清单与免 Key 高德 URI 导航。
     */
    import { onDestroy, onMount, untrack } from "svelte";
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
        DEFAULT_MAP_PRIVACY_LEVEL,
        emptyOfflineMapRoleOverlays,
        findMapClusterByCity,
        formatMapRoleLocationText,
        formatPersonMultiLocationNote,
        MAP_PRIVACY_LEVELS,
        MAP_ROLE_ORDER,
        NAV_ROLE_CHANNEL_LABEL,
        nonHomeAddressChannelPattern,
        normalizeMapPerspective,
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
    let hasStoredOnlineKey = $state(false);
    let onlineRequested = $state(false);
    let onlineStatus = $state<"idle" | "loading" | "ready" | "fallback">("idle");
    let onlineError = $state("");
    let onlineAttempt = $state(0);
    let onlineSession = $state<{ key: string; securityCode: string } | null>(null);
    let onlineKeyPanelOpen = $state(false);
    let onlineKeyDraft = $state("");
    let onlineSecurityDraft = $state("");
    let onlineKeyMessage = $state("");
    let onlineKeyError = $state("");
    const onlineActive = $derived(onlineRequested && onlineSession !== null);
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
                actionError = `保存地图主位置失败：${requestErrorMessage(err)}`;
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
        hasStoredOnlineKey = Boolean(storedOnlineCredentials().key);
    }

    function openOnlineKeyPanel(message = ""): void {
        onlineKeyPanelOpen = true;
        onlineKeyDraft = "";
        onlineSecurityDraft = "";
        onlineKeyError = "";
        onlineKeyMessage = message;
    }

    function toggleOnlineSettings(): void {
        if (onlineKeyPanelOpen) {
            onlineKeyPanelOpen = false;
            onlineKeyDraft = "";
            onlineSecurityDraft = "";
            onlineKeyError = "";
            onlineKeyMessage = "";
            return;
        }
        openOnlineKeyPanel();
    }

    function startOnlineMap(): boolean {
        const credentials = storedOnlineCredentials();
        if (!credentials.key) {
            hasStoredOnlineKey = false;
            onlineRequested = false;
            onlineStatus = "idle";
            onlineSession = null;
            onlineError = "";
            openOnlineKeyPanel("尚未配置 Web 端 JS API Key：请先填写并保存；本机保存前不会加载高德脚本或发起网络请求。");
            return false;
        }
        hasStoredOnlineKey = true;
        onlineRequested = true;
        onlineStatus = "loading";
        onlineError = "";
        onlineSession = { key: credentials.key, securityCode: credentials.securityCode };
        onlineAttempt += 1;
        return true;
    }

    function disableOnlineMap(): void {
        onlineRequested = false;
        onlineStatus = "idle";
        onlineError = "";
        onlineSession = null;
    }

    function toggleOnlineMap(): void {
        if (onlineActive) {
            disableOnlineMap();
            return;
        }
        onlineKeyError = "";
        onlineKeyMessage = "";
        startOnlineMap();
    }

    function retryOnlineMap(): void {
        onlineKeyError = "";
        startOnlineMap();
    }

    function handleOnlineReady(): void {
        if (!onlineRequested) return;
        onlineStatus = "ready";
    }

    function handleOnlineError(_message: string): void {
        void _message;
        onlineRequested = false;
        onlineStatus = "fallback";
        onlineSession = null;
        onlineError = ONLINE_FAILURE_MESSAGE;
    }

    function handleSaveOnlineCredentials(): void {
        const rawKey = onlineKeyDraft.trim();
        const rawSecurity = onlineSecurityDraft.trim();
        const existing = storedOnlineCredentials();
        if (!rawKey && !existing.key) {
            onlineKeyError = "请填写 Web 端 JS API Key（必填）；尚未保存，不会加载任何在线底图或高德脚本。";
            onlineKeyMessage = "";
            return;
        }
        let nextKey = existing.key;
        if (rawKey) {
            const normalizedKey = normalizeAmapJsKey(rawKey);
            if (!normalizedKey) {
                onlineKeyError = "Web 端 JS API Key 格式非法：仅支持 1-128 位字母、数字、下划线或连字符。";
                onlineKeyMessage = "";
                return;
            }
            nextKey = normalizedKey;
        }
        let nextSecurity = existing.securityCode;
        if (rawSecurity) {
            const normalizedSecurity = normalizeAmapJsSecurityCode(rawSecurity);
            if (!normalizedSecurity) {
                onlineKeyError = "安全密钥格式非法：仅支持 1-128 位字母、数字、下划线或连字符。";
                onlineKeyMessage = "";
                return;
            }
            nextSecurity = normalizedSecurity;
        }
        const saved = writeAmapJsCredentials(nextKey, nextSecurity);
        if (!saved.ok) {
            onlineKeyMessage = "";
            if (saved.error === "unavailable") {
                onlineKeyError = "当前环境不支持本机存储（localStorage 不可用），未保存任何内容。";
            } else if (saved.error === "invalid-key") {
                onlineKeyError = "Web 端 JS API Key 格式非法：仅支持 1-128 位字母、数字、下划线或连字符。";
            } else if (saved.error === "invalid-security-code") {
                onlineKeyError = "安全密钥格式非法：仅支持 1-128 位字母、数字、下划线或连字符。";
            } else {
                onlineKeyError = "保存本机 Key 失败，请检查浏览器存储权限后重试。";
            }
            return;
        }
        onlineKeyError = "";
        onlineKeyDraft = "";
        onlineSecurityDraft = "";
        onlineKeyMessage = "";
        onlineKeyPanelOpen = false;
        hasStoredOnlineKey = true;
        startOnlineMap();
    }

    function handleClearOnlineCredentials(): void {
        if (onlineRequested) disableOnlineMap();
        clearAmapJsCredentials();
        hasStoredOnlineKey = false;
        onlineKeyDraft = "";
        onlineSecurityDraft = "";
        onlineKeyError = "";
        onlineKeyMessage = "已清除本机保存的 Web 端 JS API Key 与安全密钥（已回退离线示意底图）。";
    }

    function handleCancelOnlineSettings(): void {
        onlineKeyPanelOpen = false;
        onlineKeyDraft = "";
        onlineSecurityDraft = "";
        onlineKeyError = "";
        onlineKeyMessage = "";
    }

    function selectCityByCode(cityCode: string): void {
        const hit = allClusters.find((cluster) => cluster.cityCode === cityCode);
        if (hit) selectCluster(hit);
    }

    onMount(() => {
        refreshStoredOnlineKey();
        void fetchMapData();
    });

    onDestroy(() => {
        alive = false;
        if (copyTimer) clearTimeout(copyTimer);
    });

    const PERSPECTIVE_INFO: Record<MapPerspective, { label: string; hint: string }> = {
        smart: { label: "智能主位置", hint: "1 人 = 1 主锚点，不重复计人；智能视角职场优先公司、亲友优先住址" },
        work: { label: "工作与组织", hint: "1 人 = 1 主锚点，不重复计人；按工作单位/公司所在地定位" },
        home: { label: "家庭与常住", hint: "1 人 = 1 主锚点，不重复计人；按家庭住址/常住地定位" },
        hometown: { label: "籍贯与老家", hint: "1 人 = 1 主锚点，不重复计人；按籍贯故乡定位" },
    };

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

    const trajectoryArcs = $derived(buildPersonTrajectoryArcs(activeAnchor));

    const preciseGroups = $derived.by(() => {
        if (privacyLevel !== "precise" || !dataset || !activeCluster) return [];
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
    }

    const ROLE_ORDER: readonly MapAddressRole[] = ["work", "home", "school", "hometown"];
    function orderedLocations(entry: MapPersonAnchor) {
        return [...entry.allLocations].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
    }

    function bubbleRadius(count: number): number {
        return Math.min(24, Math.max(9, Math.round(7.5 + Math.sqrt(count) * 3.4)));
    }

    function resetViewport() {
        zoom = 1;
        panX = 0;
        panY = 0;
    }

    function adjustZoom(delta: number) {
        zoom = Math.min(3.4, Math.max(0.8, Math.round((zoom + delta) * 100) / 100));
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

    function handlePointerDown(event: PointerEvent) {
        if (onlineActive) return;
        if (event.button !== 0 && event.pointerType === "mouse") return;
        const target = event.target as HTMLElement | null;
        if (target?.closest("[data-map-bubble='true']")) return;
        dragging = true;
        dragMoved = false;
        dragStartX = event.clientX;
        dragStartY = event.clientY;
        panOriginX = panX;
        panOriginY = panY;
        try {
            (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        } catch {}
    }

    function handlePointerMove(event: PointerEvent) {
        if (onlineActive) return;
        if (!dragging) return;
        const dx = event.clientX - dragStartX;
        const dy = event.clientY - dragStartY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true;
        panX = Math.max(-360, Math.min(360, panOriginX + dx / zoom));
        panY = Math.max(-280, Math.min(280, panOriginY + dy / zoom));
    }

    function handlePointerUp(event: PointerEvent) {
        if (onlineActive) return;
        if (!dragging) return;
        dragging = false;
        try {
            (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
        } catch {}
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
            actionError = "「籍贯与老家」视角仅展示籍贯分布，不会将外地老乡写入《城市》常驻专题；请切回工作/常住或智能视角后再同步。";
            return;
        }
        const people = activeCluster.entries.filter((e) => !e.isHometownOnly).map((e) => e.person);
        if (people.length === 0) {
            actionError = "当前城市暂无常驻联系人，未写入《城市》常驻专题。";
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
                actionError = `同步城市专题「${activeCluster.city}」未完成，请稍后重试`;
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
        navHint = `同城有 ${activeCluster.entries.length} 位联系人，请先在卡片上选择要导航的人，或点卡片里的「高德导航」。`;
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
            navDialogError = "请先填写详细地址，或选择「进入市区地图」。";
            return;
        }
        if (!onLoadChannels || !onSaveChannels) {
            navDialogError = "当前入口无法写回地址，请到人物详情页补充后再导航。";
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
            if (navigationSessionAlive(token, docId)) navDialogError = `地址保存失败：${requestErrorMessage(err)}`;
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

    const PERSPECTIVES: readonly { id: MapPerspective; label: string; hint: string }[] = (
        ["smart", "work", "home", "hometown"] as const
    ).map((id) => ({ id, ...PERSPECTIVE_INFO[id] }));
</script>

<div class="lvct-offline-map" class:lvct-offline-map--mobile={isMobile}>
    <!-- 顶部 4 视角与筛选条 -->
    <div class="lvct-offline-map__bar">
        <div class="lvct-offline-map__perspectives" role="group" aria-label="地图位置视角（单选）">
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
                <span>60天+待重联</span>
            </button>
            <select
                class="b3-select lvct-offline-map__group-select"
                aria-label="按分组筛选地图"
                bind:value={groupFilter}
            >
                <option value="">全部分组</option>
                {#each derivedGroups as g (g)}
                    <option value={g}>{g}</option>
                {/each}
            </select>
            <span class="lvct-offline-map__stats-text">
                已定位 {summary.locatedCount}/{summary.totalPeople} 人 · {allClusters.length} 城
                <span class="lvct-offline-map__stats-scope">口径：1 人 = 1 主锚点，不重复计人</span>
                {#if summary.unlocatedPeople.length > 0}
                    <button
                        type="button"
                        class="b3-button b3-button--text b3-button--small"
                        onclick={() => (showUnlocated = !showUnlocated)}
                    >未定位 {summary.unlocatedPeople.length}</button>
                {/if}
            </span>
        </div>
    </div>

    <!-- 视角说明 + 显示级别（仅本机 UI 状态） -->
    <div class="lvct-offline-map__meta">
        <p class="lvct-offline-map__perspective-hint">
            <strong>{activePerspective.label}</strong>：{activePerspective.hint}
        </p>
        <div class="lvct-offline-map__privacy" role="group" aria-label="地图地址显示级别（单选）">
            <span class="lvct-offline-map__control-label">显示级别</span>
            {#each MAP_PRIVACY_LEVELS as level (level.id)}
                <button
                    type="button"
                    class="lvct-offline-map__privacy-btn"
                    class:is-active={privacyLevel === level.id}
                    aria-pressed={privacyLevel === level.id}
                    title={level.hint}
                    onclick={() => (privacyLevel = level.id)}
                >{level.label}</button>
            {/each}
        </div>
        <p class="lvct-offline-map__privacy-note">
            默认城市级；精确点仅本机选中城市显示（仅本机当前视图状态，不写入联系人数据、不持久化、不进导出/备份/云同步）。
        </p>
    </div>

    <!-- 可选高德在线底图（默认关；BYO Key 仅本机 localStorage；失败自动回退离线示意底图） -->
    <div class="lvct-offline-map__online">
        <div class="lvct-offline-map__online-row">
            <button
                type="button"
                class="lvct-offline-map__online-toggle"
                aria-pressed={onlineActive}
                onclick={toggleOnlineMap}
                title="默认关闭；开启后联网加载高德官方 JS API 2.0 与在线底图，失败自动回退离线示意底图"
            >
                <i class="lvct-offline-map__online-dot" aria-hidden="true"></i>
                <span>高德在线底图</span>
                <span class="lvct-offline-map__online-state" role="status">
                    {onlineActive ? (onlineStatus === "loading" ? "加载中…" : "已开启") : "默认关闭"}
                </span>
            </button>
            <button
                type="button"
                class="lvct-offline-map__online-settings"
                aria-expanded={onlineKeyPanelOpen}
                onclick={toggleOnlineSettings}
            >
                {hasStoredOnlineKey ? "本机 Key 已保存 · 设置" : "设置本机 Key"}
            </button>
            {#if hasStoredOnlineKey}
                <span class="lvct-offline-map__online-badge">仅本机</span>
            {/if}
        </div>
        <p class="lvct-offline-map__online-note">
            默认关闭；开启需联网加载高德官方 JS API 2.0 及底图。自备 Web 端 Key/安全密钥仅明文存本机 localStorage；个人配额有限，商用须获高德授权；版权/审图号以底图标注为准；失败自动回退离线。
        </p>
        {#if onlineKeyPanelOpen}
            <div class="lvct-offline-map__online-panel" role="group" aria-label="高德在线底图本机 Key 设置">
                <p class="lvct-offline-map__online-panel-note">
                    Key/安全密钥仅明文保存在本机 localStorage，不进导出/备份/云同步；请勿在共用电脑保存；保存前不会加载高德脚本或发起网络请求。
                </p>
                <label class="lvct-offline-map__online-field">
                    <span>Web 端 JS API Key（必填{hasStoredOnlineKey ? "；已保存，留空保持原值" : ""}）</span>
                    <input
                        class="lvct-offline-map__online-input"
                        type="password"
                        autocomplete="off"
                        spellcheck="false"
                        maxlength="128"
                        placeholder={hasStoredOnlineKey ? "已保存（不回显），留空保持原值" : "粘贴 Web 端 JS API Key"}
                        value={onlineKeyDraft}
                        oninput={(event) => (onlineKeyDraft = event.currentTarget.value)}
                    />
                </label>
                <label class="lvct-offline-map__online-field">
                    <span>安全密钥（可选；2021-12-02 后申请的 Key 通常必填{hasStoredOnlineKey ? "；已保存时留空保持原值" : ""}）</span>
                    <input
                        class="lvct-offline-map__online-input"
                        type="password"
                        autocomplete="off"
                        spellcheck="false"
                        maxlength="128"
                        placeholder={hasStoredOnlineKey ? "已保存（不回显），留空保持原值" : "可选：填写安全密钥"}
                        value={onlineSecurityDraft}
                        oninput={(event) => (onlineSecurityDraft = event.currentTarget.value)}
                    />
                </label>
                <div class="lvct-offline-map__online-panel-actions">
                    <button type="button" class="b3-button b3-button--primary b3-button--small" onclick={handleSaveOnlineCredentials}>
                        保存并启用
                    </button>
                    <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={handleClearOnlineCredentials}>
                        清除本机 Key
                    </button>
                    <button type="button" class="b3-button b3-button--cancel b3-button--small" onclick={handleCancelOnlineSettings}>
                        取消
                    </button>
                </div>
                {#if onlineKeyError}
                    <p class="lvct-offline-map__online-feedback lvct-offline-map__online-feedback--error" role="alert">{onlineKeyError}</p>
                {/if}
                {#if onlineKeyMessage}
                    <p class="lvct-offline-map__online-feedback" role="status">{onlineKeyMessage}</p>
                {/if}
            </div>
        {/if}
        {#if onlineError}
            <div class="lvct-offline-map__online-alert" role="alert">
                <span>{onlineError}</span>
                <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={retryOnlineMap}>
                    重试在线底图
                </button>
            </div>
        {/if}
    </div>

    <!-- 可叠加角色图层 + 图例（默认全关） -->
    <div class="lvct-offline-map__layers">
        <span class="lvct-offline-map__control-label">叠加图层</span>
        <div class="lvct-offline-map__layer-chips" role="group" aria-label="叠加角色图层（可多选）">
            {#each MAP_ROLE_ORDER as role (role)}
                {@const layer = roleOverlays.byRole[role]}
                <button
                    type="button"
                    class="lvct-offline-map__layer-chip"
                    class:is-active={activeRoleLayers[role]}
                    data-role={role}
                    aria-pressed={activeRoleLayers[role]}
                    title={`${ROLE_LABELS[role]}叠加图层：当前筛选下 ${layer.count} 人、${layer.cityCount} 城；默认关闭，不改变主气泡人数`}
                    onclick={() => (activeRoleLayers = { ...activeRoleLayers, [role]: !activeRoleLayers[role] })}
                >
                    <i class="lvct-map-role-swatch" data-role={role} aria-hidden="true"></i>
                    <span>{ROLE_LABELS[role]}</span>
                    <span class="lvct-offline-map__layer-count">{layer.count} 人</span>
                </button>
            {/each}
        </div>
        <p class="lvct-offline-map__layers-note">
            默认全关；开启后按当前筛选每城每角色去重人数叠加显示，不改变主气泡人数与「1 人 = 1 主锚点」统计。
        </p>
        {#if allEnabledLayersEmpty}
            <p class="lvct-offline-map__layers-empty" role="status">
                已开启的叠加图层在当前筛选下暂无可用城市位置；主气泡与统计不受影响。
            </p>
        {/if}
    </div>

    {#if hasEnabledRoleLayers}
        <div class="lvct-offline-map__legend" role="group" aria-label="叠加角色图层图例">
            <span class="lvct-offline-map__control-label">叠加图例</span>
            {#each enabledRoleLayers as layer (layer.role)}
                <span class="lvct-offline-map__legend-item">
                    <i class="lvct-map-role-swatch" data-role={layer.role} aria-hidden="true"></i>
                    {layer.label} · {layer.count} 人 / {layer.cityCount} 城
                </span>
            {/each}
        </div>
    {:else}
        <p class="lvct-offline-map__legend-empty">
            叠加图例：开启上方角色图层后按颜色显示各城去重人数；默认关闭，不改变主气泡。
        </p>
    {/if}

    <div class="lvct-offline-map__body">
        <!-- 左侧：离线中国矢量地图画布 -->
        <div class="lvct-offline-map__stage">
            {#if loading}
                <div class="lvct-offline-map__state">正在按需加载离线中国省市地图…</div>
            {:else if loadError}
                <div class="lvct-offline-map__state lvct-offline-map__state--error">
                    <p>离线地图加载失败：{loadError}</p>
                    <div class="lvct-offline-map__state-actions">
                        <button type="button" class="b3-button b3-button--outline" onclick={() => void fetchMapData()}>重新加载</button>
                        {#if onShowCityList}
                            <button type="button" class="b3-button b3-button--text" onclick={onShowCityList}>改为城市列表</button>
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
                    aria-label={onlineActive ? "高德在线底图；联系人标记本地绘制，正文按钮可操作" : "离线中国省市人脉分布矢量地图；方向键平移，+ 或 - 缩放，0 重置"}
                    aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown + - = 0"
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
                                privacyLevel={privacyLevel}
                                preciseCityCode={activeCluster?.cityCode ?? ""}
                                preciseGroups={preciseGroups}
                                apiKey={onlineSession.key}
                                securityCode={onlineSession.securityCode}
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
                                <text x="42" y="89" text-anchor="middle" fill="var(--lvct-text-3)" font-size="8.5">南海诸岛</text>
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
                                                    {ROLE_LABELS[loc.role]}·{formatMapRoleLocationText(loc, privacyLevel)}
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
                                                >{ROLE_SHORT_LABELS[role]}{marker.count}</text>
                                                <title>{ROLE_LABELS[role]}叠加图层 · {marker.city} · {marker.count} 人（不改变主气泡人数）</title>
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
                                    <g
                                        class="lvct-map-bubble"
                                        class:is-selected={isSelected}
                                        class:has-overdue={cluster.overdueCount > 0}
                                        data-map-bubble="true"
                                        role="button"
                                        tabindex="0"
                                        aria-label={`${cluster.city} ${cluster.totalCount} 位联系人`}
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
                        <button type="button" class="lvct-map-zoom-btn" title="放大" aria-label="放大地图" onclick={() => adjustZoom(0.35)}>
                            <ZoomIn size={14} strokeWidth={1.6} />
                        </button>
                        <button type="button" class="lvct-map-zoom-btn" title="缩小" aria-label="缩小地图" onclick={() => adjustZoom(-0.35)}>
                            <ZoomOut size={14} strokeWidth={1.6} />
                        </button>
                        <button type="button" class="lvct-map-zoom-btn" title="重置视图" aria-label="重置地图视图" onclick={resetViewport}>
                            <RotateCcw size={13} strokeWidth={1.6} />
                        </button>
                    </div>

                    <div class="lvct-map-hint">
                        <span>底图本地绘制，不自动上传通讯录 · 点击「高德导航」会将所选城市/坐标发送给高德 · 示意底图（不作导航/边界依据），滚轮缩放/拖拽平移</span>
                        {#if activeAnchor && trajectoryArcs.length > 0}
                            <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (selectedPersonDocId = "")}>
                                清除「{activeAnchor.person.name}」跨城轨迹 ×
                            </button>
                        {/if}
                    </div>
                    {/if}
                </div>

                {#if onlineActive}
                    <p class="lvct-offline-map__online-attribution">在线底图 © 高德地图（版权/审图号以底图标注为准）</p>
                {/if}

                {#if summary.overseasClusters.length > 0}
                    <div class="lvct-offline-map__overseas">
                        <span class="lvct-offline-map__overseas-label">海外城市：</span>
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
                    <p class="lvct-offline-map__empty-note">当前筛选下没有联系人。可关闭「60天+待重联」、切换分组，或改用城市列表查看全部城市。</p>
                {:else if summary.locatedCount === 0}
                    <p class="lvct-offline-map__empty-note">当前筛选下的 {summary.totalPeople} 位联系人都还没有可用城市，已在右侧「未定位」列出，可点开补充地址或组织。</p>
                {/if}
            {/if}
        </div>

        <!-- 右侧/下方：选中城市人脉与差旅闭环抽屉 -->
        <aside class="lvct-offline-map__drawer" aria-label="城市人脉详情">
            {#if showUnlocated}
                <div class="lvct-offline-map__drawer-head">
                    <div>
                        <h4>未定位联系人 ({summary.unlocatedPeople.length})</h4>
                        <p class="ft__smaller ft__on-surface">在当前视角下暂未解析到有效城市；点开可补充地址或组织。</p>
                    </div>
                    <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (showUnlocated = false)}>返回地图选中</button>
                </div>
                <div class="lvct-offline-map__people">
                    {#each summary.unlocatedPeople as p (p.docId)}
                        <div class="lvct-offline-map__person-card">
                            <div class="lvct-offline-map__person-top">
                                <strong>{p.name}</strong>
                                {#if p.group}<span class="lvct-chip lvct-chip--group font-size-10">{p.group}</span>{/if}
                            </div>
                            {#if onOpenDetail}
                                <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => onOpenDetail?.(p)}>补充资料</button>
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
                            <span class="lvct-offline-map__count-badge">{activeCluster.totalCount} 人</span>
                        </h4>
                        <p class="ft__smaller ft__on-surface">
                            {activeCluster.province}
                            {#if activeCluster.hometownOnlyCount > 0} · 含 {activeCluster.hometownOnlyCount} 位仅籍贯{/if}
                            {#if activeCluster.overdueCount > 0} · <span class="lvct-text-warn">{activeCluster.overdueCount} 位 60天+未联</span>{/if}
                        </p>
                    </div>
                    {#if onFilterCity}
                        <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => onFilterCity?.(activeCluster.city, perspective)}>
                            {perspective === "hometown" ? "仅看同乡 ›" : "仅看此城 ›"}
                        </button>
                    {/if}
                </div>

                {#if nearbyClusterCities.length > 0}
                    <div class="lvct-offline-map__nearby">
                        <span class="ft__smaller ft__on-surface">同省周边：</span>
                        {#each nearbyClusterCities as nb (nb.cityCode)}
                            <button type="button" class="lvct-offline-map__nearby-chip" onclick={() => selectCluster(nb)}>
                                {nb.city} ({nb.totalCount})
                            </button>
                        {/each}
                    </div>
                {/if}

                <!-- 同城精确点层：仅精确模式 + 当前选中城市 + 已手动选点者渲染；城市级/区县级完全不渲染此面板 DOM -->
                {#if privacyLevel === "precise"}
                    <section class="lvct-offline-map__precise-panel" aria-label="同城精确点（仅本机）">
                        <div class="lvct-offline-map__precise-head">
                            <strong>同城精确点 · 仅本机</strong>
                            <span class="lvct-offline-map__precise-badge">仅本机</span>
                        </div>
                        <p class="lvct-offline-map__precise-note">
                            仅显示 {activeCluster.city} 内已手动选点的居住/工作坐标；不自动解析，不回显门牌或坐标数字。
                        </p>
                        {#if preciseGroups.length === 0}
                            <p class="lvct-offline-map__precise-empty">
                                该城暂无手动选点坐标，可从联系人详情补充/导航选点；不会自动解析。
                            </p>
                        {:else}
                            <div class="lvct-offline-map__precise-legend" role="group" aria-label="同城精确点图例">
                                <span class="lvct-offline-map__precise-legend-item">
                                    <i class="lvct-map-point-dot" data-role="home" aria-hidden="true"></i>
                                    居住（家）{preciseHomePoints} 点
                                </span>
                                <span class="lvct-offline-map__precise-legend-item">
                                    <i class="lvct-map-point-dot" data-role="work" aria-hidden="true"></i>
                                    工作（公司）{preciseWorkPoints} 点
                                </span>
                                <span class="lvct-offline-map__precise-legend-item">
                                    同址合并 {preciseGroups.length} 处 · {preciseTotalPoints} 点
                                </span>
                            </div>
                            <svg
                                class="lvct-offline-map__precise-svg"
                                viewBox="0 0 240 160"
                                role="img"
                                aria-label={`${activeCluster.city}同城精确点示意，仅本机显示`}
                            >
                                <rect x="0" y="0" width="240" height="160" rx="8" class="lvct-offline-map__precise-bg" />
                                <line x1="120" y1="12" x2="120" y2="148" class="lvct-offline-map__precise-grid" />
                                <line x1="12" y1="80" x2="228" y2="80" class="lvct-offline-map__precise-grid" />
                                <text x="230" y="152" text-anchor="end" class="lvct-offline-map__precise-axis">相对城市中心示意 · 无街道底图</text>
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
                                        <text x="0" y="-10" text-anchor="middle" class="lvct-offline-map__precise-point-count">{group.personCount}人</text>
                                        <title>{group.people.map((point) => `${point.name}（${ROLE_LABELS[point.role]}）`).join("、")} · {group.personCount} 人 / {group.count} 点</title>
                                    </g>
                                {/each}
                            </svg>
                            <ul class="lvct-offline-map__precise-list">
                                {#each preciseGroups as group, idx (group.key)}
                                    <li class="lvct-offline-map__precise-item">
                                        <div class="lvct-offline-map__precise-item-head">
                                            <span class="lvct-offline-map__precise-item-title">同址 #{idx + 1}</span>
                                            <span class="lvct-offline-map__precise-item-count">{group.personCount} 人 · {group.count} 点</span>
                                        </div>
                                        <div class="lvct-offline-map__precise-item-roles">
                                            {#each group.roles as role (role)}
                                                <span class="lvct-offline-map__precise-role">
                                                    <i class="lvct-map-point-dot" data-role={role} aria-hidden="true"></i>
                                                    {ROLE_LABELS[role]}
                                                </span>
                                            {/each}
                                        </div>
                                        <div class="lvct-offline-map__precise-people">
                                            {group.people.map((point) => `${point.name}（${ROLE_LABELS[point.role]}）`).join("、")}
                                        </div>
                                    </li>
                                {/each}
                            </ul>
                        {/if}
                    </section>
                {/if}

                <div class="lvct-offline-map__people">
                    {#each activeCluster.entries as entry (entry.person.docId)}
                        {@const work = profileText(entry.person.profile, "work")}
                        {@const isTrajectoryActive = selectedPersonDocId === entry.person.docId}
                        {@const hasMultiCity = buildPersonTrajectory(entry).length > 0}
                        {@const locationViews = buildMapPersonLocationViews(entry, privacyLevel)}
                        {@const multiLocationNote = formatPersonMultiLocationNote(entry)}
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
                                    title={`查看 ${entry.person.name} 详情`}
                                >
                                    <User size={13} strokeWidth={1.6} />
                                    <span>{entry.person.name}</span>
                                </button>
                                <div class="lvct-offline-map__person-badges">
                                    <span class="lvct-chip font-size-10">
                                        {entry.isHometownOnly ? "仅籍贯" : ROLE_LABELS[entry.primary.role]}
                                    </span>
                                    {#if entry.isOverdue}
                                        <span class="lvct-chip lvct-bucket--stale font-size-10">{entry.overdueDays}天未联</span>
                                    {/if}
                                </div>
                            </div>
                            <div class="lvct-offline-map__person-sub">
                                {[entry.person.group, work && work !== "未填写" ? work : ""].filter(Boolean).join(" · ") || "已定位"}
                            </div>
                            {#if onSaveLocations && entry.allLocations.length > 1}
                                {@const effectiveLocations = effectiveLocationsFor(entry)}
                                {@const starredRole = effectiveLocations?.mapPrimaryRole}
                                <div class="lvct-offline-map__primary-row">
                                    <span class="lvct-offline-map__primary-label" title="智能视角下优先按此角色定位；再次点击已选项恢复智能选点">地图主位置</span>
                                    {#each orderedLocations(entry) as loc (loc.role)}
                                        <button
                                            type="button"
                                            class="lvct-offline-map__role-chip"
                                            class:is-active={starredRole === loc.role}
                                            aria-pressed={starredRole === loc.role}
                                            disabled={savingPrimaryDocId === entry.person.docId}
                                            title={`${ROLE_LABELS[loc.role]} · ${loc.city}${starredRole === loc.role ? "（再次点击恢复智能选点）" : "（点击设为地图主位置）"}`}
                                            onclick={() => void handleTogglePrimaryRole(entry, loc.role)}
                                        >
                                            {ROLE_LABELS[loc.role]}
                                        </button>
                                    {/each}
                                </div>
                            {/if}
                            {#if isTrajectoryActive && hasMultiLocation}
                                <div class="lvct-offline-map__person-locations" aria-label={`${entry.person.name} 的全部角色地址`}>
                                    {#if multiLocationNote}
                                        <p class="lvct-offline-map__person-locations-note">{multiLocationNote}</p>
                                    {/if}
                                    <ul class="lvct-offline-map__location-list">
                                        {#each locationViews as view (view.role)}
                                            <li class="lvct-offline-map__location-item" class:is-primary={view.isPrimary}>
                                                {#if view.isPrimary}
                                                    <span class="lvct-offline-map__location-star" title="当前主锚点" aria-label="当前主锚点">★</span>
                                                {/if}
                                                <span class="lvct-offline-map__location-role">{view.roleLabel}</span>
                                                <span class="lvct-offline-map__location-text">{view.text}</span>
                                                {#if view.isPrimary}
                                                    <span class="lvct-offline-map__location-primary-tag">主锚点</span>
                                                {/if}
                                            </li>
                                        {/each}
                                    </ul>
                                </div>
                            {/if}
                            {#if redlinesByDocId[entry.person.docId]}
                                <div class="lvct-offline-map__person-redline" title={redlinesByDocId[entry.person.docId]} style="font-size: 11px; color: var(--lvct-warn, #d97706); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                                    {redlinesByDocId[entry.person.docId]}
                                </div>
                            {/if}
                            <div class="lvct-offline-map__person-actions">
                                <button
                                    type="button"
                                    class="b3-button b3-button--text b3-button--small lvct-offline-map__select-link"
                                    aria-pressed={isTrajectoryActive}
                                    title="选中后在图上绘制角色连线并高亮名片，同时作为高德导航的默认联系人"
                                    onclick={() => selectNavigationPerson(entry)}
                                >
                                    {isTrajectoryActive ? "取消选中（已连线）" : hasMultiLocation ? "多址连线" : "选中连线"}
                                </button>
                                {#if hasMultiLocation}
                                    <button
                                        type="button"
                                        class="b3-button b3-button--text b3-button--small lvct-offline-map__multi-link"
                                        aria-pressed={isTrajectoryActive}
                                        title={hasMultiCity ? "绘制跨城角色连线，不改变主气泡人数" : "同城多址不画跨城连线，在名片内列清全部角色地址"}
                                        onclick={() => (selectedPersonDocId = isTrajectoryActive ? "" : entry.person.docId)}
                                    >
                                        {isTrajectoryActive ? "收起连线" : hasMultiCity ? `跨城轨迹 (${entry.allLocations.length})` : `同城多址 (${entry.allLocations.length})`}
                                    </button>
                                {/if}
                                <button
                                    type="button"
                                    class="b3-button b3-button--outline b3-button--small"
                                    onclick={() => requestPersonNavigation(entry)}
                                    title="仅为该联系人打开高德；不包含姓名/电话"
                                >
                                    <Navigation size={12} strokeWidth={1.6} /> 高德导航
                                </button>
                                {#if onOpenDetail}
                                    <button
                                        type="button"
                                        class="b3-button b3-button--outline b3-button--small"
                                        onclick={() => onOpenDetail?.(entry.person)}
                                    >会前卡 / 详情</button>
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
                            <Check size={13} strokeWidth={1.6} /> 已复制拜访清单
                        {:else}
                            <Copy size={13} strokeWidth={1.6} /> 复制拜访清单
                        {/if}
                    </button>
                    {#if notebookId}
                        <button
                            type="button"
                            class="b3-button b3-button--outline b3-button--small"
                            disabled={creatingTripDoc}
                            onclick={handleCreateTripDoc}
                        >
                            <FileText size={13} strokeWidth={1.6} /> {creatingTripDoc ? "生成中…" : "生成行程笔记"}
                        </button>
                        <button
                            type="button"
                            class="b3-button b3-button--outline b3-button--small"
                            disabled={syncingCityDoc || perspective === "hometown"}
                            title={perspective === "hometown" ? "籍贯与老家视角不同步常驻城市专题" : undefined}
                            onclick={handleSyncCityTopic}
                        >
                            <Compass size={13} strokeWidth={1.6} /> {syncingCityDoc ? "同步中…" : "同步城市专题"}
                        </button>
                    {/if}
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        onclick={openAmapNavigation}
                        title="同城多人请先选择具体联系人；仅为所选联系人打开高德，不包含姓名/电话"
                    >
                        <Navigation size={13} strokeWidth={1.6} /> 高德导航 ↗
                    </button>
                </div>

                {#if (lastTripDocId || lastCityDocId) && onOpenDoc}
                    <div class="lvct-offline-map__doc-links">
                        {#if lastTripDocId}
                            <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => onOpenDoc?.(lastTripDocId)}>
                                <ExternalLink size={12} strokeWidth={1.6} /> 打开已生成的行程文档
                            </button>
                        {/if}
                        {#if lastCityDocId}
                            <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => onOpenDoc?.(lastCityDocId)}>
                                <ExternalLink size={12} strokeWidth={1.6} /> 打开《{activeCluster.city}》专题文档
                            </button>
                        {/if}
                    </div>
                {/if}
            {:else}
                <div class="lvct-offline-map__state">
                    <p>当前筛选下暂无已定位的城市联系人</p>
                    {#if summary.unlocatedPeople.length > 0}
                        <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => (showUnlocated = true)}>
                            查看 {summary.unlocatedPeople.length} 位未定位联系人
                        </button>
                    {/if}
                </div>
            {/if}
        </aside>
    </div>
</div>

{#if navDialogEntry}
    <LvctDialog title={`导航到 ${navDialogEntry.person.name}`} beforeClose={async () => !navDialogSaving} onClose={closeNavigationDialog}>
        <div class="lvct-map-nav-dialog">
            <p class="ft__smaller ft__on-surface">
                该联系人当前「{ROLE_LABELS[navDialogRole]}」只有城市/区域信息。补充详细地址后可打开高德精确点位；仅本次发送地址，不包含姓名、电话。
            </p>
            <label class="lvct-form__item">
                <span>详细地址（街道 / 门牌 / 地点名）</span>
                <input
                    class="b3-text-field fn__block"
                    type="text"
                    maxlength="200"
                    placeholder={`例如：${navDialogCity || navDialogEntry.primary.city}市 … 路 1 号`}
                    value={navDialogAddress}
                    oninput={(event) => handleNavigationAddressInput(event.currentTarget.value)}
                    disabled={navDialogSaving}
                />
            </label>
            <AmapAddressAssist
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
                    {navDialogSaving ? "保存中…" : "保存并导航"}
                </button>
                <button type="button" class="b3-button b3-button--outline b3-button--small" disabled={navDialogSaving} onclick={openCityMapInstead}>
                    暂无详细地址，进入市区地图
                </button>
                <button type="button" class="b3-button b3-button--cancel b3-button--small" disabled={navDialogSaving} onclick={closeNavigationDialog}>
                    取消
                </button>
            </div>
            <p class="ft__smaller ft__on-surface">
                保存会按当前视角对应角色写回地址/坐标；取消不写任何数据、不打开外链。
            </p>
        </div>
    </LvctDialog>
{/if}
