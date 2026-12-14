/**
 * OPT-07a 回归：设置页 + 5 个低频弹窗进入确定性 IIFE 懒分包；
 * 主包只留轻量宿主，加密写入准入与日记错误透传保持可读提示。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

test("低频分包：构建脚本、加载器白名单与发布资源齐全", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.match(pkg.scripts["build:app"], /build:chunk:lowfreq/);
    assert.match(pkg.scripts["build:chunk:lowfreq"], /VITE_CHUNK=contacts-lowfreq/);

    const vite = read("vite.config.ts");
    assert.match(vite, /contacts-lowfreq/);

    const loader = read("src/libs/chunk-loader.ts");
    assert.match(loader, /"relation-graph" \| "offline-map" \| "contacts-lowfreq"/);
    assert.match(loader, /CHUNKS_WITH_CSS[\s\S]*?contacts-lowfreq/);

    const plugin = JSON.parse(read("plugin.json"));
    assert.ok(plugin.publish.resources.includes("chunks/contacts-lowfreq.js"));
    assert.ok(plugin.publish.resources.includes("chunks/contacts-lowfreq.css"));

    const release = read("scripts/check-release.mjs");
    assert.match(release, /contacts-lowfreq\.js/);
    assert.match(release, /contacts-lowfreq\.css/);
});

test("低频分包：设置页与 5 个低频弹窗只在 chunk 内静态导入", () => {
    const heavy = [
        "SettingsView.svelte",
        "org/OrgManagerDialog.svelte",
        "people/PersonEditDialog.svelte",
        "people/VCardDialog.svelte",
        "OccasionDialog.svelte",
        "people/RegionExplorerDialog.svelte",
    ];
    const host = read("src/chunks/ContactsLowFreqChunkHost.svelte");
    for (const component of heavy) {
        assert.match(host, new RegExp(`from "\\.\\./components/${component.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`), `${component} 必须在低频分包宿主内`);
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

test("低频分包：dist 产物存在、为纯 IIFE 且按键合并注册", () => {
    const chunkPath = path.join(ROOT, "dist/chunks/contacts-lowfreq.js");
    assert.ok(existsSync(chunkPath), "dist/chunks/contacts-lowfreq.js 必须存在（先 pnpm build）");
    const chunkCode = readFileSync(chunkPath, "utf8");
    assert.equal([...chunkCode.matchAll(/\brequire\(\s*(["'])([^"']+)\1\s*\)/g)].length, 0, "低频分包必须 0 require");
    assert.match(chunkCode, /__lvChunks/, "分包必须按键合并注册");
    assert.match(chunkCode, /contacts-lowfreq/, "分包必须注册 contacts-lowfreq 键");
    assert.ok(existsSync(path.join(ROOT, "dist/chunks/contacts-lowfreq.css")), "低频分包样式必须随包发布");
});

test("低频分包：低频分包本体 ≥300 KiB，重组件不再回主包", () => {
    const indexJs = path.join(ROOT, "dist/index.js");
    const chunkJs = path.join(ROOT, "dist/chunks/contacts-lowfreq.js");
    assert.ok(existsSync(indexJs), "dist/index.js 必须存在（先 pnpm build）");
    assert.ok(existsSync(chunkJs), "dist/chunks/contacts-lowfreq.js 必须存在（先 pnpm build）");
    // GH3：原断言用固定历史基线 2,549,578 B（main 97e23af 实测）比较主包；随主包功能增长，
    // 2026-12-14 实测只剩 151 B 余量，任何合规改动都会击穿，不能再把历史预算套在当前树上。
    // 改为直接量拆出的低频分包本体：≥300 KiB 的代码确实不在主包里；配合上一条“主包不得静态
    // 导入重组件”，拆包收益不缩水，且不随主包功能增长而失效。
    const MIN_SAVING_BYTES = 300 * 1024;
    const chunkSize = statSync(chunkJs).size;
    assert.ok(chunkSize >= MIN_SAVING_BYTES, `低频分包应 ≥300 KiB，实际 ${chunkSize} B`);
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
    assert.match(heatmap, /document\.body\.appendChild\(node\)/);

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
