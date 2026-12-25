/**
 * 统一的「互动 / 跟进 → 小驴打卡」同步与对账服务（CT-03）。
 * - facade 路径（recordInteraction / 完成跟进）与外部桥路径共同走这里；
 * - 打卡桥返回 false（未安装、未就绪、超时、被拒绝、结果未确认）或抛错时，
 *   把这次写入留底到持久化对账队列（插件 data，Web Lock + 写后回读），绝不静默丢弃；
 * - 后续由启动时的 flushPendingCheckinReconcile 或显式重试按同一 externalRef 幂等补写，
 *   补写成功后自动清队列；撤销互动时也会清掉该 externalRef 的待对账项。
 */
import type { Plugin } from "siyuan";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage.ts";
import { logCheckinEventOutcome } from "../libs/ecosystem-bridge-kit";
import { getContactsBridgeCallerProof } from "./bridge-caller-proof";

export const CHECKIN_RECONCILE_STORAGE_KEY = "checkin-reconcile.json";

/** 队列上限：防止小驴打卡长期未安装时无限增长；超限时显式报错并保留既有待补写条目，绝不静默丢弃。 */
const MAX_PENDING_CHECKIN_EVENTS = 200;
const MAX_ERROR_LENGTH = 160;

export interface CheckinReconcileInput {
    itemId: string;
    externalRef: string;
    value?: number;
    note?: string;
    /** 事件发生时间（毫秒时间戳）；缺省为当前时间。补写时沿用入队时冻结的时间。 */
    occurredAt?: number;
    personDocId?: string;
    eventId?: string;
}

export interface PendingCheckinEvent {
    itemId: string;
    externalRef: string;
    value: number;
    note?: string;
    occurredAt: string;
    personDocId?: string;
    eventId?: string;
    queuedAt: string;
    attempts: number;
    lastError?: string;
}

interface CheckinReconcileStore {
    schemaVersion: 1;
    pending: PendingCheckinEvent[];
}

export interface CheckinReconcileResult {
    attempted: number;
    synced: number;
    pending: number;
}

function errorSummary(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error ?? "");
    const text = raw.replace(/\s+/g, " ").trim().slice(0, MAX_ERROR_LENGTH);
    return text || "unknown";
}

