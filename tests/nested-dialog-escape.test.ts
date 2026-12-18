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
