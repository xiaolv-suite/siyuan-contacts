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

test("联系人详情：4 页签结构与 65/35 概览分栏、极简头部、行内速记保草稿与 IME 守卫完整", () => {
    const detail = read("src/components/people/PersonDetail.svelte");
    assert.match(detail, /const tabIds = \["overview", "activity", "records", "relations"\] as const;/);
    assert.match(detail, /id="lvct-detail-tab-overview"/);
    assert.match(detail, /id="lvct-detail-tab-activity"/);
    assert.match(detail, /id="lvct-detail-tab-records"/);
    assert.match(detail, /id="lvct-detail-tab-relations"/);
    assert.match(detail, /lvct-detail__overview-split/);
    assert.match(detail, /lvct-detail__overview-main/);
    assert.match(detail, /lvct-detail__overview-rail/);
    assert.match(detail, /lvct-detail__followup-strip/);
    assert.match(detail, /lvct-detail__quick-note-wrap/);
    assert.match(detail, /lvct-detail__contact-rows/);
    assert.match(detail, /lvct-detail__rhythm-track/);
    assert.match(detail, /lvct-detail__sheet-footer/);

    const indexScss = read("src/index.scss");
    assert.match(indexScss, /grid-template-columns:\s*minmax\(0,\s*65fr\)\s*minmax\(0,\s*35fr\)/);

    const idxRecords = detail.indexOf('id="lvct-detail-panel-records"');
    const idxRelations = detail.indexOf('id="lvct-detail-panel-relations"');
    const recordsPanel = detail.slice(idxRecords, idxRelations);
    for (const widget of [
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
        "<PersonFieldsEditor",
    ]) {
        assert.ok(recordsPanel.includes(widget), `往来与档案页签必须保留 ${widget} 完整 CRUD`);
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
