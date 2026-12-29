import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { dialogEscapeScope, registerDialogEscapeScope } from "../src/libs/dialog-escape-scope.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

interface FakeElement {
    parentElement: FakeElement | null;
    contains(other: unknown): boolean;
}

function fakeElement(parent: FakeElement | null): FakeElement {
    const el: FakeElement = {
        parentElement: parent,
        contains(other: unknown): boolean {
            let cur = other as FakeElement | null;
            while (cur) {
                if (cur === el) return true;
                cur = cur.parentElement;
            }
            return false;
        },
    };
    return el;
}

test("嵌套 Esc 回归：工作台捕获监听遇到内层 LvctDialog 作用域时只关内层并回焦，外层工作台保留", () => {
    const workbench = fakeElement(null);
    const panel = fakeElement(workbench);
    const closeButton = fakeElement(panel);
    const trigger = { focused: false, focus() { this.focused = true; } };
    let innerClosed = 0;
    let hostClosed = 0;
    let focusReturned = false;
    const release = registerDialogEscapeScope(panel, () => {
        innerClosed += 1;
        trigger.focus();
        focusReturned = trigger.focused;
    });

    // 模拟 ui-coordinator.ts requestHostClose 的捕获阶段 keydown：先查 dialogEscapeScope(target)
    const outerCaptureKeydown = (target: FakeElement) => {
        const closeScope = dialogEscapeScope(target as unknown as HTMLElement);
        if (closeScope) {
            closeScope();
            return { prevented: true, hostClosed: false };
        }
        hostClosed += 1;
        return { prevented: false, hostClosed: true };
    };

    const first = outerCaptureKeydown(closeButton);
    assert.deepEqual(first, { prevented: true, hostClosed: false }, "外层捕获监听必须放行内层作用域，不得 destroy 工作台");
    assert.equal(innerClosed, 1, "只调用内层弹窗的 requestClose");
    assert.equal(hostClosed, 0, "底层工作台不关闭");
    assert.equal(focusReturned, true, "关闭后回焦触发按钮");

    // 内层弹窗卸载清理作用域后，Esc 才回到外层工作台关闭逻辑
    release();
    assert.equal(dialogEscapeScope(closeButton as unknown as HTMLElement), undefined);
    const afterUnmount = outerCaptureKeydown(closeButton);
    assert.deepEqual(afterUnmount, { prevented: false, hostClosed: true });
    assert.equal(innerClosed, 1);
    assert.equal(hostClosed, 1);
});

