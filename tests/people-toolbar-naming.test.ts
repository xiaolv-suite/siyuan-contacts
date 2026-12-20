/**
 * 人脉-17（A 批）· 联系人列表工具栏「活动大盘」孤行 + 命名与首页收口。
 * 首页已统一为 最近活动 / 活动记录 / ＋记录新活动；名册常驻入口同口径称「活动记录」，
 * 并在 1440 桌面让搜索框可收缩，使全部工具栏控件保持一行、不再出现孤行入口。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const people = read("src/components/people/PeopleView.svelte");
const scss = read("src/index.scss");
const zh = JSON.parse(read("public/i18n/zh-CN.json"));
const en = JSON.parse(read("public/i18n/en.json"));
const compiled = sass.compile(path.join(ROOT, "src/index.scss"), { style: "compressed" }).css;

test("人脉-17：名册桌面/手机入口与弹窗标题统一为「活动记录」", () => {
    const entry = people.indexOf("lvct-people__occasions-btn");
    assert.ok(entry > 0);
    const block = people.slice(entry, entry + 600);
    assert.match(block, /text\("peopleOccasion", "活动记录"\)/);
    assert.match(block, /text\("peopleOccasionsHubTip", "查看全部活动记录（聚餐、拜访、会议等），可记录新活动"\)/);
    const mobileEntry = people.indexOf("lvct-people__mobile-occasions-btn");
    const mobileBlock = people.slice(mobileEntry, mobileEntry + 700);
    assert.match(mobileBlock, /text\("peopleOccasionsHubAria", "活动记录"\)/);
    assert.match(people, /text\("occasionsHubDialogTitle", "活动记录"\)/);
    assert.ok(!people.includes("活动大盘"), "名册与活动记录弹窗不再出现「活动大盘」");
    assert.ok(!people.includes("大事记大盘"), "不再出现「大事记大盘」行话");
    assert.equal(zh.peopleOccasion, "活动记录");
    assert.equal(zh.peopleOccasionsHubAria, "活动记录");
    assert.equal(zh.peopleOccasionsHubTip, "查看全部活动记录（聚餐、拜访、会议等），可记录新活动");
    assert.equal(en.peopleOccasion, "Activity log");
    assert.equal(en.peopleOccasionsHubAria, "Activity log");
    // 与首页同一口径：卡片 最近活动 / 记录页 活动记录 / 按钮 记录新活动
    assert.equal(zh.dashRecentActivitiesTitle, "最近活动");
    assert.equal(zh.occasionsHubDialogTitle, "活动记录");
    assert.equal(zh.dashRecordNewOccasion, "记录新活动");
});

test("人脉-17：1440 桌面工具栏单行（搜索可收缩到 180px），收口规则晚于 291px 基线下限", () => {
    const start = scss.lastIndexOf("人脉-17（2026-12-19）");
    assert.ok(start > 0, "应存在人脉-17 收口段");
    const tail = scss.slice(start);
    assert.match(tail, /\.lvct-people__toolbar\.lvct-people__control-surface \{\s*gap: 6px;\s*row-gap: 6px;/);
    assert.match(tail, /@media \(min-width: 1100px\) \{\s*\.lvct-people__toolbar\.lvct-people__control-surface \.lvct-people__desktop-search \{\s*flex: 1 1 180px !important;\s*min-width: min\(180px, 100%\) !important;/);
    // 宽视口但容器被压窄（如 520px 容器）时仍守住 291px 下限，避免被同排控件挤到 290px（C03 UI regression）
    assert.match(tail, /@container \(max-width: 760px\) \{\s*\.lvct-people__toolbar\.lvct-people__control-surface \.lvct-people__desktop-search \{\s*flex: 1 1 291px !important;\s*min-width: min\(291px, 100%\) !important;/);
    const oldIdx = compiled.search(/\.lvct-people__desktop-search\{flex:1 1 291px\s*!important/);
    const newIdx = compiled.indexOf(".lvct-people__toolbar.lvct-people__control-surface .lvct-people__desktop-search{flex:1 1 180px !important");
    assert.ok(oldIdx > 0, "保留原 291px 基线（历史规则）");
    assert.ok(newIdx > oldIdx, "180px 收口规则必须晚于 291px 基线，层叠后才生效");
    // 禁止孤行的结构前提仍在：活动记录入口常驻在整理与导入之前、且不被窄屏裁切
    const entryIdx = people.indexOf("lvct-people__occasions-btn");
    const foldIdx = people.indexOf('<details class="lvct-people__tools-fold"');
    assert.ok(entryIdx > 0 && foldIdx > entryIdx, "活动记录入口常驻在整理与导入折叠之前");
    assert.ok(!compiled.includes(":has("));
});
