import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
    attendeeDisambiguation,
    attendeeSubtitle,
    buildAttendeeGroupFacets,
    buildAttendeeNameCounts,
    clearAttendeesFromPeople,
    filterAttendeeCandidates,
    filterPeopleByAttendeeGroup,
    parseAttendeeBatch,
    pickRecentOccasionAttendees,
    selectAttendeesFromPeople,
    type AttendeeGroupFacet,
} from "../src/domain/occasion-attendees.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import type { OccasionEntity } from "../src/domain/occasion-cluster.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

function person(patch: Record<string, unknown>): ContactSummary {
    return {
        docId: "d1",
        itemId: "i1",
        name: "",
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds: [],
        ...patch,
    } as unknown as ContactSummary;
}

const people = [
    person({
        docId: "d1", name: "张伟", phone: "13800133821", group: "同事",
        lightweightOrgs: [{ id: "o1", company: "产品部", department: "产品组", title: "产品经理", kind: "work" }],
    }),
    person({
        docId: "d2", name: "张伟", phone: "13900139042", group: "客户",
        lightweightOrgs: [{ id: "o2", company: "蓝海贸易", title: "合作方", kind: "work" }],
    }),
    person({
        docId: "d3", name: "李娜", phone: "13700133777", group: "同事",
        lightweightOrgs: [{ id: "o3", company: "市场部", title: "品牌策划", kind: "work" }],
    }),
    person({ docId: "d4", name: "王小明", phone: "", group: "朋友" }),
];

test("选人检索：姓名 / 拼音首字母 / 单位 / 分组 / 手机尾号，默认全量不截断", () => {
    assert.equal(filterAttendeeCandidates(people, "").length, 4);
    assert.equal(filterAttendeeCandidates(people, "", 2).length, 2);
    assert.deepEqual(filterAttendeeCandidates(people, "zw").map((p) => p.docId), ["d1", "d2"]);
    assert.deepEqual(filterAttendeeCandidates(people, "蓝海").map((p) => p.docId), ["d2"]);
    assert.deepEqual(filterAttendeeCandidates(people, "产品部").map((p) => p.docId), ["d1"]);
    assert.deepEqual(filterAttendeeCandidates(people, "同事").map((p) => p.docId), ["d1", "d3"]);
    assert.deepEqual(filterAttendeeCandidates(people, "9042").map((p) => p.docId), ["d2"]);
    assert.deepEqual(filterAttendeeCandidates(people, "不存在").map((p) => p.docId), []);
});

test("动态分组：全部 / 最近联系 / 各分组计数与过滤", () => {
    const facets = buildAttendeeGroupFacets(people, ["d1", "d4"]);
    assert.equal(facets.find((facet) => facet.key === "all")?.count, 4);
    assert.equal(facets.find((facet) => facet.key === "recent")?.count, 2);
    assert.equal(facets.find((facet) => facet.key === "group:同事")?.count, 2);
    assert.equal(facets.find((facet) => facet.key === "group:客户")?.count, 1);
    assert.ok(facets.some((facet: AttendeeGroupFacet) => facet.kind === "recent"));

    assert.deepEqual(filterPeopleByAttendeeGroup(people, "all", []).map((p) => p.docId), ["d1", "d2", "d3", "d4"]);
    assert.deepEqual(filterPeopleByAttendeeGroup(people, "recent", ["d1", "d4"]).map((p) => p.docId), ["d1", "d4"]);
    assert.deepEqual(filterPeopleByAttendeeGroup(people, "group:同事", []).map((p) => p.docId), ["d1", "d3"]);
    assert.deepEqual(filterPeopleByAttendeeGroup(people, "group:不存在", []).map((p) => p.docId), []);
});

test("同名区分：副标题优先单位，胶囊优先手机尾号；不同名不追加噪音", () => {
    const counts = buildAttendeeNameCounts(people);
    assert.equal(attendeeDisambiguation(people[0], counts), "尾号 3821");
    assert.equal(attendeeDisambiguation(people[1], counts), "尾号 9042");
    assert.equal(attendeeDisambiguation(people[2], counts), "");
    assert.match(attendeeSubtitle(people[0], counts), /同事/);
    assert.match(attendeeSubtitle(people[0], counts), /产品部/);
    assert.match(attendeeSubtitle(people[0], counts), /尾号 3821/);
    assert.doesNotMatch(attendeeSubtitle(people[2], counts), /尾号/);
});

