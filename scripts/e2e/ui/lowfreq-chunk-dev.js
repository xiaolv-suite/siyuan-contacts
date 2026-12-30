/**
 * UI 回归源码头：三组低频分片在产物里从 chunks/settings.js、chunks/data-io.js、chunks/hub.js 加载；
 * 回归直接跑 Vite 源码，没有 dist/chunks，这里按同一 mount 契约注册源码实现。
 * 只影响 scripts/e2e/ui，不进入插件产物。
 */
import { mount, unmount } from "svelte";
import SettingsChunkHost from "../../../src/chunks/SettingsChunkHost.svelte";
import DataIoChunkHost from "../../../src/chunks/DataIoChunkHost.svelte";
import HubChunkHost from "../../../src/chunks/HubChunkHost.svelte";
import { exportMigrationBundle, importMigrationBundle, previewMigrationImport } from "../../../src/services/migration-bundle";

function createModule(Host, services) {
    const mod = {
        mount(target, props) {
            const app = mount(Host, { target, props: { initialProps: props } });
            return {
                update(nextProps) { app.updateProps?.(nextProps); },
                requestClose() { return app.requestClose ? Promise.resolve(app.requestClose()) : Promise.resolve(true); },
                destroy() { void unmount(app); },
            };
        },
    };
    if (services) mod.services = services;
    return mod;
}

window.__lvChunks = {
    ...(window.__lvChunks ?? {}),
    "siyuan-contacts:settings": createModule(SettingsChunkHost),
    "siyuan-contacts:data-io": createModule(DataIoChunkHost, { exportMigrationBundle, importMigrationBundle, previewMigrationImport }),
    "siyuan-contacts:hub": createModule(HubChunkHost),
};
