import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import * as sass from "sass";
import {
    applyResizeDelta,
    clampDialogSize,
    clearSavedDialogSize,
    computeDefaultDialogSize,
    DEFAULT_DETAIL_DIALOG_CONSTRAINTS,
    DETAIL_DIALOG_SIZE_STORAGE_KEY,
    readSavedDialogSize,
    writeSavedDialogSize,
} from "../src/domain/dialog-resize.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

test("dialog-resize: 桌面默认尺寸与视口内防越界钳制", () => {
    assert.deepEqual(
        computeDefaultDialogSize({ width: 1440, height: 900 }),
        { width: 960, height: 820 },
    );

    assert.deepEqual(
        computeDefaultDialogSize({ width: 900, height: 700 }),
        { width: 876, height: 676 },
    );

    assert.deepEqual(
        clampDialogSize({ width: 200, height: 100 }, { width: 1440, height: 900 }),
        { width: DEFAULT_DETAIL_DIALOG_CONSTRAINTS.minWidth, height: DEFAULT_DETAIL_DIALOG_CONSTRAINTS.minHeight },
    );

    assert.deepEqual(
        clampDialogSize({ width: 5000, height: 5000 }, { width: 1280, height: 800 }),
        { width: 1256, height: 776 },
    );

    assert.deepEqual(
        clampDialogSize({ width: Number.NaN, height: -50 }, { width: 1440, height: 900 }),
        { width: 960, height: 820 },
    );
});

test("dialog-resize: 边缘与右下角拖拽缩放计算与 localStorage 持久化读写", () => {
    const vp = { width: 1440, height: 900 };
    const start = { width: 960, height: 820 };

    // 右下角拖拽放大：居中容器对称扩张 2*delta 并钳制到视口内
    assert.deepEqual(
        applyResizeDelta(start, "se", 60, 20, vp),
        { width: 1080, height: 860 },
    );

    // 左边缘向左拖拽放大（deltaX < 0）
    assert.deepEqual(
        applyResizeDelta(start, "w", -50, 0, vp),
        { width: 1060, height: 820 },
    );

    // 缩小不能低于最小宽高
    assert.deepEqual(
        applyResizeDelta(start, "se", -400, -400, vp),
        { width: DEFAULT_DETAIL_DIALOG_CONSTRAINTS.minWidth, height: DEFAULT_DETAIL_DIALOG_CONSTRAINTS.minHeight },
    );

    // localStorage 持久化与损坏数据兜底
    const store = new Map<string, string>();
    const storage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    };

    assert.equal(readSavedDialogSize(storage, DETAIL_DIALOG_SIZE_STORAGE_KEY, vp), null);
    assert.equal(writeSavedDialogSize(storage, DETAIL_DIALOG_SIZE_STORAGE_KEY, { width: 1120, height: 840 }), true);
    assert.deepEqual(
        readSavedDialogSize(storage, DETAIL_DIALOG_SIZE_STORAGE_KEY, vp),
        { width: 1120, height: 840 },
    );
    // 换到较小视口时自动钳制不越界
    assert.deepEqual(
        readSavedDialogSize(storage, DETAIL_DIALOG_SIZE_STORAGE_KEY, { width: 1000, height: 700 }),
        { width: 976, height: 676 },
    );

    store.set(DETAIL_DIALOG_SIZE_STORAGE_KEY, "{broken json");
    assert.equal(readSavedDialogSize(storage, DETAIL_DIALOG_SIZE_STORAGE_KEY, vp), null);
    assert.equal(clearSavedDialogSize(storage, DETAIL_DIALOG_SIZE_STORAGE_KEY), true);
    assert.equal(store.has(DETAIL_DIALOG_SIZE_STORAGE_KEY), false);
});

test("人物详情弹窗防穿透、防 180px 空白与主按钮石墨清雾锁定回归守卫", () => {
    const dialogSvelte = read("src/components/LvctDialog.svelte");
    assert.match(dialogSvelte, /lvct-dialog-panel__body/);
    assert.match(dialogSvelte, /lvct-dialog-panel__maximize/);
    assert.match(dialogSvelte, /lvct-dialog-panel__resize-corner/);
    assert.match(dialogSvelte, /Maximize2/);
    assert.match(dialogSvelte, /Minimize2/);

    const workbenchSvelte = read("src/components/Workbench.svelte");
    assert.match(workbenchSvelte, /DETAIL_DIALOG_SIZE_STORAGE_KEY/);
    assert.match(workbenchSvelte, /resizable[\s\S]*maximizable/);

    const indexScss = read("src/index.scss");
    assert.match(indexScss, /\.lvct-dialog-panel\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?overflow:\s*hidden;/);
    assert.match(indexScss, /\.lvct-dialog-panel__body\s*\{[\s\S]*?flex:\s*1\s+1\s+0%;[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto;/);
    assert.match(indexScss, /\.lvct-bubble-box\s*>\s*\.lvct-detail__timeline-note,\s*\.lvct-backlink-card\s*>\s*\.lvct-detail__timeline-note\s*\{[\s\S]*?flex:\s*0\s+0\s+auto;[\s\S]*?flex-basis:\s*auto;/);
    assert.match(indexScss, /\.lvct-backlink-card\s*\{[\s\S]*?&::before\s*\{\s*display:\s*none;/);

    const controlsScss = read("src/style/_controls.scss");
    assert.match(controlsScss, /\.b3-button\.b3-button--primary,[\s\S]*?\.lvct-people__create\s*\{[\s\S]*?background:\s*var\(--lvct-btn-primary-bg\)\s*!important;/);

    const detailSvelte = read("src/components/people/PersonDetail.svelte");
    const detailTemplate = detailSvelte.slice(detailSvelte.indexOf("</script>"));
    assert.doesNotMatch(detailTemplate, /🤝|⚡|💡|📝|🔗|📈|🌱|🚫|🔔|🔕/);
    const relationsTab = read("src/components/people/detail/PersonRelationsTab.svelte");
    assert.doesNotMatch(relationsTab, /📡|📋/);

    // 确认编译后的 CSS 无 :has(、无 :root、无 >=15px blur
    const compiled = sass.compile(path.join(ROOT, "src", "index.scss"), { style: "compressed" }).css;
    assert.equal((compiled.match(/:has\(/g) ?? []).length, 0);
    assert.equal((compiled.match(/(?:^|[,}\s]):root\b/g) ?? []).length, 0);
    for (const m of compiled.matchAll(/blur\(\s*(\d+(?:\.\d+)?)px\s*\)/gi)) {
        assert.ok(Number(m[1]) < 15, `发现违规 blur(${m[1]}px)`);
    }
});
