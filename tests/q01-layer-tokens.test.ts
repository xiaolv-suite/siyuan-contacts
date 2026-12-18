import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
    POPOVER_Z_BASE,
    POPOVER_Z_MAX,
    resolvePopoverZIndex,
} from "../src/libs/popover.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

test("Q-01 portal 浮层动态层级位于 popover 基准 200 与确认框 1350 之间（上限 1349）", () => {
    assert.equal(POPOVER_Z_BASE, 200);
    assert.equal(POPOVER_Z_MAX, 1349);
    assert.equal(resolvePopoverZIndex(undefined), 200);
    assert.equal(resolvePopoverZIndex(NaN), 200);
    assert.equal(resolvePopoverZIndex(0), 200);
    assert.equal(resolvePopoverZIndex(100), 200);
    assert.equal(resolvePopoverZIndex(500), 550);
    assert.equal(resolvePopoverZIndex(1300), 1349, "高宿主层级不得突破确认框 1350");
    assert.equal(resolvePopoverZIndex(99999), 1349);

    const popover = read("src/libs/popover.ts");
    assert.match(popover, /panel\.style\.zIndex = String\(resolvePopoverZIndex\(hostZ\)\)/);
    assert.doesNotMatch(popover, /Math\.max\(2500/);
});

test("Q-01 人脉确认框/模态/遮罩/名片查看器统一令牌且不高于确认层 1350", () => {
    const confirm = read("src/libs/confirm-dialog.ts");
    assert.match(confirm, /top\.style\.setProperty\("z-index", "var\(--lv-z-confirm, 1350\)", "important"\)/);
    assert.doesNotMatch(confirm, /"z-index",\s*"2000"/);

    const scss = read("src/index.scss");
    assert.match(scss, /\.lvct-card-viewer-modal\s*\{[\s\S]{0,420}?z-index:\s*var\(--lv-z-modal,\s*1300\);/);
    assert.match(scss, /\.b3-dialog\.lvct-dialog-host\s*\{[\s\S]{0,160}?z-index:\s*var\(--lvct-z-dialog,\s*100\)\s*!important;/);
    assert.doesNotMatch(scss, /z-index:\s*var\(--lvct-z-dialog,\s*2200\)/);
    assert.match(scss, /\.lvct-selection-backdrop\s*\{[\s\S]{0,160}?z-index:\s*var\(--lv-z-modal,\s*1300\);/);
    assert.match(scss, /\.lvct-confirm-dialog-root\s*\{[\s\S]{0,160}?--lvct-z-confirm:\s*var\(--lv-z-confirm,\s*1350\);/);

    const selection = read("src/components/capture/SelectionToInteractionModal.svelte");
    assert.match(selection, /z-index:\s*var\(--lv-z-modal,\s*1300\)/);
    assert.doesNotMatch(selection, /z-index:\s*1000/);

    const detail = read("src/components/people/PersonDetail.svelte");
    const viewerFn = detail.slice(detail.indexOf("function viewerZIndex"), detail.indexOf("function viewerZIndex") + 420);
    assert.match(viewerFn, /Math\.min\(1349,/);
    assert.match(viewerFn, /Math\.max\(1300,/);
});
