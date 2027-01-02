/**
 * OPT-07a / Wave 2 回归：低频界面按 settings / data-io / hub 三组确定性 IIFE 懒分包加载；
 * 分包外置共享 Svelte 运行时与 lv-notice-kit，主包只留轻量宿主。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

test("低频分包：构建脚本、加载器白名单与发布资源齐全", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.match(pkg.scripts["build:app"], /build:chunk:settings/);
    assert.match(pkg.scripts["build:app"], /build:chunk:dataio/);
    assert.match(pkg.scripts["build:app"], /build:chunk:hub/);
    assert.match(pkg.scripts["build:chunk:settings"], /VITE_CHUNK=settings/);
    assert.match(pkg.scripts["build:chunk:dataio"], /VITE_CHUNK=data-io/);
    assert.match(pkg.scripts["build:chunk:hub"], /VITE_CHUNK=hub/);

    const vite = read("vite.config.ts");
    assert.match(vite, /"settings", "data-io", "hub"/);

    const loader = read("src/libs/chunk-loader.ts");
    assert.match(loader, /"relation-graph" \| "offline-map" \| "settings" \| "data-io" \| "hub"/);
    assert.match(loader, /CHUNKS_WITH_CSS[\s\S]*?settings[\s\S]*?data-io[\s\S]*?hub/);

    const plugin = JSON.parse(read("plugin.json"));
    for (const name of ["settings", "data-io", "hub"]) {
        assert.ok(plugin.publish.resources.includes(`chunks/${name}.js`), `缺 chunks/${name}.js`);
        assert.ok(plugin.publish.resources.includes(`chunks/${name}.css`), `缺 chunks/${name}.css`);
    }
    assert.equal(plugin.publish.resources.includes("chunks/contacts-lowfreq.js"), false);

    const release = read("scripts/check-release.mjs");
    for (const name of ["settings", "data-io", "hub"]) {
        assert.match(release, new RegExp(`chunks/${name}\\.js`));
        assert.match(release, new RegExp(`chunks/${name}\\.css`));
    }
});

test("低频分包：设置页与 5 个高频重弹窗只在分组 chunk 内静态导入", () => {
    const heavy = [
        "SettingsView.svelte",
        "org/OrgManagerDialog.svelte",
        "people/PersonEditDialog.svelte",
        "people/VCardDialog.svelte",
        "OccasionDialog.svelte",
        "people/RegionExplorerDialog.svelte",
    ];
    const host = [
        read("src/chunks/SettingsChunkHost.svelte"),
        read("src/chunks/DataIoChunkHost.svelte"),
        read("src/chunks/HubChunkHost.svelte"),
    ].join("\n");
    for (const component of heavy) {
        assert.match(host, new RegExp(`from \\"\\.\\./components/${component.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`), `${component} 必须在分组低频分包宿主内`);
    }
    const mainFiles = [
        "src/components/Workbench.svelte",
        "src/components/people/PeopleView.svelte",
        "src/components/people/PersonDetail.svelte",
        "src/components/dashboard/DashboardView.svelte",
        "src/panels/ui-coordinator.ts",
        "src/panels/person-panel.ts",
    ];
    for (const file of mainFiles) {
        const source = read(file);
        for (const component of heavy) {
            const base = component.split("/").pop()!.replace(".svelte", "");
            assert.doesNotMatch(source, new RegExp(`import ${base} from`), `${file} 不得再静态导入 ${base}`);
        }
    }
    const workbench = read("src/components/Workbench.svelte");
    assert.match(workbench, /<LazyContactsLowFreq[\s\S]*?name="settings"/);
    assert.match(workbench, /<LazyContactsLowFreq[\s\S]*?name="org-manager"/);
});

test("低频分包：三组 dist 产物存在、为纯 IIFE 且按键合并注册", () => {
    for (const name of ["settings", "data-io", "hub"]) {
        const chunkPath = path.join(ROOT, `dist/chunks/${name}.js`);
        assert.ok(existsSync(chunkPath), `dist/chunks/${name}.js 必须存在（先 pnpm build）`);
        const chunkCode = readFileSync(chunkPath, "utf8");
        assert.equal([...chunkCode.matchAll(/\brequire\(\s*(["'])([^"']+)\1\s*\)/g)].length, 0, `${name} 分包必须 0 require`);
        assert.match(chunkCode, /__lvChunks/, "分包必须按键合并注册");
        assert.ok(chunkCode.includes(`siyuan-contacts:${name}`), `分包必须注册 siyuan-contacts:${name} 键`);
        assert.match(chunkCode, /__lvContactsSvelte/, "分包必须读取宿主 __lvContactsSvelte 桥");
        assert.equal(chunkCode.includes("invalid_bundler_config"), false, `${name} 分包不得内嵌 Svelte 客户端运行时`);
        assert.ok(existsSync(path.join(ROOT, `dist/chunks/${name}.css`)), `${name} 分包样式必须随包发布`);
    }
    assert.equal(existsSync(path.join(ROOT, "dist/chunks/contacts-lowfreq.js")), false, "旧低频单包应已退役");
});

test("低频分包：Svelte 运行时共享桥与分包体积", () => {
    const indexTs = read("src/index.ts");
    for (const key of ["__lvContactsSvelte", "__lvContactsSvelteInternalClient", "__lvContactsSvelteInitOperations", "__lvContactsSvelteReactivity", "__lvContactsNoticeKit"]) {
        assert.match(indexTs, new RegExp(key), `宿主必须暴露共享桥 ${key}`);
    }
    const generator = read("src/libs/chunk-loader.ts");
    assert.match(generator, /__lvContactsSvelteInternalClient/);
    const bundleSize = ["settings.js", "data-io.js", "hub.js"].reduce((sum, name) => sum + statSync(path.join(ROOT, "dist/chunks", name)).size, 0);
    assert.ok(bundleSize >= 300 * 1024, `分组低频分包应 ≥300 KiB，实际 ${bundleSize} B`);
    const indexJs = path.join(ROOT, "dist/index.js");
    assert.ok(existsSync(indexJs), "dist/index.js 必须存在（先 pnpm build）");
});

test("加密/日记/门户/标题与死开关的源码回归", () => {
    const client = read("src/api/client.ts");
    assert.match(client, /assertWriteAdmission\(route, body\)/);
    assert.match(client, /ENCRYPTED_WRITE_CHECK_TIMEOUT_MS/);

    const diary = read("src/services/diary.ts");
    assert.ok((diary.match(/isEncryptedNotebookError\(err\)\) throw err/g) ?? []).length >= 4, "日记错误必须透传 EncryptedNotebookError");

    const popover = read("src/libs/popover.ts");
    assert.match(popover, /wrap\.closest\?\.\("\.b3-dialog__container/);
    const heatmap = read("src/components/dashboard/ActivityHeatmap.svelte");
    assert.match(heatmap, /use:portalTooltip/);
    assert.match(heatmap, /resolvePortalRoot\(node\)/);
    assert.match(heatmap, /portalRoot\.appendChild\(node\)/);

    const blocks = read("src/api/blocks.ts");
    assert.match(blocks, /AS docTitle/);
    assert.match(blocks, /row\.docTitle/);

    const settings = read("src/components/SettingsView.svelte");
    assert.doesNotMatch(settings, /bind:checked=\{draft\.summaryEnabled\}/);
    assert.doesNotMatch(settings, /dashSummaryDefaultCollapsed/);

    const graph = read("src/components/graph/RelationGraph.svelte");
    assert.match(graph, /drawerFactsVersion/);
    assert.match(graph, /version !== drawerFactsVersion/);
});
