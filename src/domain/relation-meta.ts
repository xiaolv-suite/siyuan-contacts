/**
 * 关系边旁路元数据（纯函数层）：类型/亲近程度/引荐人/备注只存插件旁路 JSON，
 * 不修改人脉数据库 AV 结构，也不改写人物文档 IAL。
 */
import { isPersonDocId } from "./person-origin.ts";

export const RELATION_META_STORAGE_KEY = "relation-edge-meta.json";
export const RELATION_META_STORE_VERSION = 1;
export const RELATION_NOTE_MAX_LENGTH = 500;

export const RELATION_EDGE_TYPES = [
    { key: "partner", zh: "合伙人", en: "Partner" },
    { key: "colleague", zh: "同事", en: "Colleague" },
    { key: "former-colleague", zh: "前同事", en: "Former colleague" },
    { key: "friend", zh: "朋友", en: "Friend" },
    { key: "classmate", zh: "同学", en: "Classmate" },
    { key: "mentor", zh: "师徒", en: "Mentor" },
    { key: "family", zh: "家人", en: "Family" },
    { key: "client", zh: "客户", en: "Client" },
] as const;

export type RelationEdgeType = typeof RELATION_EDGE_TYPES[number]["key"];

export const RELATION_CLOSENESS_LEVELS = [
    { key: "weak", zh: "弱联系", en: "Weak" },
    { key: "normal", zh: "一般", en: "Normal" },
    { key: "close", zh: "密切", en: "Close" },
] as const;

export type RelationCloseness = typeof RELATION_CLOSENESS_LEVELS[number]["key"];

export interface RelationEdgeMeta {
    sourceDocId: string;
    targetDocId: string;
    type?: RelationEdgeType;
    closeness?: RelationCloseness;
    introducerDocId?: string;
    note?: string;
    updatedAt?: number;
}

export interface RelationEdgeMetaStore {
    schemaVersion: 1;
    edges: Record<string, RelationEdgeMeta>;
}

const TYPE_KEYS = new Set<string>(RELATION_EDGE_TYPES.map((item) => item.key));
const CLOSENESS_KEYS = new Set<string>(RELATION_CLOSENESS_LEVELS.map((item) => item.key));

export function emptyRelationEdgeMetaStore(): RelationEdgeMetaStore {
    return { schemaVersion: RELATION_META_STORE_VERSION, edges: {} };
}

export function relationEdgeKey(firstDocId: string, secondDocId: string): string {
    return firstDocId <= secondDocId ? `${firstDocId}~${secondDocId}` : `${secondDocId}~${firstDocId}`;
}

export function relationEdgeTypeLabel(type: RelationEdgeType | undefined, zh = true): string {
    if (!type) return "";
    const hit = RELATION_EDGE_TYPES.find((item) => item.key === type);
    return hit ? (zh ? hit.zh : hit.en) : "";
}

export function relationClosenessLabel(level: RelationCloseness | undefined, zh = true): string {
    if (!level) return "";
    const hit = RELATION_CLOSENESS_LEVELS.find((item) => item.key === level);
    return hit ? (zh ? hit.zh : hit.en) : "";
}

function cleanNote(raw: unknown): string {
    if (typeof raw !== "string") return "";
    return raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, RELATION_NOTE_MAX_LENGTH).trim();
}

export function normalizeRelationEdgeMeta(raw: unknown): RelationEdgeMeta | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const entry = raw as Record<string, unknown>;
    const sourceDocId = typeof entry.sourceDocId === "string" ? entry.sourceDocId.trim() : "";
    const targetDocId = typeof entry.targetDocId === "string" ? entry.targetDocId.trim() : "";
    if (!isPersonDocId(sourceDocId) || !isPersonDocId(targetDocId) || sourceDocId === targetDocId) return null;
    const type = typeof entry.type === "string" && TYPE_KEYS.has(entry.type) ? entry.type as RelationEdgeType : undefined;
    const closeness = typeof entry.closeness === "string" && CLOSENESS_KEYS.has(entry.closeness) ? entry.closeness as RelationCloseness : undefined;
    const rawIntroducer = typeof entry.introducerDocId === "string" ? entry.introducerDocId.trim() : "";
    const introducerDocId = isPersonDocId(rawIntroducer) && rawIntroducer !== sourceDocId && rawIntroducer !== targetDocId ? rawIntroducer : undefined;
    const note = cleanNote(entry.note);
    const updatedAt = typeof entry.updatedAt === "number" && Number.isFinite(entry.updatedAt) ? entry.updatedAt : undefined;
    if (!type && !closeness && !introducerDocId && !note) return null;
    return {
        sourceDocId,
        targetDocId,
        ...(type ? { type } : {}),
        ...(closeness ? { closeness } : {}),
        ...(introducerDocId ? { introducerDocId } : {}),
        ...(note ? { note } : {}),
        ...(updatedAt ? { updatedAt } : {}),
    };
}

export function normalizeRelationEdgeMetaStore(raw: unknown): RelationEdgeMetaStore {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyRelationEdgeMetaStore();
    const record = raw as Record<string, unknown>;
    if (record.schemaVersion !== RELATION_META_STORE_VERSION || !record.edges || typeof record.edges !== "object" || Array.isArray(record.edges)) {
        return emptyRelationEdgeMetaStore();
    }
    const edges: Record<string, RelationEdgeMeta> = {};
    for (const value of Object.values(record.edges as Record<string, unknown>)) {
        const normalized = normalizeRelationEdgeMeta(value);
        if (!normalized) continue;
        edges[relationEdgeKey(normalized.sourceDocId, normalized.targetDocId)] = normalized;
    }
    return { schemaVersion: RELATION_META_STORE_VERSION, edges };
}

export function upsertRelationEdgeMeta(
    store: RelationEdgeMetaStore,
    input: {
        sourceDocId: string;
        targetDocId: string;
        type?: RelationEdgeType;
        closeness?: RelationCloseness;
        introducerDocId?: string;
        note?: string;
        updatedAt?: number;
    },
): RelationEdgeMetaStore {
    const key = relationEdgeKey(input.sourceDocId, input.targetDocId);
    const next: RelationEdgeMeta = {
        sourceDocId: input.sourceDocId,
        targetDocId: input.targetDocId,
        ...(input.type && TYPE_KEYS.has(input.type) ? { type: input.type } : {}),
        ...(input.closeness && CLOSENESS_KEYS.has(input.closeness) ? { closeness: input.closeness } : {}),
        ...(isPersonDocId(input.introducerDocId ?? "") && input.introducerDocId !== input.sourceDocId && input.introducerDocId !== input.targetDocId ? { introducerDocId: input.introducerDocId } : {}),
        ...(cleanNote(input.note) ? { note: cleanNote(input.note) } : {}),
        updatedAt: typeof input.updatedAt === "number" && Number.isFinite(input.updatedAt) ? input.updatedAt : Date.now(),
    };
    const edges = { ...store.edges };
    if (next.type || next.closeness || next.introducerDocId || next.note) {
        edges[key] = next;
    } else {
        delete edges[key];
    }
    return { schemaVersion: RELATION_META_STORE_VERSION, edges };
}
