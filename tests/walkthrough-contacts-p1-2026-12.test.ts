/**
 * 2026-12 人脉走查 P1/P2 回归契约：
 * - 名册卡片/表格隐私盾不再漏出电话、微信、邮箱；
 * - recent 未就绪时关系温度筛选不把全员误判为逾期；
 * - 捕获快照改称「当日人脉事项（快照）」，与宿主日记本区分；
 * - portal 浮层补回插件令牌与明暗上下文；
 * - 390 移动端顶栏触控目标 >= 44px。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildOccasionMarkdown } from "../src/domain/occasion-links.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("隐私盾：名册卡片对手机/微信/邮箱使用脱敏值并可临时显形", () => {
    const card = read("src/components/people/PersonCard.svelte");
    assert.match(card, /privacyMasked/);
    assert.match(card, /maskPhone\(person\.phone\)/);
    assert.match(card, /maskWechat\(person\.wechat\)/);
    assert.match(card, /maskEmail\(person\.email\)/);
    assert.match(card, /lvct-person-card__privacy-reveal/);
    assert.match(card, /setTimeout\(\(\) => \{[\s\S]*?privacyRevealed = false;[\s\S]*?\}, 5000\)/);
});

test("隐私盾：名册表格电话/微信列透传偏好并支持点击显形", () => {
    const view = read("src/components/people/PeopleView.svelte");
    assert.match(view, /privacyShield=\{Boolean\(preferences\.privacyShieldEnabled\)\}/);
    assert.match(view, /preferences\.privacyShieldEnabled && !tablePrivacyRevealed/);
    assert.match(view, /maskPhone\(person\.phone\)/);
    assert.match(view, /maskWechat\(person\.wechat\)/);
    assert.match(view, /revealTablePrivacy/);
});

test("关系温度筛选：recent 未就绪时清空 heatLevel 且按钮禁用", () => {
    const view = read("src/components/people/PeopleView.svelte");
    assert.match(view, /recentFrom: "", recentTo: "", neverContacted: false, heatLevel: ""/);
    assert.match(view, /heatLevel: "overdue", neverContacted: false/);
    assert.match(view, /暂时暂停受影响条件/);
    assert.match(view, /peopleFilterRecentUnavailable/);
    assert.match(view, /peopleFilterHeatUnavailable|暂不能按温度/);
});

test("捕获快照：source 投影与新文档标题使用「当日人脉事项（快照）」", () => {
    const markdown = buildOccasionMarkdown("source", {
        sourceDocId: "20261002000000-src0001",
        date: "2026-12-10",
        diaryDocId: "20261002000000-day0001",
        people: [{ docId: "20261002000000-per0001", name: "张三" }],
    });
    assert.match(markdown, /\*\*当日人脉事项（快照）\*\*/);
    assert.doesNotMatch(markdown, /\*\*当日日记\*\*/);

    const capture = read("src/services/capture.ts");
    assert.match(capture, /ensureDocument\("diary-doc", "当日人脉事项（快照）"/);
    assert.match(capture, /"当日人脉事项区块"/);
});

test("捕获文案不再把插件快照称为宿主日记", () => {
    const dialog = read("src/components/capture/CaptureDialog.svelte");
    assert.match(dialog, /打开当日人脉事项（快照）/);
    assert.match(dialog, /已关联当日人脉事项（快照）与地点文档/);
    assert.doesNotMatch(dialog, /打开当日日记/);
    assert.doesNotMatch(dialog, /已关联当日日记与地点文档/);
});

test("portal 浮层补回插件令牌根与 data-theme-mode", () => {
    const popover = read("src/libs/popover.ts");
    assert.match(popover, /lvct-popover-portal/);
    assert.match(popover, /panel\.setAttribute\("data-theme-mode"/);

    const tokens = read("src/style/_tokens.scss");
    assert.match(tokens, /\.lvct-popover-portal \{/);
    assert.match(tokens, /body\[data-theme-mode="dark"\] \.lvct-popover-portal/);
});

test("390 移动端顶栏输入与按钮触控目标提升到 44px", () => {
    const css = read("src/index.scss");
    assert.match(css, /input\.b3-text-field \{\s*flex: 1 1 auto;[\s\S]{0,160}?min-height: 44px;[\s\S]{0,40}?height: 44px;/);
    assert.match(css, /\.b3-button \{\s*width: auto !important;[\s\S]{0,120}?min-height: 44px;[\s\S]{0,40}?height: 44px;/);
});

test("移动端下滑关闭抓手在 <=760px 不再被 display:none 关闭", () => {
    const css = read("src/index.scss");
    const drag = css.slice(css.indexOf(".lvct-workbench__drag-zone"), css.indexOf(".lvct-workbench__drag-zone") + 400);
    assert.match(drag, /display: flex !important/);
    assert.match(drag, /touch-action: none;/);
});
