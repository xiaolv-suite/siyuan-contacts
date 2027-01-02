/**
 * topic#182 Wave D1 回归：
 * 1) 速记下次跟进芯片/独立失败重试/跨午夜日期/移动端防重+undo/忌口复位；
 * 2) PreMeeting/CoolingRadar 复用破冰卡与会前简报，PreMeeting 延后仅本会话隐藏；
 * 3) 设置「整理与去重」直达 PeopleView 抽屉与合并向导；
 * 4) 图谱寻路带 hop 依据/引荐草稿/邻域聚焦/时间轴日期优先级与来源；
 * 5) 亲属生日只读投影（仅完整 MM-DD，不写 anniversaries 表）；
 * 6) 新增联系人单一组织区块/former 去重、详情要点就地编辑、已保存视图芯片、批量节奏、查重与忽略。
 */
import assert from "node:assert/strict";
import { readPersonDetailSources } from "./person-detail-sources.ts";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const { shortestGraphPathWithEdges, shortestGraphPath } = await import("../src/domain/graph-path.ts");
const { resolveGraphNodeDates, extractDetailedGraphTimeSpan, filterGraphByMaxDateKey, filterGraphByMaxYear } = await import("../src/domain/graph.ts");
const { findDuplicatePairs, duplicatePairKey, filterIgnoredDuplicatePairs } = await import("../src/domain/duplicate-check.ts");
const { parseKinshipBirthday, projectKinshipBirthdayProjections, kinshipBirthdayTitle, KINSHIP_BIRTHDAY_ID_PREFIX } = await import("../src/domain/kinship-birthdays.ts");
import type { ContactSummary } from "../src/domain/person.ts";

const A = "20250101090000-aaaaaaa";
const B = "20250202090000-bbbbbbb";
const C = "20250303090000-ccccccc";

function personNode(id: string) {
    return { id, kind: "person" as const, name: id, degree: 1 };
}

function person(partial: Partial<ContactSummary> & { docId: string; name: string }): ContactSummary {
    return {
        docId: partial.docId,
        itemId: partial.itemId ?? `item-${partial.docId}`,
        name: partial.name,
        phone: partial.phone ?? "",
        email: partial.email ?? "",
        wechat: partial.wechat ?? "",
        website: "",
        birthday: "",
        isLunar: false,
        group: partial.group ?? "",
        tags: partial.tags ?? [],
        relatedItemIds: [],
        ...(partial.channels ? { channels: partial.channels } : {}),
        ...(partial.aliasProfile ? { aliasProfile: partial.aliasProfile } : {}),
    } as ContactSummary;
}

test("D1-4 graph-path：shortestGraphPathWithEdges 保留旧 API 且每跳携带 kind/label/evidence", () => {
    const graph = {
        nodes: [personNode(A), personNode(B), personNode(C)],
        edges: [
            { source: A, target: B, kind: "related" as const },
            { source: A, target: C, kind: "co_occurrence" as const, coCount: 2 },
            { source: C, target: B, kind: "introducer" as const },
        ],
    };
    const direct = shortestGraphPathWithEdges(graph, A, B, {
        edgeLabels: new Map([[`${A}|${B}`, "同事 · 紧密"]]),
    });
    assert.deepEqual(direct.nodeIds, [A, B]);
    assert.equal(direct.hops.length, 1);
    assert.equal(direct.hops[0].kind, "related");
    assert.equal(direct.hops[0].label, "同事 · 紧密");
    assert.match(direct.hops[0].evidence, /正式关系/);
    assert.match(direct.hops[0].evidence, /同事/);

    const indirect = shortestGraphPathWithEdges(graph, A, B, { includeRelated: false, includeKinds: ["co_occurrence", "introducer"] });
    assert.deepEqual(indirect.nodeIds, [A, C, B]);
    assert.deepEqual(indirect.hops.map((hop) => hop.kind), ["co_occurrence", "introducer"]);
    assert.equal(indirect.hops[0].coCount, 2);
    assert.match(indirect.hops[0].evidence, /共同出席 2 次/);
    assert.equal(indirect.hops[1].label, "引荐关系");
    assert.deepEqual(shortestGraphPath(graph, A, B), [A, B], "旧 API 应保持同口径节点列表");
    assert.deepEqual(shortestGraphPath(graph, A, C, { includeRelated: false, includeKinds: ["co_occurrence", "introducer"] }), [A, C]);
    assert.deepEqual(shortestGraphPathWithEdges(graph, A, B, { includeRelated: false, includeKinds: ["co_occurrence"], maxHops: 1 }), { nodeIds: [], hops: [] });
    assert.deepEqual(shortestGraphPathWithEdges(graph, A, A).nodeIds, [A]);
    assert.deepEqual(shortestGraphPathWithEdges(graph, A, A).hops, []);
});

