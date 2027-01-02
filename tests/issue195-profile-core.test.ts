/**
 * topic#195 第三步（12.55）：PersonDetail 完整档案核心化。
 * 默认只展示核心模块（个人备注、联系方式、单位与职业、重要日期/最近交互），
 * 低频模块统一折叠进「更多资料」，保留分组 id、锚点、编辑入口与全部旧数据能力。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const detail = read("src/components/people/PersonDetail.svelte");

test("topic#195 ③ 完整档案核心化：核心模块置顶，低频分组统一收进默认折叠的更多资料", () => {
    const recordsStart = detail.indexOf('id="lvct-detail-panel-records"');
    assert.ok(recordsStart > 0);
    const idxChannels = detail.indexOf('id="lvct-rec-channels"');
    const idxNote = detail.indexOf('id="lvct-rec-note"');
    const idxCareer = detail.indexOf('id="lvct-rec-career"');
    const idxDates = detail.indexOf('id="lvct-rec-dates"');
    const idxMore = detail.indexOf('id="lvct-rec-more"');
    assert.ok(idxChannels > recordsStart && idxNote > idxChannels && idxCareer > idxNote && idxDates > idxCareer && idxMore > idxDates,
        "核心模块顺序应为 联系方式 → 个人备注 → 单位与职业 → 重要日期与最近交互 → 更多资料");
    assert.match(detail, /let moreRecordsOpen = \$state\(false\);/);
    assert.match(detail, /<details id="lvct-rec-more" class="lvct-detail__group-card lvct-detail__more-card" open=\{moreRecordsOpen\} ontoggle=\{\(event\) => \{ if \(event\.currentTarget\.open !== moreRecordsOpen\) moreRecordsOpen = event\.currentTarget\.open; \}\}>/);
    for (const id of ["identity", "memory", "social", "assets"]) {
        assert.equal(detail.includes("id={`lvct-rec-${grp.key}`}"), true, "低频分组仍由 recordGroupCard 按原 id 生成");
    }
    const moreBlock = detail.slice(idxMore, detail.indexOf("</details>", idxMore));
    assert.match(moreBlock, /recordGroupCard\(grp\)/);
    assert.match(moreBlock, /c3_1255_contacts_profileMoreTitle/);
    // 核心锚点与分组锚点都保留；点击分组锚点先展开更多资料。
    const anchorStart = detail.indexOf('class="lvct-detail__anchor-pills"');
    const anchorBlock = detail.slice(anchorStart, detail.indexOf("</div>", anchorStart));
    assert.match(anchorBlock, /jumpToRecordSection\("career"\)/);
    assert.match(anchorBlock, /jumpToRecordSection\("dates"\)/);
    assert.match(anchorBlock, /\{#each orderedRecordGroups as grp \(grp\.key\)\}[\s\S]{0,300}\{grp\.anchorLabel\} \(\{grp\.count\}\)<\/button>/);
    assert.match(detail, /async function jumpToRecordSection\(target: "note" \| "career" \| "dates" \| RecordGroupKey\): Promise<void> \{[\s\S]{0,360}moreRecordsOpen = true;[\s\S]{0,220}localCollapsed = \{ \.\.\.localCollapsed, \[target\]: false \};/);
});

test("topic#195 ③ 单位与职业、重要日期/最近交互进入核心区，旧分组不重复承载", () => {
    const careerStart = detail.indexOf("{#snippet careerGroupBody()}");
    const keyDatesStart = detail.indexOf("{#snippet keyDatesGroupBody()}");
    const identityStart = detail.indexOf("{#snippet identityGroupBody()}");
    const assetsStart = detail.indexOf("{#snippet assetsGroupBody()}");
    assert.ok(careerStart > 0 && keyDatesStart > careerStart && identityStart > keyDatesStart && assetsStart > identityStart);
    const careerBody = detail.slice(careerStart, keyDatesStart);
    const keyDatesBody = detail.slice(keyDatesStart, identityStart);
    const identityBody = detail.slice(identityStart, detail.indexOf("{#snippet memoryGroupBody()}", identityStart));
    const assetsBody = detail.slice(assetsStart, detail.indexOf("{#snippet recordGroupCard", assetsStart));
    assert.match(careerBody, /<!-- 单位与组织归属（兼容正式 orgMemberships 与轻量单位） -->/);
    assert.match(careerBody, /occupationsState/);
    assert.equal(identityBody.includes("orgSectionSupported"), false, "身份与人脉低频分组不再重复组织区块");
    assert.equal(identityBody.includes("occupationsState.length > 0"), false, "身份与人脉低频分组不再重复职业/技能区块");
    assert.match(detail, /id="lvct-rec-dates"[\s\S]{0,400}c3_1255_contacts_profileCoreDates/);
    assert.match(keyDatesBody, /lvct-origin-section/);
    assert.match(keyDatesBody, /recentInteractions/);
    assert.match(keyDatesBody, /c3_1255_contacts_profileViewAllInteractions/);
    assert.equal(assetsBody.includes("lvct-origin-section"), false, "文档资产分组不再重复初识溯源区块");
    assert.match(detail, /\$\{unitCount\} 个单位/, "核心单位模块保留单位数量摘要");
    // 低频分组计数不再把已提升为核心的内容重复计入
    assert.match(detail, /const identityGroupCount = \$derived\([\s\S]{0,180}locationsCount \+ relatedPeople\.length \+ aliasesCountState \+ relLabelsCountState \+ kinships\.length \+ commonOrgs\.length/);
    assert.match(detail, /const assetsGroupCount = \$derived\([\s\S]{0,120}scratchpads\.length \+ \(businessCardUrl \? 1 : 0\) \+ personFieldsCountState/);
});

test("topic#195 ③ 新增核心/更多资料文案中英齐备并追加在词表末尾", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), "中英词表键集必须一致");
    const added = Object.keys(zh).filter((key) => key.startsWith("c3_1255_contacts_profile"));
    assert.ok(added.length >= 8, "应新增完整档案核心化文案键");
    for (const key of added) {
        assert.ok(zh[key]?.trim().length > 0, `zh 缺 ${key}`);
        assert.ok(en[key]?.trim().length > 0, `en 缺 ${key}`);
        assert.equal(/[\u3400-\u9fff]/.test(en[key]), false, `en.${key} 含中文`);
    }
    assert.equal(zh.c3_1255_contacts_profileCoreCareer, "单位与职业");
    assert.equal(zh.c3_1255_contacts_profileCoreDates, "重要日期与最近交互");
    assert.equal(zh.c3_1255_contacts_profileMoreTitle, "更多资料");
    const zhKeys = Object.keys(zh);
    const enKeys = Object.keys(en);
    const anchor = "c3_1255_contacts_profileCareerActions";
    assert.ok(zhKeys.indexOf(anchor) > 0);
    assert.deepEqual(zhKeys.slice(zhKeys.indexOf(anchor), zhKeys.indexOf(anchor) + added.length), added, "profile 键应连续追加在中文词表末尾（其后允许后续波次继续追加）");
    assert.deepEqual(enKeys.slice(enKeys.indexOf(anchor), enKeys.indexOf(anchor) + added.length), added, "profile 键应连续追加在英文词表末尾（其后允许后续波次继续追加）");
    const noteAdded = Object.keys(zh).filter((key) => key.startsWith("c3_1255_contacts_noteExtract") || key.startsWith("c3_1255_contacts_factCategory"));
    const profileAfter = zhKeys.slice(zhKeys.indexOf(anchor) + added.length);
    assert.deepEqual(profileAfter.slice(0, noteAdded.length), noteAdded, "后续波次键只应追加在 profile 键之后");
    assert.ok(profileAfter.slice(noteAdded.length).every((key) => key.startsWith("c3_") || key.startsWith("demoPeople") || key.startsWith("sandbox")), "profile 之后仍只允许后续波次 c3_ 键");
});
