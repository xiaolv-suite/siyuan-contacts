import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
    buildDocumentSearchSql,
    escapeSqlLike,
} from "../src/domain/document-search.ts";
import {
    canShowQuickCreateAttendee,
    filterAttendeeCandidates,
    hasExactAttendeeName,
    normalizeManualDocId,
    shouldShowAttendeeMoreHint,
} from "../src/domain/occasion-attendees.ts";
import { resolveContactsChunkVersion } from "../src/domain/chunk-version.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");
const read = (rel: string) => readFileSync(path.join(SRC, rel), "utf8");
const dialog = read("components/OccasionDialog.svelte");
const peopleView = read("components/people/PeopleView.svelte");
const blocksApi = read("api/blocks.ts");
const chunkLoader = read("libs/chunk-loader.ts");
const zh = JSON.parse(readFileSync(path.join(ROOT, "public", "i18n", "zh-CN.json"), "utf8")) as Record<string, string>;
const en = JSON.parse(readFileSync(path.join(ROOT, "public", "i18n", "en.json"), "utf8")) as Record<string, string>;

const people = [
    { docId: "d1", name: "Alice", group: "客户" },
    { docId: "d2", name: "alice", group: "朋友" },
    { docId: "d3", name: "Bob", group: "同事" },
    { docId: "d4", name: "张三", group: "家人" },
] as any[];

test("参与人纯函数：模糊筛选大小写不敏感、空查询取前 N 位、不排除已选", () => {
    assert.deepEqual(filterAttendeeCandidates(people, "", 2).map((p) => p.name), ["Alice", "alice"]);
    assert.deepEqual(filterAttendeeCandidates(people, "ali").map((p) => p.name), ["Alice", "alice"]);
    assert.deepEqual(filterAttendeeCandidates(people, "ALI").map((p) => p.name), ["Alice", "alice"]);
    assert.deepEqual(filterAttendeeCandidates(people, "zzz"), []);
    assert.deepEqual(filterAttendeeCandidates(people, "张").map((p) => p.name), ["张三"]);
    assert.deepEqual(filterAttendeeCandidates(people, "", 0).length, 1);
});

test("参与人纯函数：完全同名判定大小写不敏感，快速新建行可见态不被创建中移除", () => {
    assert.equal(hasExactAttendeeName(people, "Alice"), true);
    assert.equal(hasExactAttendeeName(people, "ALICE"), true);
    assert.equal(hasExactAttendeeName(people, "  alice  "), true);
    assert.equal(hasExactAttendeeName(people, ""), false);
    assert.equal(hasExactAttendeeName(people, "Car"), false);

    assert.equal(canShowQuickCreateAttendee("Carol", people, true), true);
    assert.equal(canShowQuickCreateAttendee("ALICE", people, true), false);
    assert.equal(canShowQuickCreateAttendee("", people, true), false);
    assert.equal(canShowQuickCreateAttendee("Carol", people, false), false);
});

test("参与人纯函数：超过 12 人提示与手填文档 ID 空白归一", () => {
    assert.equal(shouldShowAttendeeMoreHint(20, 12), true);
    assert.equal(shouldShowAttendeeMoreHint(12, 12), false);
    assert.equal(shouldShowAttendeeMoreHint(20, 0), false);

    assert.equal(normalizeManualDocId(" 20261020120000-abcdefg "), "20261020120000-abcdefg");
    assert.equal(normalizeManualDocId("20261020120000-\nABCDEFG"), "");
    assert.equal(normalizeManualDocId("20261020120000-ab cd efg"), "20261020120000-abcdefg");
    assert.equal(normalizeManualDocId("not-a-doc-id"), "");
    assert.equal(normalizeManualDocId(""), "");
});

test("文档搜索 SQL：单引号/百分号/下划线/反斜杠转义与空查询/limit 钳制", () => {
    assert.equal(escapeSqlLike("O'Reilly"), "O''Reilly");
    assert.equal(escapeSqlLike("100%"), "100\\%");
    assert.equal(escapeSqlLike("a_b"), "a\\_b");
    assert.equal(escapeSqlLike("a\\b"), "a\\\\b");

    assert.equal(buildDocumentSearchSql("   "), null);
    const quoted = buildDocumentSearchSql("O'Reilly");
    assert.ok(quoted);
    assert.match(quoted.sql, /O''Reilly/);
    const percent = buildDocumentSearchSql("100%");
    assert.ok(percent);
    assert.match(percent.sql, /100\\%/);
    const underscore = buildDocumentSearchSql("a_b");
    assert.ok(underscore);
    assert.match(underscore.sql, /a\\_b/);
    const backslash = buildDocumentSearchSql("a\\b");
    assert.ok(backslash);
    assert.match(backslash.sql, /a\\\\b/);

    assert.equal(buildDocumentSearchSql("x", 0)?.limit, 1);
    assert.equal(buildDocumentSearchSql("x", 99)?.limit, 30);
    assert.equal(buildDocumentSearchSql("x", Number.NaN)?.limit, 12);
    const sql = buildDocumentSearchSql("x")!.sql;
    assert.match(sql, /^SELECT id, content, hpath FROM blocks/);
    assert.match(sql, /type='d'/);
    assert.doesNotMatch(sql, /\bINSERT\b|\bUPDATE\b|\bDELETE\b|setBlockAttrs/i);
});

