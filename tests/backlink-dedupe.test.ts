/**
 * 人脉反馈 1：反链互动重复显示/重复转录回归
 * - 提及查询只取叶子文本块（p/h），不再同时命中列表项容器 i 与其内部段落 p；
 * - 历史已转录的容器块互动事件在读取投影侧按真实祖先关系去重，不改存储、不误合并。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
    dedupeBacklinkDerivedInteractions,
    collectAncestryLookupBlockIds,
} from "../src/domain/interaction-dedupe.ts";
import type { InteractionEvent } from "../src/domain/interactions.ts";
import { appendEvent, emptyStore, normalizeInteractionStore } from "../src/domain/interactions.ts";

const root = resolve(import.meta.dirname, "..");
const readSrc = (rel: string) => readFileSync(resolve(root, "src", rel), "utf8");

const PERSON = "20261219100000-person1";
const DOC = "20261219100000-note001";
const LIST_BLOCK = "20261219100001-lst0001";
const PARA_BLOCK = "20261219100002-para001";
const OTHER_PARA = "20261219100003-para002";

function evt(partial: Partial<InteractionEvent> & { id: string; personDocId: string }): InteractionEvent {
    return {
        occurredAt: 1000,
        localDate: "2026-12-19",
        source: "diary",
        type: "other",
        note: "和张三吃饭",
        ...partial,
    };
}

test("提及采集：只查询叶子块类型，列表项容器 i 不再与内部段落 p 同时命中", async () => {
    const executedSql: string[] = [];
    const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === "siyuan") {
                return {
                    shortCircuit: true,
                    url: "data:text/javascript," + encodeURIComponent(
                        `export function fetchPost(route, body, callback) { globalThis.__blTestFetch(route, body).then(callback); }`
                        + `\nexport function fetchSyncPost() { return { code: 0, data: null }; }`,
                    ),
                };
            }
            if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
                const candidate = new URL(specifier + ".ts", context.parentURL);
                if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
            }
            return nextResolve(specifier, context);
        },
    });
    (globalThis as any).__blTestFetch = async (route: string, body: { stmt?: string }) => {
        if (route !== "/api/query/sql") return { code: 0, msg: "", data: [] };
        const stmt = String(body?.stmt ?? "");
        executedSql.push(stmt);
        if (stmt.includes("FROM refs r")) {
            // 同一段落内显式双链；该段落同时也是提及命中块（应合并为一条双链卡片）
            return {
                code: 0,
                msg: "",
                data: [{
                    blockId: PARA_BLOCK,
                    rootId: DOC,
                    content: "今天和 ((20261219100000-person1 '张三')) 聊合作",
                    hpath: "/2026/12/19 日记",
                    docTitle: "2026-12-19 日记",
                    created: "20261219100002",
                    updated: "20261219100002",
                }],
            };
        }
        if (stmt.includes("SELECT alias FROM blocks")) return { code: 0, msg: "", data: [{ alias: "" }] };
        if (stmt.includes("FROM blocks") && stmt.includes("content LIKE")) {
            // 模拟真实思源：列表项容器 i 与内部段落 p 各有一行且 content 相同。
            // 修复前 SQL 同时允许 i/p → 返回两行；修复后只允许叶子块 → 只剩段落行。
            const allowsListContainer = /type IN \([^)]*'i'[^)]*\)/.test(stmt);
            const rows = allowsListContainer
                ? [
                    {
                        blockId: PARA_BLOCK,
                        rootId: DOC,
                        parentId: LIST_BLOCK,
                        type: "p",
                        content: "今天和 ((20261219100000-person1 '张三')) 聊合作",
                        hpath: "/2026/12/19 日记",
                        docTitle: "2026-12-19 日记",
                        created: "20261219100002",
                        updated: "20261219100002",
                    },
                    {
                        blockId: LIST_BLOCK,
                        rootId: DOC,
                        parentId: DOC,
                        type: "i",
                        content: "今天和 张三 聊合作",
                        hpath: "/2026/12/19 日记",
                        docTitle: "2026-12-19 日记",
                        created: "20261219100001",
                        updated: "20261219100001",
                    },
                ]
                : [{
                    blockId: PARA_BLOCK,
                    rootId: DOC,
                    parentId: LIST_BLOCK,
                    type: "p",
                    content: "今天和 ((20261219100000-person1 '张三')) 聊合作",
                    hpath: "/2026/12/19 日记",
                    docTitle: "2026-12-19 日记",
                    created: "20261219100002",
                    updated: "20261219100002",
                }];
            void OTHER_PARA;
            return { code: 0, msg: "", data: rows };
        }
        return { code: 0, msg: "", data: [] };
    };

    try {
        const { findPersonBacklinks } = await import(`../src/api/blocks.ts?blDedupe=${Date.now()}`);
        const items = await findPersonBacklinks(PERSON, "张三", 50, []);
        assert.equal(items.length, 1, "同一条列表段落反链只应返回一条，不能容器+段落显示两次");
        assert.equal(items[0].blockId, PARA_BLOCK);
        assert.equal(items[0].kind, "link", "双链与提及指向同一叶子块时合并为双链");
        const mentionSql = executedSql.find((s) => s.includes("content LIKE")) ?? "";
        assert.match(mentionSql, /WHERE type IN \('p', 'h'\)/);
        assert.doesNotMatch(mentionSql, /'i'/, "提及 SQL 不得再查询列表项容器 type='i'");
    } finally {
        hooks.deregister();
        delete (globalThis as any).__blTestFetch;
    }
});

test("提及采集：不同段落/不同列表项的反链各自独立，不被误合并", async () => {
    const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === "siyuan") {
                return {
                    shortCircuit: true,
                    url: "data:text/javascript," + encodeURIComponent(
                        `export function fetchPost(route, body, callback) { globalThis.__blTestFetch(route, body).then(callback); }\n`
                        + `export function fetchSyncPost() { return { code: 0, data: null }; }`,
                    ),
                };
            }
            if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
                const candidate = new URL(specifier + ".ts", context.parentURL);
                if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
            }
            return nextResolve(specifier, context);
        },
    });
    (globalThis as any).__blTestFetch = async (route: string, body: { stmt?: string }) => {
        if (route !== "/api/query/sql") return { code: 0, msg: "", data: [] };
        const stmt = String(body?.stmt ?? "");
        if (stmt.includes("SELECT alias FROM blocks")) return { code: 0, msg: "", data: [] };
        if (stmt.includes("FROM blocks") && stmt.includes("content LIKE")) {
            assert.doesNotMatch(stmt, /'i'/, "只允许叶子文本块");
            return {
                code: 0,
                msg: "",
                data: [
                    { blockId: OTHER_PARA, rootId: DOC, parentId: LIST_BLOCK, type: "p", content: "张三又发来报价", hpath: "/报价", docTitle: "报价", created: "20261219100003", updated: "20261219100003" },
                    { blockId: PARA_BLOCK, rootId: DOC, parentId: LIST_BLOCK, type: "p", content: "张三今天开会", hpath: "/会议", docTitle: "会议", created: "20261219100002", updated: "20261219100002" },
                ],
            };
        }
        return { code: 0, msg: "", data: [] };
    };
    try {
        const { findPersonBacklinks } = await import(`../src/api/blocks.ts?blDedupe2=${Date.now()}`);
        const items = await findPersonBacklinks(PERSON, "张三", 50, []);
        assert.deepEqual(new Set(items.map((i: any) => i.blockId)), new Set([PARA_BLOCK, OTHER_PARA]));
        assert.equal(items.length, 2);
    } finally {
        hooks.deregister();
        delete (globalThis as any).__blTestFetch;
    }
});

test("历史互动去重：容器块与后代段落同人同源同日各一条时，只保留叶子段落的互动", () => {
    const container = evt({ id: "e-list", personDocId: PERSON, externalRef: `block:${LIST_BLOCK}`, note: "和张三吃饭" });
    const leaf = evt({ id: "e-para", personDocId: PERSON, externalRef: `block:${PARA_BLOCK}`, note: "和张三吃饭" });
    const store = normalizeInteractionStore({
        schemaVersion: 1,
        events: [container, leaf],
        tombstones: [],
    });
    const lookup = collectAncestryLookupBlockIds(store.events);
    assert.deepEqual(new Set(lookup), new Set([LIST_BLOCK, PARA_BLOCK]));
    const kept = dedupeBacklinkDerivedInteractions(store.events, { [PARA_BLOCK]: [LIST_BLOCK, DOC] });
    assert.deepEqual(kept.map((e) => e.id), ["e-para"]);
    // 幂等：对结果再次投影不变
    assert.deepEqual(dedupeBacklinkDerivedInteractions(kept, { [PARA_BLOCK]: [LIST_BLOCK, DOC] }).map((e) => e.id), ["e-para"]);
});

test("历史互动去重：不同段落/不同日期/不同人物/不同来源或无祖先关系时一概保留", () => {
    const container = evt({ id: "e-list", personDocId: PERSON, externalRef: `block:${LIST_BLOCK}`, note: "和张三吃饭" });
    const sibling = evt({ id: "e-para2", personDocId: PERSON, externalRef: `block:${OTHER_PARA}`, note: "和张三吃饭" });
    const otherDay = evt({ id: "e-day", personDocId: PERSON, externalRef: `block:${PARA_BLOCK}`, note: "和张三吃饭", localDate: "2026-12-18" });
    const otherPerson = evt({ id: "e-person", personDocId: "20261219100000-person2", externalRef: `block:${PARA_BLOCK}`, note: "和张三吃饭" });
    const manual = evt({ id: "e-manual", personDocId: PERSON, source: "manual", note: "和张三吃饭" });
    const events = [container, sibling, otherDay, otherPerson, manual];
    const kept = dedupeBacklinkDerivedInteractions(events, {});
    assert.deepEqual(kept.map((e) => e.id), events.map((e) => e.id), "无祖先证据时不得丢数据");
    const kept2 = dedupeBacklinkDerivedInteractions(events, { [OTHER_PARA]: [DOC], [PARA_BLOCK]: [DOC] });
    assert.deepEqual(kept2.map((e) => e.id), events.map((e) => e.id), "兄弟段落/不同日期/不同人物/手动记录不得误合并");
});

test("历史互动去重：读取投影只改展示，不写回或墓碑化 store", () => {
    const leaf = evt({ id: "e-para", personDocId: PERSON, externalRef: `block:${PARA_BLOCK}` });
    const container = evt({ id: "e-list", personDocId: PERSON, externalRef: `block:${LIST_BLOCK}` });
    const next = appendEvent(appendEvent(emptyStore(), leaf), container);
    assert.equal(next.events.length, 2, "存储层保持独立事件");
    const kept = dedupeBacklinkDerivedInteractions(next.events, { [PARA_BLOCK]: [LIST_BLOCK] });
    assert.equal(kept.length, 1);
    assert.equal(next.events.length, 2, "读取去重不得修改原始事件数组");
    assert.equal(next.tombstones.length, 0, "不得生成墓碑");
});

test("历史互动去重：祖先链查询只读 blocks、SQL 只含严格校验 ID，失败安全降级为空", async () => {
    const calls: string[] = [];
    let fail = false;
    const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === "siyuan") {
                return {
                    shortCircuit: true,
                    url: "data:text/javascript," + encodeURIComponent(
                        `export function fetchPost(route, body, callback) { globalThis.__blTestFetch(route, body).then(callback); }\n`
                        + `export function fetchSyncPost() { return { code: 0, data: null }; }`,
                    ),
                };
            }
            if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
                const candidate = new URL(specifier + ".ts", context.parentURL);
                if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
            }
            return nextResolve(specifier, context);
        },
    });
    (globalThis as any).__blTestFetch = async (route: string, body: { stmt?: string }) => {
        const stmt = String(body?.stmt ?? "");
        calls.push(stmt);
        if (fail) return { code: -1, msg: "boom", data: null };
        assert.equal(route, "/api/query/sql");
        assert.match(stmt, /^SELECT id, parent_id FROM blocks WHERE id IN \(/);
        if (stmt.includes(`'${PARA_BLOCK}'`)) return { code: 0, msg: "", data: [{ id: PARA_BLOCK, parent_id: LIST_BLOCK }] };
        if (stmt.includes(`'${LIST_BLOCK}'`)) return { code: 0, msg: "", data: [{ id: LIST_BLOCK, parent_id: DOC }] };
        return { code: 0, msg: "", data: [{ id: DOC, parent_id: "" }] };
    };
    try {
        const { loadBlockAncestorIndex } = await import(`../src/api/blocks.ts?blAnc=${Date.now()}`);
        const map = await loadBlockAncestorIndex([PARA_BLOCK, "bad' OR '1'='1", PARA_BLOCK]);
        assert.deepEqual(map[PARA_BLOCK], [LIST_BLOCK, DOC]);
        assert.doesNotMatch(calls[0], /bad' OR/, "非法块 ID 不得进入 SQL");
        fail = true;
        const degraded = await loadBlockAncestorIndex([PARA_BLOCK]);
        assert.deepEqual(degraded, {}, "祖先查询失败不得抛错阻断洞察");
        const empty = await loadBlockAncestorIndex(["", "invalid"]);
        assert.deepEqual(empty, {});
    } finally {
        hooks.deregister();
        delete (globalThis as any).__blTestFetch;
    }
});

test("洞察接线：loadPersonInsights 读取投影前应用兼容去重，且不改动渲染契约", () => {
    const insightsSrc = readSrc("services/insights.ts");
    assert.match(insightsSrc, /collectAncestryLookupBlockIds\(candidateEvents\)/);
    assert.match(insightsSrc, /loadBlockAncestorIndex\(ancestryIds\)/);
    assert.match(insightsSrc, /dedupeBacklinkDerivedInteractions\(candidateEvents, ancestorIndex\)/);
    assert.match(insightsSrc, /findPersonBacklinks\(docId,\s*currentName,\s*50,\s*pluginAliases\)/);
    assert.match(insightsSrc, /buildTimeline\(liveEvents,\s*docId\)/);
});
