/**
 * 关系边旁路元数据（纯函数层）：类型/亲近程度/引荐人/备注只存插件旁路 JSON，
 * 不修改人脉数据库 AV 结构，也不改写人物文档 IAL。
 *
 * 2026-12-25（topic#182）：端点按字典序规范化存储；有向关系（如 mentor 师徒）用
 * 可选 directionOwnerDocId 记录方向归属（必须是两端之一）；版本/结构不匹配 fail-closed 抛
 * StoreIntegrityError，严禁静默清空覆盖。
 */
import { StoreIntegrityError } from "./store-integrity.ts";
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
    /** 端点按字典序规范化（sourceDocId <= targetDocId） */
    sourceDocId: string;
    targetDocId: string;
    type?: RelationEdgeType;
    closeness?: RelationCloseness;
    introducerDocId?: string;
    note?: string;
    /** 有向关系（如 mentor 师徒）的方向归属端点：必须是 sourceDocId 或 targetDocId 之一 */
    directionOwnerDocId?: string;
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

/** 端点有序后的稳定键：a~b（a <= b）。 */
export function relationEdgeKey(firstDocId: string, secondDocId: string): string {
    const first = String(firstDocId ?? "").trim();
    const second = String(secondDocId ?? "").trim();
    return first <= second ? `${first}~${second}` : `${second}~${first}`;
}

/** 规范化端点顺序；返回 null 表示端点非法或相同。 */
export function normalizeRelationEdgeEndpoints(
    firstDocId: string,
    secondDocId: string,
): { sourceDocId: string; targetDocId: string } | null {
    const first = String(firstDocId ?? "").trim();
    const second = String(secondDocId ?? "").trim();
    if (!isPersonDocId(first) || !isPersonDocId(second) || first === second) return null;
    return first <= second ? { sourceDocId: first, targetDocId: second } : { sourceDocId: second, targetDocId: first };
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
    const endpoints = normalizeRelationEdgeEndpoints(
        typeof entry.sourceDocId === "string" ? entry.sourceDocId : "",
        typeof entry.targetDocId === "string" ? entry.targetDocId : "",
    );
    if (!endpoints) return null;
    const { sourceDocId, targetDocId } = endpoints;
    const type = typeof entry.type === "string" && TYPE_KEYS.has(entry.type) ? entry.type as RelationEdgeType : undefined;
    const closeness = typeof entry.closeness === "string" && CLOSENESS_KEYS.has(entry.closeness) ? entry.closeness as RelationCloseness : undefined;
    const rawIntroducer = typeof entry.introducerDocId === "string" ? entry.introducerDocId.trim() : "";
    const introducerDocId = isPersonDocId(rawIntroducer) && rawIntroducer !== sourceDocId && rawIntroducer !== targetDocId ? rawIntroducer : undefined;
    const rawDirectionOwner = typeof entry.directionOwnerDocId === "string" ? entry.directionOwnerDocId.trim() : "";
    const directionOwnerDocId = rawDirectionOwner === sourceDocId || rawDirectionOwner === targetDocId ? rawDirectionOwner : undefined;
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
        ...(directionOwnerDocId ? { directionOwnerDocId } : {}),
        ...(updatedAt !== undefined ? { updatedAt } : {}),
    };
}

/**
 * 展示/普通读取归一化：缺失（null/空串）返回空 store；版本或结构不兼容抛
 * StoreIntegrityError（不再静默清空，避免随后写入覆盖磁盘上的有效数据）。
 */
export function normalizeRelationEdgeMetaStore(raw: unknown): RelationEdgeMetaStore {
    if (raw === null || raw === undefined || raw === "") return emptyRelationEdgeMetaStore();
    if (typeof raw !== "object" || Array.isArray(raw)) {
        throw new StoreIntegrityError("关系边补充信息", "需要版本化对象");
    }
    const record = raw as Record<string, unknown>;
    if (record.schemaVersion !== RELATION_META_STORE_VERSION) {
        throw new StoreIntegrityError("关系边补充信息", "版本不兼容");
    }
    if (!record.edges || typeof record.edges !== "object" || Array.isArray(record.edges)) {
        throw new StoreIntegrityError("关系边补充信息", "edges 必须为对象");
    }
    const edges: Record<string, RelationEdgeMeta> = {};
    for (const value of Object.values(record.edges as Record<string, unknown>)) {
        const normalized = normalizeRelationEdgeMeta(value);
        if (!normalized) continue;
        edges[relationEdgeKey(normalized.sourceDocId, normalized.targetDocId)] = normalized;
    }
    return { schemaVersion: RELATION_META_STORE_VERSION, edges };
}

/** 严格写入读取：与展示读取同源校验，但任何非法条目/重复端点键均显式抛错（fail-closed）。 */
export function normalizeRelationEdgeMetaStoreForWrite(raw: unknown): RelationEdgeMetaStore {
    if (raw === null || raw === undefined || raw === "") return emptyRelationEdgeMetaStore();
    if (typeof raw !== "object" || Array.isArray(raw)) {
        throw new StoreIntegrityError("关系边补充信息", "需要版本化对象");
    }
    const record = raw as Record<string, unknown>;
    if (record.schemaVersion !== RELATION_META_STORE_VERSION) {
        throw new StoreIntegrityError("关系边补充信息", "版本不兼容");
    }
    if (!record.edges || typeof record.edges !== "object" || Array.isArray(record.edges)) {
        throw new StoreIntegrityError("关系边补充信息", "edges 必须为对象");
    }
    const entries = Object.entries(record.edges as Record<string, unknown>);
    const edges: Record<string, RelationEdgeMeta> = {};
    for (let index = 0; index < entries.length; index += 1) {
        const [rawKey, value] = entries[index];
        const normalized = normalizeRelationEdgeMeta(value);
        if (!normalized) {
            throw new StoreIntegrityError("关系边补充信息", `关系边字段或端点无效（${rawKey}）`, entries.length, index);
        }
        const key = relationEdgeKey(normalized.sourceDocId, normalized.targetDocId);
        if (key in edges) {
            throw new StoreIntegrityError("关系边补充信息", `存在重复关系边（${key}）`, entries.length, index);
        }
        edges[key] = normalized;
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
        directionOwnerDocId?: string;
        updatedAt?: number;
    },
): RelationEdgeMetaStore {
    const endpoints = normalizeRelationEdgeEndpoints(input.sourceDocId, input.targetDocId);
    if (!endpoints) throw new Error("关系边端点无效或不能编辑人物自身关系");
    const { sourceDocId, targetDocId } = endpoints;
    const key = relationEdgeKey(sourceDocId, targetDocId);
    const introducer = typeof input.introducerDocId === "string" ? input.introducerDocId.trim() : "";
    const directionOwner = typeof input.directionOwnerDocId === "string" ? input.directionOwnerDocId.trim() : "";
    const next: RelationEdgeMeta = {
        sourceDocId,
        targetDocId,
        ...(input.type && TYPE_KEYS.has(input.type) ? { type: input.type } : {}),
        ...(input.closeness && CLOSENESS_KEYS.has(input.closeness) ? { closeness: input.closeness } : {}),
        ...(isPersonDocId(introducer) && introducer !== sourceDocId && introducer !== targetDocId ? { introducerDocId: introducer } : {}),
        ...(cleanNote(input.note) ? { note: cleanNote(input.note) } : {}),
        ...(directionOwner === sourceDocId || directionOwner === targetDocId ? { directionOwnerDocId: directionOwner } : {}),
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
