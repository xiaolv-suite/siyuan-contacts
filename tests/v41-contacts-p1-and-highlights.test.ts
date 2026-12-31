/**
 * v4.1 小驴人脉 P1 清零 + 2 大高 ROI 亮点 TDD 回归测试
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readPersonDetailSources } from "./person-detail-sources.ts";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

function readSrc(rel: string): string {
    return fs.readFileSync(path.join(SRC, rel), "utf8");
}

function setTestWindow(win: Record<string, any>): void {
    const g = globalThis as any;
    if (!win.__LV_KIT_CHUNKS__) win.__LV_KIT_CHUNKS__ = g.__LV_KIT_CHUNKS__;
    if (g.__LV_KIT_CHUNK_INSTANCES__ && !win.__LV_KIT_CHUNK_INSTANCES__) win.__LV_KIT_CHUNK_INSTANCES__ = g.__LV_KIT_CHUNK_INSTANCES__;
    g.window = win;
}

// 注册轻量 siyuan 与 .ts 解析钩子，以便直接实例化真实服务层做端到端契约测试
interface KernelCall {
    route: string;
    body: Record<string, any>;
}

const kernelCalls: KernelCall[] = [];
let kernelHandler: (route: string, body: Record<string, any>) => any = () => ({ code: 0, msg: "", data: null });

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return { url: "virtual:siyuan-v41-test", shortCircuit: true };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const parentDir = path.dirname(fileURLToPath(context.parentURL));
            const candidate = path.resolve(parentDir, specifier);
            if (!fs.existsSync(candidate) && fs.existsSync(`${candidate}.ts`)) {
                // 必须与 Node 自身解析出的 file: URL 完全一致（POSIX 上手工拼 file:/// 会多出斜杠，
                // 导致同一模块被加载两份、模块级缓存互不可见，测试隔离失效）。
                return { url: pathToFileURL(`${candidate}.ts`).href, shortCircuit: true };
            }
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url === "virtual:siyuan-v41-test") {
            return {
                format: "module",
                shortCircuit: true,
                source: `
                    export class Plugin {}
                    export function fetchPost(route, body, cb, _headers, fail) {
                        Promise.resolve(globalThis.__v41ContactsKernel(route, body))
                            .then((res) => {
                                if (res && res.__kernelTransportError) {
                                    fail(new Error(String(res.__kernelTransportError)));
                                    return;
                                }
                                cb(res);
                            })
                            .catch((err) => cb({ code: -1, msg: err?.message || String(err), data: null }));
                    }
                    export async function fetchSyncPost(route, body) {
                        return await globalThis.__v41ContactsKernel(route, body);
                    }
                    export function showMessage() {}
                    export function openTab() {}
                    export function openMobileFileById() {}
                    export class Dialog { constructor() {} destroy() {} }
                    export class Setting { constructor() {} addItem() {} }
                    export class Menu { addItem() {} open() {} }
                `,
            };
        }
        if (url.endsWith(".ts")) {
            const filePath = fileURLToPath(url);
            const source = fs.readFileSync(filePath, "utf8");
            const transpiled = ts.transpileModule(source, {
                compilerOptions: {
                    module: ts.ModuleKind.ESNext,
                    target: ts.ScriptTarget.ES2022,
                    moduleResolution: ts.ModuleResolutionKind.Bundler,
                    esModuleInterop: true,
                },
                fileName: filePath,
            });
            return { format: "module", shortCircuit: true, source: transpiled.outputText };
        }
        return nextLoad(url, context);
    },
});

(globalThis as any).__v41ContactsKernel = (route: string, body: Record<string, any> = {}) => {
    kernelCalls.push({ route, body });
    return kernelHandler(route, body);
};

const prevGlobalKitChunks = (globalThis as any).__LV_KIT_CHUNKS__;
{
    const compassSrc = fs.readFileSync(path.join(ROOT, "public", "lv-kit-compass.js"), "utf8");
    const compassCtx: any = {
        console,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        Promise,
        Error,
        TypeError,
        Object,
        Array,
        Map,
        Set,
        JSON,
        Math,
        Date,
        RegExp,
        Number,
        String,
        Boolean,
        Symbol,
        URL,
        CustomEvent: class { type: string; detail: any; constructor(type: string, init?: any) { this.type = type; this.detail = init?.detail; } },
        Event: class { type: string; constructor(type: string) { this.type = type; } },
    };
    compassCtx.globalThis = compassCtx;
    compassCtx.window = compassCtx;
    vm.createContext(compassCtx);
    vm.runInContext(compassSrc, compassCtx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, "public", "lv-kit-compass-daily.js"), "utf8"), compassCtx);
    (globalThis as any).__LV_KIT_CHUNKS__ = {
        ...(prevGlobalKitChunks || {}),
        "lv-kit-compass": compassCtx.__LV_KIT_CHUNKS__["lv-kit-compass"],
        "lv-kit-compass-daily": compassCtx.__LV_KIT_CHUNKS__["lv-kit-compass-daily"],
    };
}
const { invalidateTodayDailyNoteCache } = await import("../src/libs/lv-notice-kit.ts");
test.after(() => {
    if (prevGlobalKitChunks === undefined) delete (globalThis as any).__LV_KIT_CHUNKS__;
    else (globalThis as any).__LV_KIT_CHUNKS__ = prevGlobalKitChunks;
});

test("P1-1 · recordInteraction 必须以 recordResult.recorded 门控日记追加，且 eventId 统一取 recordResult.event?.id", async () => {
    const facadeSrc = readSrc("services/contact-facade-methods.ts");
    assert.equal(facadeSrc.includes("store.events[recordResult.store.events.length - 1]"), false, "不得再从 store.events 末尾猜测 eventId");
    assert.match(facadeSrc, /recordResult\.event\?\.id/);
    assert.match(facadeSrc, /recordResult\.recorded/);

    const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
    kernelCalls.length = 0;
    const storage = new Map<string, any>();
    const personDocId = "20261130000001-person1";
    const dailyDocId = "20261130000001-daily01";
    const notebookId = "20261130000001-nb00001";
    let insertedSeq = 0;

    invalidateTodayDailyNoteCache();
    kernelHandler = (route, body) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: notebookId, name: "工作本", closed: false }] } };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt || "");
            if (stmt.includes("custom-dailynote-20261130")) {
                return { code: 0, msg: "", data: [{ id: dailyDocId, hpath: "/daily note/2026/11/2026-11-30", ial: "{: custom-dailynote-20261130=\"1\"}", box: notebookId }] };
            }
            if (stmt.includes("custom-xiaolv-diary-zone")) {
                return { code: 0, msg: "", data: [] };
            }
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/filetree/getIDsByHPath") {
            return { code: 0, msg: "", data: [dailyDocId] };
        }
        if (route === "/api/block/getChildBlocks") {
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            insertedSeq += 1;
            return { code: 0, msg: "", data: [{ doOperations: [{ id: `20261130000002-blk000${insertedSeq}`, action: "insert" }] }] };
        }
        if (route === "/api/attr/setBlockAttrs") {
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/sqlite/flushTransaction") {
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };

    const fakeFacade: any = {
        lifecycleToken: { isAlive: () => true },
        settings: {
            notebookId,
            notebookName: "人脉",
            hostDocId: "20261130000001-host001",
            dbBlockId: "20261130000001-db00001",
            avId: "20261130000001-av00001",
            fieldMap: { name: "k1", phone: "k2", wechat: "k3", email: "k4", website: "k5", birthday: "k6", group: "k7", tags: "k8", related: "k9" },
            checkinItemId: "checkin-1",
        },
        async loadData(key: string) {
            return storage.get(key) ?? null;
        },
        async saveData(key: string, val: any) {
            storage.set(key, val);
        },
        async listContacts() {
            return [{ docId: personDocId, itemId: "item-1", name: "张三", group: "朋友", tags: [], relatedItemIds: [] }];
        },
        recordInteraction: contactFacadeMethods.recordInteraction,
        deleteInteraction: contactFacadeMethods.deleteInteraction,
    };

    // 首次写入：应当追加日记，且事件 ID 与新事件一致
    await fakeFacade.recordInteraction(personDocId, "合作沟通", "meeting", {
        source: "manual",
        externalRef: "ext-dedup-001",
        skipDocSync: true,
        occurredAt: new Date("2026-11-30T10:00:00").getTime(),
    });
    const firstInsertCalls = kernelCalls.filter((c) => c.route === "/api/block/insertBlock" || c.route === "/api/block/appendBlock");
    const firstAttrCalls = kernelCalls.filter((c) => c.route === "/api/attr/setBlockAttrs");
    assert.ok(firstInsertCalls.length >= 1, "首次记录互动应追加思源日记");
    const storedEvents = storage.get("interaction-events.json")?.events ?? [];
    assert.equal(storedEvents.length, 1);
    const createdEventId = storedEvents[0].id;
    assert.ok(firstAttrCalls.some((c) => c.body.attrs?.["custom-lvct-event-id"] === createdEventId), "日记属性应携带新创建的 eventId");

    // 幂等重复写入：recorded=false，严禁再次追加思源日记
    kernelCalls.length = 0;
    await fakeFacade.recordInteraction(personDocId, "合作沟通", "meeting", {
        source: "manual",
        externalRef: "ext-dedup-001",
        skipDocSync: true,
        occurredAt: new Date("2026-11-30T10:00:00").getTime(),
    });
    const dupInsertCalls = kernelCalls.filter((c) => c.route === "/api/block/insertBlock" || c.route === "/api/block/appendBlock");
    assert.equal(dupInsertCalls.length, 0, "幂等去重拒绝时绝不得重复写思源日记");
});

test("P1-2 · removeDailyNoteInteractionByEventId 查询限定 source 并在读回校验归属后再 deleteBlock", async () => {
    const { removeDailyNoteInteractionByEventId } = await import("../src/services/diary.ts");
    const eventId = "20261130000009-evt0001";
    const foreignBlockId = "20261130000009-for0001";
    const ownBlockId = "20261130000009-own0001";

    // 场景 A：即使 SQL 命中，读回属性若非 siyuan-contacts 归属，严禁 deleteBlock
    kernelCalls.length = 0;
    let lastSqlStmt = "";
    let attrReadCalled = false;
    kernelHandler = (route, body) => {
        if (route === "/api/query/sql") {
            lastSqlStmt = String(body.stmt || "");
            return { code: 0, msg: "", data: [{ id: foreignBlockId, ial: `{: id="${foreignBlockId}" custom-lv-source="siyuan-glean" custom-lvct-event-id="${eventId}"}` }] };
        }
        if (route === "/api/attr/getBlockAttrs") {
            attrReadCalled = true;
            return { code: 0, msg: "", data: { id: foreignBlockId, "custom-lv-source": "siyuan-glean", "custom-lvct-event-id": eventId } };
        }
        return { code: 0, msg: "", data: null };
    };
    const deletedForeign = await removeDailyNoteInteractionByEventId(eventId);
    assert.match(lastSqlStmt, /custom-lv-life-source="siyuan-contacts"/, "SQL 查询必须显式限定 custom-lv-life-source=\"siyuan-contacts\"");
    assert.equal(attrReadCalled, true, "必须读回属性校验归属");
    assert.equal(deletedForeign, false, "非本插件归属的日记块不得被删除");
    assert.equal(kernelCalls.some((c) => c.route === "/api/block/deleteBlock"), false, "归属校验不通过时禁止调用 deleteBlock");

    // 场景 B：读回属性确认归属 siyuan-contacts 且 eventId 匹配，允许执行 deleteBlock
    kernelCalls.length = 0;
    kernelHandler = (route) => {
        if (route === "/api/query/sql") {
            return { code: 0, msg: "", data: [{ id: ownBlockId, ial: `{: id="${ownBlockId}" custom-lv-source="siyuan-contacts" custom-lvct-event-id="${eventId}"}` }] };
        }
        if (route === "/api/attr/getBlockAttrs") {
            return { code: 0, msg: "", data: { id: ownBlockId, "custom-lv-source": "siyuan-contacts", "custom-lvct-event-id": eventId } };
        }
        return { code: 0, msg: "", data: null };
    };
    const deletedOwn = await removeDailyNoteInteractionByEventId(eventId);
    assert.equal(deletedOwn, true);
    const delCalls = kernelCalls.filter((c) => c.route === "/api/block/deleteBlock");
    assert.equal(delCalls.length, 1);
    assert.equal(delCalls[0].body.id, ownBlockId);
});

test("P1-3 · PersonDetail 删除分支统一走 removeContactToTrash 30 天回收站，不再直调 deleteBlock", () => {
    const detailSrc = readPersonDetailSources();
    assert.equal(detailSrc.includes("deleteBlock("), false, "PersonDetail 不得绕过回收站直调 deleteBlock");
    assert.match(detailSrc, /onRemoveContactToTrash/);
    assert.match(detailSrc, /detailRemoveConfirmHint/);
});

test("P1-4 · init.ts 加密笔记本 openNotebook 后改用 retryWhileDocMetadataNotReady 轮询替代固定 sleep(1200)", async () => {
    const initSrc = readSrc("services/init.ts");
    assert.equal(initSrc.includes("setTimeout(resolve, 1200)"), false, "init.ts 不得再使用固定 sleep(1200)");
    assert.match(initSrc, /retryWhileDocMetadataNotReady/);

    const { inspectWorkspace } = await import("../src/services/init.ts");
    kernelCalls.length = 0;
    let docListAttempts = 0;
    const nbId = "20261130000010-encnb01";

    kernelHandler = (route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: nbId, name: "加密人脉本", closed: true }] } };
        }
        if (route === "/api/notebook/openNotebook") {
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/filetree/listDocsByPath") {
            docListAttempts += 1;
            if (docListAttempts < 3) {
                return { code: -1, msg: "document metadata is not ready", data: null };
            }
            return { code: 0, msg: "", data: { files: [] } };
        }
        if (route === "/api/query/sql") {
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: null };
    };

    const snapshot = await inspectWorkspace("加密人脉本");
    assert.equal(snapshot.notebook?.id, nbId);
    assert.ok(docListAttempts >= 3, "openNotebook 后应通过 retryWhileDocMetadataNotReady 轮询就绪");
    assert.ok(kernelCalls.some((c) => c.route === "/api/notebook/openNotebook" && c.body.notebook === nbId));
});

test("亮点① · RelationGraph 消除全量 JSON.stringify 重建与重排，走单实例增量显隐", async () => {
    const graphSrc = readSrc("components/graph/RelationGraph.svelte");
    assert.equal(graphSrc.includes("JSON.stringify(displayGraph)"), false, "不得再使用 JSON.stringify(displayGraph) 触发整图销毁重建");
    assert.match(graphSrc, /lvct-graph-hidden/);
    assert.match(graphSrc, /computeGraphTopologyDiff/);
    assert.match(graphSrc, /computeGraphVisibilityState/);

    const { computeGraphTopologyDiff, computeGraphVisibilityState, graphEdgeElementId } = await import("../src/domain/graph-incremental.ts");
    const fullGraph = {
        nodes: [
            { id: "n1", label: "张三", group: "朋友", degree: 1, kind: "person" as const },
            { id: "n2", label: "李四", group: "同事", degree: 1, kind: "person" as const },
        ],
        edges: [{ source: "n1", target: "n2", kind: "related" as const }],
    };
    const eId = graphEdgeElementId(fullGraph.edges[0]);
    const diffSameTopo = computeGraphTopologyDiff(new Set(["n1", "n2"]), new Set([eId]), fullGraph);
    assert.equal(diffSameTopo.topologyChanged, false, "相同拓扑不应触发布局重建");
    assert.equal(diffSameTopo.addedNodes.length, 0);
    assert.equal(diffSameTopo.removedNodeIds.length, 0);

    const diffAdded = computeGraphTopologyDiff(new Set(["n1"]), new Set(), fullGraph);
    assert.equal(diffAdded.topologyChanged, true);
    assert.deepEqual(diffAdded.addedNodes.map((n) => n.id), ["n2"]);
    assert.deepEqual(diffAdded.addedEdges.map((e) => graphEdgeElementId(e)), [eId]);

    const vis = computeGraphVisibilityState({ nodes: [fullGraph.nodes[0]], edges: [] });
    assert.equal(vis.visibleNodeIds.has("n1"), true);
    assert.equal(vis.visibleNodeIds.has("n2"), false);
    assert.equal(vis.visibleEdgeIds.has(eId), false);
});

test("亮点② · 会前 3 分钟破冰首屏卡片：含头像/关系圈、最近 3 条互动、偏好禁忌、个性开场白一键复制且零 :has(", async () => {
    const { buildPreMeetingBrief } = await import("../src/domain/pre-meeting-brief.ts");
    const brief = buildPreMeetingBrief({
        person: {
            docId: "20261130000020-p000001",
            itemId: "item-p1",
            name: "林清风",
            group: "合作伙伴",
            tags: ["AI", "杭州"],
            relatedItemIds: [],
        },
        relationshipLabel: "项目架构师",
        socialPreferences: [
            { id: "sp-1", personDocId: "20261130000020-p000001", category: "beverage", content: "手冲耶加雪菲", isTaboo: false, createdAt: 0, updatedAt: 0 },
            { id: "sp-2", personDocId: "20261130000020-p000001", category: "taboos", content: "对海鲜过敏", isTaboo: true, createdAt: 0, updatedAt: 0 },
        ],
        timeline: [
            { eventId: "ev1", localDate: "2026-11-28", occurredAt: new Date("2026-11-28T12:00:00").getTime(), type: "meal", note: "聊了本地知识库落地方案", groupSize: 2, source: "manual" },
            { eventId: "ev2", localDate: "2026-11-15", occurredAt: new Date("2026-11-15T12:00:00").getTime(), type: "call", note: "对齐 Q4 里程碑", groupSize: 1, source: "manual" },
            { eventId: "ev3", localDate: "2026-11-01", occurredAt: new Date("2026-11-01T12:00:00").getTime(), type: "meeting", note: "西湖边咖啡初识", groupSize: 1, source: "manual" },
            { eventId: "ev4", localDate: "2026-10-10", occurredAt: new Date("2026-10-10T12:00:00").getTime(), type: "message", note: "早期联系", groupSize: 1, source: "manual" },
        ],
        topics: [{ id: "tp-1", text: "问下新插件上架进展", createdAt: 1 }],
        nowTime: new Date("2026-11-30T10:00:00").getTime(),
    });

    assert.equal(brief.recentInteractions.length, 3, "必须聚合最近 3 条互动摘要");
    assert.ok(brief.recentInteractions[0].summary.includes("聊了本地知识库落地方案"));
    assert.ok(brief.taboos.some((t) => t.includes("对海鲜过敏")));
    assert.ok(brief.dietAndPreferences.some((p) => p.includes("手冲耶加雪菲")));
    assert.ok(brief.icebreakerOpener.length > 8, "必须生成可一键复制的个性化开场白");
    assert.ok(brief.relationshipCircle.includes("合作伙伴"));

    const cardPath = path.join(SRC, "components/people/PreMeetingIcebreakerCard.svelte");
    assert.equal(fs.existsSync(cardPath), true, "应存在 PreMeetingIcebreakerCard.svelte 组件");
    const cardSrc = fs.readFileSync(cardPath, "utf8");
    assert.match(cardSrc, /recentInteractions/);
    assert.match(cardSrc, /icebreakerOpener/);
    assert.match(cardSrc, /copyPlainText/);
    assert.equal(cardSrc.includes(":has("), false);

    const detailSrc = readPersonDetailSources();
    assert.match(detailSrc, /PreMeetingIcebreakerCard/);

    const compiled = sass.compile(path.join(SRC, "index.scss"), { style: "compressed" }).css;
    assert.equal((compiled.match(/:has\(/g) ?? []).length, 0, "index.scss 编译后不得出现 :has(");
});


test("P0 diary lookup · strict notebook scope and exact marker/path only", async () => {
    const { findDailyNoteDocument } = await import("../src/api/blocks.ts");
    const notebookId = "20261130000001-nb00001";
    const targetDoc = "20261130000001-daily01";
    const ordinaryDoc = "20261130000001-ordnry1";
    const date = "2026-11-30";
    let sql: string[] = [];
    let rows: any[] = [];
    kernelCalls.length = 0;
    kernelHandler = (route, body) => {
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt || "");
            sql.push(stmt);
            return { code: 0, msg: "", data: stmt.includes("hpath='") ? rows : rows };
        }
        if (route === "/api/notebook/getNotebookConf") {
            assert.equal(body.notebook, notebookId);
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/01/02"}}' } } };
        }
        return { code: 0, msg: "", data: null };
    };

    assert.equal(await findDailyNoteDocument(undefined, date), null);
    assert.equal(kernelCalls.length, 0, "missing notebook must fail closed without querying globally");

    rows = [{ id: ordinaryDoc, hpath: "/meetings/2026-11-30 client call", ial: "{}", box: notebookId }];
    assert.equal(await findDailyNoteDocument(notebookId, date), null, "a date inside a title/path is not a daily note");
    assert.ok(sql.every((stmt) => stmt.includes(`box='${notebookId}'`)), "every query is constrained to the selected notebook");
    assert.ok(sql.every((stmt) => !/OR\s+box|WHERE\s+type='d'\s+AND\s+\(/i.test(stmt)), "no global fallback query");

    sql = [];
    rows = [{ id: targetDoc, hpath: "/custom/diary", ial: `{: custom-dailynote-20261130=\"1\"}`, box: notebookId }];
    assert.deepEqual(await findDailyNoteDocument(notebookId, date), { docId: targetDoc, hpath: "/custom/diary" });

    sql = [];
    rows = [{ id: targetDoc, hpath: "/daily/2026/11/30", ial: "{}", box: notebookId }];
    assert.deepEqual(await findDailyNoteDocument(notebookId, date), { docId: targetDoc, hpath: "/daily/2026/11/30" });
    assert.ok(sql.some((stmt) => stmt.includes("hpath='/daily/2026/11/30'")), "path fallback compares the complete configured normalized hpath exactly");
});


test("P0 diary create · unknown result is same-notebook recovery only and never retries another notebook", async () => {
    invalidateTodayDailyNoteCache();
    const { appendInteractionToDailyNote, DailyNoteCreateUnknownError } = await import("../src/services/diary.ts");
    const notebookId = "20261130000001-nb00001";
    const otherNotebookId = "20261130000001-nb00002";
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    let createCalls: any[] = [];
    let listCalls = 0;
    kernelCalls.length = 0;
    kernelHandler = (route, body) => {
        if (route === "/api/notebook/lsNotebooks") {
            listCalls++;
            return { code: 0, msg: "", data: { notebooks: [
                { id: notebookId, name: "工作本", closed: false },
                { id: otherNotebookId, name: "另一本", closed: false },
            ] } };
        }
        if (route === "/api/filetree/createDailyNote") {
            createCalls.push(body);
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/01/02"}}' } } };
        }
        if (route === "/api/filetree/getIDsByHPath") return { code: 0, msg: "", data: [] };
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        return { code: 0, msg: "", data: null };
    };
    let unknownError: unknown;
    try {
        await appendInteractionToDailyNote(notebookId, {
            personDocId: "20261130000001-person1", personName: "张三", localDate: date,
        });
    } catch (error) { unknownError = error; }
    assert.ok(unknownError instanceof DailyNoteCreateUnknownError, `expected unknown write result; calls=${JSON.stringify(kernelCalls.map((c) => c.route))}`);
    assert.equal(createCalls.length, 1, "unknown write result must not be replayed");
    assert.equal(createCalls[0].notebook, notebookId, "only the selected notebook may receive createDailyNote");
    assert.equal(createCalls.some((call) => call.notebook === otherNotebookId), false, "must never cross-notebook retry");
    assert.ok(listCalls >= 0);
});

test("P0 diary create · explicit kernel rejection is not classified as unknown and still creates once", async () => {
    invalidateTodayDailyNoteCache();
    const { appendInteractionToDailyNote, DailyNoteCreateUnknownError } = await import("../src/services/diary.ts");
    const notebookId = "20261130000001-nb00001";
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    let createCalls = 0;
    kernelCalls.length = 0;
    kernelHandler = (route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: notebookId, name: "工作本", closed: false }] } };
        }
        if (route === "/api/filetree/createDailyNote") {
            createCalls++;
            return { code: -1, msg: "permission denied", data: null };
        }
        if (route === "/api/filetree/getIDsByHPath") return { code: 0, msg: "", data: [] };
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/01/02"}}' } } };
    };
    let explicitError: unknown;
    try {
        await appendInteractionToDailyNote(notebookId, {
            personDocId: "20261130000001-person1", personName: "张三", localDate: date,
        });
    } catch (error) { explicitError = error; }
    assert.ok(!(explicitError instanceof DailyNoteCreateUnknownError));

    assert.equal(createCalls, 1);
});

test("P0 diary create · response-lost after commit recovers the exact same-notebook daily note without replay", async () => {
    invalidateTodayDailyNoteCache();
    const { appendInteractionToDailyNote } = await import("../src/services/diary.ts");
    const notebookId = "20261130000001-nb00001";
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const compact = date.replace(/-/g, "");
    const dailyDocId = `${compact}000001-daily02`;
    let createCalls = 0;
    let insertCalls = 0;
    let committed = false;
    kernelCalls.length = 0;
    kernelHandler = (route, body) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: notebookId, name: "工作本", closed: false }] } };
        }
        if (route === "/api/filetree/createDailyNote") {
            createCalls++;
            committed = true;
            // Simulate a committed daily note whose response is lost/decoded as an internal error.
            return { __kernelTransportError: "response lost after committed daily note" };
        }
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/01/02"}}' } } };
        }
        if (route === "/api/filetree/getIDsByHPath") {
            return { code: 0, msg: "", data: committed ? [dailyDocId] : [] };
        }
        if (route === "/api/sync/getSyncInfo") {
            // KIT-02：宿主 synced 已是毫秒；旧秒级桩统一归一，避免 isTodayCloudSyncStale 误判
            return { code: 0, msg: "", data: { synced: Date.now() } };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt || "");
            if (stmt.includes("count(1) as cnt")) {
                return { code: 0, msg: "", data: [{ cnt: committed ? 1 : 0 }] };
            }
            if (stmt.includes(`custom-dailynote-${compact}`) && committed) {
                return { code: 0, msg: "", data: [{ id: dailyDocId, hpath: `/daily/${date}`, ial: `{: custom-dailynote-${compact}=\\"1\\"}`, box: notebookId }] };
            }
            if (stmt.includes("custom-xiaolv-diary-zone")) return { code: 0, msg: "", data: [] };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/block/getChildBlocks") {
            return { code: 0, msg: "", data: [{ id: "20261130000002-zone1", type: "h", subtype: "h4", ial: '{: custom-lv-diary-zone="1"}' }] };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            insertCalls++;
            return { code: 0, msg: "", data: [{ doOperations: [{ id: "20261130000002-blk0001", action: "insert" }] }] };
        }
        if (route === "/api/attr/setBlockAttrs" || route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        return { code: 0, msg: "", data: null };
    };
    const result = await appendInteractionToDailyNote(notebookId, {
        personDocId: "20261130000001-person1", personName: "张三", localDate: date,
    });
    assert.equal(result?.dailyDocId, dailyDocId, "must reuse the committed document found by same-notebook exact marker");
    assert.equal(createCalls, 1, "response-lost recovery must not replay createDailyNote");
    assert.equal(insertCalls, 1, "recovered document remains writable for the requested interaction");
    assert.equal(kernelCalls.some((call) => call.route === "/api/filetree/createDailyNote" && call.body.notebook !== notebookId), false);
});

test("P0 diary create · non-permission kernel error without same-notebook evidence stays unknown", async () => {
    invalidateTodayDailyNoteCache();
    const { appendInteractionToDailyNote, DailyNoteCreateUnknownError } = await import("../src/services/diary.ts");
    const notebookId = "20261130000001-nb00001";
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    let createCalls = 0;
    let committed = false;
    kernelCalls.length = 0;
    kernelHandler = (route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: notebookId, name: "工作本", closed: false }] } };
        }
        if (route === "/api/filetree/createDailyNote") {
            createCalls++;
            committed = true;
            return { code: -1, msg: "database internal error", data: null };
        }
        if (route === "/api/filetree/getIDsByHPath") {
            return committed ? { code: -1, msg: "readback unavailable", data: null } : { code: 0, msg: "", data: [] };
        }
        if (route === "/api/query/sql") {
            if (committed) return { code: -1, msg: "database readback unavailable", data: null };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/notebook/getNotebookConf") return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: `/daily/${date}` } } };
        return { code: 0, msg: "", data: null };
    };
    let caught: unknown;
    try {
        await appendInteractionToDailyNote(notebookId, {
            personDocId: "20261130000001-person1", personName: "张三", localDate: date,
        });
    } catch (error) { caught = error; }
    assert.ok(caught instanceof DailyNoteCreateUnknownError, "internal errors cannot prove pre-commit rejection");
    assert.equal(createCalls, 1);
});

test("止血1-A · 当日日记彻底走 lv-kit 三态探针，无合法非生态日记本时 fail-closed 且绝不落人脉本或 openNb[0]", async () => {
    const { appendInteractionToDailyNote, appendOccasionToDailyNote, appendFollowUpToDailyNote, DailyNoteAppendError } = await import("../src/services/diary.ts");
    const contactsNbId = "20261201000001-cntnb01";
    const ecoNbId = "20261201000001-econb01";
    const dailyNbId = "20261201000001-dlynb01";
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const todayCompact = todayStr.replace(/-/g, "");
    const existingDailyDocId = `${todayCompact}090000-dlydoc1`;

    // 场景 1：仅存在生态/人脉专属笔记本（小驴人脉 / 小驴管家），必须 fail-closed 拦截，0 次 createDailyNote / insertBlock
    invalidateTodayDailyNoteCache();
    kernelCalls.length = 0;
    kernelHandler = (route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return {
                code: 0,
                msg: "",
                data: {
                    notebooks: [
                        { id: contactsNbId, name: "小驴人脉", closed: false },
                        { id: ecoNbId, name: "小驴管家", closed: false },
                    ],
                },
            };
        }
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        return { code: 0, msg: "", data: null };
    };
    assert.equal(await appendInteractionToDailyNote(contactsNbId, { personDocId: "20261201000001-per0001", personName: "张三", localDate: todayStr }), null);
    assert.equal(await appendOccasionToDailyNote(contactsNbId, { title: "聚会", date: todayStr, attendees: [] }), null);
    assert.equal(await appendFollowUpToDailyNote(contactsNbId, { personDocId: "20261201000001-per0001", personName: "张三", title: "回访", dueDate: todayStr }), null);
    assert.equal(kernelCalls.some((c) => c.route === "/api/filetree/createDailyNote"), false, "仅存在生态/人脉本时严禁建日记");
    assert.equal(kernelCalls.some((c) => c.route === "/api/block/insertBlock" || c.route === "/api/block/appendBlock"), false);

    // 场景 2：lsNotebooks 失败/空时，绝不回落传入的 contactsNbId（settings.notebookId）或 openNb[0]
    invalidateTodayDailyNoteCache();
    kernelCalls.length = 0;
    kernelHandler = (route) => {
        if (route === "/api/notebook/lsNotebooks") return { code: -1, msg: "notebooks unavailable", data: null };
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        return { code: 0, msg: "", data: null };
    };
    assert.equal(await appendInteractionToDailyNote(contactsNbId, { personDocId: "20261201000001-per0001", personName: "张三", localDate: todayStr }), null);
    assert.equal(kernelCalls.some((c) => c.route === "/api/filetree/createDailyNote"), false, "未解析到日记本时严禁回落人脉本创建");

    // 场景 3：同时存在人脉本与合法非生态日记本，探针返回 unknown（如 getIDsByHPath 失败）时严格 fail-closed，0 createDailyNote
    invalidateTodayDailyNoteCache();
    kernelCalls.length = 0;
    kernelHandler = (route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return {
                code: 0,
                msg: "",
                data: {
                    notebooks: [
                        { id: contactsNbId, name: "小驴人脉", closed: false },
                        { id: dailyNbId, name: "日常日记", closed: false },
                    ],
                },
            };
        }
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/01/02"}}' } } };
        }
        if (route === "/api/filetree/getIDsByHPath") return { code: -1, msg: "tree probe failed", data: null };
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        return { code: 0, msg: "", data: null };
    };
    await assert.rejects(
        appendInteractionToDailyNote(contactsNbId, { personDocId: "20261201000001-per0001", personName: "张三", localDate: todayStr }),
        (error: unknown) => error instanceof DailyNoteAppendError && error.reason === "create-failed",
        "探针 unknown 时必须可见地报告日记创建失败",
    );
    assert.equal(kernelCalls.some((c) => c.route === "/api/filetree/createDailyNote"), false, "探针 unknown 状态严禁盲建");

    // 场景 4：探针通过 getIDsByHPath 命中既有今日日记 -> 直接复用，0 次 createDailyNote，绝不写人脉本
    invalidateTodayDailyNoteCache();
    kernelCalls.length = 0;
    kernelHandler = (route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return {
                code: 0,
                msg: "",
                data: {
                    notebooks: [
                        { id: contactsNbId, name: "小驴人脉", closed: false },
                        { id: dailyNbId, name: "日常日记", closed: false },
                    ],
                },
            };
        }
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/1/2"}}' } } };
        }
        if (route === "/api/template/renderSprig") {
            const d = new Date();
            return { code: 0, msg: "", data: `/daily/${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}` };
        }
        if (route === "/api/filetree/getIDsByHPath") {
            return { code: 0, msg: "", data: [existingDailyDocId] };
        }
        if (route === "/api/block/getChildBlocks") {
            return { code: 0, msg: "", data: [{ id: "20261201090001-zone01", type: "h", subtype: "h4", ial: '{: custom-lv-diary-zone="1"}' }] };
        }
        if (route === "/api/block/insertBlock") {
            return { code: 0, msg: "", data: [{ doOperations: [{ id: "20261201090002-blk001", action: "insert" }] }] };
        }
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        return { code: 0, msg: "", data: null };
    };
    const res = await appendInteractionToDailyNote(contactsNbId, {
        personDocId: "20261201000001-per0001",
        personName: "张三",
        localDate: todayStr,
        note: "正常同步",
    });
    assert.equal(res?.dailyDocId, existingDailyDocId);
    assert.equal(kernelCalls.some((c) => c.route === "/api/filetree/createDailyNote"), false, "探针命中既有日记时不得建新日记");
    assert.equal(kernelCalls.some((c) => c.route === "/api/notebook/getNotebookConf" && c.body.notebook === contactsNbId), false, "不得探查或写入人脉本");

    // 场景 5：精确收紧生态本匹配防误杀用户正常日记本（Homework / My Home / 个人空间 / Exam Notes 放行，真实生态本拦截）& 无 skipNormalize: true
    const diarySrc = readSrc("services/diary.ts");
    assert.equal(diarySrc.includes("skipNormalize: true"), false, "diary.ts 不得再传 skipNormalize: true 绕过 lv-kit 规范化硬门禁");
    const { isEcosystemNotebookName } = await import("../src/services/diary.ts");
    for (const userNbName of ["Homework", "My Home", "个人空间", "Exam Notes", "我的工作空间"]) {
        assert.equal(isEcosystemNotebookName(userNbName), false, `用户日记本「${userNbName}」不得误判为生态本`);
    }
    for (const ecoNbName of ["🏠 小驴管家", "🐴 小驴生态", "小驴人脉", "小驴管家专属本", "siyuan-contacts", "siyuan-home", "人脉"]) {
        assert.equal(isEcosystemNotebookName(ecoNbName), true, `生态/插件专属本「${ecoNbName}」必须被拦截`);
    }
    const prevWin = (globalThis as any).window;
    try {
        for (const allowedNbName of ["Homework", "个人空间"]) {
            invalidateTodayDailyNoteCache();
            kernelCalls.length = 0;
            setTestWindow({ siyuan: { storage: { "local-dailynoteid": dailyNbId } } });
            kernelHandler = (route, body) => {
                if (route === "/api/notebook/lsNotebooks") {
                    return {
                        code: 0,
                        msg: "",
                        data: {
                            notebooks: [
                                { id: contactsNbId, name: "小驴人脉", closed: false },
                                { id: dailyNbId, name: allowedNbName, closed: false, encrypted: false },
                            ],
                        },
                    };
                }
                if (route === "/api/notebook/getNotebookConf") {
                    return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/01/02"}}' } } };
                }
                if (route === "/api/template/renderSprig") {
                    return { code: 0, msg: "", data: `/daily/${todayStr.replace(/-/g, "/")}` };
                }
                if (route === "/api/filetree/getIDsByHPath") {
                    return { code: 0, msg: "", data: [existingDailyDocId] };
                }
                if (route === "/api/block/getChildBlocks") {
                    return { code: 0, msg: "", data: [{ id: "20261201090001-zone001", type: "h", subtype: "h4", ial: '{: custom-lv-diary-zone="1"}' }] };
                }
                if (route === "/api/block/insertBlock") {
                    return { code: 0, msg: "", data: [{ doOperations: [{ id: "20261201090002-blk002", action: "insert" }] }] };
                }
                if (route === "/api/query/sql") {
                    if (String(body?.stmt ?? "").includes(existingDailyDocId)) {
                        return {
                            code: 0,
                            msg: "",
                            data: [
                                { id: existingDailyDocId, box: dailyNbId, type: "d" },
                                { id: "20261201090001-zone001", box: dailyNbId, type: "h", parent_id: existingDailyDocId },
                            ],
                        };
                    }
                    return { code: 0, msg: "", data: [] };
                }
                return { code: 0, msg: "", data: null };
            };
            const userNbRes = await appendInteractionToDailyNote(contactsNbId, {
                personDocId: "20261201000001-per0001",
                personName: "张三",
                localDate: todayStr,
                note: `同步至${allowedNbName}`,
            });
            assert.equal(userNbRes?.dailyDocId, existingDailyDocId, `用户日记本「${allowedNbName}」应正常放行写入`);
        }

        // local-dailynoteid 误指向生态本「小驴人脉」时必须 fail-closed 拦截
        invalidateTodayDailyNoteCache();
        kernelCalls.length = 0;
        setTestWindow({ siyuan: { storage: { "local-dailynoteid": contactsNbId } } });
        kernelHandler = (route) => {
            if (route === "/api/notebook/lsNotebooks") {
                return {
                    code: 0,
                    msg: "",
                    data: {
                        notebooks: [
                            { id: contactsNbId, name: "小驴人脉", closed: false },
                            { id: dailyNbId, name: "Homework", closed: false, encrypted: false },
                        ],
                    },
                };
            }
            if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
            return { code: 0, msg: "", data: null };
        };
        await assert.rejects(
            appendInteractionToDailyNote(contactsNbId, {
                personDocId: "20261201000001-per0001",
                personName: "张三",
                localDate: todayStr,
            }),
            (error: unknown) => error instanceof DailyNoteAppendError,
            "local-dailynoteid 指向生态本时必须可见地拒绝写入",
        );
        assert.equal(kernelCalls.some((c) => c.route === "/api/filetree/createDailyNote"), false);
        assert.equal(kernelCalls.some((c) => c.route === "/api/block/insertBlock" || c.route === "/api/block/appendBlock"), false);

        // 场景 6：listNotebooks 抛错、返回空数组 []、或找不到 resolved ID 时一律严格 fail-closed 零写入
        for (const failCase of [
            { label: "listNotebooks-throws", res: { code: -1, msg: "lsNotebooks failed", data: null } },
            { label: "listNotebooks-empty", res: { code: 0, msg: "", data: { notebooks: [] } } },
            {
                label: "listNotebooks-missing-resolved-id",
                res: { code: 0, msg: "", data: { notebooks: [{ id: "20261201000001-other01", name: "其他日记本", closed: false }] } },
            },
        ]) {
            invalidateTodayDailyNoteCache();
            kernelCalls.length = 0;
            setTestWindow({ siyuan: { storage: { "local-dailynoteid": dailyNbId } } });
            kernelHandler = (route) => {
                if (route === "/api/notebook/lsNotebooks") return failCase.res;
                if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
                return { code: 0, msg: "", data: null };
            };
            const failedResult = await appendInteractionToDailyNote(contactsNbId, {
                personDocId: "20261201000001-per0001",
                personName: "张三",
                localDate: todayStr,
            }).then(
                (result) => ({ result, error: null as unknown }),
                (error) => ({ result: null, error }),
            );
            assert.ok(
                failedResult.result === null || failedResult.error instanceof DailyNoteAppendError,
                `${failCase.label} 必须 fail-closed（返回 null 或可解释失败）`,
            );
            assert.equal(kernelCalls.some((c) => c.route === "/api/filetree/createDailyNote"), false, `${failCase.label} 必须 0 次 createDailyNote`);
            assert.equal(kernelCalls.some((c) => c.route === "/api/block/appendBlock" || c.route === "/api/block/insertBlock"), false, `${failCase.label} 必须 0 次 append/insertBlock`);
        }
    } finally {
        if (prevWin === undefined) delete (globalThis as any).window;
        else (globalThis as any).window = prevWin;
    }
});

test("止血1-B · findDailyNoteDocument 支持非补零 2006/1/2 模板与 renderSprig，且严格拦截尾斜杠 / 模板", async () => {
    const { findDailyNoteDocument } = await import("../src/api/blocks.ts");
    const notebookId = "20261201000001-dlynb02";
    const targetDoc = "20260305000001-daily01";

    // 1. 历史/指定日非补零 Go 日期模板 2006/1/2
    kernelCalls.length = 0;
    let capturedSql = "";
    kernelHandler = (route, body) => {
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/1/2"}}' } } };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt || "");
            if (stmt.includes("hpath='")) {
                capturedSql = stmt;
                return { code: 0, msg: "", data: [{ id: targetDoc, hpath: "/daily/2026/3/5", ial: "{}", box: notebookId }] };
            }
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: null };
    };
    assert.deepEqual(await findDailyNoteDocument(notebookId, "2026-03-05"), { docId: targetDoc, hpath: "/daily/2026/3/5" });
    assert.ok(capturedSql.includes("hpath='/daily/2026/3/5'"), "非补零模板 2006/1/2 应精确匹配 /daily/2026/3/5");

    // 2. 当日 renderSprig 精确路径支持（含英文月份布局等由宿主 renderSprig 展开的模板）
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const todayDoc = "20261201000001-sprig01";
    kernelCalls.length = 0;
    kernelHandler = (route, body) => {
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/Journal/{{now | date "2006/Jan/02"}}' } } };
        }
        if (route === "/api/template/renderSprig") {
            return { code: 0, msg: "", data: "/Journal/2026/Dec/01" };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt || "");
            if (stmt.includes("hpath='/Journal/2026/Dec/01'")) {
                return { code: 0, msg: "", data: [{ id: todayDoc, hpath: "/Journal/2026/Dec/01", ial: "{}", box: notebookId }] };
            }
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: null };
    };
    assert.deepEqual(await findDailyNoteDocument(notebookId, todayStr), { docId: todayDoc, hpath: "/Journal/2026/Dec/01" });

    // 3. 尾斜杠 / 模板与 renderSprig 返回尾斜杠严格 fail-closed 拦截，0 次 hpath SQL 查询
    for (const tc of [
        { tpl: "/小驴管家/", sprig: "/小驴管家/" },
        { tpl: '/daily/{{now | date "2006/01"}}/', sprig: "/daily/2026/12/" },
        { tpl: '/daily/{{now | date "2006/01/"}}', sprig: "/daily/2026/12/" },
        { tpl: "/", sprig: "/" },
        { tpl: '/daily/{{now | date "2006"}}', sprig: "/daily/2026/" },
    ]) {
        kernelCalls.length = 0;
        kernelHandler = (route) => {
            if (route === "/api/notebook/getNotebookConf") {
                return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: tc.tpl } } };
            }
            if (route === "/api/template/renderSprig") {
                return { code: 0, msg: "", data: tc.sprig };
            }
            if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
            return { code: 0, msg: "", data: null };
        };
        await assert.rejects(() => findDailyNoteDocument(notebookId, todayStr), /尾斜杠|空段|为空/);
        assert.equal(
            kernelCalls.some((c) => c.route === "/api/query/sql" && String(c.body.stmt || "").includes("hpath='")),
            false,
            `尾斜杠模板 ${tc.tpl} 拦截前不得查 hpath`,
        );
    }
});

test("止血2 · 反链一键转互动与划词转互动默认不重抄进日记且保留原块引用；正常手动新建仍同步日记", async () => {
    // 1. PersonDetail 三处反链转互动静态透传 skipDailyNoteSync: true 与 externalRef
    const detailSrc = readPersonDetailSources();
    for (const fnName of ["commitEditBacklink", "convertAllBacklinks", "convertBacklinkToInteraction"]) {
        const idx = detailSrc.indexOf(`async function ${fnName}(`);
        assert.ok(idx >= 0, `缺少 ${fnName}`);
        const slice = detailSrc.slice(idx, idx + 1200);
        assert.match(slice, /externalRef:\s*`block:\$\{item\.blockId\}`/, `${fnName} 必须保留原块 externalRef`);
        assert.match(slice, /skipDailyNoteSync:\s*true/, `${fnName} 必须透传 skipDailyNoteSync: true`);
    }

    // 2. 划词转互动源码与纯函数/API 判定覆盖
    const uiCoordSrc = readSrc("panels/ui-coordinator.ts");
    assert.match(uiCoordSrc, /inspectSelectionSourceContext/);
    assert.match(uiCoordSrc, /shouldSkipDailyNoteSyncForSelection/);

    const { shouldSkipDailyNoteSyncForSelection } = await import("../src/domain/selection-resolver.ts");
    const { inspectSelectionSourceContext } = await import("../src/api/blocks.ts");
    const personDocId = "20261201000001-person2";
    const diaryBlockId = "20261201000001-dlblk01";
    const diaryDocId = "20261201000001-dldoc01";
    const backlinkBlockId = "20261201000001-blblk01";
    const noteDocId = "20261201000001-ntdoc01";
    const plainBlockId = "20261201000001-plblk01";

    // 2a. 来源块属于已有日记文档
    kernelHandler = (route, body) => {
        const stmt = String(body.stmt || "");
        if (route === "/api/query/sql" && stmt.includes(diaryBlockId)) {
            return {
                code: 0,
                msg: "",
                data: [{
                    id: diaryBlockId,
                    root_id: diaryDocId,
                    content: "今天见到王五聊了预算",
                    markdown: "今天见到王五聊了预算",
                    ial: "{}",
                    doc_hpath: "/daily/2026/12/01",
                    doc_ial: '{: custom-dailynote-20261201="1"}',
                }],
            };
        }
        return { code: 0, msg: "", data: [] };
    };
    const diarySourceCtx = await inspectSelectionSourceContext(diaryBlockId, personDocId, diaryDocId, "王五");
    assert.equal(diarySourceCtx.isDailyNoteDoc, true);
    assert.equal(shouldSkipDailyNoteSyncForSelection({ ...diarySourceCtx, personDocId }), true);

    // 2b. 来源块属于已有反链笔记块（refs 含双链引用）
    kernelHandler = (route, body) => {
        const stmt = String(body.stmt || "");
        if (route === "/api/query/sql" && stmt.includes(`WHERE b.id = '${backlinkBlockId}'`)) {
            return {
                code: 0,
                msg: "",
                data: [{
                    id: backlinkBlockId,
                    root_id: noteDocId,
                    content: "项目会议纪要：确认下周排期",
                    markdown: `项目会议纪要：((${personDocId} "王五")) 确认下周排期`,
                    ial: "{}",
                    doc_hpath: "/工作/项目会议",
                    doc_ial: "{}",
                }],
            };
        }
        if (route === "/api/query/sql" && stmt.includes("FROM refs")) {
            return { code: 0, msg: "", data: [{ block_id: backlinkBlockId }] };
        }
        return { code: 0, msg: "", data: [] };
    };
    const backlinkSourceCtx = await inspectSelectionSourceContext(backlinkBlockId, personDocId, noteDocId, "王五");
    assert.equal(backlinkSourceCtx.isBacklinkBlock, true);
    assert.equal(shouldSkipDailyNoteSyncForSelection({ ...backlinkSourceCtx, personDocId }), true);

    // 2c. 普通非日记、非反链块保持默认可同步
    kernelHandler = (route, body) => {
        const stmt = String(body.stmt || "");
        if (route === "/api/query/sql" && stmt.includes(`WHERE b.id = '${plainBlockId}'`)) {
            return {
                code: 0,
                msg: "",
                data: [{
                    id: plainBlockId,
                    root_id: noteDocId,
                    content: "下周需要约一次茶叙",
                    markdown: "下周需要约一次茶叙",
                    ial: "{}",
                    doc_hpath: "/随手记/想法",
                    doc_ial: "{}",
                }],
            };
        }
        return { code: 0, msg: "", data: [] };
    };
    const plainSourceCtx = await inspectSelectionSourceContext(plainBlockId, personDocId, noteDocId, "王五");
    assert.equal(plainSourceCtx.isDailyNoteDoc, false);
    assert.equal(plainSourceCtx.isBacklinkBlock, false);
    assert.equal(shouldSkipDailyNoteSyncForSelection({ ...plainSourceCtx, personDocId }), false);

    // 3. facade.recordInteraction 运行时端到端：反链转互动不写日记且保留 externalRef；正常手动新建仍写日记
    const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
    const storage = new Map<string, any>();
    const contactsNbId = "20261201000001-cntnb09";
    const dailyNbId = "20261201000001-dlynb09";
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const todayCompact = todayStr.replace(/-/g, "");
    const todayDailyDocId = `${todayCompact}100000-dlydoc9`;

    const fakeFacade: any = {
        lifecycleToken: { isAlive: () => true },
        settings: {
            notebookId: contactsNbId,
            notebookName: "小驴人脉",
            hostDocId: "20261201000001-host009",
            dbBlockId: "20261201000001-db00009",
            avId: "20261201000001-av00009",
            fieldMap: { name: "k1", phone: "k2", wechat: "k3", email: "k4", website: "k5", birthday: "k6", group: "k7", tags: "k8", related: "k9" },
        },
        async loadData(key: string) { return storage.get(key) ?? null; },
        async saveData(key: string, val: any) { storage.set(key, val); },
        async listContacts() { return [{ docId: personDocId, itemId: "item-2", name: "王五", group: "伙伴", tags: [], relatedItemIds: [] }]; },
        recordInteraction: contactFacadeMethods.recordInteraction,
        deleteInteraction: contactFacadeMethods.deleteInteraction,
    };

    // 3a. 反链转互动 (skipDailyNoteSync: true)：0 次日记写入，且保留 externalRef
    invalidateTodayDailyNoteCache();
    kernelCalls.length = 0;
    kernelHandler = () => ({ code: 0, msg: "", data: [] });
    await fakeFacade.recordInteraction(personDocId, "线下沟通预算（源自笔记《项目会议》）", "meeting", {
        occurredAt: Date.now(),
        source: "diary",
        externalRef: `block:${backlinkBlockId}`,
        skipDocSync: true,
        skipDailyNoteSync: true,
    });
    assert.equal(kernelCalls.some((c) => c.route === "/api/filetree/createDailyNote"), false);
    assert.equal(kernelCalls.some((c) => c.route === "/api/block/insertBlock" || c.route === "/api/block/appendBlock"), false);
    assert.equal(kernelCalls.some((c) => c.route === "/api/notebook/getNotebookConf"), false);
    const savedAfterBacklink = storage.get("interaction-events.json")?.events ?? [];
    assert.equal(savedAfterBacklink.length, 1);
    assert.equal(savedAfterBacklink[0].externalRef, `block:${backlinkBlockId}`);

    // 3b. 正常手动新建互动（不传 skipDailyNoteSync）：经共享 lv-kit 探针安全同步至今日日记
    invalidateTodayDailyNoteCache();
    kernelCalls.length = 0;
    kernelHandler = (route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return {
                code: 0,
                msg: "",
                data: {
                    notebooks: [
                        { id: contactsNbId, name: "小驴人脉", closed: false },
                        { id: dailyNbId, name: "个人日记", closed: false },
                    ],
                },
            };
        }
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/01/02"}}' } } };
        }
        if (route === "/api/template/renderSprig") {
            return { code: 0, msg: "", data: `/daily/${todayStr.replace(/-/g, "/")}` };
        }
        if (route === "/api/filetree/getIDsByHPath") {
            return { code: 0, msg: "", data: [todayDailyDocId] };
        }
        if (route === "/api/block/getChildBlocks") {
            return { code: 0, msg: "", data: [{ id: "20261201100001-zone09", type: "h", subtype: "h4", ial: '{: custom-lv-diary-zone="1"}' }] };
        }
        if (route === "/api/block/insertBlock") {
            return { code: 0, msg: "", data: [{ doOperations: [{ id: "20261201100002-blk009", action: "insert" }] }] };
        }
        return { code: 0, msg: "", data: [] };
    };
    await fakeFacade.recordInteraction(personDocId, "正常手动记一笔", "call", {
        occurredAt: Date.now(),
        source: "manual",
        skipDocSync: true,
    });
    const manualDiaryInserts = kernelCalls.filter((c) => c.route === "/api/block/insertBlock" && c.body.parentID === todayDailyDocId);
    assert.equal(manualDiaryInserts.length, 1, "正常手动新建互动应经共享探针安全同步至今日日记");
});

test("日记写入失败可区分原因：创建失败 / 写入失败，不再静默成功", async () => {
    const { appendInteractionToDailyNote, DailyNoteAppendError } = await import("../src/services/diary.ts");
    const prevWin = (globalThis as any).window;
    const dailyNbId = "20261210000000-dlynb01";
    const personDocId = "20261201000001-per0001";
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const todayPath = `/daily/${today.getFullYear()}/${today.getMonth() + 1}/${today.getDate()}`;
    const common = (route: string) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: dailyNbId, name: "我的日记", closed: false, encrypted: false }] } };
        }
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/1/2"}}' } } };
        }
        if (route === "/api/template/renderSprig") return { code: 0, msg: "", data: todayPath };
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        return null;
    };
    try {
        setTestWindow({ siyuan: { storage: { "local-dailynoteid": dailyNbId } } });
        invalidateTodayDailyNoteCache();
        kernelCalls.length = 0;
        kernelHandler = (route) => {
            const base = common(route);
            if (base) return base;
            if (route === "/api/filetree/getIDsByHPath") return { code: 0, msg: "", data: [] };
            if (route === "/api/filetree/createDailyNote") return { code: -1, msg: "notebook closed", data: null };
            return { code: 0, msg: "", data: null };
        };
        await assert.rejects(
            appendInteractionToDailyNote(dailyNbId, { personDocId, personName: "张三", localDate: todayStr }),
            (error: unknown) => error instanceof DailyNoteAppendError && error.reason === "create-failed",
        );

        const existingDailyDocId = "20261210000000-day001";
        invalidateTodayDailyNoteCache();
        kernelCalls.length = 0;
        kernelHandler = (route) => {
            const base = common(route);
            if (base) return base;
            if (route === "/api/filetree/getIDsByHPath") return { code: 0, msg: "", data: [existingDailyDocId] };
            if (route === "/api/block/getChildBlocks") {
                return { code: 0, msg: "", data: [{ id: "20261210000001-zone01", type: "h", subtype: "h4", ial: '{: custom-lv-diary-zone="1"}' }] };
            }
            if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
                return { code: -1, msg: "write blocked", data: null };
            }
            return { code: 0, msg: "", data: null };
        };
        await assert.rejects(
            appendInteractionToDailyNote(dailyNbId, { personDocId, personName: "张三", localDate: todayStr }),
            (error: unknown) => error instanceof DailyNoteAppendError && error.reason === "write-failed",
        );
    } finally {
        (globalThis as any).window = prevWin;
        invalidateTodayDailyNoteCache();
    }
});
