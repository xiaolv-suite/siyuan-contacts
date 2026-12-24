import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const scss = read("src/index.scss");
const people = read("src/components/people/PeopleView.svelte");
const region = read("src/components/people/RegionExplorerDialog.svelte");
const heatmap = read("src/components/dashboard/ActivityHeatmap.svelte");
const workbench = read("src/components/Workbench.svelte");

test("12.40 人脉紧凑卡片：压过通用卡片最小高度/内边距，名称与单位截断不重叠", () => {
    assert.match(scss, /\.lvct-person-card\.lvct-person-card--compact\s*\{[\s\S]*?min-height:\s*48px;[\s\S]*?padding:\s*6px 10px;/);
    assert.match(scss, /\.lvct-people__cards\.lvct-people__cards--compact\s*\{[\s\S]*?gap:\s*8px;/);
    assert.match(scss, /\.lvct-person-card__compact-name-wrap\s*\{[\s\S]*?display:\s*flex;[\s\S]*?gap:\s*5px;[\s\S]*?strong\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*62%;[\s\S]*?text-overflow:\s*ellipsis;/);
    assert.match(scss, /\.lvct-person-card__compact-org\s*\{[\s\S]*?flex:\s*0 1 auto;[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*38%;[\s\S]*?text-overflow:\s*ellipsis;/);
    assert.match(scss, /\.lvct-person-card__compact-phone\s*\{[\s\S]*?flex:\s*0 0 auto;[\s\S]*?max-width:\s*45%;[\s\S]*?text-overflow:\s*ellipsis;/);
    assert.match(people, /class:lvct-people__cards--compact=\{cardDensity === "compact"\}/);
});

test("12.40 人脉密度切换：选中态强化为 accent 色调，不再与未选中态近似", () => {
    assert.match(scss, /\.lvct-people__density-seg\s*\{[\s\S]*?height:\s*32px;[\s\S]*?&--active\s*\{[\s\S]*?background:\s*var\(--lvct-accent-soft\);[\s\S]*?color:\s*var\(--lvct-accent-text\);/);
    assert.match(people, /lvct-people__density-seg[\s\S]*?aria-pressed=\{cardDensity === "compact"\}/);
});

test("12.40 人脉城市助手：搜索图标与 placeholder 留出独立左内边距，dashed+primary 选中态保持可读", () => {
    assert.match(region, /:global\(\.b3-form__icon-icon\)\s*\{[\s\S]*?left:\s*12px;[\s\S]*?transform:\s*translateY\(-50%\);/);
    assert.match(region, /input\s*\{[\s\S]*?padding-left:\s*34px !important;/);
    assert.match(region, /:global\(\.b3-form__icon\)\s*\{[\s\S]*?position:\s*relative;[\s\S]*?width:\s*100%;/);
    assert.match(scss, /&--dashed\.b3-chip--primary\s*\{[\s\S]*?color:\s*var\(--lvct-btn-primary-fg\);/);
});

test("12.40 人脉年度热力图：桌面流式铺满、窄屏保留横滚，不再右侧大片留白", () => {
    assert.match(heatmap, /style=\{`--lvct-heatmap-weeks: \$\{data\.weeks\.length\}`\}/);
    assert.match(scss, /\.lvct-heatmap__months,\s*\.lvct-heatmap__body\s*\{[\s\S]*?width:\s*100%;[\s\S]*?min-width:\s*calc\(var\(--lvct-heatmap-weeks, 52\) \* 13px \+ 24px\);/);
    assert.match(scss, /\.lvct-heatmap__months-track\s*\{[\s\S]*?grid-template-columns:\s*repeat\(var\(--lvct-heatmap-weeks, 52\), minmax\(0, 1fr\)\);/);
    assert.match(scss, /\.lvct-heatmap__col \.lvct-heatmap__cell\s*\{[\s\S]*?width:\s*100%;[\s\S]*?aspect-ratio:\s*1;/);
});

test("12.40 i18n 主链路：Workbench 向 DashboardView 透传 i18n，避免英文/空文案回归", () => {
    assert.match(workbench, /<DashboardView[\s\S]*?i18n=\{facade\.i18n\}[\s\S]*?\/>/);
});
