import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import * as sass from "sass";
import { DEFAULT_VIEW_PREFERENCES, normalizeViewPreferences } from "../src/domain/preferences.ts";
import { SETTINGS_STORE_VERSION } from "../src/domain/model.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

test("风格 A 石墨清雾：全局双主题设计令牌完整定义且默认不污染 :root", () => {
    const tokens = read("src/style/_tokens.scss");
    for (const tokenVal of [
        "#FFFFFF",
        "#F7F8FA",
        "#FAFBFD",
        "rgba(15, 23, 42, 0.08)",
        "#1E2430",
        "#5B6AD0",
        "#EEF0FD",
        "#14161B",
        "#1C1F26",
        "#181B22",
        "#ECEFF4",
    ]) {
        assert.ok(tokens.includes(tokenVal), `_tokens.scss 必须包含风格 A 石墨清雾令牌 ${tokenVal}`);
    }

    const wb = read("src/components/Workbench.svelte");
    assert.match(
        wb,
        /currentPreferences\.themeScheme\s*&&\s*currentPreferences\.themeScheme\s*!==\s*"cognac"\s*\?\s*currentPreferences\.themeScheme\s*:\s*undefined/,
        "Workbench 默认必须使用风格 A 石墨清雾基线令牌",
    );

    const compiled = sass.compile(path.join(ROOT, "src", "index.scss"), { style: "compressed" }).css;
    assert.equal((compiled.match(/:has\(/g) ?? []).length, 0);
    assert.equal((compiled.match(/(?:^|[,}\s]):root\b/g) ?? []).length, 0);
});

