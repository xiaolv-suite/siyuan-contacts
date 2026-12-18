<script lang="ts">
    /**
     * 可选高德 JS API 2.0 在线底图（P1，仅 offline-map 懒加载 chunk 引用）。
     * 默认不会挂载；只有用户主动开启且已有本机凭据时，由父级挂载并在本组件内加载官方 Loader。
     * 不在本组件内写入 Key/安全密钥到 DOM；错误统一使用通用文案并通过 onError 回退离线底图。
     * 方案 A 隐私边界：本组件不接收精确点坐标/分组，精确点层仅离线显示。
     */
    import { onDestroy, onMount } from "svelte";
    import { RotateCcw, ZoomIn, ZoomOut } from "@lucide/svelte";
    import {
        AMAP_JS_GENERIC_ERROR,
        loadAmapJs,
        type AmapJsFailureInfo,
    } from "../../libs/amap-js-loader";
    import {
        amapMapStyleForTheme,
        buildAmapOnlineMarkers,
        formatAmapOnlineMarkerText,
        resolveAmapThemeMode,
        type AmapOnlineMarkerModel,
        type AmapOnlineMarkerText,
        type AmapOnlineTheme,
    } from "../../domain/amap-js";
    import { translateText } from "../../domain/translation";
    import type {
        MapAddressRole,
        MapCityCluster,
        OfflineMapRoleOverlays,
    } from "../../domain/offline-map";

    let {
        clusters = [],
        selectedCityCode = "",
        roleOverlays = null,
        enabledRoles = [],
        apiKey = "",
        securityCode = "",
        i18n,
        onSelectCity,
        onReady,
        onError,
    }: {
        clusters: readonly MapCityCluster[];
        selectedCityCode?: string;
        roleOverlays?: OfflineMapRoleOverlays | null;
        enabledRoles?: readonly MapAddressRole[];
        apiKey: string;
        securityCode?: string;
        i18n?: Readonly<Record<string, string>>;
        onSelectCity?: (cityCode: string) => void;
        onReady?: () => void;
        onError?: (message: string, info?: AmapJsFailureInfo) => void;
    } = $props();

    const tr = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    interface MarkerEntry {
        marker: any;
        element: HTMLElement;
        signature: string;
        model: AmapOnlineMarkerModel;
    }

    let loading = $state(true);
    let localError = $state("");
    let mapEl: HTMLDivElement | undefined = $state();

    let map: any = null;
    let AMapRef: any = null;
    let markerEntries = new Map<string, MarkerEntry>();
    let destroyed = false;
    let loadGeneration = 0;
    let releaseSecurity: (() => void) | null = null;
    let themeObserver: MutationObserver | null = null;
    let currentTheme: AmapOnlineTheme = "light";

    const markerModels = $derived(buildAmapOnlineMarkers({
        clusters,
        selectedCityCode,
        roleOverlays,
        enabledRoles,
    }));

    function releaseSecurityConfig(): void {
        const release = releaseSecurity;
        releaseSecurity = null;
        try {
            release?.();
        } catch {
            // 忽略清理异常（不输出凭据）
        }
    }

    function removeThemeObserver(): void {
        if (!themeObserver) return;
        try {
            themeObserver.disconnect();
        } catch {
            // 忽略
        }
        themeObserver = null;
    }

    function teardownMap(): void {
        removeThemeObserver();
        markerEntries = new Map();
        if (map) {
            try {
                if (typeof map.clearMap === "function") map.clearMap();
            } catch {
                // 忽略
            }
            try {
                if (typeof map.destroy === "function") map.destroy();
            } catch {
                // 忽略
            }
        }
        map = null;
        AMapRef = null;
    }

    function readDocumentTheme(): AmapOnlineTheme {
        if (typeof document === "undefined") return "light";
        const html = document.documentElement;
        const body = document.body;
        return resolveAmapThemeMode({
            htmlMode: html?.getAttribute("data-theme-mode"),
            bodyMode: body?.getAttribute("data-theme-mode"),
            htmlClass: html?.className,
            bodyClass: body?.className,
        });
    }

    function applyTheme(): void {
        if (!map || destroyed) return;
        const next = readDocumentTheme();
        if (next === currentTheme) return;
        currentTheme = next;
        try {
            map.setMapStyle(amapMapStyleForTheme(next));
        } catch {
            // 主题切换失败不中断地图
        }
    }

    function setupThemeObserver(): void {
        removeThemeObserver();
        if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
        themeObserver = new MutationObserver(() => applyTheme());
        try {
            if (document.documentElement) {
                themeObserver.observe(document.documentElement, {
                    attributes: true,
                    attributeFilter: ["class", "style", "data-theme-mode"],
                });
            }
            if (document.body) {
                themeObserver.observe(document.body, {
                    attributes: true,
                    attributeFilter: ["class", "style", "data-theme-mode"],
                });
            }
        } catch {
            removeThemeObserver();
        }
    }

    function markerTextFor(model: AmapOnlineMarkerModel): AmapOnlineMarkerText {
        return formatAmapOnlineMarkerText(model, (key, fallback, values) => tr(key, fallback, values));
    }

    /** 除选中态与城市 zIndex 外影响 DOM/几何的签名；相同签名复用 marker。 */
    function contentSignature(model: AmapOnlineMarkerModel): string {
        const base = `${model.kind}|${model.id}|${model.lng}|${model.lat}|${model.offsetX}|${model.offsetY}`;
        if (model.kind === "city") {
            return `${base}|${model.city}|${model.count}|${model.overdueCount}`;
        }
        if (model.kind === "role") {
            return `${base}|${model.role}|${model.city}|${model.count}|${model.zIndex}`;
        }
        return `${base}|${model.roles.join(",")}|${model.personCount}|${model.pointCount}|${model.people.map((p) => `${p.name}:${p.role}`).join(",")}|${model.zIndex}`;
    }

    function buildMarkerElement(doc: Document, model: AmapOnlineMarkerModel, text: AmapOnlineMarkerText): HTMLElement {
        if (model.kind === "city") {
            const button = doc.createElement("button");
            button.type = "button";
            button.className = `lvct-amap-marker lvct-amap-marker--city${model.selected ? " is-selected" : ""}${model.overdue ? " is-overdue" : ""}`;
            button.dataset.cityCode = model.cityCode;
            button.setAttribute("aria-label", text.ariaLabel);
            button.title = text.title;
            const countEl = doc.createElement("span");
            countEl.className = "lvct-amap-marker__count";
            countEl.textContent = String(model.count);
            const cityEl = doc.createElement("span");
            cityEl.className = "lvct-amap-marker__city";
            cityEl.textContent = model.city;
            button.appendChild(countEl);
            button.appendChild(cityEl);
            button.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                onSelectCity?.(model.cityCode);
            });
            button.addEventListener("pointerdown", (event) => event.stopPropagation());
            return button;
        }
        if (model.kind === "role") {
            const el = doc.createElement("div");
            el.className = "lvct-amap-marker lvct-amap-marker--role";
            el.dataset.role = model.role;
            el.setAttribute("role", "img");
            el.setAttribute("aria-label", text.ariaLabel);
            el.title = text.title;
            el.textContent = text.shortLabel;
            el.addEventListener("pointerdown", (event) => event.stopPropagation());
            return el;
        }
        const el = doc.createElement("div");
        el.className = "lvct-amap-marker lvct-amap-marker--precise";
        el.setAttribute("role", "img");
        el.setAttribute("aria-label", text.ariaLabel);
        el.title = text.title;
        for (const role of model.roles) {
            const dot = doc.createElement("span");
            dot.className = "lvct-amap-marker__dot";
            dot.dataset.role = role;
            dot.setAttribute("aria-hidden", "true");
            el.appendChild(dot);
        }
        const countEl = doc.createElement("span");
        countEl.className = "lvct-amap-marker__count";
        countEl.textContent = text.countLabel;
        el.appendChild(countEl);
        el.addEventListener("pointerdown", (event) => event.stopPropagation());
        return el;
    }

    function markerPixelOffset(AMap: any, offsetX: number, offsetY: number): any {
        if (AMap && typeof AMap.Pixel === "function") {
            try {
                return new AMap.Pixel(offsetX, offsetY);
            } catch {
                // 回退为普通像素对象（不阻断地图初始化）
            }
        }
        return { x: offsetX, y: offsetY };
    }

    function removeMarkers(list: any[]): void {
        if (!map || list.length === 0) return;
        if (typeof map.remove !== "function") return;
        try {
            map.remove(list);
        } catch {
            for (const marker of list) {
                try {
                    map.remove(marker);
                } catch {
                    // 单个移除失败不阻断其它 marker
                }
            }
        }
    }

    function addMarkers(list: any[]): void {
        if (!map || list.length === 0 || typeof map.add !== "function") return;
        try {
            map.add(list);
        } catch {
            for (const marker of list) {
                try {
                    map.add(marker);
                } catch {
                    // 单个 marker 失败不泄露数据
                }
            }
        }
    }

    /** 点击/选中态变化：原地更新 class / aria / title / zIndex，不重建 marker。 */
    function updateCitySelection(entry: MarkerEntry, model: AmapOnlineMarkerModel, text: AmapOnlineMarkerText): boolean {
        const selected = model.kind === "city" && model.selected;
        entry.element.classList.toggle("is-selected", selected);
        entry.element.setAttribute("aria-label", text.ariaLabel);
        entry.element.title = text.title;
        try {
            if (typeof entry.marker.setTitle === "function") entry.marker.setTitle(text.title);
        } catch {
            // 忽略
        }
        if (typeof entry.marker.setzIndex === "function") {
            try {
                entry.marker.setzIndex(model.zIndex);
            } catch {
                // 忽略
            }
            entry.model = model;
            return true;
        }
        if (typeof entry.marker.setZIndex === "function") {
            try {
                entry.marker.setZIndex(model.zIndex);
            } catch {
                // 忽略
            }
            entry.model = model;
            return true;
        }
        return false;
    }

    /**
     * 增量更新在线 marker：
     * - 按 id 复用已存在 marker；仅对新增/几何或文案变化的条目创建新 Marker；
     * - 选中态变化只改 class / aria / title / zIndex，不重建；
     * - 不再全量 clearMap，避免闪烁和 DOM 焦点丢失。
     */
    function applyMarkers(models: readonly AmapOnlineMarkerModel[]): void {
        if (!map || !AMapRef || destroyed) return;
        const MarkerCtor = AMapRef.Marker;
        if (typeof MarkerCtor !== "function") return;
        try {
            const doc = typeof document !== "undefined" ? document : mapEl?.ownerDocument;
            if (!doc) return;
            // 低 zIndex 先加入、城市主气泡最后加入：即使 mock 不实现 zIndex 也能保证主气泡位于上层可点。
            const orderedModels = [...models].sort((a, b) => a.zIndex - b.zIndex);
            const nextIds = new Set(orderedModels.map((model) => model.id));
            const removals: any[] = [];
            for (const [id, entry] of [...markerEntries.entries()]) {
                if (!nextIds.has(id)) {
                    removals.push(entry.marker);
                    markerEntries.delete(id);
                }
            }
            removeMarkers(removals);

            const additions: any[] = [];
            for (const model of orderedModels) {
                const text = markerTextFor(model);
                const signature = contentSignature(model);
                const existing = markerEntries.get(model.id);
                if (existing && existing.signature === signature) {
                    const selectionChanged = model.kind === "city"
                        && existing.model.kind === "city"
                        && existing.model.selected !== model.selected;
                    if (!selectionChanged) {
                        existing.model = model;
                        continue;
                    }
                    if (updateCitySelection(existing, model, text)) continue;
                    removeMarkers([existing.marker]);
                    markerEntries.delete(model.id);
                } else if (existing) {
                    removeMarkers([existing.marker]);
                    markerEntries.delete(model.id);
                }
                const element = buildMarkerElement(doc, model, text);
                const marker = new MarkerCtor({
                    position: [model.lng, model.lat],
                    content: element,
                    anchor: "center",
                    offset: markerPixelOffset(AMapRef, model.offsetX, model.offsetY),
                    zIndex: model.zIndex,
                    clickable: model.kind === "city",
                    title: text.title,
                    extData: { kind: model.kind, id: model.id },
                });
                markerEntries.set(model.id, { marker, element, signature, model });
                additions.push(marker);
            }
            addMarkers(additions);
        } catch {
            if (!destroyed) {
                localError = tr("amapOnlineMapGenericError", AMAP_JS_GENERIC_ERROR);
                onError?.(AMAP_JS_GENERIC_ERROR, { code: "load-failed" });
            }
        }
    }

    function readFailureInfo(error: unknown): AmapJsFailureInfo {
        if (!error || typeof error !== "object") return { code: "load-failed" };
        const raw = error as { code?: unknown; detail?: unknown };
        const code = typeof raw.code === "string" ? raw.code as AmapJsFailureInfo["code"] : "load-failed";
        const detail = typeof raw.detail === "string" && raw.detail ? raw.detail : undefined;
        return detail ? { code, detail } : { code };
    }

    function failLoad(generation: number, message: string, error?: unknown): void {
        if (destroyed || generation !== loadGeneration) return;
        loading = false;
        localError = tr("amapOnlineMapGenericError", message);
        teardownMap();
        releaseSecurityConfig();
        onError?.(message, readFailureInfo(error));
    }

    async function initOnlineMap(): Promise<void> {
        const generation = ++loadGeneration;
        loading = true;
        localError = "";
        const key = String(apiKey ?? "").trim();
        if (!key) {
            failLoad(generation, AMAP_JS_GENERIC_ERROR, { code: "environment" });
            return;
        }
        let loaded: Awaited<ReturnType<typeof loadAmapJs>>;
        try {
            loaded = await loadAmapJs({ key, securityCode: securityCode || undefined });
        } catch (err) {
            failLoad(generation, AMAP_JS_GENERIC_ERROR, err);
            return;
        }
        if (destroyed || generation !== loadGeneration) {
            try {
                loaded.releaseSecurityConfig();
            } catch {
                // 忽略
            }
            return;
        }
        releaseSecurity = loaded.releaseSecurityConfig;
        try {
            const AMap = loaded.AMap;
            if (!mapEl || !AMap || typeof AMap.Map !== "function") throw new Error("map init failed");
            const theme = readDocumentTheme();
            currentTheme = theme;
            const instance = new AMap.Map(mapEl, {
                zoom: 4,
                center: [104.2, 35.8],
                viewMode: "2D",
                mapStyle: amapMapStyleForTheme(theme),
                resizeEnable: true,
            });
            if (destroyed || generation !== loadGeneration) {
                try {
                    if (instance && typeof instance.destroy === "function") instance.destroy();
                } catch {
                    // 忽略
                }
                releaseSecurityConfig();
                return;
            }
            map = instance;
            AMapRef = AMap;
            setupThemeObserver();
            applyMarkers(markerModels);
            loading = false;
            onReady?.();
        } catch {
            failLoad(generation, AMAP_JS_GENERIC_ERROR, { code: "load-failed" });
        }
    }

    function zoomInMap(): void {
        if (!map) return;
        try {
            map.zoomIn();
        } catch {
            // 忽略
        }
    }

    function zoomOutMap(): void {
        if (!map) return;
        try {
            map.zoomOut();
        } catch {
            // 忽略
        }
    }

    function resetMapView(): void {
        if (!map) return;
        try {
            map.setZoomAndCenter(4, [104.2, 35.8]);
        } catch {
            // 忽略
        }
    }

    $effect(() => {
        const models = markerModels;
        void models;
        if (!map || !AMapRef || destroyed) return;
        applyMarkers(models);
    });

    onMount(() => {
        void initOnlineMap();
    });

    onDestroy(() => {
        destroyed = true;
        loadGeneration += 1;
        teardownMap();
        releaseSecurityConfig();
        loading = false;
    });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
    class="lvct-amap-online"
    onpointerdown={(event) => event.stopPropagation()}
    onwheel={(event) => event.stopPropagation()}
