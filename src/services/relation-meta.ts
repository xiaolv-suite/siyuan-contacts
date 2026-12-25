/**
 * 关系边旁路元数据存储：relation-edge-meta.json（schemaVersion:1）。
 * 仅写插件自管 JSON，不改变 AV 字段/人物文档 IAL；写后严格验证。
 */
import type { Plugin } from "siyuan";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage.ts";
import {
    RELATION_META_STORE_VERSION,
    RELATION_META_STORAGE_KEY,
    normalizeRelationEdgeMetaStore,
    relationEdgeKey,
    upsertRelationEdgeMeta,
    type RelationCloseness,
    type RelationEdgeMeta,
    type RelationEdgeMetaStore,
    type RelationEdgeType,
} from "../domain/relation-meta.ts";

export async function loadRelationEdgeMetaStore(plugin: Plugin): Promise<RelationEdgeMetaStore> {
    return normalizeRelationEdgeMetaStore(await loadJsonStrict(plugin, RELATION_META_STORAGE_KEY));
}

export async function loadRelationEdgeMeta(plugin: Plugin): Promise<Record<string, RelationEdgeMeta>> {
    return (await loadRelationEdgeMetaStore(plugin)).edges;
}

export async function saveRelationEdgeMeta(
    plugin: Plugin,
    input: {
        sourceDocId: string;
        targetDocId: string;
        type?: RelationEdgeType;
        closeness?: RelationCloseness;
        introducerDocId?: string;
        note?: string;
    },
): Promise<RelationEdgeMeta | null> {
    if (input.sourceDocId === input.targetDocId) throw new Error("不能编辑人物自身关系");
    return withStoreLock(RELATION_META_STORAGE_KEY, async () => {
        const current = await loadRelationEdgeMetaStore(plugin);
        const next = upsertRelationEdgeMeta(current, input);
        await saveJsonVerified(plugin, RELATION_META_STORAGE_KEY, {
            schemaVersion: RELATION_META_STORE_VERSION,
            edges: next.edges,
        });
        return next.edges[relationEdgeKey(input.sourceDocId, input.targetDocId)] ?? null;
    });
}
