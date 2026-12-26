/**
 * 低频 UI 分包入口（独立 IIFE：自带 Svelte 5 运行时，siyuan 走 window.__lvSiyuan）。
 * 承载设置页与低频弹窗，主包只保留按需挂载的轻量宿主，避免每次启动都解析这些组件。
 * 严禁整表覆盖 window.__lvChunks，必须按键合并注册。
 */
import "./contacts-lowfreq.scss";
import { mount, unmount } from "svelte";
import ContactsLowFreqChunkHost from "./ContactsLowFreqChunkHost.svelte";
import type { ContactsLowFreqChunkHostProps } from "./contacts-lowfreq-types";
import type { ContactsChunkMount } from "../libs/chunk-loader";
import type { MigrationChunkServices } from "../services/migration-chunk-types";
import { exportMigrationBundle, importMigrationBundle, previewMigrationImport } from "../services/migration-bundle";

const services: MigrationChunkServices = { exportMigrationBundle, importMigrationBundle, previewMigrationImport };

const lowFreqModule: ContactsChunkMount & { services: MigrationChunkServices } = {
    services,
    mount(target: HTMLElement, props: Record<string, unknown>) {
        const app = mount(ContactsLowFreqChunkHost, {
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
(w.__lvChunks ??= {})["contacts-lowfreq"] = lowFreqModule;
