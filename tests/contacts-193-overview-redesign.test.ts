/**
 * topic#193 人物详情概览重构回归：
 * - 地址与位置直显紧凑摘要，不再用「已填写 / 点击查看」占位；
 * - 固定优先级结构化摘要卡（单位与组织 → 职业与特长 → 关系与重要日期），空块不展示、单块限条/限高；
 * - 概览移除会前破冰卡与大块速记 Composer（保留顶部入口/弹窗与活动页 Composer）；
 * - 个人备注概览摘要限 4 行可展开。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as sass from "sass";
import path from "node:path";

import { buildOverviewAddressRows, capOverviewItems } from "../src/domain/person-overview.ts";
import { shouldClampPersonNote, PERSON_NOTE_OVERVIEW_CLAMP_LINES } from "../src/domain/detail-sections.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const detail = read("src/components/people/PersonDetail.svelte");
const noteCard = read("src/components/people/PersonNoteCard.svelte");
const scss = read("src/index.scss");

test("buildOverviewAddressRows：常住地/老家/地址渠道直接生成可读摘要并按上限裁剪", () => {
    const result = buildOverviewAddressRows({
        resident: {
            kind: "resident",
            provinceName: "四川省",
            cityName: "成都市",
            districtName: "高新区",
            rawText: "四川省成都市高新区天府大道 1 号",
            lng: 104.06,
            lat: 30.57,
        },
        hometown: { kind: "hometown", provinceName: "四川省", cityName: "泸州市" },
        addressChannels: [
            { id: "addr-1", type: "address", label: "公司地址", value: "江苏省苏州市工业园区星湖街 328 号" },
            { id: "addr-2", type: "address", label: "老家", value: "四川省泸州市江阳区" },
            { id: "addr-3", type: "address", label: "其他", value: "   " },
        ],
        limit: 3,
    });
    assert.equal(result.rows.length, 3);
    assert.equal(result.hiddenCount, 1);
    assert.deepEqual(
        result.rows.map((row) => [row.kind, row.label, row.value]),
        [
            ["resident", "常住地", "四川省 · 成都市 · 高新区"],
            ["hometown", "老家", "四川省 · 泸州市"],
            ["channel", "公司地址", "江苏省苏州市工业园区星湖街 328 号"],
        ],
    );
    // 复制/高德使用原始详细地址与坐标；展示层保持紧凑省市区
    assert.equal(result.rows[0].channel.value, "四川省成都市高新区天府大道 1 号");
    assert.equal(result.rows[0].channel.lng, 104.06);
    assert.equal(result.rows[0].channel.lat, 30.57);
    assert.equal(result.rows[2].channel.id, "addr-1");
});

test("buildOverviewAddressRows：无结构化常住地时回退 cityDisplay，无标签地址用「地址」，limit=0 安全", () => {
    const fallback = buildOverviewAddressRows({
        cityDisplay: "江苏省 · 苏州市",
        addressChannels: [{ id: "addr-x", type: "address", label: "", value: "苏州市姑苏区某路" }],
    });
    assert.deepEqual(fallback.rows.map((row) => [row.label, row.value]), [
        ["常住地", "江苏省 · 苏州市"],
        ["地址", "苏州市姑苏区某路"],
    ]);
    assert.equal(fallback.hiddenCount, 0);

    const zero = buildOverviewAddressRows({
        resident: { kind: "resident", provinceName: "北京市", cityName: "北京市" },
        addressChannels: [],
        limit: 0,
    });
    assert.equal(zero.rows.length, 0);
    assert.equal(zero.hiddenCount, 1);
});

test("capOverviewItems 保持固定优先级并返回超出条数", () => {
    const capped = capOverviewItems(["a", "b", "c", "d"], 2);
    assert.deepEqual(capped, { visible: ["a", "b"], overflow: 2 });
    assert.deepEqual(capOverviewItems(["a"], 5), { visible: ["a"], overflow: 0 });
    assert.deepEqual(capOverviewItems(["a"], -1), { visible: [], overflow: 1 });
});

test("概览个人备注摘要限 4 行可展开，完整档案仍保持 12 行上限", () => {
    assert.equal(PERSON_NOTE_OVERVIEW_CLAMP_LINES, 4);
    const fiveLines = "一\n二\n三\n四\n五";
    assert.equal(shouldClampPersonNote(fiveLines, false, false, PERSON_NOTE_OVERVIEW_CLAMP_LINES), true);
    assert.equal(shouldClampPersonNote("一\n二\n三\n四", false, false, PERSON_NOTE_OVERVIEW_CLAMP_LINES), false);
    assert.equal(shouldClampPersonNote(fiveLines, true, false, PERSON_NOTE_OVERVIEW_CLAMP_LINES), false);
    assert.match(noteCard, /compact\?: boolean/);
    assert.match(noteCard, /const clampLines = \$derived\(compact \? PERSON_NOTE_OVERVIEW_CLAMP_LINES : PERSON_NOTE_CLAMP_LINES\)/);
    assert.match(noteCard, /class:is-compact=\{compact\}/);
    assert.match(scss, /\.lvct-person-note-card__body \{[\s\S]{0,700}&\.is-compact \{\s*max-height:\s*92px;/);
});

test("概览为结构化速览：移除破冰卡与速记 Composer，顶部「记一笔」跳活动页聚焦", () => {
    const overviewStart = detail.indexOf('id="lvct-detail-panel-overview"');
    const activityStart = detail.indexOf('id="lvct-detail-panel-activity"');
    assert.ok(overviewStart > 0 && activityStart > overviewStart);
    const overviewPanel = detail.slice(overviewStart, activityStart);
    const activityPanel = detail.slice(activityStart);

    assert.equal(overviewPanel.includes("PreMeetingIcebreakerCard"), false);
    assert.equal(overviewPanel.includes("lvct-detail__premeeting-glance"), false);
    assert.equal(overviewPanel.includes("<QuickRecordComposer"), false);
    assert.equal(overviewPanel.includes("lvct-detail__quick-note-wrap"), false);
    assert.equal((detail.match(/<QuickRecordComposer/g) ?? []).length, 1);
    assert.match(activityPanel, /<QuickRecordComposer/);
    assert.match(activityPanel, /handleAutoExtractFacts/);
    assert.match(activityPanel, /c3_personDetailExtractKeyPoints/);
    assert.match(detail, /\{#if icebreakerModalOpen\}[\s\S]{0,900}<PreMeetingIcebreakerCard[\s\S]{0,500}onCopyBrief=\{handleCopyPreMeetingBrief\}/);
    assert.match(detail, /async function scrollToRecordSection\(\)[\s\S]{0,260}selectTab\("activity"\)[\s\S]{0,160}activityComposerRef\?\.focusInput\?\.\(\)/);
});

test("概览结构化卡片：固定优先级、有内容才展示、每块限高、超出见完整档案", () => {
    assert.match(detail, /type OverviewCardKey = "org" \| "occupations" \| "relations";/);
    const orgIdx = detail.indexOf('key: "org"');
    const occIdx = detail.indexOf('key: "occupations"');
    const relIdx = detail.indexOf('key: "relations"');
    assert.ok(orgIdx > 0 && occIdx > orgIdx && relIdx > occIdx, "卡片优先级固定为 单位与组织 → 职业与特长 → 关系与重要日期");
    assert.match(detail, /if \(overviewOrgData\.lines\.length > 0\)/);
    assert.match(detail, /if \(overviewOccupationData\.visible\.length > 0\)/);
    assert.match(detail, /if \(overviewRelationData\.visible\.length > 0\)/);
    assert.match(detail, /capOverviewItems\(activeItems, 2\)/);
    assert.match(detail, /capOverviewItems\(items, 3\)/);
    assert.match(detail, /capOverviewItems\(lines, 3\)/);
    assert.match(detail, /\{#if overviewCards\.length > 0\}[\s\S]{0,600}class="lvct-detail__overview-cards"/);
    assert.match(detail, /class="lvct-detail__link-action lvct-detail__overview-card-more"[\s\S]{0,220}selectTab\("records"\)/);
    assert.match(detail, /\{#if overviewCards\.length === 0 && !personNote\.trim\(\) && !personNoteLoading && !personNoteEditing\}/);
    assert.match(detail, /sharedPersonNoteCard\("个人备注", "lvct-detail__overview-note-card", true\)/);
    assert.match(scss, /\.lvct-detail__overview-cards \{[\s\S]{0,180}grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(220px,\s*1fr\)\)/);
    assert.match(scss, /\.lvct-detail__overview-card \{[\s\S]{0,420}max-height:\s*132px;[\s\S]{0,60}overflow:\s*hidden;/);
    assert.match(scss, /\.lvct-detail__overview-card-chips \{[\s\S]{0,100}max-height:\s*82px;[\s\S]{0,50}overflow:\s*hidden;/);
});

test("概览地址直显：省市区摘要 + 隐私遮挡 + 超出引导到完整档案", () => {
    assert.match(detail, /const overviewAddressRowsResult = \$derived\.by\(\(\) => buildOverviewAddressRows\(\{/);
    assert.match(detail, /overviewAddressRows as row \(row\.id\)/);
    assert.match(detail, /class="lvct-detail__contact-row lvct-detail__contact-row--address lvct-detail__overview-address-row"/);
    assert.match(detail, /const addressMasked = privacyMaskActive && revealSeconds === 0/);
    assert.match(detail, /class="lvct-detail__address-label">\{row\.label\}/);
    assert.match(detail, /class="lvct-detail__contact-val is-text lvct-detail__address-value" title=\{row\.value\}>\{addressDisplay\}/);
    assert.match(detail, /openAmapAddressConfirm\(row\.channel\)/);
    assert.match(detail, /editAddressChannel\(row\.channel\)/);
    assert.match(detail, /overviewAddressHidden > 0[\s\S]{0,260}selectTab\("records"\)/);
    assert.equal(detail.includes("点击查看"), false);
});

test("topic#193 新增中英 i18n 键对齐且全部存在", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    const keys = [
        "c3_personDetailOverviewCardsAria",
        "c3_personDetailViewFullArchive",
        "c3_personDetailOverviewMore",
        "c3_personDetailOverviewEmptyHint",
        "c3_personDetailOverviewOrgTitle",
        "c3_personDetailOverviewOccupationsTitle",
        "c3_personDetailOverviewRelationsTitle",
        "c3_personDetailOverviewEtcCount",
        "c3_personDetailOverviewPastOrgs",
        "c3_personDetailOverviewBirthdayToday",
        "c3_personDetailOverviewBirthdayInDays",
        "c3_personDetailOverviewBirthdayLine",
        "c3_personDetailOverviewIntroducer",
        "c3_personDetailOverviewOriginLine",
        "c3_personDetailOverviewEtcPeople",
        "c3_personDetailOverviewRelatedLine",
        "c3_personDetailAddressLocationShort",
        "c3_personDetailAddressMasked",
        "c3_personDetailClickToCopyField",
        "c3_personDetailCopyField",
        "c3_personDetailEditField",
        "c3_personDetailOverviewMoreAddresses",
        "c3_personDetailMoreProfileFavorAndRelationsInFullProfile",
    ];
    for (const key of keys) {
        assert.ok(zh[key] && en[key], `缺少中英词条：${key}`);
    }
    assert.equal(Object.keys(zh).length, Object.keys(en).length, "中英词条总数保持一致");
});

test("编译后的 index.scss 保持 0 :has() 且概览新样式不污染全局", () => {
    const compiled = sass.compile(path.join(ROOT, "src", "index.scss"), { style: "compressed" }).css;
    assert.equal((compiled.match(/:has\(/g) ?? []).length, 0);
});