test("联系人详情：3 页签清晰结构与 65/35 概览分栏、结构化摘要卡与活动页速记完整", () => {
    const detail = read("src/components/people/PersonDetail.svelte");
    assert.match(detail, /const tabIds = \["overview", "activity", "records"\] as const;/);
    assert.match(detail, /id="lvct-detail-tab-overview"/);
    assert.match(detail, /id="lvct-detail-tab-activity"/);
    assert.match(detail, /id="lvct-detail-tab-records"/);
    assert.equal(detail.includes('id="lvct-detail-tab-relations"'), false, "第 4 页签「关系网」已并入完整档案分组");
    assert.match(detail, /lvct-detail__overview-split/);
    assert.match(detail, /lvct-detail__overview-main/);
    assert.match(detail, /lvct-detail__overview-rail/);
    assert.match(detail, /lvct-detail__overview-cards/);
    assert.match(detail, /lvct-detail__overview-card/);
    assert.match(detail, /lvct-detail__overview-address-row/);
    assert.match(detail, /lvct-detail__followup-strip/);
    assert.match(detail, /lvct-detail__quick-note-wrap/);
    assert.match(detail, /lvct-detail__contact-rows/);
    assert.match(detail, /lvct-detail__rhythm-track/);
    assert.match(detail, /lvct-detail__sheet-footer/);

    const overviewStart = detail.indexOf('id="lvct-detail-panel-overview"');
    const activityStart = detail.indexOf('id="lvct-detail-panel-activity"');
    assert.ok(overviewStart > 0 && activityStart > overviewStart);
    const overviewPanel = detail.slice(overviewStart, activityStart);
    assert.equal(overviewPanel.includes("<QuickRecordComposer"), false, "概览不再内嵌大块速记录入，只负责快速浏览");
    assert.equal(overviewPanel.includes("PreMeetingIcebreakerCard"), false, "概览不再常驻会前破冰卡，改由顶部按钮弹窗按需打开");
    assert.equal(overviewPanel.includes("lvct-detail__premeeting-glance"), false);
    assert.match(detail.slice(activityStart), /<QuickRecordComposer/, "活动页仍保留统一速记 Composer");
    assert.match(detail, /\{#if icebreakerModalOpen\}[\s\S]{0,800}<PreMeetingIcebreakerCard/, "会前破冰保留在顶部按钮触发的弹窗内");

    const indexScss = read("src/index.scss");
    assert.match(indexScss, /grid-template-columns:\s*minmax\(0,\s*65fr\)\s*minmax\(0,\s*35fr\)/);

    const idxRecords = detail.indexOf('id="lvct-detail-panel-records"');
    const recordsPanel = detail.slice(idxRecords);
    for (const widget of [
        "<PersonRelationsTab",
        "<ExchangeLedger",
        "<PersonPromisesLedger",
        "giftIdeasSupported",
        "anniversariesSupported",
        "<PersonItinerary",
        "projectsSupported",
        "<PersonScratchpad",
        "topicsSupported",
        "<PersonSocialPreferences",
        "lvct-detail__person-note",
        "lvct-origin-section",
        'name="person-fields"',
        "lvct-detail__enable-bar",
    ]) {
        assert.ok(recordsPanel.includes(widget), `完整档案页签必须保留 ${widget} 完整能力`);
    }
});

test("联系人列表与首页：2 层清爽顶栏、扁平卡片与 1px 分割四格指标带", () => {
    const people = read("src/components/people/PeopleView.svelte");
    assert.match(people, /lvct-people__filter-drawer/);
    assert.match(people, /lvct-people__filter-toggle-btn/);
    assert.match(people, /lvct-people__group-tabs/);

    const card = read("src/components/people/PersonCard.svelte");
    assert.match(card, /lvct-p-role-chip/);
    assert.match(card, /lvct-person-card__health-dot/);
    assert.match(card, /lvct-person-card__footer/);

    const dash = read("src/components/dashboard/DashboardView.svelte");
    assert.doesNotMatch(dash, /🧊|🛡️|🧧|🎊|🎪|⏳|🌡️/);
    assert.match(dash, /lvct-dash__stat-label/);
    const scss = read("src/index.scss");
    assert.match(scss, /\.lvct-dash__stats\s*\{[\s\S]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
});

test("数据底座零变更守卫：schemaVersion 与 normalizeViewPreferences 保持兼容", () => {
    assert.equal(SETTINGS_STORE_VERSION, 1);
    assert.equal(DEFAULT_VIEW_PREFERENCES.themeScheme, "cognac");
    const prefs = normalizeViewPreferences({ defaultView: "people", staleThresholdDays: 21 });
    assert.equal(prefs.defaultView, "people");
    assert.equal(prefs.staleThresholdDays, 21);
    assert.equal(prefs.themeScheme, "cognac");
});

test("移动端初始化引导页 Logo 显式声明 fill=currentColor 且在 .lvct-mobile-dialog 中不被 fill:none 压盖", () => {
    const wizard = read("src/components/InitWizard.svelte");
    assert.match(
        wizard,
        /<svg[^>]*class="lvct-wizard__logo"[^>]*\bfill="currentColor"[^>]*>/,
        "InitWizard.svelte 的 .lvct-wizard__logo SVG 必须显式声明 fill=\"currentColor\"，避免命中 svg:not([fill])",
    );

    const compiled = sass.compile(path.join(ROOT, "src", "index.scss"), { style: "compressed" }).css;
    const resetIdx = compiled.indexOf(".lvct-dialog-root svg:not([fill])");
    assert.ok(resetIdx >= 0, "编译后 CSS 应保留 .lvct-dialog-root svg:not([fill]) 免疫规则");

    const mobileProtectMatch = compiled.match(
        /\.lvct-mobile-dialog \.lvct-wizard__logo[^{]*\{[^}]*fill:var\(--lvct-btn-primary-fg\);[^}]*color:var\(--lvct-btn-primary-fg\)/,
    );
    assert.ok(
        mobileProtectMatch && mobileProtectMatch.index !== undefined && mobileProtectMatch.index > resetIdx,
        "编译后 CSS 必须在 svg:not([fill]) 重置规则之后显式保护 .lvct-mobile-dialog .lvct-wizard__logo 的 fill 与 color",
    );
});
