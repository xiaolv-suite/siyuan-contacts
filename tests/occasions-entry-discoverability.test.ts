/**
 * 群体活动入口可发现性守门（topic#49）：
 * - 名册工具栏桌面/手机都提供常驻入口，不再只藏在「整理与导入」或手机筛选抽屉里；
 * - 入口文案不再用会误导为「直接录入」的「记录活动」；
 * - 首页大盘路径与「新建活动」路由保持不变；
 * - 641–760px 窄窗口裁切规则不会误伤新入口。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const people = read("src/components/people/PeopleView.svelte");
const dashboard = read("src/components/dashboard/DashboardView.svelte");
const indexScss = read("src/index.scss");
const zh = JSON.parse(read("public/i18n/zh-CN.json"));
const en = JSON.parse(read("public/i18n/en.json"));

test("名册桌面工具栏：群体活动入口常驻在「整理与导入」之外", () => {
    const entry = people.indexOf("lvct-people__occasions-btn");
    const toolsFold = people.indexOf('<details class="lvct-people__tools-fold"');
    assert.ok(entry > 0, "PeopleView 桌面工具栏必须提供 lvct-people__occasions-btn 入口");
    assert.ok(toolsFold > 0, "PeopleView 仍应保留「整理与导入」折叠");
    assert.ok(entry < toolsFold, "群体活动入口必须渲染在「整理与导入」折叠之前（常驻可见）");

    const block = people.slice(entry, entry + 600);
    assert.match(block, /aria-haspopup="dialog"/, "群体活动入口需声明打开对话框的语义");
    assert.match(block, /occasionsHubOpen = true;/, "群体活动入口需直接打开活动大盘");
    assert.match(block, /text\("peopleOccasionsHubTip"/, "群体活动入口需带大盘说明 title");
    assert.match(block, /text\("peopleOccasion", ""\)/, "桌面入口文案应准确表达「打开活动记录」");
});

test("名册手机工具栏：常驻活动入口直接开大盘，无需进入筛选抽屉", () => {
    assert.match(people, /lvct-people__mobile-occasions-btn/, "手机工具栏必须有独立的活动入口");
    const entry = people.indexOf("lvct-people__mobile-occasions-btn");
    const block = people.slice(entry, entry + 700);
    assert.match(block, /aria-label=\{text\("peopleOccasionsHubAria"/, "图标按钮需提供完整 aria-label");
    assert.match(block, /closeMobileSheet\(false\)/, "点入口时应收起手机抽屉，避免遮挡大盘");
    assert.match(block, /occasionsHubOpen = true;/, "手机入口需直接打开活动大盘");
    assert.match(block, /<Calendar size=\{15\}/, "手机入口图标沿用 1.6 细线日历风");
});

test("「整理与导入」与手机抽屉不再重复放置活动入口", () => {
    const start = people.indexOf("{#snippet actionControls()}");
    const end = people.indexOf("{/snippet}", start);
    assert.ok(start > 0 && end > start, "应能定位 actionControls 片段");
    const snippet = people.slice(start, end);
    assert.ok(!snippet.includes("occasionsHubOpen"), "actionControls 不应再承载活动大盘入口");
    assert.ok(!snippet.includes("peopleOccasion"), "actionControls 不应再渲染群体活动按钮");
});

test("入口文案不再暗示直接录入，且仍明确可记录新活动", () => {
    assert.equal(zh.peopleOccasion, "活动记录", "名册入口与首页统一叫「活动记录」，准确表达打开的是记录页而非直接录入");
    assert.notEqual(zh.peopleOccasion, "记录活动", "旧文案会让人以为点击后直接进入录入表单");
    assert.match(zh.peopleOccasionsHubTip, /活动记录/, "提示需说明打开的是活动记录");
    assert.match(zh.peopleOccasionsHubTip, /记录新活动/, "提示需说明记录页内可记录新活动");
    assert.equal(zh.peopleOccasionShort, "活动", "手机端短标签需保留可读中文");
    assert.equal(zh.peopleOccasionsHubAria, "活动记录", "图标按钮需有完整无障碍名称");
    assert.ok(en.peopleOccasion && !/^New Occasion$/i.test(en.peopleOccasion), "英文文案不再暗示新建");
    assert.ok(en.peopleOccasionShort && en.peopleOccasionsHubAria && en.peopleOccasionsHubTip);
});

test("首页大盘路径保留，新建活动路由未被改动", () => {
    assert.match(dashboard, /lvct-dash__occasions-btn/, "首页「探索与大盘」入口必须保留");
    assert.match(dashboard, /occasionsHubOpen = true;/, "首页入口仍打开活动大盘");
    assert.match(
        dashboard,
        /onOpenOccasionDialog:\s*\(\)\s*=>\s*\{[\s\S]{0,200}onCreateOccasion/,
        "首页大盘的「记录新活动」仍需转发到 onCreateOccasion",
    );

    const hubStart = people.indexOf("{#if occasionsHubOpen}");
    const hubEnd = people.indexOf("{/if}", hubStart);
    const hub = people.slice(hubStart, hubEnd);
    assert.match(hub, /onOpenOccasionDialog:\s*\(\)\s*=>\s*\{[\s\S]{0,120}occasioning = true;/, "名册大盘「记录新活动」仍需打开录入向导");
    assert.match(people, /\{#if occasioning\}[\s\S]{0,400}name="occasion"/, "录入向导挂载保持不变（低频分包宿主）");
});

test("≤760px 单行工具栏：活动入口与筛选同序，视觉顺序与 Tab/DOM 一致", () => {
    const narrowStart = indexScss.lastIndexOf("@media (max-width: 760px)");
    const narrowBlock = indexScss.slice(narrowStart, narrowStart + 20000);

    assert.match(
        narrowBlock,
        /\.lvct-people__occasions-btn\s*\{[\s\S]{0,200}?order:\s*1;/,
        "窄窗活动入口需与「筛选」同为 order:1，避免视觉顺序领先于筛选",
    );
    assert.match(
        narrowBlock,
        /\.lvct-people__narrow-filter-btn\s*\{[\s\S]{0,240}?order:\s*1;/,
        "窄窗「筛选」保持 order:1",
    );
    assert.match(
        narrowBlock,
        /\.lvct-people__create:not\(\.lvct-people__mobile-create-btn\)\s*\{[\s\S]{0,140}?order:\s*2;/,
        "窄窗「新建联系人」仍在最后（order:2）",
    );
    assert.match(
        narrowBlock,
        /\.lvct-people__occasions-btn\s*\{[\s\S]{0,200}?height:\s*38px/,
        "窄窗入口保持整排 38px 高度，不做单独的 44px 触控改动",
    );

    const toolbar = people.slice(people.indexOf('<div class="lvct-people__toolbar'));
    const filterIdx = toolbar.indexOf("lvct-people__narrow-filter-btn");
    const occasionsIdx = toolbar.indexOf("lvct-people__occasions-btn");
    const createIdx = toolbar.indexOf("lvct-people__create", occasionsIdx);
    assert.ok(filterIdx > 0 && occasionsIdx > filterIdx, "DOM 中活动入口应排在筛选之后（Tab 跟随 DOM）");
    assert.ok(createIdx > occasionsIdx, "DOM 中新建联系人应排在活动入口之后（Tab 跟随 DOM）");
});

test("641–760px 窄窗口裁切规则不包含新的活动入口", () => {
    const narrowStart = indexScss.lastIndexOf("@media (max-width: 760px)");
    const narrowBlock = indexScss.slice(narrowStart, narrowStart + 32000);
    const clipStart = narrowBlock.indexOf("> .lvct-people__tools-fold {");
    assert.ok(clipStart > 0, "应能定位窄窗口下的工具栏裁切规则");
    const clipSelector = narrowBlock.slice(Math.max(0, clipStart - 400), clipStart);
    assert.ok(!clipSelector.includes("occasions"), "窄窗口裁切只应作用于折叠菜单，不能裁掉活动入口");
    assert.match(
        indexScss,
        /\.lvct-people__mobile-occasions-btn\s*\{[\s\S]{0,240}min-height:\s*38px/,
        "手机活动入口需与工具栏同高（38px）",
    );
});
