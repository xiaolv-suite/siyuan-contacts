/**
 * topic#182 Wave B 线 B1 回归：
 * - 关系边元数据经宿主桥接路由 + Cytoscape visual/closeness/type + 引荐方向联动初识来源；
 * - 顶部寻路栏起点/组织节点/隐藏边过滤/文本视图可用/退出组织聚焦；
 * - 时间轴跳过 introducer 度数；网络桥梁人 degree>=2、完整列表与可选边来源；
 * - PersonRelationsTab 确认删除/统一导航/编辑关系與图谱入口；MiniRelationRadar +N 提示与唯一 gradient；
 * - 共同活动编辑（updateOccasionEntity/updateOccasionInStore）、endDate/参与者角色、删除联动派生互动；
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export function fetchPost(){throw new Error('B1 测试不应访问内核');}\n"
                    + "export function fetchSyncPost(){throw new Error('B1 测试不应访问内核');}\n"
                    + "export function getFrontend(){return 'desktop';}\n"
                    + "export class Plugin {}\n",
                ),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            if (specifier.endsWith(".ts")) return nextResolve(specifier, context);
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});
test.after(() => hooks.deregister());

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const { filterGraphByMaxYear, filterGraphByMaxDateKey, buildGraph, countSharedOccasions } = await import("../src/domain/graph.ts");
const { computeNetworkHubsSummary } = await import("../src/domain/network-hubs.ts");
const { buildGraphQuerySnapshot } = await import("../src/domain/graph-query.ts");
const { renderGraphSnapshotMarkdown } = await import("../src/domain/graph-export.ts");
const { relationEdgeTypeLabel, relationClosenessLabel, relationEdgeKey } = await import("../src/domain/relation-meta.ts");
const { countHiddenRadarNodes, computeRadarPositions } = await import("../src/domain/radar-topology.ts");
const { createRelationGraphHostBridge } = await import("../src/components/graph/graph-host-bridge.ts");
const { createOccasion, updateOccasion, deleteOccasion, listOccasions } = await import("../src/services/occasions.ts");
const { OCCASIONS_STORAGE_KEY } = await import("../src/data/occasions.ts");
const { INTERACTION_STORAGE_KEY } = await import("../src/data/interactions.ts");

const A = "20260101000000-aaaaaaa";
const B = "20260102000000-bbbbbbb";
const C = "20260103000000-ccccccc";
const ORG = "20260104000000-ddddddd";

function person(docId: string, name: string, patch: Record<string, unknown> = {}) {
    return {
        docId,
        itemId: `item-${docId}`,
        name,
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
    };
}

test("B1 时间轴：filterGraphByMaxYear / filterGraphByMaxDateKey 跳过 introducer 度数（与 buildGraph 对齐）", () => {
    const nodes = [
        { id: "20220101000000-doc0001", label: "甲", group: "", degree: 0 },
        { id: "20240101000000-doc0002", label: "乙", group: "", degree: 0 },
    ];
    const edges = [
        { source: nodes[0].id, target: nodes[1].id, kind: "related" as const },
        { source: nodes[0].id, target: nodes[1].id, kind: "introducer" as const },
    ];
    const yearGraph = filterGraphByMaxYear({ nodes, edges }, 2026);
    assert.equal(yearGraph.edges.length, 2);
    assert.deepEqual(yearGraph.nodes.map((node) => node.degree), [1, 1], "引荐边不得计入节点度数");
    const dateGraph = filterGraphByMaxDateKey({ nodes, edges }, "2026-12-31");
    assert.deepEqual(dateGraph.nodes.map((node) => node.degree), [1, 1], "细粒度时间轴同样跳过引荐边度数");
});

test("B1 共同活动计数：复用 occasionKey（同 source + externalRef 才算同一场）", () => {
    const ok = [
        { id: "e1", personDocId: A, occurredAt: 1, localDate: "2026-12-01", source: "diary", externalRef: "occ-1" },
        { id: "e2", personDocId: B, occurredAt: 1, localDate: "2026-12-01", source: "diary", externalRef: "occ-1" },
        { id: "e3", personDocId: A, occurredAt: 2, localDate: "2026-12-02", source: "manual", externalRef: "same-ref" },
        { id: "e4", personDocId: B, occurredAt: 2, localDate: "2026-12-02", source: "diary", externalRef: "same-ref" },
    ];
    assert.equal(countSharedOccasions(ok, A, B), 1, "不同 source 的同 name ref 不得误算为同一场");
    const sameSource = [
        ...ok,
        { id: "e5", personDocId: B, occurredAt: 2, localDate: "2026-12-02", source: "manual", externalRef: "same-ref" },
    ];
    assert.equal(countSharedOccasions(sameSource, A, B), 2);
    assert.equal(countSharedOccasions(ok, A, C), 0);
});

test("B1 桥梁算法：degree>=2 才可成为桥梁人，返回完整列表，可开关组织/引荐/共现边", () => {
    const people = [
        person("p1", "甲", { group: "A" }),
        person("p2", "乙", { group: "B" }),
        person("p3", "丙", { group: "C" }),
    ];
    const degreeOneGraph = {
        nodes: [{ id: "p1", label: "甲", group: "A", degree: 1 }, { id: "p2", label: "乙", group: "B", degree: 1 }],
        edges: [{ source: "p1", target: "p2", kind: "related" as const }],
    };
    const degreeOne = computeNetworkHubsSummary(people.slice(0, 2), degreeOneGraph);
    assert.equal(degreeOne.bridgeConnectors.length, 0, "degree=1 即使跨分组也不得判为桥梁人");

    const optionGraph = {
        nodes: [
            { id: "p1", label: "甲", group: "A", degree: 0 },
            { id: "p2", label: "乙", group: "B", degree: 0 },
            { id: "p3", label: "丙", group: "C", degree: 0 },
            { id: ORG, label: "组织", group: "组织", degree: 0, kind: "org" as const },
        ],
        edges: [
            { source: "p1", target: "p2", kind: "introducer" as const },
            { source: "p2", target: "p3", kind: "co_occurrence" as const, coCount: 1 },
            { source: ORG, target: "p1", kind: "member" as const, memberStatus: "active" as const },
            { source: ORG, target: "p3", kind: "member" as const, memberStatus: "active" as const },
        ],
    };
    const defaultSummary = computeNetworkHubsSummary(people, optionGraph);
    assert.equal(defaultSummary.topHubs.length, 0, "默认仅 related 边");
    assert.equal(defaultSummary.totalEdges, 0);

    const allEdges = computeNetworkHubsSummary(people, optionGraph, {
        includeOrganizations: true,
        includeIntroducer: true,
        includeCoOccurrence: true,
    });
    assert.equal(allEdges.topHubs.length, 3, "p1/p2/p3 均至少有连接");
    assert.equal(allEdges.totalTopHubs, 3);
    assert.ok(allEdges.bridgeConnectors.length >= 1);
    assert.ok(allEdges.totalBridgeConnectors >= 1);
    assert.ok(allEdges.topHubs.every((item) => item.degree >= 1));

    // 15+ 条完整返回（不再 slice(0,15)）
    const manyPeople = Array.from({ length: 18 }, (_, i) => person(`m${i}`, `成员${i}`, { group: `G${i}` }));
    const starPeople = [person("hub", "枢纽", { group: "G0" }), ...manyPeople];
    const starGraph = {
        nodes: starPeople.map((p) => ({ id: p.docId, label: p.name, group: p.group, degree: p.docId === "hub" ? 18 : 1 })),
        edges: manyPeople.map((p) => ({ source: "hub", target: p.docId, kind: "related" as const })),
    };
    const star = computeNetworkHubsSummary(starPeople, starGraph);
    assert.equal(star.topHubs.length, 19, "完整列表不得截断为 15");
    assert.equal(star.totalTopHubs, 19);
});

test("B1 寻路：showOrgs=false 但启用共同组织时组织进入路径图，reason 动态说明启用边", () => {
    const sources = {
        people: [person(A, "甲"), person(C, "丙")],
        organizations: [{
            docId: ORG,
            name: "共同组织",
            archived: false,
            memberships: [{ personDocId: A, status: "active" as const }, { personDocId: C, status: "active" as const }],
        }],
        selfDocId: A,
        status: { roster: "verified" as const, organizations: "verified" as const, self: "verified" as const },
        errors: {},
        revision: 1,
    };
    const baseQuery = {
        mode: "relations" as const,
        scope: "global" as const,
        centerDocId: "",
        orgDocId: "",
        search: "",
        group: "",
        isolatedOnly: false,
        showOrgs: false,
        depth: "direct" as const,
        focusId: A,
        compareId: C,
        queryMode: "path" as const,
    };
    const noOrgs = buildGraphQuerySnapshot(sources, baseQuery);
    assert.deepEqual(noOrgs.result.pathIds, [], "未启用 member 且 showOrgs=false 时不可走组织");
    const withOrgs = buildGraphQuerySnapshot(sources, { ...baseQuery, pathEdgeKinds: ["member"] });
    assert.deepEqual(withOrgs.result.pathIds, [A, ORG, C], "启用共同组织后必须自动纳入组织节点");
    assert.match(withOrgs.result.reason, /共同组织/);
    assert.ok(withOrgs.graph.nodes.some((node) => node.id === ORG && node.kind === "org"));

    const coSources = {
        ...sources,
        organizations: [],
        interactionEvents: [
            { id: "e1", personDocId: A, occurredAt: 1, localDate: "2026-12-01", source: "manual" as const, externalRef: "meet-1" },
            { id: "e2", personDocId: C, occurredAt: 1, localDate: "2026-12-01", source: "manual" as const, externalRef: "meet-1" },
        ],
    };
    const coSnapshot = buildGraphQuerySnapshot(coSources, { ...baseQuery, pathEdgeKinds: ["co_occurrence"] });
    assert.deepEqual(coSnapshot.result.pathIds, [A, C]);
    assert.match(coSnapshot.result.reason, /同场活动/);
    const noPath = buildGraphQuerySnapshot(sources, { ...baseQuery, pathEdgeKinds: ["introducer"] });
    assert.equal(noPath.result.status, "no_path");
    assert.match(noPath.result.reason, /引荐人/);
});

test("B1 图谱 Markdown 导出：透传 relationMeta 输出类型/亲近程度/备注，旧调用不破坏", () => {
    const sources = {
        people: [person(A, "甲"), person(B, "乙")],
        organizations: [],
        selfDocId: A,
        status: { roster: "verified" as const, organizations: "verified" as const, self: "verified" as const },
        errors: {},
        revision: 1,
    };
    const query = {
        mode: "relations" as const, scope: "global" as const, centerDocId: "", orgDocId: "", search: "", group: "",
        isolatedOnly: false, showOrgs: true, depth: "direct" as const, focusId: "", compareId: "", queryMode: "common" as const,
    };
    // 让 A-B 有显式关系
    sources.people[0].relatedItemIds = [sources.people[1].itemId];
    const snapshot = buildGraphQuerySnapshot(sources, query);
    const plain = renderGraphSnapshotMarkdown(snapshot, "2026-12-25");
    assert.ok(plain.includes("显式人物关系"));
    const meta = {
        [relationEdgeKey(A, B)]: { sourceDocId: A, targetDocId: B, type: "partner" as const, closeness: "close" as const, note: "长期合作" },
    };
    const withMeta = renderGraphSnapshotMarkdown(snapshot, "2026-12-25", meta);
    assert.ok(withMeta.includes(relationEdgeTypeLabel("partner")));
    assert.ok(withMeta.includes(relationClosenessLabel("close")));
    assert.ok(withMeta.includes("长期合作"));
});

test("B1 雷达：+N 提示计数与唯一 gradientId 源码守卫", () => {
    assert.equal(countHiddenRadarNodes(0), 0);
    assert.equal(countHiddenRadarNodes(12), 0);
    assert.equal(countHiddenRadarNodes(15), 3);
    assert.equal(computeRadarPositions(15).length, 12);
    const radar = read("src/components/people/MiniRelationRadar.svelte");
    assert.match(radar, /countHiddenRadarNodes/);
    assert.match(radar, /gradientId/);
    assert.match(radar, /fill=\{`url\(#\$\{gradientId\}\)`\}/);
    assert.match(radar, /wb1_radarMoreHint/);
    assert.match(radar, /relationMeta/);
    assert.match(radar, /relationEdgeTypeLabel/);
});

test("B1 宿主桥接：relation meta 经 bridge 路由并可解析宿主插件（无直连服务/无双 localQueues）", async () => {
    const bridgeSrc = read("src/components/graph/graph-host-bridge.ts");
    assert.match(bridgeSrc, /loadRelationEdgeMeta/);
    assert.match(bridgeSrc, /saveRelationEdgeMeta/);
    assert.match(bridgeSrc, /removeRelationEdgeMeta/);
    const memory = new Map<string, unknown>();
    const plugin = {
        name: "siyuan-contacts",
        loadData: async (key: string) => memory.has(key) ? structuredClone(memory.get(key)) : null,
        saveData: async (key: string, value: unknown) => { memory.set(key, structuredClone(value)); },
    };
    const previousWindow = (globalThis as any).window;
    try {
        (globalThis as any).window = { siyuan: { ws: { app: { plugins: [plugin] } } } };
        const bridge = createRelationGraphHostBridge();
        await bridge.saveRelationEdgeMeta(undefined, { sourceDocId: B, targetDocId: A, type: "partner", closeness: "close", note: "桥接保存" });
        const loaded = await bridge.loadRelationEdgeMeta();
        assert.equal(loaded[relationEdgeKey(A, B)]?.type, "partner");
        assert.equal(loaded[relationEdgeKey(A, B)]?.note, "桥接保存");
        assert.equal(await bridge.removeRelationEdgeMeta(undefined, A, B), true);
        assert.deepEqual(await bridge.loadRelationEdgeMeta(), {});

        const graphSrc = read("src/components/graph/RelationGraph.svelte");
        assert.ok(!graphSrc.includes('from "../../services/relation-meta"'), "RelationGraph 不得直连 relation-meta 服务");
        assert.match(graphSrc, /hostBridge\.loadRelationEdgeMeta/);
        assert.match(graphSrc, /hostBridge\.saveRelationEdgeMeta/);
        assert.match(graphSrc, /hostBridge\.removeRelationEdgeMeta/);
        assert.match(graphSrc, /metaTypeLabel/);
        assert.match(graphSrc, /metaColor/);
        assert.match(graphSrc, /closeness = "close"/);
        assert.match(graphSrc, /relationEdgeData/);
    } finally {
        (globalThis as any).window = previousWindow;
    }
});

test("B1 源码守卫：寻路栏、引荐方向、关系标签页、共同活动编辑与职责边界", () => {
    const graph = read("src/components/graph/RelationGraph.svelte");
    // 寻路栏在文字视图之前渲染，带起点/终点选择与组织可点击芯片
    const pathbarAt = graph.indexOf("lvct-graph-pathbar");
    const textViewAt = graph.indexOf('{#if presentation === "text"}');
    assert.ok(pathbarAt > 0 && textViewAt > pathbarAt, "寻路栏必须移到文字/画布视图切换之前");
    assert.match(graph, /selectPathSource|wb1_pathStartLabel/);
    assert.match(graph, /lvct-graph-pathbar__node--org/);
    assert.match(graph, /togglePathOrganizationsChip/);
    assert.match(graph, /showOrgs = true/);
    assert.match(graph, /hiddenEdgeKinds\.has\("introducer"\)/);
    assert.match(graph, /clearOrgFocus/);
    assert.match(graph, /wb1_exitOrgFocus/);
    assert.match(graph, /wb1_timelineArchiveHint/);
    assert.match(graph, /occasionKey\(event\)/);
    assert.match(graph, /已归档/);
    assert.match(graph, /历史成员/);
    assert.match(graph, /renderGraphSnapshotMarkdown\(snapshot,[\s\S]{0,160}relationMeta\)/);
    // 边编辑弹窗：搜索选人、初识引荐方向、师徒方向归属、脏态关闭确认
    assert.match(graph, /introducerItems/);
    assert.match(graph, /wb1_edgeOriginSourceIntroducesTarget/);
    assert.match(graph, /wb1_edgeOriginTargetIntroducesSource/);
    assert.match(graph, /savePersonOrigin/);
    assert.match(graph, /introducedByDocId/);
    assert.match(graph, /directionOwnerDocId/);
    assert.match(graph, /edgeDraftDirectionOwner/);
    assert.match(graph, /hasEdgeDraftChanges/);
    assert.match(graph, /wb1_discardEdgeEditTitle/);

    const relationsTab = read("src/components/people/detail/PersonRelationsTab.svelte");
    assert.match(relationsTab, /confirmDialog/);
    assert.match(relationsTab, /onclick=\{\(\) => void onNavigate\(other\)\}/);
    assert.match(relationsTab, /onOpenPersonDoc\(other\.docId\)/);
    assert.match(relationsTab, /handleEditRelation/);
    assert.match(relationsTab, /handleOpenGraph/);
    assert.match(relationsTab, /wb1_editRelation/);
    assert.match(relationsTab, /wb1_openInGraph/);
    assert.doesNotMatch(relationsTab, /📡|📋/);

    const occasionDialog = read("src/components/OccasionDialog.svelte");
    assert.match(occasionDialog, /initialOccasion/);
    assert.match(occasionDialog, /endDate/);
    assert.match(occasionDialog, /toggleAttendeeRole/);
    assert.match(occasionDialog, /wb1_occToggleRoleAria/);
    assert.match(occasionDialog, /wb1_occFieldEndDate/);
    assert.match(occasionDialog, /const initialDocSeed = normalizeManualDocId\(initialDocId\) \|\| initialDocId\.trim\(\)/);
    assert.doesNotMatch(occasionDialog, /<style>/);

    const hub = read("src/components/people/OccasionsHubDialog.svelte");
    assert.match(hub, /import OccasionDialog from "\.\.\/OccasionDialog\.svelte"/);
    assert.match(hub, /updateOccasion\(undefined, target\.id, input/);
    assert.match(hub, /removeDerivedInteractions: true/);
    assert.match(hub, /wb1_occDeleteAlsoInteractions/);
    assert.match(hub, /deleteOccasion\(undefined, target\.id/);
});

test("B1 共同活动服务：updateOccasion 更新 endDate/角色并重算派生互动，deleteOccasion 可选移除互动", async () => {
    const memory = new Map<string, unknown>();
    const plugin = {
        async loadData(key: string) { return memory.has(key) ? structuredClone(memory.get(key)) : null; },
        async saveData(key: string, value: unknown) { memory.set(key, structuredClone(value)); },
    } as any;
    const occasion = await createOccasion(plugin, {
        title: "团队聚餐",
        type: "meal",
        date: "2026-12-01",
        place: "老地点",
        attendees: [
            { personDocId: A, name: "甲", role: "guest" },
            { personDocId: B, name: "乙", role: "host" },
        ],
        note: "旧备注",
    });
    const firstEvents = (memory.get(INTERACTION_STORAGE_KEY) as any).events;
    assert.equal(firstEvents.length, 2);

    const updated = await updateOccasion(plugin, occasion.id, {
        title: "团队聚餐（改期）",
        type: "meal",
        date: "2026-12-02",
        endDate: "2026-12-03",
        place: "新地点",
        attendees: [
            { personDocId: A, name: "甲", role: "host" },
            { personDocId: C, name: "丙", role: "guest" },
        ],
        note: "新备注",
    }, { syncInteractions: true, syncDocument: false });
    assert.equal(updated.title, "团队聚餐（改期）");
    assert.equal(updated.endDate, "2026-12-03");
    assert.equal(updated.place, "新地点");
    assert.equal(updated.attendees.find((item) => item.personDocId === A)?.role, "host");
    assert.ok(updated.attendees.some((item) => item.personDocId === C));
    const stored = await listOccasions(plugin);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].endDate, "2026-12-03");
    assert.equal((memory.get(OCCASIONS_STORAGE_KEY) as any).occasions[0].title, "团队聚餐（改期）");
    const updatedEvents = (memory.get(INTERACTION_STORAGE_KEY) as any).events;
    assert.equal(updatedEvents.length, 2, "按新参与者重算派生互动");
    assert.deepEqual(updatedEvents.map((item: any) => item.personDocId).sort(), [A, C].sort());
    assert.ok(!updatedEvents.some((item: any) => item.personDocId === B), "旧参与者的派生互动必须移除");
    assert.ok(updatedEvents.every((item: any) => item.externalRef === occasion.id));
    assert.ok(updatedEvents.every((item: any) => item.note.includes("团队聚餐（改期）")));

    // 再次更新仍然可生成（不被旧墓碑拦截）
    await updateOccasion(plugin, occasion.id, {
        title: "团队聚餐（二次改期）",
        type: "meal",
        date: "2026-12-04",
        endDate: "2026-12-05",
        attendees: [{ personDocId: A, name: "甲", role: "host" }],
        note: "二次备注",
    }, { syncInteractions: true, syncDocument: false });
    const secondEvents = (memory.get(INTERACTION_STORAGE_KEY) as any).events;
    assert.equal(secondEvents.length, 1);
    assert.equal(secondEvents[0].personDocId, A);

    // 取消勾选「自动生成互动时间线」时不触碰既有派生互动（不得清空/墓碑旧事件）
    await updateOccasion(plugin, occasion.id, {
        title: "不派生互动",
        attendees: [{ personDocId: A, name: "甲", role: "host" }],
        deriveInteractions: false,
    }, { syncInteractions: false, syncDocument: false });
    const retainedEvents = (memory.get(INTERACTION_STORAGE_KEY) as any).events;
    assert.equal(retainedEvents.length, 1, "取消自动派生不得删除既有互动时间线");
    assert.equal(retainedEvents[0].id, secondEvents[0].id);

    // 删除时显式勾选同时移除派生互动
    const toDelete = await createOccasion(plugin, {
        title: "待删活动",
        type: "party",
        date: "2026-12-05",
        attendees: [{ personDocId: A, name: "甲" }, { personDocId: B, name: "乙" }],
    });
    assert.equal((memory.get(INTERACTION_STORAGE_KEY) as any).events.length, 3);
    await deleteOccasion(plugin, toDelete.id, { removeDerivedInteractions: true });
    const afterDelete = (memory.get(INTERACTION_STORAGE_KEY) as any).events;
    assert.equal(afterDelete.length, 1, "仅移除被删活动派生的互动，既有活动互动保留");
    assert.equal(afterDelete[0].id, secondEvents[0].id);
    assert.equal((await listOccasions(plugin)).some((item) => item.id === toDelete.id), false);

    // 批量追加新事件失败时，旧派生互动必须完整保留（先追加成功、再墓碑旧事件）
    const beforeFailure = structuredClone((memory.get(INTERACTION_STORAGE_KEY) as any).events);
    const failingPlugin = {
        loadData: plugin.loadData,
        async saveData(key: string, value: unknown) {
            if (key === INTERACTION_STORAGE_KEY) throw new Error("模拟互动批量追加失败");
            memory.set(key, structuredClone(value));
        },
    } as any;
    await assert.rejects(
        () => updateOccasion(failingPlugin, occasion.id, {
            title: "追加失败不应清空互动",
            attendees: [{ personDocId: A, name: "甲", role: "host" }],
        }, { syncInteractions: true, syncDocument: false }),
        /模拟互动批量追加失败/,
    );
    assert.deepEqual((memory.get(INTERACTION_STORAGE_KEY) as any).events, beforeFailure, "追加失败必须保留旧派生互动");
});