test("全选 / 取消当前可见结果保持其他已选联系人", () => {
    let selected = selectAttendeesFromPeople([], [people[2]]);
    assert.deepEqual(selected.map((item) => item.personDocId), ["d3"]);
    selected = selectAttendeesFromPeople(selected, [people[0], people[1], people[2]]);
    assert.deepEqual(selected.map((item) => item.personDocId), ["d3", "d1", "d2"]);
    selected = clearAttendeesFromPeople(selected, [people[0]]);
    assert.deepEqual(selected.map((item) => item.personDocId), ["d3", "d2"]);
});

test("批量粘贴：唯一匹配、同名需手选、未在名册三分类且去重", () => {
    const result = parseAttendeeBatch("张伟、李娜、王小明、赵新\n李娜", people);
    assert.deepEqual(result.matched.map((p) => p.name), ["李娜", "王小明"]);
    assert.equal(result.ambiguous.length, 1);
    assert.equal(result.ambiguous[0].name, "张伟");
    assert.equal(result.ambiguous[0].candidates.length, 2);
    assert.deepEqual(result.missing, ["赵新"]);

    const empty = parseAttendeeBatch("  ，、；\n ", people);
    assert.deepEqual(empty, { matched: [], ambiguous: [], missing: [] });
});

test("复用上次：优先当前活动类型，其次最近有有效参与人的活动", () => {
    const occasions = [
        {
            id: "20261201000000-meal001", title: "上周聚餐", type: "meal", date: "2026-11-30",
            attendees: [
                { personDocId: "d1", name: "张伟" },
                { personDocId: "d3", name: "李娜" },
                { personDocId: "missing", name: "已删除" },
            ],
            createdAt: 1, updatedAt: 1,
        },
        {
            id: "20261205000000-meet01", title: "本周会议", type: "meeting", date: "2026-12-05",
            attendees: [{ personDocId: "d2", name: "张伟" }],
            createdAt: 2, updatedAt: 2,
        },
    ] as unknown as OccasionEntity[];

    const meal = pickRecentOccasionAttendees(occasions, people, "meal");
    assert.ok(meal);
    assert.equal(meal.occasion.title, "上周聚餐");
    assert.deepEqual(meal.attendees.map((p) => p.docId), ["d1", "d3"]);

    const fallback = pickRecentOccasionAttendees(occasions, people, "party");
    assert.ok(fallback);
    assert.equal(fallback.occasion.title, "本周会议");
    assert.deepEqual(fallback.attendees.map((p) => p.docId), ["d2"]);

    assert.equal(pickRecentOccasionAttendees([], people, "meal"), null);
});

test("组件与样式落地：常驻新建 / 批量 / 复用 / 多列网格 / 文档单框向上候选", () => {
    const dialog = read("src/components/OccasionDialog.svelte");
    const scss = readStyleSources();
    const peopleView = read("src/components/people/PeopleView.svelte");

    assert.match(dialog, /lvct-occ-dialog__new-panel/);
    assert.match(dialog, /lvct-occ-dialog__batch-panel/);
    assert.match(dialog, /data-batch-kind="match"/);
    assert.match(dialog, /data-batch-kind="new"/);
    assert.match(dialog, /lvct-occ-dialog__person-card/);
    assert.match(dialog, /onListOccasions/);
    assert.match(dialog, /recentDocIds/);
    assert.doesNotMatch(dialog, /<style>/);
    assert.doesNotMatch(dialog, /b3-button b3-button--text fn__block lvct-occ-candidate-btn/);

    assert.match(peopleView, /recentDocIds: Object\.keys\(recent\)/);
    assert.match(peopleView, /onListOccasions: onListOccasions/);
    assert.match(peopleView, /allowSameName: options\?\.allowSameName === true/);
    assert.match(peopleView, /savePersonLightweightOrgs\(undefined, settings, created\.docId/);

    assert.match(scss, /\.lvct-occ-dialog__people-grid[\s\S]{0,260}repeat\(3, minmax\(0, 1fr\)\)/);
    assert.match(scss, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    assert.match(scss, /\.lvct-occ-dialog__person-card[\s\S]{0,220}justify-content: flex-start/);
    assert.match(scss, /\.lvct-occ-dialog__doc-search[\s\S]{0,220}border: 1px solid/);
    assert.match(scss, /\.lvct-occ-dialog__doc-input[\s\S]{0,220}border: 0 !important/);
    assert.match(scss, /\.lvct-occ-dialog__doc-results[\s\S]{0,220}bottom: calc\(100% \+ 4px\)/);
    assert.match(scss, /@media \(max-width: 640px\)[\s\S]{0,1200}min-height: 44px/);
});
