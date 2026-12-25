/**
 * 关系边旁路元数据存储：relation-edge-meta.json（schemaVersion:1）。
 * 仅写插件自管 JSON，不改变 AV 字段/人物文档 IAL；写后严格验证（版本/结构不匹配 fail-closed）。
 */
import type { Plugin } from "siyuan";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage.ts";
import {
    RELATION_META_STORE_VERSION,
    RELATION_META_STORAGE_KEY,
    normalizeRelationEdgeMeta,
    normalizeRelationEdgeMetaStore,
    normalizeRelationEdgeMetaStoreForWrite,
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

async function loadRelationEdgeMetaStoreForWrite(plugin: Plugin): Promise<RelationEdgeMetaStore> {
    return normalizeRelationEdgeMetaStoreForWrite(await loadJsonStrict(plugin, RELATION_META_STORAGE_KEY));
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
        directionOwnerDocId?: string;
    },
): Promise<RelationEdgeMeta | null> {
    if (input.sourceDocId === input.targetDocId) throw new Error("不能编辑人物自身关系");
    return withStoreLock(RELATION_META_STORAGE_KEY, async () => {
        const current = await loadRelationEdgeMetaStoreForWrite(plugin);
        const next = upsertRelationEdgeMeta(current, input);
        await saveJsonVerified(plugin, RELATION_META_STORAGE_KEY, {
            schemaVersion: RELATION_META_STORE_VERSION,
            edges: next.edges,
        });
        return next.edges[relationEdgeKey(input.sourceDocId, input.targetDocId)] ?? null;
    });
}

/** 关系解除时同步清理对应边元数据；不存在为幂等空操作。 */
export async function removeRelationEdgeMeta(
    plugin: Plugin,
    sourceDocId: string,
    targetDocId: string,
): Promise<boolean> {
    const cleanSource = String(sourceDocId ?? "").trim();
    const cleanTarget = String(targetDocId ?? "").trim();
    if (!cleanSource || !cleanTarget || cleanSource === cleanTarget) return false;
    const key = relationEdgeKey(cleanSource, cleanTarget);
    return withStoreLock(RELATION_META_STORAGE_KEY, async () => {
        const current = await loadRelationEdgeMetaStoreForWrite(plugin);
        if (!(key in current.edges)) return false;
        const edges = { ...current.edges };
        delete edges[key];
        await saveJsonVerified(plugin, RELATION_META_STORAGE_KEY, {
            schemaVersion: RELATION_META_STORE_VERSION,
            edges,
        });
        return true;
    });
}

/**
 * 合并人物时重写关系边元数据：
 * - secondaryDocId 作为端点/引荐人/方向归属均改写为 primaryDocId；
 * - 端点有序化后若 source===target 或边界失效则剔除；
 * - 目标键已有主人物边时现状优先（主人物非空字段保留，缺失字段由迁移边补齐）。
 */
export async function migrateRelationEdgeMetaForMerge(
    plugin: Plugin,
    primaryDocId: string,
    secondaryDocId: string,
): Promise<number> {
    if (!primaryDocId || !secondaryDocId || primaryDocId === secondaryDocId) return 0;
    return withStoreLock(RELATION_META_STORAGE_KEY, async () => {
        const current = await loadRelationEdgeMetaStoreForWrite(plugin);
        const rewrite = (id: string | undefined): string | undefined => id === secondaryDocId ? primaryDocId : id;
        const nextEdges: Record<string, RelationEdgeMeta> = {};
        let migrated = 0;
        let changed = false;
        for (const [key, edge] of Object.entries(current.edges)) {
            const involved = edge.sourceDocId === secondaryDocId
                || edge.targetDocId === secondaryDocId
                || edge.introducerDocId === secondaryDocId
                || edge.directionOwnerDocId === secondaryDocId;
            if (!involved) {
                nextEdges[key] = edge;
                continue;
            }
            changed = true;
            const normalized = normalizeRelationEdgeMeta({
                ...edge,
                sourceDocId: rewrite(edge.sourceDocId),
                targetDocId: rewrite(edge.targetDocId),
                ...(edge.introducerDocId ? { introducerDocId: rewrite(edge.introducerDocId) } : {}),
                ...(edge.directionOwnerDocId ? { directionOwnerDocId: rewrite(edge.directionOwnerDocId) } : {}),
            });
            if (!normalized) continue; // 合并后成为自环（如两端均被改写为同一人）或无有效字段
            const targetKey = relationEdgeKey(normalized.sourceDocId, normalized.targetDocId);
            const existing = nextEdges[targetKey];
            if (!existing) {
                nextEdges[targetKey] = normalized;
                migrated += 1;
                continue;
            }
            // 现状优先：主人物已有字段保留，缺失字段与较新的更新时间由迁移边补齐
            const mergedType = existing.type ?? normalized.type;
            const mergedCloseness = existing.closeness ?? normalized.closeness;
            const mergedIntroducer = existing.introducerDocId ?? normalized.introducerDocId;
            const mergedNote = existing.note ?? normalized.note;
            const mergedDirectionOwner = existing.directionOwnerDocId ?? normalized.directionOwnerDocId;
            const mergedUpdatedAt = Math.max(existing.updatedAt ?? 0, normalized.updatedAt ?? 0);
            nextEdges[targetKey] = {
                sourceDocId: existing.sourceDocId,
                targetDocId: existing.targetDocId,
                ...(mergedType ? { type: mergedType } : {}),
                ...(mergedCloseness ? { closeness: mergedCloseness } : {}),
                ...(mergedIntroducer ? { introducerDocId: mergedIntroducer } : {}),
                ...(mergedNote ? { note: mergedNote } : {}),
                ...(mergedDirectionOwner ? { directionOwnerDocId: mergedDirectionOwner } : {}),
                ...(mergedUpdatedAt > 0 ? { updatedAt: mergedUpdatedAt } : {}),
            };
            migrated += 1;
        }
        if (changed) {
            await saveJsonVerified(plugin, RELATION_META_STORAGE_KEY, {
                schemaVersion: RELATION_META_STORE_VERSION,
                edges: nextEdges,
            });
        }
        return migrated;
    });
}

/** 迁移包恢复：只补本机缺失的边键，不覆盖本机已有补充信息（现状优先）。 */
export async function mergeRelationEdgeMetaStore(
    plugin: Plugin,
    incomingRaw: unknown,
): Promise<number> {
    const incoming = normalizeRelationEdgeMetaStoreForWrite(incomingRaw);
    if (Object.keys(incoming.edges).length === 0) return 0;
    return withStoreLock(RELATION_META_STORAGE_KEY, async () => {
        const current = await loadRelationEdgeMetaStoreForWrite(plugin);
        const nextEdges = { ...current.edges };
        let added = 0;
        for (const [key, edge] of Object.entries(incoming.edges)) {
            if (key in nextEdges) continue;
            nextEdges[key] = edge;
            added += 1;
        }
        if (added > 0) {
            await saveJsonVerified(plugin, RELATION_META_STORAGE_KEY, {
                schemaVersion: RELATION_META_STORE_VERSION,
                edges: nextEdges,
            });
        }
        return added;
    });
}