test("嵌套 Esc 回归：LvctDialog 自注册 panel 作用域并在卸载清理，自身 handleKeydown 不误把自身作用域当深层浮层", () => {
    const dialogSrc = read("src/components/LvctDialog.svelte");
    assert.match(dialogSrc, /import \{ dialogEscapeScope, registerDialogEscapeScope \} from "\.\.\/libs\/dialog-escape-scope";/);
    assert.match(dialogSrc, /const ownEscapeScope = \(\) => \{ void requestClose\(\); \};/);
    assert.match(dialogSrc, /if \(panel\) releaseEscapeScope = registerDialogEscapeScope\(panel, ownEscapeScope\);/);
    assert.match(dialogSrc, /if \(closeScope && closeScope !== ownEscapeScope\) \{/);
    assert.match(dialogSrc, /return \(\) => \{\s*releaseEscapeScope\?\.\(\);\s*releaseEscapeScope = null;\s*releaseModalClass\(\);/);
    // 关闭后仍由既有 previousActive 回焦；自身 Esc 分支（含最大化先还原）仍保留
    assert.match(dialogSrc, /previousActive\?\.focus\(\)/);
    assert.match(dialogSrc, /if \(maximized && detectDesktop\(\)\) \{\s*maximized = false;\s*return;\s*\}\s*void requestClose\(\);/);

    const coordinatorSrc = read("src/panels/ui-coordinator.ts");
    assert.match(coordinatorSrc, /workbenchDialog\.element\.addEventListener\("keydown", requestHostClose, true\)/);
    assert.match(coordinatorSrc, /const closeScope = dialogEscapeScope\(target\);\s*if \(closeScope\) \{\s*event\.stopImmediatePropagation\(\);\s*event\.preventDefault\(\);\s*closeScope\(\);\s*return;\s*\}/);
    assert.match(coordinatorSrc, /hostCloseChannel\.request\(\(\) => dialog\.destroy\(\)\)/);

    const mapSrc = read("src/components/people/OfflineContactsMap.svelte");
    assert.match(mapSrc, /\{#if onlineConfigOpen\}\s*<LvctDialog\s+title=\{tr\("offlineMapOnlineConfigTitle"[^)]*\)\}\s+panelClass="lvct-offline-map__online-dialog"\s+onClose=\{closeOnlineConfig\}/);
    assert.match(mapSrc, /class="lvct-offline-map__online-settings"[\s\S]*?onclick=\{\(\) => openOnlineConfig\(\)\}/);
});

test("必填/未配置/非法 Key 错误文案与字段标签「在线底图 Key（Web 端 JS API）」对齐（zh/en + 组件兜底）", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    for (const key of ["offlineMapKeyNotConfigured", "offlineMapKeyRequired", "offlineMapKeyInvalid"]) {
        assert.match(zh[key], /在线底图 Key（Web 端 JS API/, `zh ${key} 应与字段标签对齐`);
        assert.doesNotMatch(zh[key], /Web 端 JS API Key/, `zh ${key} 不应再使用旧的裸「Web 端 JS API Key」`);
        assert.match(en[key], /online base map Key \(Web-side JS API/i, `en ${key} 应与字段标签对齐`);
        assert.doesNotMatch(en[key], /Web-side JS API Key/i, `en ${key} 不应残留旧的 Web-side JS API Key`);
    }
    assert.match(zh.offlineMapOnlineKeyFieldLabel, /在线底图 Key（Web 端 JS API/);
    assert.match(en.offlineMapOnlineKeyFieldLabel, /Online base map Key \(Web-side JS API/i);

    const mapSrc = read("src/components/people/OfflineContactsMap.svelte");
    for (const fallback of [
        /tr\("offlineMapKeyNotConfigured", "尚未配置在线底图 Key（Web 端 JS API）：/,
        /tr\("offlineMapKeyRequired", "请填写在线底图 Key（Web 端 JS API，必填）/,
        /tr\("offlineMapKeyInvalid", "在线底图 Key（Web 端 JS API）格式非法：/,
    ]) {
        assert.match(mapSrc, fallback);
    }
    assert.doesNotMatch(mapSrc, /Web 端 JS API Key（(?:必填|；|格式非法)/);
});

test("跨 chunk 单例：主包与懒分包独立模块实例共享同一 escape-scope 注册表（globalThis Symbol.for）", async () => {
    // 同一路径带不同 query 强制 Node 加载两份独立模块实例，模拟主包与 offline-map 分包各自打包一份本模块
    const mainBundle = await import("../src/libs/dialog-escape-scope.ts");
    const offlineChunk = await import("../src/libs/dialog-escape-scope.ts?chunk=offline-map");
    assert.notEqual(
        mainBundle.registerDialogEscapeScope,
        offlineChunk.registerDialogEscapeScope,
        "测试前提：两份模块实例必须是不同函数引用（模块级状态不共享）",
    );
    const registry = (globalThis as Record<symbol, unknown>)[Symbol.for("lvct.dialog-escape-scope.v1")] as {
        scopes: WeakMap<unknown, () => void>;
        scopeElements: Set<unknown>;
    };
    assert.ok(registry && registry.scopes instanceof WeakMap && registry.scopeElements instanceof Set, "应懒初始化 globalThis Symbol 单例注册表");

    const workbench = fakeElement(null);
    const panel = fakeElement(workbench);
    const button = fakeElement(panel);
    let innerClosed = 0;
    let hostClosed = 0;

    // 分包 LvctDialog 注册 → 主包 ui-coordinator 捕获监听查询：必须命中，只关内层不关工作台
    const releaseInner = offlineChunk.registerDialogEscapeScope(panel as unknown as HTMLElement, () => {
        innerClosed += 1;
    });
    const foundFromMain = mainBundle.dialogEscapeScope(button as unknown as HTMLElement);
    if (foundFromMain) foundFromMain();
    else hostClosed += 1;
    assert.equal(innerClosed, 1, "主包应查到分包注册的 scope 并只关闭内层弹窗");
    assert.equal(hostClosed, 0, "不得回落到外层工作台关闭");

    // 反方向：主包注册 → 分包查询也共享同一注册表
    let secondClosed = 0;
    const releaseSecond = mainBundle.registerDialogEscapeScope(panel as unknown as HTMLElement, () => {
        secondClosed += 1;
    });
    const foundFromChunk = offlineChunk.dialogEscapeScope(button as unknown as HTMLElement);
    assert.ok(foundFromChunk, "分包应查到主包注册的 scope");
    if (foundFromChunk) foundFromChunk();
    assert.equal(secondClosed, 1);

    // 清理：释放后注册表与可反查集合都不残留；旧回调不误删后来注册者
    releaseInner();
    const remaining = mainBundle.dialogEscapeScope(button as unknown as HTMLElement);
    assert.ok(remaining, "覆盖注册的新回调仍应可查到");
    assert.equal(remaining, foundFromChunk, "旧注册释放后应保留较新的注册回调");
    assert.equal(registry.scopeElements.has(panel), true, "释放旧回调不得误删覆盖后的新注册");
    releaseSecond();
    assert.equal(mainBundle.dialogEscapeScope(button as unknown as HTMLElement), undefined);
    assert.equal(offlineChunk.dialogEscapeScope(panel as unknown as HTMLElement), undefined);
    assert.equal(registry.scopeElements.has(panel), false, "释放后元素从可反查集合移除，避免内存泄漏");

    // 源码不得再声明模块级 WeakMap/Set 注册表
    const scopeSrc = read("src/libs/dialog-escape-scope.ts");
    assert.match(scopeSrc, /Symbol\.for\("lvct\.dialog-escape-scope\.v1"\)/);
    assert.doesNotMatch(scopeSrc, /^const scopes = new WeakMap/m);
    assert.doesNotMatch(scopeSrc, /^const scopeElements = new Set/m);
});

test("构建产物核对：dist 主包与共享 libs 分包均使用同一 Symbol.for 共享键，功能分包通过共享桥复用无重复副本（未构建时跳过）", (t) => {
    const distDir = path.join(ROOT, "dist");
    const mainFile = path.join(distDir, "index.js");
    if (!fs.existsSync(mainFile)) {
        t.skip("dist 尚未构建");
        return;
    }
    const keyPattern = /Symbol\.for\(["'`]lvct\.dialog-escape-scope\.v1["'`]\)/;
    const ownerBundles = ["index.js", "chunks/libs.js"];
    for (const rel of ownerBundles) {
        const filePath = path.join(distDir, rel);
        assert.ok(fs.existsSync(filePath), `应存在 ${rel}`);
        const code = fs.readFileSync(filePath, "utf8");
        assert.match(code, keyPattern, `${rel} 应使用同一跨 chunk Symbol.for 共享键`);
    }

    const featureChunks = [
        "chunks/offline-map.js",
        "chunks/settings.js",
        "chunks/data-io.js",
        "chunks/hub.js",
        "chunks/relation-graph.js",
    ];
    for (const rel of featureChunks) {
        const filePath = path.join(distDir, rel);
        assert.ok(fs.existsSync(filePath), `应存在功能分包 ${rel}`);
        const code = fs.readFileSync(filePath, "utf8");
        assert.doesNotMatch(
            code,
            keyPattern,
            `${rel} 不应再重复内联 dialog-escape-scope，而应统一复用 chunks/libs.js 中的共享实现`,
        );
    }

    for (const rel of ["chunks/offline-map.js", "chunks/hub.js", "chunks/relation-graph.js"]) {
        const code = fs.readFileSync(path.join(distDir, rel), "utf8");
        assert.match(
            code,
            /__lvContactsLibs\.componentsLvctDialog/,
            `${rel} 应通过 __lvContactsLibs.componentsLvctDialog 复用共享 LvctDialog（其内部共享同一 Symbol.for 注册表）`,
        );
    }
});
