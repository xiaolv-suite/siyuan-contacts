/**
 * 全生态性能攻坚（小驴人脉仓）：
 * 1. 彻底清零源码与 dist/index.css 中的 CSS :has() 选择器；
 * 2. RelationGraph 主题 MO 同帧生效 + 签名去重与单次色板探针（禁止按节点循环 getComputedStyle）；
 * 3. Ruling 1：SettingsView 移除重复【外观与动效】挂载与冗余 import；
 * 4. modal-host 显式宿主类名与引用计数行为回归验证。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as sass from "sass";
import { acquireModalBodyClass, attachDialogRootClass } from "../src/shared/modal-host.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

function listSourceFiles(dir: string, exts: readonly string[]): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            const rel = path.relative(SRC, full).replace(/\\/g, "/");
            if (rel === "libs/ui") continue;
            out.push(...listSourceFiles(full, exts));
        } else if (exts.some((ext) => entry.name.endsWith(ext))) {
            out.push(full);
        }
    }
    return out;
}

test("P0 · 所有人脉 .scss/.svelte 源码与编译后 CSS（含 dist/index.css）包含 0 条 :has( 选择器", () => {
    const styleAndComponentFiles = listSourceFiles(SRC, [".scss", ".svelte"]);
    assert.ok(styleAndComponentFiles.length > 0, "应扫描到 .scss / .svelte 源码文件");

    for (const file of styleAndComponentFiles) {
        const content = fs.readFileSync(file, "utf8");
        const count = (content.match(/:has\(/g) ?? []).length;
        assert.equal(count, 0, `${path.relative(ROOT, file)} 不得包含 :has( 选择器（发现 ${count} 处）`);
    }

    const compiled = sass.compile(path.join(SRC, "index.scss"), { style: "compressed" });
    const compiledHasCount = (compiled.css.match(/:has\(/g) ?? []).length;
    assert.equal(compiledHasCount, 0, `编译后的 src/index.scss CSS 必须包含 0 条 :has(（实际 ${compiledHasCount} 条）`);

    const distCssPath = path.join(ROOT, "dist", "index.css");
    if (fs.existsSync(distCssPath)) {
        const distCss = fs.readFileSync(distCssPath, "utf8");
        const distHasCount = (distCss.match(/:has\(/g) ?? []).length;
        assert.equal(distHasCount, 0, `dist/index.css 必须包含 0 条 :has(（实际 ${distHasCount} 条）`);
    }
});

test("P0 · 显式宿主类名接管原 :has() 弹窗与状态样式，且 modal-host 引用计数不早退", () => {
    const dialogTs = fs.readFileSync(path.join(SRC, "libs", "dialog.ts"), "utf8");
    assert.match(dialogTs, /lvct-dialog-host/);

    const uiCoordinatorTs = fs.readFileSync(path.join(SRC, "panels", "ui-coordinator.ts"), "utf8");
    assert.match(uiCoordinatorTs, /lvct-dialog-host/);

    const workbenchSvelte = fs.readFileSync(path.join(SRC, "components", "Workbench.svelte"), "utf8");
    assert.match(workbenchSvelte, /lvct-dialog-host--workbench/);
    assert.match(workbenchSvelte, /lvct-dialog--workbench/);
    assert.match(workbenchSvelte, /lvct-dialog-panel--org-manager/);
    assert.match(workbenchSvelte, /lvct-dialog-panel--detail/);
    assert.match(workbenchSvelte, /lvct-dialog-panel--org-profile-editor/);

    const classes = new Set<string>();
    const prevDoc = (globalThis as any).document;
    (globalThis as any).document = {
        body: {
            classList: {
                add: (c: string) => classes.add(c),
                remove: (c: string) => classes.delete(c),
            },
        },
    };
    try {
        const releaseOuter = acquireModalBodyClass();
        assert.equal(classes.has("lvct-has-modal"), true);
        const releaseInner = acquireModalBodyClass();
        releaseInner();
        assert.equal(classes.has("lvct-has-modal"), true, "内层弹窗关闭时外层仍在，不得移除 lvct-has-modal");
        releaseInner();
        assert.equal(classes.has("lvct-has-modal"), true, "重复释放不得破坏外层计数");
        releaseOuter();
        assert.equal(classes.has("lvct-has-modal"), false, "所有弹窗关闭后应移除 lvct-has-modal");

        const rootClasses = new Set<string>();
        const fakeNode = {
            closest: (sel: string) => sel === ".lvct-dialog-root"
                ? { classList: { add: (c: string) => rootClasses.add(c), remove: (c: string) => rootClasses.delete(c) } }
                : null,
        } as unknown as HTMLElement;
        const action = attachDialogRootClass(fakeNode, "lvct-dialog-root--scrollable");
        assert.equal(rootClasses.has("lvct-dialog-root--scrollable"), true);
        action.destroy();
        assert.equal(rootClasses.has("lvct-dialog-root--scrollable"), false);
    } finally {
        (globalThis as any).document = prevDoc;
    }
});

test("P2 · RelationGraph 主题 MO 同帧生效与签名去重，节点渲染不循环调用 getComputedStyle", () => {
    const graphSrc = fs.readFileSync(path.join(SRC, "components", "graph", "RelationGraph.svelte"), "utf8");
    assert.doesNotMatch(graphSrc, /setTimeout\(updateTheme/);
    assert.doesNotMatch(graphSrc, /themeTimer/);
    assert.match(graphSrc, /readThemeSignature/);
    assert.match(graphSrc, /lastThemeSignature = nextSignature;[\s\S]{0,200}?updateTheme\(\);/);
    assert.match(graphSrc, /lastPaletteKey/);
    assert.match(graphSrc, /groupColorValue\(node\.data\("group"\),\s*palette\)/);
    assert.match(graphSrc, /groupColorValue\(node\.group,\s*palette\)/);
});

test("Ruling 1 · SettingsView 已移除重复【外观与动效】挂载与冗余 import", () => {
    const settingsSrc = fs.readFileSync(path.join(SRC, "components", "SettingsView.svelte"), "utf8");
    assert.equal(settingsSrc.includes("createLvUiPrefsSection"), false);
    assert.equal(settingsSrc.includes("mountLvUiPrefsSectionAction"), false);
    assert.equal(settingsSrc.includes("lv-ui-prefs"), false);
});
