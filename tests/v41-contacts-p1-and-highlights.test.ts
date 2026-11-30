/**
 * v4.1 小驴人脉 P1 清零 + 2 大高 ROI 亮点 TDD 回归测试
 */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

function readSrc(rel: string): string {
    return fs.readFileSync(path.join(SRC, rel), "utf8");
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
                return { url: new URL(`file:///${candidate.replace(/\\/g, "/")}.ts`).href, shortCircuit: true };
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
                    export function fetchPost(route, body, cb) {
                        Promise.resolve(globalThis.__v41ContactsKernel(route, body))
                            .then((res) => cb(res))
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

    kernelHandler = (route, body) => {
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt || "");
            if (stmt.includes("type='d'") && stmt.includes("daily")) {
                return { code: 0, msg: "", data: [{ id: dailyDocId, hpath: "/daily note/2026/11/2026-11-30" }] };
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
    const detailSrc = readSrc("components/people/PersonDetail.svelte");
    assert.equal(detailSrc.includes("deleteBlock("), false, "PersonDetail 不得绕过回收站直调 deleteBlock");
    assert.match(detailSrc, /onRemoveContactToTrash/);
    assert.match(detailSrc, /30\s*天.*恢复/);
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

    const detailSrc = readSrc("components/people/PersonDetail.svelte");
    assert.match(detailSrc, /PreMeetingIcebreakerCard/);

    const compiled = sass.compile(path.join(SRC, "index.scss"), { style: "compressed" }).css;
    assert.equal((compiled.match(/:has\(/g) ?? []).length, 0, "index.scss 编译后不得出现 :has(");
});
