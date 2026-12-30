/**
 * data-io 低频界面分包入口（独立 IIFE：共享 Svelte 运行时来自宿主全局桥，siyuan 走 window.__lvSiyuan）。
 * 严禁整表覆盖 window.__lvChunks，必须按键合并注册。
 */
import { mount, unmount } from "svelte";
import DataIoChunkHost from "./DataIoChunkHost.svelte";
import type { ContactsLowFreqChunkHostProps } from "./contacts-lowfreq-types";
import type { ContactsChunkMount } from "../libs/chunk-loader";
import type { MigrationChunkServices } from "../services/migration-chunk-types";
import { exportMigrationBundle, importMigrationBundle, previewMigrationImport } from "../services/migration-bundle";

const services: MigrationChunkServices = { exportMigrationBundle, importMigrationBundle, previewMigrationImport };

const module: ContactsChunkMount & { services: MigrationChunkServices } = {
    services,
    mount(target: HTMLElement, props: Record<string, unknown>) {
        const app = mount(DataIoChunkHost, {
            target,
            props: { initialProps: props as unknown as ContactsLowFreqChunkHostProps },
        }) as unknown as {
            updateProps?: (next: ContactsLowFreqChunkHostProps) => void;
            requestClose?: () => Promise<boolean>;
        };
        return {
            update(nextProps: Record<string, unknown>) {
                app.updateProps?.(nextProps as unknown as ContactsLowFreqChunkHostProps);
            },
            requestClose() {
                return app.requestClose ? Promise.resolve(app.requestClose()) : Promise.resolve(true);
            },
            destroy() {
                void unmount(app as any);
            },
        };
    },
};

const w = window as unknown as { __lvChunks?: Record<string, unknown> };
(w.__lvChunks ??= {})["siyuan-contacts:data-io"] = module;