test("OccasionDialog 结构：pointerdown 外部关闭、下拉文档流内联、创建中行保留", () => {
    assert.match(dialog, /document\.addEventListener\("pointerdown", handleOutside, true\)/);
    assert.match(dialog, /docPickerEl/);
    assert.doesNotMatch(dialog, /onfocusout=/);
    assert.match(dialog, /lvct-occ-dialog__person-card/);
    assert.match(dialog, /lvct-occ-dialog__new-panel/);
    assert.match(dialog, /lvct-occ-dialog__batch-panel/);
    assert.match(dialog, /data-batch-kind="match"/);
    assert.match(dialog, /data-batch-kind="new"/);
    assert.match(dialog, /\{#if canQuickCreate\}/);
    assert.match(dialog, /disabled=\{creatingAttendee \|\| submitting\}/);
    assert.match(dialog, /occCreatingPerson/);
    assert.match(dialog, /attendeeError/);
    assert.match(dialog, /docSearchError/);
    assert.match(dialog, /docResults\.length === 0 && !docSearchError/);
    assert.match(dialog, /onDestroy\(\(\) => \{[\s\S]*?docSearchSeq \+= 1/);

    // 键盘关闭：文档 Escape + focusin 离开 picker 自动收起
    assert.match(dialog, /document\.addEventListener\("focusin", handleFocusIn, true\)/);
    assert.match(dialog, /document\.removeEventListener\("focusin", handleFocusIn, true\)/);
    assert.match(dialog, /onkeydown=\{\(event\) => \{[\s\S]*?event\.key === "Escape"[\s\S]*?docPickerOpen = false/);

    // 创建期间不清空用户继续输入；initialDocId 先归一
    assert.match(dialog, /const initialDocSeed = normalizeManualDocId\(initialDocId\) \|\| initialDocId\.trim\(\)/);
});

test("懒分包版本：构建指纹优先、显式版本最高、旧版本回退兼容", () => {
    assert.equal(resolveContactsChunkVersion("2.0.0-explicit", "2026.12.7-build", "2026.12.7"), "2.0.0-explicit");
    assert.equal(resolveContactsChunkVersion(undefined, "2026.12.7-build", "2026.12.7"), "2026.12.7-build");
    assert.equal(resolveContactsChunkVersion(undefined, undefined, "2026.12.7"), "2026.12.7");
    assert.equal(resolveContactsChunkVersion("  ", "", undefined), "0.0.0");

    assert.match(chunkLoader, /resolveContactsChunkVersion\(/);
    assert.match(chunkLoader, /__LV_BUILD_ID__/);
    assert.match(chunkLoader, /typeof __LV_BUILD_ID__ !== "undefined" \? __LV_BUILD_ID__ : undefined/);
});

test("调用方与 i18n：PeopleView 注入服务，新增 key 中英文齐全", () => {
    assert.match(peopleView, /import \{ searchDocuments \} from "\.\.\/\.\.\/api\/blocks"/);
    assert.match(peopleView, /onSearchDocuments=\{searchDocuments\}/);
    assert.match(peopleView, /recentDocIds=\{Object\.keys\(recent\)\}/);
    assert.match(peopleView, /onListOccasions=\{onListOccasions\}/);
    assert.match(peopleView, /createContact\(\s*settings,/);
    assert.match(peopleView, /allowSameName: options\?\.allowSameName === true/);
    assert.match(peopleView, /savePersonLightweightOrgs\(undefined, settings, created\.docId/);
    assert.match(blocksApi, /buildDocumentSearchSql\(keyword, limit\)/);

    const keys = [
        "occAttendeeListAria", "occNoPeopleYet", "occAttendeesMoreHint",
        "occQuickCreatePerson", "occCreatingPerson", "occDocResultsAria",
        "occDocSearching", "occNoMatchingDocs", "occManualDocIdHint",
        "occManualDocId", "occClearSourceDoc", "occDocSearchFailed", "occRetryDocSearch",
    ];
    for (const key of keys) {
        assert.equal(typeof zh[key], "string", `zh-CN 缺少 ${key}`);
        assert.equal(typeof en[key], "string", `en 缺少 ${key}`);
    }
    // 旧值必须同步改为“搜索标题/路径或粘贴 ID”，避免覆盖组件 fallback
    assert.match(zh.occFieldSourceDoc, /关联思源笔记文档/);
    assert.match(zh.occSourceDocPlaceholder, /搜索文档标题\/路径/);
    assert.match(en.occSourceDocPlaceholder, /Search by title\/path/);
});
