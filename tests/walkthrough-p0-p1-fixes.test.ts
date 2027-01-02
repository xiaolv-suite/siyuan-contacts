import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

function readSrc(rel: string): string {
    return fs.readFileSync(path.join(SRC, rel), "utf8");
}

test("【P0-1】PersonDetail 对 elapsedDays 使用 != null / == null 判空，无互动时显示暂无互动与尚未建立互动记录", () => {
    const detail = readSrc("components/people/PersonDetail.svelte");
    assert.ok(!detail.includes("relationshipHealth.elapsedDays !== undefined"), "不允许使用 !== undefined 对可为 null 的 elapsedDays 判空");
    assert.ok(!detail.includes("relationshipHealth.elapsedDays === undefined"), "不允许使用 === undefined 对可为 null 的 elapsedDays 判空");
    assert.ok(detail.includes("relationshipHealth.elapsedDays != null"));
    assert.ok(detail.includes("relationshipHealth.elapsedDays == null"));
    assert.ok(detail.includes("暂无互动"));
    assert.ok(detail.includes("尚未建立互动记录"));
});

test("【P0-2】移动端首页指标带 .lvct-dash__stats 移除 4 列 !important 覆写，统一 2×2 网格与十字分割线", () => {
    const indexScss = readSrc("index.scss");
    assert.ok(
        !indexScss.includes("grid-template-columns: repeat(4, minmax(0, 1fr)) !important"),
        "不允许用 4 列 !important 覆写移动端 .lvct-dash__stats",
    );
    const compiled = sass.compile(path.join(SRC, "index.scss"), { style: "compressed" }).css;
    assert.ok(!compiled.includes(":has("), "compiled CSS 必须保持 0 :has(");
});

test("【P0-3】PersonDetail 跨页签转入与互动页签统一 Composer 原地聚焦，不触发 canLeave 拦截", () => {
    const detail = readSrc("components/people/PersonDetail.svelte");
    const composer = readSrc("components/people/QuickRecordComposer.svelte");
    assert.ok(detail.includes("function switchTabInternal("));
    assert.ok(detail.includes("async function focusOverviewQuickNote()"));
    assert.ok(detail.includes("async function focusActivityQuickNote()"));
    // 概览改为结构化速览后不再内嵌 Composer；活动页保留统一 Composer，模板芯片由 Composer 非空询问/追加
    assert.equal(detail.match(/<QuickRecordComposer/g)?.length, 1);
    assert.ok(composer.includes("async function applyTemplateChip("));
    assert.ok(composer.includes("quickRecordTemplateAppendMsg"));
    assert.ok(!detail.includes('applyQuickInteractionChip("call", "电话联络 30 分钟"); await focusOverviewQuickNote()'));
    // 行程 / 便签 / 承诺 / 谈资 / 模板调用受控内部聚焦（概览别名统一落到活动页 Composer）
    const focusMatches = detail.match(/await focus(?:Overview|Activity)QuickNote\(\)/g) ?? [];
    assert.ok(focusMatches.length >= 6, `应至少 6 处跨页签/快捷转入调用 focus*QuickNote，实际 ${focusMatches.length}`);
    assert.match(detail, /async function scrollToRecordSection\(\)[\s\S]{0,240}selectTab\("activity"\)[\s\S]{0,160}activityComposerRef\?\.focusInput\?\.\(\)/);
});

test("【P0-4】PeopleView 向 <PersonCard> 透传 {isMobile}", () => {
    const peopleView = readSrc("components/people/PeopleView.svelte");
    assert.match(peopleView, /<PersonCard[\s\S]*?\{isMobile\}/);
});

test("【P0-5】PersonDetail 速记 Escape 阻止穿透，概览/首页更多菜单与行菜单支持 Esc 与点击外部关闭", () => {
    const detail = readSrc("components/people/PersonDetail.svelte");
    const composer = readSrc("components/people/QuickRecordComposer.svelte");
    const dashboard = readSrc("components/dashboard/DashboardView.svelte");
    assert.match(composer, /event\.key === "Escape"[\s\S]*?event\.preventDefault\(\);\s*event\.stopPropagation\(\);/);
    assert.ok(detail.includes("handleDetailPointerDown"));
    assert.ok(detail.includes("moreToolsOpen = false"));
    assert.ok(dashboard.includes("handleGlobalPointerDown"));
    assert.ok(dashboard.includes("moreToolsOpen = false"));
    assert.ok(dashboard.includes(".lvct-dash__rowmenu"));
});

test("【P1】WCAG 对比度、page-title 阶梯、Alt+Arrow 切人守卫与精简搜索占位符", () => {
    const tokens = readSrc("style/_tokens.scss");
    assert.ok(tokens.includes("--lvct-color-ink-500: #5A6275;"));
    assert.ok(tokens.includes("--lvct-warn: #855818;"));
    assert.ok(tokens.includes("--lvct-text-3: #939BAD;"));
    assert.ok(tokens.includes("--lvct-fs-page-title: calc(var(--lvf) * 1.25);"));

    const detail = readSrc("components/people/PersonDetail.svelte");
    assert.ok(!detail.includes('querySelector(".lvct-dialog-mask:not(.lvct-detail)")'), "禁止被自身外层 mask 恒真拦截");
    assert.ok(detail.includes("hasSecondaryOverlayOpen()"));
    assert.ok(detail.includes("{#if copyFieldError}"));

    const zh = JSON.parse(fs.readFileSync(path.join(ROOT, "public/i18n/zh-CN.json"), "utf8"));
    assert.ok(zh.peopleSearchPlaceholder.length <= 12, `搜索占位符应精简避免截断，当前: ${zh.peopleSearchPlaceholder}`);
});
