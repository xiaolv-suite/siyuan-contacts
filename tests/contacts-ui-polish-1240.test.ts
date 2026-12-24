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
const personDetail = read("src/components/people/PersonDetail.svelte");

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
    assert.match(scss, /\.lvct-heatmap__row \.lvct-heatmap__cell\s*\{[\s\S]*?width:\s*100%;[\s\S]*?aspect-ratio:\s*1;/);
});

test("12.40 P1-a 通讯条目移动表单：两行网格、44px 触控与输入 aria-label", () => {
    assert.doesNotMatch(personDetail, /style="width: (110|100)px;"/);
    assert.match(personDetail, /class="b3-text-field b3-text-field--small lvct-channel-form__label-input" aria-label="条目标签" placeholder="标签名称"/);
    assert.match(personDetail, /lvct-channel-form__value-input fn__flex-1" aria-label=\{`\$\{CHANNEL_TYPE_MAP\[draftType\]\.label\}内容`\}/);
    assert.match(personDetail, /class="lvct-channel-form__row lvct-channel-form__row--edit"/);
    assert.match(personDetail, /lvct-channel-form__label-input" aria-label="编辑条目标签"/);
    assert.match(personDetail, /lvct-channel-form__value-input fn__flex-1" aria-label=\{`编辑\$\{CHANNEL_TYPE_MAP\[editType\]\.label\}内容`\}/);
    assert.match(personDetail, /aria-label=\{`编辑\$\{ch\.label\}`\} title="编辑条目"/);
    assert.match(personDetail, /aria-label=\{`删除\$\{ch\.label\}`\} title="删除条目"/);
    assert.match(scss, /@media \(max-width: 560px\)\s*\{[\s\S]*?\.lvct-channel-form__row\s*\{[\s\S]*?display:\s*grid;[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\) auto;/);
    assert.match(scss, /@media \(max-width: 560px\)\s*\{[\s\S]*?\.lvct-channel-form__row--edit\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/);
    assert.match(scss, /@media \(max-width: 680px\), \(pointer: coarse\)\s*\{[\s\S]*?\.lvct-channel-form__label-input,\s*\.lvct-channel-form__value-input\s*\{[\s\S]*?min-height:\s*44px;/);
});

test("12.40 P1-b 年度热力图无障碍：合法 grid 行列语义、单 Tab 停靠与方向键/Home/End", () => {
    assert.match(heatmap, /class="lvct-heatmap__grid"[\s\S]*?role="grid"[\s\S]*?aria-rowcount=\{7\}[\s\S]*?aria-colcount=\{Math\.max\(1, data\.weeks\.length\)\}/);
    assert.match(heatmap, /class="lvct-heatmap__row" role="row" aria-rowindex=\{rowIndex \+ 1\}/);
    assert.match(heatmap, /role="gridcell"[\s\S]*?aria-label=\{dayAriaLabel\(day, rowIndex\)\}[\s\S]*?aria-colindex=\{weekIndex \+ 1\}[\s\S]*?aria-disabled=\{!canSelect\}[\s\S]*?tabindex=\{rowIndex === activeRow && weekIndex === activeCol \? 0 : -1\}/);
    assert.doesNotMatch(heatmap, /disabled=\{day\.isFuture \|\| day\.count === 0\}/);
    assert.match(heatmap, /case "ArrowRight":[\s\S]*?case "ArrowLeft":[\s\S]*?case "ArrowDown":[\s\S]*?case "ArrowUp":[\s\S]*?case "Home":[\s\S]*?case "End":/);
    assert.match(heatmap, /day\.count === 0\) return `\$\{day\.dateKey\} \$\{weekday\}：无记录`/);
    assert.match(scss, /&__cell\s*\{[\s\S]*?&:focus-visible\s*\{[\s\S]*?outline:\s*2px solid/);
});

test("12.40 P1-c 城市助手行程类型：lucide 图标替代 emoji 并保留可访问标签", () => {
    assert.doesNotMatch(region, /📍|💼|✈️|🚗/);
    assert.match(region, /import \{[^}]*\bPlane\b[^}]*\bCar\b[^}]*\} from "@lucide\/svelte"/);
    assert.match(region, /\{ id: "general", label: "全部探访", icon: Compass,/);
    assert.match(region, /\{ id: "business", label: "商务出差", icon: Briefcase,/);
    assert.match(region, /\{ id: "travel", label: "度假出游", icon: Plane,/);
    assert.match(region, /\{ id: "transit", label: "顺路途经", icon: Car,/);
    assert.match(region, /\{@const TripContextIcon = ctx\.icon\}[\s\S]*?<TripContextIcon[^>]*aria-hidden="true" \/>[\s\S]*?<span>\{ctx\.label\}<\/span>/);
    assert.match(region, /aria-pressed=\{tripContext === ctx\.id\}/);
});

test("12.40 P1-d 城市助手联系人卡片：有 onOpenDetail 时是键盘可操作按钮，否则静态卡无 hover 暗示", () => {
    assert.match(region, /\{#snippet personCardContent\(person: ContactSummary\)\}[\s\S]*?\{\/snippet\}/);
    assert.match(region, /\{#if onOpenDetail\}[\s\S]*?<button[\s\S]*?type="button"[\s\S]*?class="lvct-region-dialog__person-card lvct-region-dialog__person-card--interactive"[\s\S]*?aria-label=\{`查看 \$\{person\.name\} 详情`\}[\s\S]*?onclick=\{\(\) => onOpenDetail\?\.\(person\)\}[\s\S]*?\{@render personCardContent\(person\)\}[\s\S]*?<\/button>/);
    assert.match(region, /\{:else\}[\s\S]*?<div class="lvct-region-dialog__person-card lvct-region-dialog__person-card--static">[\s\S]*?\{@render personCardContent\(person\)\}[\s\S]*?<\/div>/);
    assert.match(region, /\.lvct-region-dialog__person-card--interactive:hover\s*\{[\s\S]*?transform:\s*translateY\(-1px\);/);
    assert.match(region, /\.lvct-region-dialog__person-card--interactive:focus-visible\s*\{[\s\S]*?outline:\s*2px solid/);
    assert.doesNotMatch(region, /\.lvct-region-dialog__person-card:hover\s*\{/);
});

test("12.40 i18n 主链路：Workbench 向 DashboardView 透传 i18n，避免英文/空文案回归", () => {
    assert.match(workbench, /<DashboardView[\s\S]*?i18n=\{facade\.i18n\}[\s\S]*?\/>/);
});
