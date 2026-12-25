import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    RELATION_CLOSENESS_LEVELS,
    RELATION_EDGE_TYPES,
    RELATION_META_STORAGE_KEY,
    emptyRelationEdgeMetaStore,
    normalizeRelationEdgeMetaStore,
    relationEdgeKey,
    upsertRelationEdgeMeta,
} from "../src/domain/relation-meta.ts";

const root = new URL("../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), "utf8");
const a = "20260101000000-aaaaaaa";
const b = "20260102000000-bbbbbbb";
const c = "20260103000000-ccccccc";

test("W1-1243 关系边旁路元数据：键稳定、字段白名单、空值删除、坏数据不污染", () => {
    assert.equal(relationEdgeKey(a, b), relationEdgeKey(b, a));
    assert.equal(RELATION_META_STORAGE_KEY, "relation-edge-meta.json");
    assert.equal(RELATION_EDGE_TYPES.length, 8);
    assert.equal(RELATION_CLOSENESS_LEVELS.length, 3);

    const store = upsertRelationEdgeMeta(emptyRelationEdgeMetaStore(), {
        sourceDocId: b,
        targetDocId: a,
        type: "partner",
        closeness: "close",
        introducerDocId: c,
        note: "2025 南京闭门会后一起做过尽调",
        updatedAt: 1000,
    });
    const key = relationEdgeKey(a, b);
    assert.deepEqual(store.edges[key], {
        sourceDocId: b,
        targetDocId: a,
        type: "partner",
        closeness: "close",
        introducerDocId: c,
        note: "2025 南京闭门会后一起做过尽调",
        updatedAt: 1000,
    });
    const normalized = normalizeRelationEdgeMetaStore(JSON.parse(JSON.stringify(store)));
    assert.deepEqual(normalized, store);

    // 清除全部字段 → 删边；引入人不能为端点或非法 ID
    const cleared = upsertRelationEdgeMeta(store, { sourceDocId: a, targetDocId: b, introducerDocId: a, note: "" });
    assert.equal(cleared.edges[key], undefined);
    const badIntroducer = normalizeRelationEdgeMetaStore({
        schemaVersion: 1,
        edges: { [key]: { sourceDocId: a, targetDocId: b, type: "partner", introducerDocId: a } },
    });
    assert.equal(badIntroducer.edges[key]?.introducerDocId, undefined);
    assert.deepEqual(normalizeRelationEdgeMetaStore({ schemaVersion: 2, edges: {} }), emptyRelationEdgeMetaStore());
    assert.deepEqual(normalizeRelationEdgeMetaStore(null), emptyRelationEdgeMetaStore());
});

test("W1-1243 人脉 UI 接线：顶部寻路栏（4 筹码 + 1/2/3 跳）与可编辑关系边弹窗/旁路存储", () => {
    const graph = read("src/components/graph/RelationGraph.svelte");
    assert.match(graph, /lvct-graph-pathbar[\s\S]*我怎么认识/);
    for (const chip of ["正式关系", "引荐人", "共同组织", "同场活动"]) {
        assert.ok(graph.includes(chip), `寻路栏缺少筹码：${chip}`);
    }
    assert.match(graph, /pathMaxHops = \$state<1 \| 2 \| 3>\(3\)/);
    assert.match(graph, /pathEdgeKinds, pathIncludeRelated, pathMaxHops/);
    assert.match(graph, /pathIncludeRelated/);
    assert.match(graph, /lvct-edge-dialog/);
    assert.match(graph, /关系类型/);
    assert.match(graph, /亲近程度/);
    assert.match(graph, /引荐人/);
    assert.match(graph, /备注/);
    assert.match(graph, /解除关系/);
    assert.match(graph, /再次点击确认解除/);
    assert.match(graph, /共同组织：.*同场活动/);
    assert.match(graph, /text\("edgeViewPerson", "查看 \{name\}", \{ name: activeEvidence\.sourceName \}\)/);
    assert.match(graph, /text\("edgeViewPerson", "查看 \{name\}", \{ name: activeEvidence\.targetName \}\)/);
    assert.match(graph, /min-height: 44px/);
    assert.match(graph, /loadRelationEdgeMeta/);
    assert.match(graph, /saveRelationEdgeMeta/);

    const service = read("src/services/relation-meta.ts");
    assert.match(service, /RELATION_META_STORAGE_KEY/);
    assert.match(service, /saveJsonVerified/);
    assert.ok(!service.includes("setCell("), "边元数据走旁路 JSON，不写 AV 结构");
    const bridge = read("src/components/graph/graph-host-bridge.ts");
    assert.match(bridge, /removeRelation/);
});
