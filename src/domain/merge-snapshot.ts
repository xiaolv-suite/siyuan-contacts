/**
 * 重复联系人合并快照日志（E-31 撤销与失败补偿）：
 * - 合并前记录主次人物摘要、所有会被迁移改写的自管 JSON 原始值与人物文档自定义属性；
 * - 成功后保留 7 天，可从「设置 → 合并撤销」恢复合并前状态；
 * - 合并失败时用同一快照自动补偿回滚，原快照继续留档供核对。
 */
import type { ContactSummary } from "./person.ts";

export const MERGE_SNAPSHOT_STORAGE_KEY = "contact-merge-snapshots.json";
export const MERGE_SNAPSHOT_STORE_VERSION = 1;
export const MERGE_SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MERGE_SNAPSHOT_LIMIT = 12;

export type MergeSnapshotStatus = "pending" | "committed" | "rolled_back" | "rollback_failed" | "undone";

export interface MergeSnapshotStoreValue {
    /** 合并前该键是否存在（false 表示合并前不存在，回滚时写回 null/空值）。 */
    present: boolean;
    value: unknown;
}

export interface MergeSnapshotEntry {
    id: string;
    createdAt: number;
    expiresAt: number;
    status: MergeSnapshotStatus;
    primary: ContactSummary;
    secondary: ContactSummary;
    /** 合并前各插件自管 JSON 存储的原始值（逐键捕获，回滚时原样写回）。 */
    stores: Record<string, MergeSnapshotStoreValue>;
    /** 合并前人物文档自定义属性；null 表示读取失败未捕获，回滚时跳过属性恢复避免误删。 */
    primaryAttrs: Record<string, string> | null;
    secondaryAttrs: Record<string, string> | null;
    warnings?: string[];
    failure?: string;
    rollbackErrors?: string[];
    rollbackAt?: number;
    undoneAt?: number;
}

export interface MergeSnapshotStore {
    schemaVersion: typeof MERGE_SNAPSHOT_STORE_VERSION;
    snapshots: MergeSnapshotEntry[];
}

export interface MergeUndoSummary {
    id: string;
    createdAt: number;
    expiresAt: number;
    primaryDocId: string;
    secondaryDocId: string;
    primaryName: string;
    secondaryName: string;
    warningCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeContactSummary(raw: unknown, label: string): ContactSummary {
    if (!isRecord(raw) || typeof raw.docId !== "string" || typeof raw.itemId !== "string" || typeof raw.name !== "string") {
        throw new Error(`合并快照日志损坏：${label} 人物摘要缺少必需字段，原文件已保留`);
    }
    return raw as unknown as ContactSummary;
}

function normalizeAttrs(raw: unknown): Record<string, string> | null {
    if (raw === null) return null;
    if (!isRecord(raw)) return null;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) {
        if (typeof value === "string") out[key] = value;
    }
    return out;
}

const STATUSES = new Set<MergeSnapshotStatus>(["pending", "committed", "rolled_back", "rollback_failed", "undone"]);

function normalizeEntry(raw: unknown): MergeSnapshotEntry {
    if (!isRecord(raw)) throw new Error("合并快照日志损坏：条目不是对象，原文件已保留");
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const createdAt = Number(raw.createdAt);
    const expiresAt = Number(raw.expiresAt);
    const status = String(raw.status ?? "") as MergeSnapshotStatus;
    if (!id || !Number.isFinite(createdAt) || !Number.isFinite(expiresAt) || !STATUSES.has(status)) {
        throw new Error("合并快照日志损坏：条目标识/时间/状态非法，原文件已保留");
    }
    if (!isRecord(raw.stores)) {
        throw new Error("合并快照日志损坏：stores 不是对象，原文件已保留");
    }
    const stores: Record<string, MergeSnapshotStoreValue> = {};
    for (const [key, value] of Object.entries(raw.stores)) {
        if (!isRecord(value) || typeof value.present !== "boolean") {
            throw new Error(`合并快照日志损坏：存储 ${key} 快照形状非法，原文件已保留`);
        }
        stores[key] = { present: value.present, value: value.value };
    }
    const rollbackErrors = Array.isArray(raw.rollbackErrors)
        ? raw.rollbackErrors.filter((item): item is string => typeof item === "string")
        : undefined;
    return {
        id,
        createdAt,
        expiresAt,
        status,
        primary: normalizeContactSummary(raw.primary, "primary"),
        secondary: normalizeContactSummary(raw.secondary, "secondary"),
        stores,
        primaryAttrs: normalizeAttrs(raw.primaryAttrs),
        secondaryAttrs: normalizeAttrs(raw.secondaryAttrs),
        ...(Array.isArray(raw.warnings) ? { warnings: raw.warnings.filter((item): item is string => typeof item === "string") } : {}),
        ...(typeof raw.failure === "string" ? { failure: raw.failure } : {}),
        ...(rollbackErrors ? { rollbackErrors } : {}),
        ...(typeof raw.rollbackAt === "number" && Number.isFinite(raw.rollbackAt) ? { rollbackAt: raw.rollbackAt } : {}),
        ...(typeof raw.undoneAt === "number" && Number.isFinite(raw.undoneAt) ? { undoneAt: raw.undoneAt } : {}),
    };
}

export function normalizeMergeSnapshotStore(raw: unknown): MergeSnapshotStore {
    if (raw === null || raw === undefined || raw === "") {
        return { schemaVersion: MERGE_SNAPSHOT_STORE_VERSION, snapshots: [] };
    }
    if (!isRecord(raw) || raw.schemaVersion !== MERGE_SNAPSHOT_STORE_VERSION || !Array.isArray(raw.snapshots)) {
        throw new Error("合并快照日志格式损坏（contact-merge-snapshots.json）。已停止合并/撤销以保护原文件；请先备份并检查该文件，或将其移出插件数据目录后重试。");
    }
    return {
        schemaVersion: MERGE_SNAPSHOT_STORE_VERSION,
        snapshots: raw.snapshots.map(normalizeEntry),
    };
}

export function isMergeUndoActive(entry: MergeSnapshotEntry, now = Date.now()): boolean {
    return entry.status === "committed" && entry.expiresAt > now;
}

/** 清理过期快照并限制总量；pending/未过期/近期失败补偿记录优先保留。 */
export function pruneMergeSnapshots(store: MergeSnapshotStore, now = Date.now()): MergeSnapshotStore {
    const keep = store.snapshots.filter((entry) => {
        if (entry.status === "pending") return true;
        if (entry.status === "rollback_failed") return entry.expiresAt > now || now - entry.createdAt <= MERGE_SNAPSHOT_TTL_MS;
        if (entry.status === "committed") return entry.expiresAt > now;
        return entry.expiresAt > now;
    });
    keep.sort((a, b) => a.createdAt - b.createdAt);
    const limited = keep.length > MERGE_SNAPSHOT_LIMIT ? keep.slice(keep.length - MERGE_SNAPSHOT_LIMIT) : keep;
    return { schemaVersion: MERGE_SNAPSHOT_STORE_VERSION, snapshots: limited };
}

export function toMergeUndoSummary(entry: MergeSnapshotEntry): MergeUndoSummary {
    return {
        id: entry.id,
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
        primaryDocId: entry.primary.docId,
        secondaryDocId: entry.secondary.docId,
        primaryName: entry.primary.name,
        secondaryName: entry.secondary.name,
        warningCount: entry.warnings?.length ?? 0,
    };
}

export function createMergeSnapshotId(now = Date.now()): string {
    return `merge-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
