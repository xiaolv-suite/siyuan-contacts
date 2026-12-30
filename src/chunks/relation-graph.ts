/**
 * 关系图谱 UI 分包入口（独立 IIFE：自带 Svelte 5 运行时与 cytoscape，siyuan 走 window.__lvSiyuan）。
 * 严禁整表覆盖 window.__lvChunks，必须按键合并注册。
 */
import { mount, unmount } from "svelte";
import RelationGraphChunkHost from "./RelationGraphChunkHost.svelte";
import type { ContactsChunkMount } from "../libs/chunk-loader";

const relationGraphModule: ContactsChunkMount = {
    mount(target: HTMLElement, props: Record<string, unknown>) {
        const app = mount(RelationGraphChunkHost, {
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
(w.__lvChunks ??= {})["siyuan-contacts:relation-graph"] = relationGraphModule;
