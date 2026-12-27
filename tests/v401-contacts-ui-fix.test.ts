import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

test("v4.0.1 联系人顶栏：密度开关迁出顶栏至二级标签栏右侧，切换视图单行稳定零跳动", () => {
    const people = read("src/components/people/PeopleView.svelte");

    const toolbarStart = people.indexOf('<div class="lvct-people__toolbar lvct-people__control-surface fn__flex">');
    const mobileSubnavStart = people.indexOf("<!-- 手机端人脉子视图切换条");
    assert.ok(toolbarStart >= 0 && mobileSubnavStart > toolbarStart, "应能定位桌面工具栏片段");
    const toolbarSlice = people.slice(toolbarStart, mobileSubnavStart);

    assert.equal(
        toolbarSlice.includes('aria-label="卡片密度"'),
        false,
        "桌面顶部工具栏不得再放置「详细 | 紧凑」密度开关，避免卡片视图多出一组胶囊导致折行压盖下方标签栏",
    );
    assert.equal(
        toolbarSlice.includes("lvct-people__viewtoggle--dual"),
        false,
        "顶栏视图切换器不得再使用双组宽度修饰类 lvct-people__viewtoggle--dual",
    );
    assert.match(
        toolbarSlice,
        /aria-label="切换卡片\/表格\/地图"/,
        "顶栏保留「卡片 | 表格 | 地图」主视图切换器",
    );

    const subbarStart = people.indexOf('<div class="lvct-people__subbar">');
    const alphabetStart = people.indexOf("{#snippet alphabetBarBlock()}");
    assert.ok(subbarStart >= 0 && alphabetStart > subbarStart, "应存在二级标签容器 .lvct-people__subbar");
    const subbarSlice = people.slice(subbarStart, alphabetStart);

    assert.match(subbarSlice, /class="lvct-people__group-tabs"[^>]*role="tablist"/);
    assert.match(subbarSlice, /\{#if viewMode === "cards"\}/);
    assert.match(subbarSlice, /class="lvct-seg lvct-people__density-seg"[^>]*aria-label="卡片密度"/);
    assert.match(subbarSlice, /cardDensity = "comfortable"[\s\S]*?>\{text\("c3_peopleViewDetailed", "详细"\)\}<\/button>/);
    assert.match(subbarSlice, /cardDensity = "compact"[\s\S]*?>\{text\("c3_peopleViewCompact", "紧凑"\)\}<\/button>/);

    // 移动端抽屉与卡片组件仍完整接线 cardDensity
    const mobileSheetStart = people.indexOf('id="lvct-people-mobile-tools-sheet"');
    const mobileSheetSlice = people.slice(mobileSheetStart, mobileSheetStart + 2500);
    assert.match(mobileSheetSlice, /aria-label="卡片密度"/);
    assert.match(people, /compact=\{cardDensity === "compact"\}/);
});

test("v4.0.1 联系人样式：解除顶栏与视图切换器固定高度裁切，二级标签栏右对齐且 0 :has(", () => {
    const scss = readStyleSources();

    const toolbarRule = scss.match(
        /\.lvct-people__toolbar\.lvct-people__control-surface\s*\{[\s\S]*?box-shadow:\s*none;\s*\}/,
    );
    assert.ok(toolbarRule, "应存在 .lvct-people__toolbar.lvct-people__control-surface 规则");
    assert.match(toolbarRule[0], /flex-wrap:\s*wrap;/, "顶栏须允许自然换行，禁止 nowrap 强压内部控件折行溢出");
    assert.equal(/flex-wrap:\s*nowrap;/.test(toolbarRule[0]), false, "顶栏不得强制 flex-wrap: nowrap");

    const viewtoggleRule = scss.match(
        /\.lvct-people__toolbar\.lvct-people__control-surface\s*>\s*\.lvct-people__viewtoggle\s*\{[\s\S]*?flex-shrink:\s*0;/,
    );
    assert.ok(viewtoggleRule, "应存在 .lvct-people__viewtoggle 容器规则");
    assert.match(viewtoggleRule[0], /min-height:\s*36px;/);
    assert.match(viewtoggleRule[0], /height:\s*auto;/, "视图切换容器必须 height: auto，禁止固定 36px 导致折行时覆盖下方标签");
    assert.equal(/(?:^|[\s;{])height:\s*36px;/.test(viewtoggleRule[0]), false, "视图切换容器禁止写死 height: 36px");

    const subbarRule = scss.match(/\.lvct-people__subbar\s*\{[\s\S]*?>\s*\.lvct-people__density-seg\s*\{[\s\S]*?\}\s*\}/);
    assert.ok(subbarRule, "应存在 .lvct-people__subbar 布局规则");
    assert.match(subbarRule[0], /display:\s*flex;/);
    assert.match(subbarRule[0], /align-items:\s*center;/);
    assert.match(subbarRule[0], /justify-content:\s*space-between;/);
    assert.match(subbarRule[0], /flex-wrap:\s*wrap;/);
    assert.match(subbarRule[0], /margin-left:\s*auto;/);
    assert.match(subbarRule[0], /flex-shrink:\s*0;/);

    assert.match(
        scss,
        /\.lvct-people:not\(\.lvct-people--drawer-open\)[\s\S]*?>\s*\.lvct-people__subbar,\s*\r?\n\s*>\s*\.lvct-people__group-tabs/,
        "窄屏未展开筛选抽屉时应同步收纳 .lvct-people__subbar",
    );

    const compiled = compileStyleSources();
    assert.equal((compiled.match(/:has\(/g) ?? []).length, 0, "编译产物必须保持 0 条 :has(");
    assert.equal((compiled.match(/(?:^|[,}\s]):root\b/g) ?? []).length, 0, "编译产物不得泄露 :root");
});

test("v4.0.1 离线地图筛选栏：视角胶囊、60天+待重联、全部分组 select 与计数文字垂直对齐且高度统一", () => {
    const scss = readStyleSources();

    const pillRule = scss.match(/\.lvct-offline-map__pill\s*\{[\s\S]*?transition:/);
    assert.ok(pillRule, "应存在 .lvct-offline-map__pill 规则");
    assert.match(pillRule[0], /display:\s*inline-flex;/);
    assert.match(pillRule[0], /align-items:\s*center;/);
    assert.match(pillRule[0], /height:\s*28px;/);
    assert.match(pillRule[0], /min-height:\s*28px;/);

    const selectRule = scss.match(/\.lvct-offline-map__filters\s*>\s*\.b3-select\.lvct-offline-map__group-select\s*\{[\s\S]*?\}/);
    assert.ok(selectRule, "应以更高权重选择器覆盖 .b3-select，锁定地图分组下拉框 28px 高度");
    assert.match(selectRule[0], /height:\s*28px;/);
    assert.match(selectRule[0], /min-height:\s*28px;/);
    assert.match(selectRule[0], /max-height:\s*28px;/);
    assert.match(selectRule[0], /border-radius:\s*var\(--lv-r-pill,\s*9999px\);/);

    const statsRule = scss.match(/\.lvct-offline-map__stats-text\s*\{[\s\S]*?align-items:\s*center;/);
    assert.ok(statsRule, "应存在 .lvct-offline-map__stats-text 规则");
    assert.match(statsRule[0], /min-height:\s*28px;/);
});
