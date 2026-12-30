/**
 * 离线人脉地图 UI 分包入口（独立 IIFE：自带 Svelte 5 运行时，siyuan 走 window.__lvSiyuan）。
 * 严禁整表覆盖 window.__lvChunks，必须按键合并注册。
 */
import offlineMapStyles from "./offline-map.scss?inline";
import { mount, unmount } from "svelte";
import OfflineMapChunkHost from "./OfflineMapChunkHost.svelte";
import type { ContactsChunkMount } from "../libs/chunk-loader";

/**
 * 离线地图专属样式随分包 JS 内联注入（plugin.json publish.resources 不含 offline-map.css，
 * 避免集市安装副本缺少外链样式；注入时间先于 chunk 挂载，保持原 index.scss 规则顺序）。
 */
function ensureOfflineMapStyles(): void {
    if (typeof document === "undefined") return;
    const id = "lvct-offline-map-chunk-styles";
    if (document.getElementById(id)) return;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = offlineMapStyles;
    (document.head || document.documentElement)?.appendChild(style);
}
ensureOfflineMapStyles();

const offlineMapModule: ContactsChunkMount = {
    mount(target: HTMLElement, props: Record<string, unknown>) {
        const app = mount(OfflineMapChunkHost, {
            target,
            props: { initialProps: props as any },
        }) as unknown as { updateProps?: (next: Record<string, unknown>) => void };
        return {
            update(nextProps: Record<string, unknown>) {
                app.updateProps?.(nextProps);
            },
            destroy() {
                void unmount(app as any);
            },
        };
    },
};

const w = window as unknown as { __lvChunks?: Record<string, unknown> };
(w.__lvChunks ??= {})["siyuan-contacts:offline-map"] = offlineMapModule;
