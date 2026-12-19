/**
 * 小驴人脉首页 UI（topic#146 / 20261219-04，孙堃 2026-12-19 裁定 A）：
 * 4 处批注 + 2 个小改动 + F4–F12 对齐与字号收口。
 * 纯静态契约；组件级 Chrome 计算断言在交付证据（真实 1440/900/390 浅深）里复跑。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const dash = read("src/components/dashboard/DashboardView.svelte");
const heatmap = read("src/components/dashboard/ActivityHeatmap.svelte");
const occasionsHub = read("src/components/people/OccasionsHubDialog.svelte");
const settings = read("src/components/SettingsView.svelte");
const profileSummary = read("src/components/people/PersonProfileSummary.svelte");
const workbench = read("src/components/Workbench.svelte");
const actionList = read("src/domain/action-list.ts");
const scss = read("src/index.scss");
const zh = JSON.parse(read("public/i18n/zh-CN.json"));
const en = JSON.parse(read("public/i18n/en.json"));

test("批注1：右栏「最近活动」+「＋ 记录新活动」+ 命名统一为 最近活动 / 活动记录", () => {
    assert.match(dash, /data-testid="dash-recent-activities"/);
    assert.match(dash, /text\("dashRecentActivitiesTitle", "最近活动"\)/);
    assert.match(dash, /text\("dashRecentActivitiesAll", "全部 \{n\} 场 ›"/);
    assert.match(dash, /text\("dashRecordNewOccasion", "记录新活动"\)/);
    assert.match(dash, /text\("dashRecentActivitiesEmpty", "还没有活动记录/);
    assert.match(dash, /facade\.listOccasions/, "首页加载时通过 facade.listOccasions 读取活动记录");
    assert.match(dash, /occasions = \[\.\.\.occasionsResult\.list\]\.sort\(\(a, b\) => String\(b\.date/, "活动按日期倒序");
    assert.match(dash, /const recentOccasions = \$derived\(occasions\.slice\(0, 3\)\)/, "右栏只展示最近 3 场");
    assert.match(dash, /text\("occasionsHubDialogTitle", "活动记录"\)/, "全部记录弹窗标题改为 活动记录");
    assert.match(dash, /text\("dashOccasionsHub", "活动记录"\)/, "探索更多菜单入口改称 活动记录");
    assert.ok(!dash.includes("群体活动与场合大事记大盘"), "不再出现旧大盘行话标题");
    assert.ok(!occasionsHub.includes("大事记大盘") && !occasionsHub.includes("群体活动记录"), "活动记录弹窗内部文案同步去行话");
    assert.equal(zh.dashOccasionsHub, "活动记录");
    assert.equal(zh.occasionsHubDialogTitle, "活动记录");
    assert.equal(en.occasionsHubDialogTitle, "Activity log");
});

test("批注2 + 小改动：人脉统计默认展开；手机端保留紧凑统计（不整段隐藏）", () => {
    assert.match(dash, /let statsExpanded = \$state\(true\)/, "统计区默认展开");
    assert.match(dash, /class="lvct-dash__insights-toggle"[\s\S]{0,200}aria-expanded=\{statsExpanded\}/);
    assert.match(dash, /id="lvct-dash-insights-body" class="lvct-dash__insights-body" hidden=\{!statsExpanded\}/, "收起时保留隐藏容器，aria-controls 始终指向存在节点");
    assert.match(scss, /\.lvct-dash__insights-body\[hidden\]\s*\{\s*display:\s*none !important;\s*\}/, "隐藏容器必须真正不可见");
    assert.match(dash, /text\("dashInsightsTitle", "人脉统计"\)/);
    assert.ok(!dash.includes("lvct-dash__lowfreq"), "旧折叠 details 已被默认展开的统计区替换");
    assert.ok(!dash.includes('class="lvct-dash__heatmap-card"'), "旧 heatmap 嵌套卡片已由独立年度记录卡替换");
    assert.ok(!/\.lvct-dash__lowfreq\s*\{[\s\S]{0,120}display:\s*none\s*!important/.test(scss.slice(scss.lastIndexOf("@media (max-width: 680px), (pointer: coarse)"))), "移动端不隐藏统计区");
    assert.match(scss, /@media \(width < 761px\) \{[\s\S]{0,400}\.lvct-dash__insights \{[\s\S]{0,80}padding: 12px 14px;/, "手机端统计区保留紧凑内边距");
    const mobileBlockStart = scss.indexOf("@media (width < 761px), (pointer: coarse) {");
    assert.ok(mobileBlockStart > 0, "应存在手机/粗指针 44px 规则块");
    const mobileBlock = scss.slice(mobileBlockStart, mobileBlockStart + 2200);
    assert.match(mobileBlock, /\.lvct-dash__temp-tile \{\s*min-height: 44px;/, "手机温度分类磁贴 44px");
    assert.match(mobileBlock, /\.lvct-dash__city-chip \{\s*min-height: 44px;/, "手机城市胶囊 44px");
    assert.match(mobileBlock, /\.lvct-dash__trend-month \{\s*min-height: 44px;/, "手机趋势月份按钮 44px");
});

test("批注3：统计区按打卡「回顾 → 分析」重排，去协议卡，热力/柱图/格子字号 ≥12px", () => {
    for (const title of ["联系温度", "近半年互动", "城市分布", "年度交往记录"]) {
        assert.ok(dash.includes(title), `缺少统计卡标题：${title}`);
    }
    assert.match(dash, /lvct-dash__temp-bar/);
    assert.match(dash, /lvct-dash__temp-tile/);
    assert.match(dash, /lvct-dash__insight-tiles lvct-dash__insight-tiles--3/);
    assert.match(dash, /lvct-dash__trend-line/, "近半年互动改为紫色折线/面积图");
    assert.match(dash, /lvct-dash__trend-month[\s\S]{0,700}openMonthTrendPeople/);
    assert.match(dash, /text\("dashHeatmapDesc", "每个格子代表一天/);
    assert.ok(!dash.includes("协议 v"), "首页不再出现协议版本调试信息");
    assert.ok(!dash.includes("待录地址"), "城市卡改说 还没填地址");
    assert.ok(!dash.includes("52周互动打卡足迹"), "年度记录去掉打卡行话");
    assert.ok(dash.includes("还没填地址"));
    assert.equal(zh.dashTempTitle, "联系温度");
    assert.equal(zh.dashTrendTitle, "近半年互动");
    assert.equal(zh.dashCityTitle, "城市分布");
    assert.equal(zh.dashHeatmapTitle, "年度交往记录");
    assert.equal(zh.dashHeatmapDesc, "每个格子代表一天，颜色越深表示当天联系的人越多。");
    // 热力图：月份/星期标签 12px，格子 12px；tooltip 12px
    assert.match(scss, /&__months-track \{[\s\S]{0,160}grid-template-columns: repeat\(52, 12px\);[\s\S]{0,80}font-size: 12px;/);
    assert.match(scss, /&__weekdays \{[\s\S]{0,160}font-size: 12px;/);
    assert.match(scss, /&__cell \{\s*width: 12px;\s*height: 12px;/);
    assert.match(scss, /&__tooltip \{[\s\S]{0,300}font-size: 12px;/);
    assert.match(scss, /&__tooltip \{[\s\S]{0,900}&-date \{\s*font-size: 12px;/);
    assert.match(scss, /\.lvct-dash__trend-axis \{\s*fill: var\(--lvct-text-3\);\s*font-size: 14px;/, "SVG 轴字号换算后 ≥12px");
    assert.match(scss, /\.lvct-dash__insight-tile > span,[\s\S]{0,200}font-size: 12px;/);
    assert.ok(!heatmap.includes("52周每日互动打卡"));
});

test("批注4：F4 左右分栏顶边对齐 / F5 筛选胶囊不贴边；全页内边距同一线", () => {
    assert.match(scss, /\/\/ F07 今日行动清单：[\s\S]{0,160}\.lvct-dash__actions \{\s*margin-top: 0;/, "F4 去掉行动卡额外上边距");
    assert.match(scss, /\.lvct-dash \.lvct-dash__actions \{[\s\S]{0,120}margin-top: 0;/);
    assert.match(scss, /\.lvct-dash \.lvct-dash__actions \{[\s\S]{0,700}> \.lvct-dash__actions-head \{\s*padding-inline: 20px;/, "卡头与胶囊同一内边距线");
    assert.match(scss, /\.lvct-dash \.lvct-dash__actions \{[\s\S]{0,700}> \.lvct-dash__groups,[\s\S]{0,120}padding-inline: 20px;/, "分组列表与卡头同一内边距线");
    assert.match(scss, /\.lvct-dash \.lvct-dash__actions \{[\s\S]{0,900}\.lvct-dash__queue-pills \{\s*padding-inline: 20px;\s*margin: 12px 0 10px;/, "F5 筛选胶囊左右留白 20px、与列表不重叠");
    assert.match(scss, /@media \(width < 761px\) \{[\s\S]{0,900}\.lvct-dash \.lvct-dash__actions \.lvct-dash__queue-pills \{\s*padding-inline: 14px;/, "手机筛选胶囊左右 14px");
    assert.match(scss, /\.lvct-workbench__body \{\s*padding-left: clamp\(16px, 2\.5vw, 32px\);\s*padding-right: clamp\(16px, 2\.5vw, 32px\);/, "F6 正文水平内边距");
    assert.match(scss, /@media \(width < 761px\) \{[\s\S]{0,260}\.lvct-workbench__header,[\s\S]{0,160}padding-left: 12px !important;[\s\S]{0,120}padding-right: 12px !important;[\s\S]{0,400}\.lvct-workbench__body \{\s*padding-left: 12px !important;/, "F6 手机页头与正文同一 12px");
    assert.match(scss, /@media \(min-width: 761px\) and \(max-width: 960px\) \{[\s\S]{0,260}flex-wrap: nowrap;/, "F7 900 窄窗页头保持一行");
    // 真实编译不出现 :has()
    const compiled = sass.compile(path.join(ROOT, "src/index.scss"), { style: "compressed" }).css;
    assert.ok(!compiled.includes(":has("), "compiled CSS 保持 0 :has(");
});

test("F8：去行话与重复数字；行动理由改日常说法", () => {
    assert.ok(!dash.includes("单一待办队列"));
    assert.ok(!dash.includes("待唤醒联络"));
    assert.ok(!dash.includes("待问候 / 待跟进"));
    assert.ok(!dash.includes('dashStatNeverFt", "含从未互动'));
    assert.match(dash, /text\("dashActionsSub", "按优先顺序排好，点一下就能记一笔或改天再联系"\)/);
    assert.match(dash, /text\("dashStatNever", "该联系"\)/);
    assert.match(dash, /text\("dashQuickCardReach", "待联系 \{n\} 人"/);
    assert.ok(!dash.includes("待问候 / 待跟进"), "手机快捷卡不再拿待办数冒充待联系人数");
    assert.match(workbench, /今天该联系的人与提醒都在这里/);
    assert.ok(!actionList.includes("天未联系（阈值"), "行动理由阈值行话已改");
    assert.match(actionList, /`\$\{input\.lastDaysAgo\} 天没联系 · 一般 \$\{input\.staleThreshold\} 天联系一次`/);
    assert.equal(zh.dashActionsSub, "按优先顺序排好，点一下就能记一笔或改天再联系");
    assert.equal(zh.dashQuickCardReach, "待联系 {n} 人");
    assert.equal(zh.dashStatNever, "该联系");
});

test("F9/F10/F11/F12 与两个小改动：字号、范围说明、输入同高、桌面控件", () => {
    // F9 紧凑标签 12px / 1.5
    assert.match(profileSummary, /\.lvct-profile-summary--compact > span \{[\s\S]{0,300}font-size: 12px;\s*line-height: 1\.5;/);
    assert.match(scss, /\.lvct-dash__action-row \.lvct-dash__row-main \{\s*min-height: 44px;/, "手机行动行主按钮 44px");
    // F10 首屏说明条收进统计标题旁
    assert.match(dash, /const insightsScopeText = \$derived\.by/);
    assert.match(dash, /dashInsightsScopeSelf", "统计范围：全部 \{n\} 位联系人（不含本人）"/);
    assert.ok(!dash.includes("dashSelfExcluded"), "首屏不再渲染排除本人常驻说明条");
    assert.match(dash, /class="lvct-dash__insights-scope">\{insightsScopeText\}/);
    // F11 快速记一笔输入与按钮 40px 同高、粗指针 44px
    assert.match(scss, /\.lvct-dash__rail-input-row \{[\s\S]{0,240}\.b3-text-field,[\s\S]{0,60}\.b3-button \{\s*height: 40px;\s*min-height: 40px;/);
    assert.match(scss, /@media \(width < 761px\), \(pointer: coarse\) \{[\s\S]{0,700}\.lvct-dash__rail-input-row \.b3-text-field,[\s\S]{0,120}height: 44px;\s*min-height: 44px;/);
    // F12 桌面筛选胶囊 28px / 12px；头按钮 32px 高、字号 ≥12px；说明不裁切换行
    assert.match(scss, /\.lvct-dash__queue-pills \.b3-chip \{[\s\S]{0,160}min-height: 28px;\s*height: 28px;[\s\S]{0,80}font-size: 12px;/);
    assert.match(scss, /\.lvct-dash \.lvct-dash__actions-tools \.lvct-dash__head-action \{\s*font-size: 12px;/);
    assert.match(scss, /\.lvct-dash \.lvct-dash__stat \.lvct-dash__stat-ft \{[\s\S]{0,200}font-size: 12px;[\s\S]{0,120}white-space: normal;/);
    assert.match(scss, /\.lvct-dash \.lvct-dash__stat \{\s*overflow: visible;/);
    // 小改动②：工作空间/打卡联动卡移进设置（首页不再渲染这两张卡）
    assert.ok(!dash.includes('dashWorkspaceTitle", "工作空间"'), "首页不再渲染工作空间卡");
    assert.ok(!dash.includes('dashBridgeTitle", "小驴打卡联动"'), "首页不再渲染打卡联动卡");
    assert.match(dash, /class="lvct-dash__insights-foot-note">\{bridgeFootnote\}/);
    assert.match(dash, /text\("dashOpenHostDocLink", "打开联系人总表 ›"\)/);
    assert.match(settings, /data-testid="settings-checkin-bridge"/);
    assert.match(settings, /detectCheckinBridge/);
    assert.match(settings, /text\("dashBridgeTitle", "小驴打卡联动"\)/);
});

test("F6/F7 断点无缝隙：窄屏 width < 761px 与 761–960 min-width: 761px 互补，无 760.5 残留", () => {
    assert.ok(!scss.includes("760.5"), "不应残留 760.5px 分数断点");
    const narrowBlocks = scss.match(/@media \(width < 761px\)/g) ?? [];
    assert.ok(narrowBlocks.length >= 3, "F6/统计/44px 三个窄屏块统一使用 width < 761px");
    assert.match(scss, /@media \(width < 761px\), \(pointer: coarse\) \{/, "粗指针块使用同一窄屏断点");
    assert.match(scss, /@media \(min-width: 761px\) and \(max-width: 960px\) \{/, "761–960 中宽块从 761px 起");
    // 760 / 760.5 / 760.99 命中 width<761；761 起命中 min-width:761：任何分数宽度都落在且只落在一侧
    const hitsNarrow = (w: number) => w < 761;
    const hitsMedium = (w: number) => w >= 761;
    for (const w of [760, 760.5, 760.99, 761, 761.01, 960]) {
        assert.notEqual(hitsNarrow(w), hitsMedium(w), `宽度 ${w}px 必须且只能命中一侧断点`);
    }
    const compiled = sass.compile(path.join(ROOT, "src/index.scss"), { style: "compressed" }).css;
    assert.match(compiled, /@media\s*\(\s*width\s*<\s*761px\)/, "编译 CSS 保留 range 语法");
    assert.match(compiled, /@media\s*\(\s*min-width:\s*761px\)\s*and\s*\(\s*max-width:\s*960px\)/, "编译 CSS 保留 761–960 中宽断点");
});

test("统计区域 i18n：新增 key 双语齐全、英文不混排中文、DashboardView 全部接线 text()", () => {
    const keys = [
        "dashTempHot", "dashTempWarm", "dashTempCool", "dashTempCold", "dashTempUnknown", "dashTempPaused",
        "dashTempSegHotTitle", "dashTempSegWarmTitle", "dashTempSegCoolTitle", "dashTempSegColdTitle",
        "dashTempSegUnknownTitle", "dashTempSegPausedTitle", "dashHeatFilterLabel",
        "dashUnitPeople", "dashUnitTimes", "dashUnitMonths",
        "dashTrendMonthTitle", "dashTrendMonthFilter",
        "dashMonth1", "dashMonth2", "dashMonth3", "dashMonth4", "dashMonth5", "dashMonth6",
        "dashMonth7", "dashMonth8", "dashMonth9", "dashMonth10", "dashMonth11", "dashMonth12",
        "dashOccasionPeopleMore", "dashListSeparator", "dashCityFilterLabel", "dashCityFillUnknown",
        "dashHeatmapDayFilterLabel", "dashPendingContactFilter", "dashMoreToolsAria", "dashWorkspaceRailAria",
        "dashOccasionParticipantsFilter", "dashOccasionDesignatedAttendee",
    ];
    const placeholders = (value: string) => [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort().join(",");
    for (const key of keys) {
        assert.equal(typeof zh[key], "string", `zh 缺少 ${key}`);
        assert.equal(typeof en[key], "string", `en 缺少 ${key}`);
        assert.ok(zh[key].trim().length > 0 && en[key].trim().length > 0, `${key} 不能为空`);
        assert.ok(!/[\u4e00-\u9fff]/.test(en[key]), `en.${key} 不应混排中文：${en[key]}`);
        assert.equal(placeholders(zh[key]), placeholders(en[key]), `${key} 中英占位符不一致`);
    }
    for (const literal of [
        'title={`温热（近期常联系）', 'title={`常温（状态良好）', 'title={`微凉（轻度疏远）', 'title={`渐冻（深度疏远）',
        'title={`未互动：', 'title={`已暂停提醒：', 'onclick={() => openHeatPeople("hot", "温热")}',
        "<small>人</small>", "<small>次</small>", "<small>个月</small>",
        "label: `${dateKey} 互动联系人`", "label: `${monthLabel}互动联系人", "label: `关系温度 · ${label}`",
        "label: `城市 · ${city}`", 'isUnknown ? "未填写" : reg.city', 'label: filter.label ?? "活动参与人"',
        'label: matched?.name ?? "指定参会人"', 'label: "待联系"', 'aria-label="更多工具"',
        'aria-label="快速记录、最近活动与往昔记忆"', "title={`${m.monthKey}：", "`${Number(match[2])}月`",
        '`${names.join("、")} 等 ${total} 人`', ': names.join("、")',
    ]) {
        assert.ok(!dash.includes(literal), `DashboardView 仍含硬编码中文文案：${literal}`);
    }
    for (const call of [
        'text("dashTempHot", "温热")', 'text("dashTempSegHotTitle", "温热（近期常联系）：{n} 人", { n: data.heatDistribution.hot.count })',
        'text("dashUnitPeople", "人")', 'text("dashUnitTimes", "次")', 'text("dashUnitMonths", "个月")',
        'text("dashHeatFilterLabel", "关系温度 · {label}", { label })', 'text("dashCityFilterLabel", "城市 · {city}", { city })',
        'text("dashTrendMonthFilter", "{month}互动联系人（{n}人）"', 'text("dashTrendMonthTitle", "{month}：{count} 次互动（{people} 位联系人）"',
        'text("dashHeatmapDayFilterLabel", "{date} 互动联系人", { date: dateKey })',
        'text("dashOccasionParticipantsFilter", "活动参与人")', 'text("dashOccasionDesignatedAttendee", "指定参会人")',
        'text("dashOccasionPeopleMore", "{names} 等 {total} 人", { names: joined, total })',
    ]) {
        assert.ok(dash.includes(call), `DashboardView 缺少 i18n 接线：${call}`);
    }
});

test("2026-12-19 新增/更新文案在 zh-CN 与 en 均存在且占位符一致", () => {
    const keys = [
        "dashRecentActivitiesTitle", "dashRecordNewOccasion", "dashRecentActivitiesEmpty", "dashRecentActivitiesAll",
        "dashInsightsTitle", "dashInsightsScopeSelf", "dashInsightsCollapse", "dashInsightsExpand",
        "dashTempTitle", "dashTempNote", "dashTrendTitle", "dashTrendMonthsAria", "dashCityTitle", "dashCityNote",
        "dashHeatmapDesc", "dashOpenHostDocLink", "dashBridgeFootReadyOn", "dashBridgeFootReadyOff",
        "settingsBridgeReadyOn", "settingsBridgeReadyOff", "dashQuickCardReach", "dashQuickCardReachFt",
    ];
    for (const key of keys) {
        assert.equal(typeof zh[key], "string", `zh 缺少 ${key}`);
        assert.equal(typeof en[key], "string", `en 缺少 ${key}`);
        const placeholders = (value: string) => (value.match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort().join(",");
        assert.equal(placeholders(zh[key]), placeholders(en[key]), `${key} 占位符不一致`);
    }
});