test("D1-4 graph 时间轴：日期优先级 origin.metAt -> 最早互动 -> 文档 ID，并支持过滤覆盖", () => {
    const graph = { nodes: [personNode(A), personNode(B), personNode(C)], edges: [] };
    const resolutions = resolveGraphNodeDates(
        graph,
        { [A]: { metAt: "2018-05-01" } },
        [{ personDocId: B, localDate: "2019-03-02" }, { personDocId: B, localDate: "2018-11-11" }],
    );
    assert.deepEqual(resolutions.get(A), { dateKey: "2018-05-01", source: "origin" });
    assert.deepEqual(resolutions.get(B), { dateKey: "2018-11-11", source: "interaction" });
    assert.deepEqual(resolutions.get(C), { dateKey: "2025-03-03", source: "document" });
    const overrides = new Map([...resolutions].map(([id, info]) => [id, info.dateKey] as [string, string]));
    const span = extractDetailedGraphTimeSpan(graph, overrides);
    assert.equal(span.minDateKey, "2018-05-01");
    assert.equal(span.maxDateKey, "2025-03-03");
    assert.ok(span.months.includes("2018-05"), "月份序列应从初识日期开始");
    assert.deepEqual(filterGraphByMaxDateKey(graph, "2018-12", overrides).nodes.map((node) => node.id), [A, B]);
    assert.deepEqual(filterGraphByMaxYear(graph, 2018, new Map([[A, 2018], [B, 2018], [C, 2025]])).nodes.map((node) => node.id), [A, B]);
});

test("D1-6 查重：纳入微信/别名，区分强命中与同名待核，并支持忽略列表过滤", () => {
    const pairs = findDuplicatePairs([
        person({ docId: "wa", name: "甲", channels: [{ type: "wechat", value: "Wang_01" }] }),
        person({ docId: "wb", name: "乙", wechat: "wang_01" }),
        person({ docId: "na", name: "同名" }),
        person({ docId: "nb", name: "同名" }),
        person({ docId: "aa", name: "别名甲", aliasProfile: { state: "known", values: ["老张"] } }),
        person({ docId: "ab", name: "别名乙", aliasProfile: { state: "known", values: ["老张"] } }),
    ]);
    const wechatPair = pairs.find((pair) => pair.a.docId === "wa" && pair.b.docId === "wb");
    assert.ok(wechatPair);
    assert.equal(wechatPair.strength, "strong");
    assert.ok(wechatPair.reasons.some((reason) => reason.kind === "wechat"));
    const namePair = pairs.find((pair) => pair.a.docId === "na" && pair.b.docId === "nb");
    assert.equal(namePair?.strength, "review");
    const aliasPair = pairs.find((pair) => pair.a.docId === "aa" && pair.b.docId === "ab");
    assert.equal(aliasPair?.strength, "review");
    assert.deepEqual(aliasPair?.reasons.map((reason) => reason.kind), ["alias"]);
    assert.ok(pairs.indexOf(wechatPair) < pairs.indexOf(namePair!), "强命中应排在同名待核之前");
    const key = duplicatePairKey(wechatPair.a, wechatPair.b);
    const filtered = filterIgnoredDuplicatePairs(pairs, [key]);
    assert.equal(filtered.length, pairs.length - 1);
    assert.ok(filtered.every((pair) => duplicatePairKey(pair.a, pair.b) !== key));
});