>
    <div class="lvct-amap-online__map" bind:this={mapEl}></div>
    {#if loading}
        <div class="lvct-amap-online__loading" role="status">{tr("amapOnlineMapLoading", "正在加载高德在线底图…")}</div>
    {/if}
    {#if localError}
        <div class="lvct-amap-online__error" role="alert">{localError}</div>
    {/if}
    <div class="lvct-amap-online__zoom-ctrls" data-amap-online-control="true">
        <button type="button" class="lvct-amap-online__zoom-btn" title={tr("amapOnlineMapZoomInAria", "放大地图")} aria-label={tr("amapOnlineMapZoomInAria", "放大地图")} onclick={zoomInMap} disabled={loading}>
            <ZoomIn size={15} strokeWidth={1.6} />
        </button>
        <button type="button" class="lvct-amap-online__zoom-btn" title={tr("amapOnlineMapZoomOutAria", "缩小地图")} aria-label={tr("amapOnlineMapZoomOutAria", "缩小地图")} onclick={zoomOutMap} disabled={loading}>
            <ZoomOut size={15} strokeWidth={1.6} />
        </button>
        <button type="button" class="lvct-amap-online__zoom-btn" title={tr("amapOnlineMapResetTitle", "全国视图")} aria-label={tr("amapOnlineMapResetAria", "重置为全国视图")} onclick={resetMapView} disabled={loading}>
            <RotateCcw size={14} strokeWidth={1.6} />
        </button>
    </div>
</div>
