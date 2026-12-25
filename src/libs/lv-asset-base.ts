/**
 * 零 DOM / 零 UI 依赖的共享静态资源基址解析器。
 *
 * 从 lv-notice-kit 的 `resolveLvAssetBase` 抽离：只读取运行环境 location / globalThis，
 * 不引入通知中心、样式注入或任何 402 KB 级共享 UI 运行时。供主入口与分包加载器共用，
 * 保证 Node / Goja 等无 DOM 环境也能安全 import。
 */

const LV_PLUGIN_ID_RE = /xiaolv|siyuan-(checkin|home|contacts|glean|lv-cards|exam|speed-switch)/i;

interface AssetLocationLike {
    protocol?: string;
    pathname?: string;
}

interface AssetGlobalLike {
    location?: AssetLocationLike;
    window?: {
        location?: AssetLocationLike;
        siyuan?: { ws?: { app?: { plugins?: unknown } } };
        app?: { plugins?: unknown };
    };
    __LV_LAUNCHPAD_REGISTRY__?: { keys?: () => Iterator<string> };
}

function readSafeLocation(): AssetLocationLike | undefined {
    const g = globalThis as AssetGlobalLike;
    const win = g.window;
    if (win?.location) return win.location;
    if (g.location) return g.location;
    if (typeof location !== "undefined") return location;
    return undefined;
}

function getHostPlugins(): unknown[] {
    const g = globalThis as AssetGlobalLike;
    const win = g.window;
    const plugins = win?.siyuan?.ws?.app?.plugins ?? win?.app?.plugins;
    return Array.isArray(plugins) ? plugins : [];
}

export function resolveLvAssetBase(preferredPluginId?: string): string {
    try {
        const loc = readSafeLocation();
        const proto = String(loc?.protocol || "").toLowerCase();
        if (proto !== "http:" && proto !== "https:") return "./";
        const pathname = String(loc?.pathname || "");
        const stageIdx = pathname.indexOf("/stage/");
        const basePrefix = stageIdx >= 0 ? pathname.slice(0, stageIdx) : "";
        let pid = String(preferredPluginId || "").trim();
        if (!pid) {
            try {
                const registry = (globalThis as AssetGlobalLike).__LV_LAUNCHPAD_REGISTRY__;
                const first = typeof registry?.keys === "function" ? registry.keys().next() : undefined;
                pid = String(first?.value || "");
            } catch { /* ignore */ }
        }
        if (!pid) {
            const found = getHostPlugins().find(
                (p): p is { name: string } =>
                    Boolean(p && typeof p === "object" && typeof (p as { name?: unknown }).name === "string"
                        && LV_PLUGIN_ID_RE.test((p as { name: string }).name)),
            );
            if (found?.name) pid = found.name;
        }
        return pid ? `${basePrefix}/plugins/${encodeURIComponent(pid)}/` : "./";
    } catch {
        return "./";
    }
}