test("D1-5 亲属生日：仅完整 MM-DD 投影为只读纪念日，不写源数据", () => {
    assert.deepEqual(parseKinshipBirthday("1990-05-12"), { year: 1990, month: 5, day: 12, dateKey: "1990-05-12" });
    assert.deepEqual(parseKinshipBirthday("05-12"), { month: 5, day: 12, dateKey: "0000-05-12" });
    assert.equal(parseKinshipBirthday("1990"), null, "纯年份仅用于年龄展示，不投影生日提醒");
    assert.equal(parseKinshipBirthday("1990-05"), null);
    assert.equal(parseKinshipBirthday("1990-02-30"), null);
    assert.equal(kinshipBirthdayTitle("张三", { role: "child", relationLabel: "女儿" }), "亲属 · 张三之女");
    assert.equal(kinshipBirthdayTitle("张三", { role: "parent", relationLabel: "母亲" }), "亲属 · 张三之母");

    const owner = "20260101000000-owner01";
    const store = {
        [owner]: [
            { id: "kin-1", personDocId: owner, role: "child" as const, name: "小美", relationLabel: "女儿", birthYearOrDate: "06-15", createdAt: 1 },
            { id: "kin-2", personDocId: owner, role: "spouse" as const, name: "伴侣", birthYearOrDate: "1990", createdAt: 2 },
        ],
    };
    const snapshot = JSON.stringify(store);
    const projections = projectKinshipBirthdayProjections(store, [{ docId: owner, name: "张三" }], 220, new Date(2026, 0, 1));
    assert.equal(projections.length, 1, "纯年份的亲属不应产生生日投影");
    assert.equal(projections[0].item.id, `${KINSHIP_BIRTHDAY_ID_PREFIX}${owner}:kin-1`);
    assert.equal(projections[0].item.title, "亲属 · 张三之女");
    assert.equal(projections[0].item.category, "other");
    assert.equal(JSON.stringify(store), snapshot, "投影不得修改亲属源数据");
});

test("D1-1 速记：跟进芯片/自定义日期/标题/跨午夜/独立失败重试/移动端 undo", () => {
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /followUp\?: QuickRecordFollowUpDraft \| null/);
    assert.match(composer, /followUpRecorded\?: boolean/);
    assert.match(composer, /followUpPendingRetry\?: boolean/);
    assert.match(composer, /function refreshToday\(\): void/);
    assert.match(composer, /date !== \(defaultDate \|\| todayStr\)/);
    assert.match(composer, /max=\{todayStr\}/);
    assert.match(composer, /wd1_followUpChip/);
    assert.match(composer, /wd1_followUpCustom/);
    assert.match(composer, /wd1_followUpTitlePlaceholder/);
    assert.match(composer, /wd1_followUpPending/);
    assert.match(composer, /wd1_followUpDateRequired/);
    assert.match(composer, /followUpPendingRetry = result\.followUpPendingRetry \?\? false/);
    assert.match(composer, /if \(result\.undo\) \{[\s\S]{0,600}result\.undo!\.run/);
    assert.ok(composer.indexOf("if (result.undo) {") < composer.indexOf("if (!result.ok) {"), "互动已落盘后失败也必须先展示 undo 卡");

    const dialog = read("src/components/people/QuickRecordDialog.svelte");
    assert.match(dialog, /pendingFollowUpRequestId = newFollowUpRequestId\(\)/);
    assert.match(dialog, /requestId: pendingFollowUpRequestId/);
    assert.match(dialog, /followUpRecorded: true/);

    const detail = readPersonDetailSources();
    assert.match(detail, /detailFactIsTaboo = false;/, "保存忌口后应重置忌口标记");
    assert.match(detail, /detailSaveAsFact = payload\.saveAsFact && !ctx\.factRecorded/);

    const mobile = read("src/components/dashboard/MobileQuickRecordModal.svelte");
    assert.match(mobile, /payload\.saveAsFact && !ctx\.factRecorded && facade\.appendPersonFact/);
    assert.match(mobile, /const undo = recordedEventId/);
    assert.match(mobile, /wd1_mobileInteractionRecorded/);
    assert.match(mobile, /followUpPendingRetry: true/);

    const dashboard = read("src/components/dashboard/DashboardView.svelte");
    assert.match(dashboard, /railFollowUpRequestId/);
    assert.match(dashboard, /facade\.createFollowUp\(payload\.person\.docId, payload\.followUp\.title, payload\.followUp\.dueDate, railFollowUpRequestId\)/);
});