function occurredAtIso(occurredAt?: number): string {
    if (typeof occurredAt === "number" && Number.isFinite(occurredAt)) {
        const date = new Date(occurredAt);
        if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
    return new Date().toISOString();
}

function decodeStore(raw: unknown): CheckinReconcileStore {
    if (raw === null || raw === undefined || raw === "") return { schemaVersion: 1, pending: [] };
    if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("打卡对账队列格式不正确，操作已停止");
    const store = raw as { schemaVersion?: unknown; pending?: unknown };
    if (store.schemaVersion !== 1 || !Array.isArray(store.pending)) throw new Error("打卡对账队列版本或结构不兼容，操作已停止");
    const pending: PendingCheckinEvent[] = [];
    const seen = new Set<string>();
    for (const item of store.pending) {
        if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("打卡对账队列条目损坏，操作已停止");
        const entry = item as Record<string, unknown>;
        const itemId = typeof entry.itemId === "string" ? entry.itemId.trim() : "";
        const externalRef = typeof entry.externalRef === "string" ? entry.externalRef.trim() : "";
        const occurredAt = typeof entry.occurredAt === "string" ? entry.occurredAt : "";
        const queuedAt = typeof entry.queuedAt === "string" ? entry.queuedAt : "";
        const value = entry.value === undefined ? 1 : entry.value;
        const attempts = entry.attempts;
        if (!itemId || !externalRef || !occurredAt || !queuedAt || seen.has(externalRef)
            || typeof value !== "number" || !Number.isFinite(value)
            || typeof attempts !== "number" || !Number.isInteger(attempts) || attempts < 0
            || (entry.note !== undefined && typeof entry.note !== "string")
            || (entry.personDocId !== undefined && typeof entry.personDocId !== "string")
            || (entry.eventId !== undefined && typeof entry.eventId !== "string")
            || (entry.lastError !== undefined && typeof entry.lastError !== "string")) {
            throw new Error("打卡对账队列条目损坏，操作已停止");
        }
        seen.add(externalRef);
        pending.push({
            itemId,
            externalRef,
            value,
            ...(entry.note ? { note: entry.note } : {}),
            occurredAt,
            ...(entry.personDocId ? { personDocId: entry.personDocId } : {}),
            ...(entry.eventId ? { eventId: entry.eventId } : {}),
            queuedAt,
            attempts,
            ...(entry.lastError ? { lastError: entry.lastError } : {}),
        });
    }
    return { schemaVersion: 1, pending };
}

async function writeCheckinEvent(entry: Pick<PendingCheckinEvent, "itemId" | "externalRef" | "value" | "note" | "occurredAt">): Promise<boolean> {
    const outcome = await logCheckinEventOutcome({
        itemId: entry.itemId,
        value: entry.value,
        externalRef: entry.externalRef,
        ...(entry.note ? { note: entry.note } : {}),
        occurredAt: entry.occurredAt,
        callerProof: getContactsBridgeCallerProof(),
    });
    return outcome.state === "applied" && outcome.data === true;
}

/** 写入或更新一条待对账记录（同 externalRef 去重，attempts 累加，保留首次入队时间）。 */
async function enqueuePendingCheckin(plugin: Plugin, entry: PendingCheckinEvent): Promise<void> {
    await withStoreLock(CHECKIN_RECONCILE_STORAGE_KEY, async () => {
        const store = decodeStore(await loadJsonStrict(plugin, CHECKIN_RECONCILE_STORAGE_KEY));
        const existing = store.pending.find((item) => item.externalRef === entry.externalRef);
        const merged: PendingCheckinEvent = {
            ...entry,
            attempts: existing ? existing.attempts + 1 : 1,
            queuedAt: existing?.queuedAt ?? entry.queuedAt,
            ...(entry.lastError ? { lastError: entry.lastError } : existing?.lastError ? { lastError: existing.lastError } : {}),
        };
        const pending = [
            ...store.pending.filter((item) => item.externalRef !== entry.externalRef),
            merged,
        ];
        if (pending.length > MAX_PENDING_CHECKIN_EVENTS) {
            // 绝不静默丢弃既有待补写事件：超限显式失败，由调用方日志留痕并保留原队列
            throw new Error(`打卡对账队列已达上限（${MAX_PENDING_CHECKIN_EVENTS}），未丢弃既有待补写事件；请先恢复小驴打卡并重试`);
        }
        await saveJsonVerified(plugin, CHECKIN_RECONCILE_STORAGE_KEY, { schemaVersion: 1, pending } satisfies CheckinReconcileStore);
    });
}

/**
 * 同步一条打卡事实；成功返回 true，false 或异常则留底到对账队列并返回 false。
 * 本函数不向调用方抛错：对账留底本身失败只记日志，不阻断互动/跟进主流程。
 */
export async function syncCheckinEventWithReconcile(plugin: Plugin, input: CheckinReconcileInput): Promise<boolean> {
    const itemId = typeof input.itemId === "string" ? input.itemId.trim() : "";
    const externalRef = typeof input.externalRef === "string" ? input.externalRef.trim() : "";
    if (!itemId || !externalRef) return false;
    const value = typeof input.value === "number" && Number.isFinite(input.value) ? input.value : 1;
    const occurredAt = occurredAtIso(input.occurredAt);
    const note = typeof input.note === "string" && input.note.trim() ? input.note : undefined;
    const payload = { itemId, externalRef, value, ...(note ? { note } : {}), occurredAt };
    let synced = false;
    let failure = "checkin-not-confirmed";
    try {
        synced = await writeCheckinEvent(payload);
    } catch (error) {
        failure = errorSummary(error);
        console.warn("[LvContacts] 打卡同步异常，转入对账队列:", error);
    }
    if (synced) {
        await removePendingCheckinReconcile(plugin, externalRef).catch((error) => {
            console.warn("[LvContacts] 清理已同步的打卡对账记录未完成:", error);
        });
        return true;
    }
    try {
        await enqueuePendingCheckin(plugin, {
            ...payload,
            ...(typeof input.personDocId === "string" && input.personDocId ? { personDocId: input.personDocId } : {}),
            ...(typeof input.eventId === "string" && input.eventId ? { eventId: input.eventId } : {}),
            queuedAt: new Date().toISOString(),
            attempts: 0,
            lastError: failure,
        });
    } catch (error) {
        console.warn("[LvContacts] 打卡对账队列留底失败:", error);
    }
    return false;
}

/** 读取待对账列表（副本）。 */
export async function listPendingCheckinReconcile(plugin: Plugin): Promise<PendingCheckinEvent[]> {
    const store = decodeStore(await loadJsonStrict(plugin, CHECKIN_RECONCILE_STORAGE_KEY));
    return store.pending.map((item) => ({ ...item }));
}

/** 移除指定 externalRef 的待对账记录（补写成功或互动被撤销时调用）。 */
export async function removePendingCheckinReconcile(plugin: Plugin, externalRef: string): Promise<boolean> {
    const ref = typeof externalRef === "string" ? externalRef.trim() : "";
    if (!ref) return false;
    return await withStoreLock(CHECKIN_RECONCILE_STORAGE_KEY, async () => {
        const store = decodeStore(await loadJsonStrict(plugin, CHECKIN_RECONCILE_STORAGE_KEY));
        if (!store.pending.some((item) => item.externalRef === ref)) return false;
        const pending = store.pending.filter((item) => item.externalRef !== ref);
        await saveJsonVerified(plugin, CHECKIN_RECONCILE_STORAGE_KEY, { schemaVersion: 1, pending } satisfies CheckinReconcileStore);
        return true;
    });
}

/**
 * 对账重试：按入队顺序补写待对账的打卡事实。
 * - 成功的条目从队列移除；仍失败（false/异常）的条目累加 attempts 并记录 lastError；
 * - 重试期间新入队的其他 externalRef 条目不会被覆盖；
 * - 单次最多处理 limit 条（默认 20），避免阻塞启动流程。
 */
export async function flushPendingCheckinReconcile(plugin: Plugin, options?: { limit?: number }): Promise<CheckinReconcileResult> {
    const rawLimit = options?.limit;
    const limit = typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 20;
    // 读取快照、补写与回写全程持有对账锁：防止并发撤销在快照读取后清队/回滚，却仍被本流程按旧快照重推已撤回事件
    return await withStoreLock(CHECKIN_RECONCILE_STORAGE_KEY, async () => {
        const store = decodeStore(await loadJsonStrict(plugin, CHECKIN_RECONCILE_STORAGE_KEY));
        const snapshot = store.pending.slice(0, limit);
        if (snapshot.length === 0) return { attempted: 0, synced: 0, pending: 0 };
        const succeeded = new Set<string>();
        const failures = new Map<string, string>();
        for (const entry of snapshot) {
            try {
                const synced = await writeCheckinEvent(entry);
                if (synced) succeeded.add(entry.externalRef);
                else failures.set(entry.externalRef, "checkin-not-confirmed");
            } catch (error) {
                failures.set(entry.externalRef, errorSummary(error));
            }
        }
        const next: PendingCheckinEvent[] = [];
        for (const item of store.pending) {
            if (succeeded.has(item.externalRef)) continue;
            const failure = failures.get(item.externalRef);
            if (failure !== undefined) {
                next.push({ ...item, attempts: item.attempts + 1, lastError: failure });
            } else {
                next.push(item);
            }
        }
        if (next.length !== store.pending.length || failures.size > 0) {
            await saveJsonVerified(plugin, CHECKIN_RECONCILE_STORAGE_KEY, {
                schemaVersion: 1,
                pending: next,
            } satisfies CheckinReconcileStore);
        }
        return { attempted: snapshot.length, synced: succeeded.size, pending: next.length };
    });
}
