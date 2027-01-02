/**
 * topic#182 Wave E2（联系人与关系图谱首屏还给内容）静态契约：
 * 1) PeopleView 默认折叠 A-Z 索引与标签云（桌面「筛选」按钮常显并展开抽屉）；
 * 2) 已保存视图选中芯片直接显示 × 退出，仅视图激活时不再占一行生效条件；
 * 3) RelationGraph 三导出入口收进「导出 ▾」菜单（Esc/方向键/focus-visible/portal 不裁切/44px 粗指针）；
 * 4) 390px 手机默认单行折叠路径查询与范围/分组/图例，画布落首屏；
 * 5) we2_* i18n 键双语对等且追加在末尾。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const people = read("src/components/people/PeopleView.svelte");
const graph = read("src/components/graph/RelationGraph.svelte");
const scss = read("src/index.scss");
const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;

test("E2-1 PeopleView：A-Z/标签云默认折叠，桌面「筛选」按钮可见并展开抽屉", () => {
    assert.match(people, /let narrowDrawerOpen = \$state\(false\)/);
    assert.match(people, /lvct-people__narrow-filter-btn/);
    assert.match(people, /\{#if !isMobile && narrowDrawerOpen\}[\s\S]{0,500}lvct-people__filter-drawer/);
    assert.match(people, /\{@render alphabetBarBlock\(\)\}[\s\S]{0,160}\{@render tagFiltersBlock\(\)\}/);
    assert.match(scss, /\.lvct-people__narrow-filter-btn \{[\s\S]{0,260}display: inline-flex;/);
    assert.match(scss, /\.lvct-people__filter-drawer \{[\s\S]{0,220}display: flex;[\s\S]{0,260}background: var\(--lvct-bg-surface\);/);
});

test("E2-2 PeopleView：选中视图芯片原位显示 × 退出；视图单独激活时不占生效条件行", () => {
    assert.match(people, /function exitSavedView\(\)/);
    assert.match(people, /onclick=\{\(\) => \(currentViewId === view\.id \? exitSavedView\(\) : applySavedView\(view\)\)\}/);
    assert.match(people, /\{#if currentViewId === view\.id\}<span class="lvct-people__savedview-close" aria-hidden="true">×<\/span>\{\/if\}/);
    assert.match(people, /we2_exitViewAria/);
    assert.match(people, /we2_exitViewTip/);
    assert.doesNotMatch(people, /if \(activeViewName\) chips\.push\(\{ key: "view"/);
    assert.match(people, /\{#if conditionChips\.length > 0 && \(!currentViewId \|\| recentFiltersPaused\)\}/);
    assert.match(people, /lvct-people__subbar[\s\S]{0,400}\{@render savedViewsQuickBlock\(\)\}/);
});

test("E2-3 RelationGraph：导出三合一菜单支持键盘/Esc、portal 不裁切与 44px 粗指针热区", () => {
    assert.match(graph, /import \{ attachPopover \} from "\.\.\/\.\.\/libs\/popover"/);
    assert.match(graph, /let exportMenuOpen = \$state\(false\)/);
    assert.match(graph, /class="b3-button b3-button--outline lvct-graph-export-menu__trigger"/);
    assert.match(graph, /aria-haspopup="menu"/);
    assert.match(graph, /aria-expanded=\{exportMenuOpen\}/);
    assert.match(graph, /we2_graphExportMenu/);
    assert.match(graph, /role="menu"[\s\S]{0,260}onkeydown=\{handleExportMenuKeydown\}/);
    assert.match(graph, /portalToBody: true/);
    assert.match(graph, /align: "end"/);
    assert.match(graph, /event\.key === "Escape"[\s\S]{0,160}closeExportMenu\(true\)/);
    assert.match(graph, /event\.key === "ArrowDown" \|\| event\.key === "ArrowUp"/);
    assert.match(graph, /onclick=\{\(\) => \{ closeExportMenu\(true\); exportResultMarkdown\(\); \}\}/);
    assert.match(graph, /onclick=\{\(\) => \{ closeExportMenu\(true\); exportResultSvg\(\); \}\}/);
    assert.match(graph, /onclick=\{\(\) => \{ closeExportMenu\(true\); exportResultPng\(\); \}\}/);
    assert.match(graph, /\.lvct-graph-export-menu__panel \{[\s\S]{0,220}position: fixed;/);
    assert.match(graph, /\.lvct-graph-export-menu__item \{[\s\S]{0,180}min-height: 44px;/);
    assert.match(graph, /@media \(pointer: coarse\) \{[\s\S]{0,160}\.lvct-graph-export-menu__trigger \{\s*min-height: 44px;/);
    assert.match(graph, /focus-visible/);
    assert.match(graph, /we2_exportSvg/);
    assert.match(graph, /we2_exportPng/);
});

test("E2-4 RelationGraph：390px 手机默认折叠路径查询与范围/分组/图例为单行入口", () => {
    assert.match(graph, /let pathQueryOpen = \$state\([\s\S]{0,220}matchMedia\("\(max-width: 640px\)"\)/);
    assert.match(graph, /<details class="lvct-graph-pathfold" bind:open=\{pathQueryOpen\}>/);
    assert.match(graph, /class="lvct-graph-pathfold__summary"/);
    assert.match(graph, /we2_graphPathFoldHint/);
    assert.match(graph, /<details class="lvct-graph-advanced" bind:open=\{graphFiltersOpen\}>/);
    assert.match(graph, /let graphFiltersOpen = \$state\(false\)/);
    assert.match(graph, /@media \(max-width: 640px\) \{[\s\S]{0,1200}\.lvct-graph-pathfold > summary \{[\s\S]{0,260}min-height: 44px;/);
    assert.match(graph, /\.lvct-graph-pathfold \.lvct-graph-pathbar__title \{ display: none; \}/);
    assert.match(graph, /\.lvct-graph-advanced__label \{[\s\S]{0,140}text-overflow: ellipsis;/);
});

test("E2 i18n：we2_* 键 zh/en 对等、英文无中文且追加在词表末尾", () => {
    const keys = Object.keys(zh).filter((key) => key.startsWith("we2_"));
    assert.ok(keys.length >= 10);
    assert.equal(keys.every((key) => typeof en[key] === "string" && en[key].trim().length > 0), true);
    assert.deepEqual(keys.filter((key) => /[\u3400-\u9fff]/.test(en[key])), []);
    const zhKeys = Object.keys(zh);
    const firstWe2 = zhKeys.indexOf(keys[0]);
    assert.deepEqual(zhKeys.slice(firstWe2, firstWe2 + keys.length), keys, "we2_* 键应连续追加（其后允许后续波次继续追加）");
    assert.ok(zhKeys.slice(firstWe2).every((key) => key.startsWith("we2_") || key.startsWith("c3_") || key.startsWith("demoPeople") || key.startsWith("sandbox")), "词表末尾只应出现后续波次追加键");
});