test("D1-2 会前：PreMeeting 延后仅本会话隐藏，两处复用破冰卡并生成简报", () => {
    const pre = read("src/components/dashboard/PreMeetingHubDialog.svelte");
    assert.equal((pre.match(/dismissReminder\(/g) ?? []).length, 0, "PreMeeting 延后不得再借 stale 静音键");
    assert.match(pre, /function snoozeDossier\(d: ContactPreMeetingDossier\): void/);
    assert.match(pre, /wd1_preMeetingSnoozedSession/);
    assert.match(pre, /PreMeetingIcebreakerCard/);
    assert.match(pre, /facade\.createBriefingDoc/);
    assert.match(pre, /aria-expanded=\{expandedIcebreakerDocId === d\.person\.docId\}/);
    const cooling = read("src/components/dashboard/CoolingRadarDialog.svelte");
    assert.match(cooling, /PreMeetingIcebreakerCard/);
    assert.match(cooling, /facade\.createBriefingDoc/);
    assert.match(cooling, /aria-expanded=\{expandedIcebreakerDocId === item\.person\.docId\}/);
});

test("D1-3 整理与去重：设置计数直达 PeopleView TidyDrawer / 合并向导并保留筛选", () => {
    const settings = read("src/components/SettingsView.svelte");
    assert.match(settings, /onOpenPeopleCleanup\?: \(kind: "tidy" \| "duplicates"/);
    assert.match(settings, /if \(onOpenPeopleCleanup\) onOpenPeopleCleanup\(kind, focus\)/);
    const workbench = read("src/components/Workbench.svelte");
    assert.match(workbench, /let peopleCleanupRequested = \$state\(0\)/);
    assert.match(workbench, /peopleCleanupRequested \+= 1/);
    assert.match(workbench, /cleanupRequested=\{peopleCleanupRequested\}/);
    assert.match(workbench, /cleanupKind=\{peopleCleanupKind\}/);
    assert.match(workbench, /onOpenPeopleCleanup:/);
    const people = read("src/components/people/PeopleView.svelte");
    assert.match(people, /cleanupRequested = 0/);
    assert.match(people, /if \(cleanupKind === "tidy"\) \{\s*tidyDrawerOpen = true;/);
    assert.match(people, /if \(duplicatePairs\.length === 1\) \{\s*mergeTarget = duplicatePairs\[0\];\s*dupOpen = false;/);
    assert.match(people, /onOpenDetail\(pair\.a\)/);
});

test("D1-4 图谱 UI：去裸 ID、复制引荐草稿、1-2 跳邻域聚焦与时间轴来源标注", () => {
    const graph = read("src/components/graph/RelationGraph.svelte");
    assert.doesNotMatch(graph, /\{person\.name\} · \{person\.docId\}/);
    assert.match(graph, /title=\{person\.docId\}/);
    assert.match(graph, /copyPathIntroDraft/);
    assert.match(graph, /wd1_graphCopyIntro/);
    assert.match(graph, /shortestGraphPathWithEdges\(snapshot\.graph, pathStart, pathEnd/);
    assert.match(graph, /neighborhoodHops = \$state<1 \| 2>\(2\)/);
    assert.match(graph, /wd1_graphNeighborhood/);
    assert.match(graph, /wd1_graphExitNeighborhood/);
    assert.match(graph, /wd1_graphHops1/);
    assert.match(graph, /wd1_graphHops2/);
    assert.match(graph, /wd1_timelineDateSources/);
    assert.match(graph, /resolveGraphNodeDates\(snapshot\.graph, sources\.origins, sources\.interactionEvents\)/);
});

test("D1-5 行动卡原因键包含完整原因标识，多纪念日/亲属生日投影不重复崩溃", () => {
    const dash = read("src/components/dashboard/DashboardView.svelte");
    assert.doesNotMatch(dash, /\{#each card\.reasons as reason \(reason\.kind \+ \(reason\.followUpId/);
    assert.match(dash, /\{#each card\.reasons as reason \(`\$\{reason\.kind\}\|\$\{reason\.followUpId \?\? ""\}\|\$\{reason\.dueDate \?\? ""\}\|\$\{reason\.label\}/);
});

test("D1 真核实拍修复：图谱工具栏/路径文案、详情锚点条、单一已保存视图条、纪念日分类标签", () => {
    const graph = read("src/components/graph/RelationGraph.svelte");
    assert.doesNotMatch(graph, /\.lvct-graph-view > \.lvct-graph-toolbar \{\s*display: grid;/);
    assert.match(graph, /function formatHopDetail\(/);
    assert.match(graph, /formatHopDetail\(hop\)/);
    const css = read("src/index.scss");
    assert.match(css, /\.lvct-graph-timeline-player \{[\s\S]*?flex-wrap: wrap;[\s\S]*?\.lvct-graph-timeline-archive-hint \{[\s\S]*?white-space: normal;/);
    assert.match(css, /\.lvct-detail__anchor-pill \{[\s\S]*?flex: 0 0 auto;/);
    assert.match(css, /\.lvct-detail__anchor-pill \{[\s\S]*?min-height: 32px;/);
    assert.match(css, /\.lvct-detail__anchor-pill::after \{[\s\S]*?height: 44px;/);
    const people = read("src/components/people/PeopleView.svelte");
    assert.equal((people.match(/lvct-people__savedviews-manage/g) ?? []).length, 1, "已保存视图条只保留 toolbar 下快捷芯片一处");
    const anniv = read("src/components/dashboard/AnniversariesHubDialog.svelte");
    assert.match(anniv, /ANNIVERSARY_CATEGORY_LABELS\[item\.category\]\?\.label/);
    assert.doesNotMatch(anniv, /ANNIVERSARY_CATEGORY_LABELS\.(acquaintance|wedding|work|memorial|other)\}/);
});

test("D1-6 联系人：单一组织区块/former 去重、要点就地编辑、项目打开文档、已存视图/批量节奏/查重忽略", () => {
    const add = read("src/components/people/AddPersonDialog.svelte");
    assert.match(add, /let orgHistoryOpen = \$state\(false\)/);
    assert.match(add, /wd1_addPersonExpandOrgHistory/);
    assert.match(add, /const existingUnitMembership = mergedMemberships\.find\(\(entry\) => entry\.orgDocId === quickUnitFormalDocId\)/);
    assert.match(add, /if \(existingUnitMembership\) \{[\s\S]{0,500}\} else \{[\s\S]{0,500}mergedMemberships\.unshift/);
    assert.equal((add.match(/aria-label=\{text\("formOrgGroup", "单位与组织经历"\)\}/g) ?? []).length, 1, "单位/组织经历应只有一个区块");

    const detail = readPersonDetailSources();
    assert.match(detail, /async function saveMemoryEdit/);
    assert.match(detail, /async function removeMemoryItem/);
    assert.match(detail, /wd1_memoryEdit/);
    assert.match(detail, /wd1_memoryDeleteTitle/);
    assert.match(detail, /handleOpenPersonDoc\(proj\.docId!\)/);
    assert.match(detail, /wd1_openLinkedDoc/);

    const people = read("src/components/people/PeopleView.svelte");
    assert.match(people, /lvct-people__savedviews--quick/);
    assert.match(people, /applySavedView\(view\)/);
    assert.match(people, /openBatchCadence/);
    assert.match(people, /batchCadenceChoice === "pause"[\s\S]{0,80}\{ days: 30, paused: true \}/);
    assert.match(people, /batchCadenceChoice === "clear"[\s\S]{0,40}\? null/);
    assert.match(people, /ignoredDuplicatePairKeys/);
    assert.match(people, /ignoreDuplicatePair\(pair\)/);
    assert.match(people, /restoreIgnoredDuplicatePairs/);
});

test("D1 i18n：全部 wd1_* 键 zh/en 对等、英文无中文且仅追加在词表末尾", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    const zhKeys = Object.keys(zh);
    const enKeys = Object.keys(en);
    assert.equal(zhKeys.length, enKeys.length);
    assert.deepEqual([...zhKeys].sort(), [...enKeys].sort(), "zh/en 键集合必须对等");
    const wd1Keys = zhKeys.filter((key) => key.startsWith("wd1_"));
    assert.ok(wd1Keys.length >= 70, "应追加全部 wd1_* 新文案键");
    assert.equal(wd1Keys.every((key) => typeof zh[key] === "string" && zh[key].trim().length > 0), true);
    assert.equal(wd1Keys.every((key) => typeof en[key] === "string" && en[key].trim().length > 0), true);
    assert.deepEqual(wd1Keys.filter((key) => /[\u3400-\u9fff]/.test(en[key])), [], "英文文案不允许残留中文");
    const zhFirstWd1 = zhKeys.indexOf(wd1Keys[0]);
    const enFirstWd1 = enKeys.indexOf(wd1Keys[0]);
    assert.deepEqual(zhKeys.slice(zhFirstWd1, zhFirstWd1 + wd1Keys.length), wd1Keys, "wd1_* 键应连续追加在中文词表末尾（其后允许后续波次继续追加）");
    assert.deepEqual(enKeys.slice(enFirstWd1, enFirstWd1 + wd1Keys.length), wd1Keys, "wd1_* 键应连续追加在英文词表末尾（其后允许后续波次继续追加）");
    assert.ok(zhKeys.slice(zhFirstWd1).every((key) => key.startsWith("wd1_") || key.startsWith("we1_") || key.startsWith("we2_") || key.startsWith("c3_") || key.startsWith("demoPeople") || key.startsWith("sandbox")), "词表末尾只应出现后续波次追加键");
});
