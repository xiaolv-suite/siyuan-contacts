/**
 * 微任务级 SQL 批合并器与熔断降级调度器 (SQLQueryCoalescer)
 *
 * 核心契约与安全机制：
 * 1. 微任务批合并 (queueMicrotask)：聚合并发单卡/单行属性查询，N 次调用自动合并为单次 `WHERE id IN (...)` 查询；
 * 2. 单引号安全转义：对所有输入 ID 严格执行 `.replace(/'/g, "''")`，防止 SQL 注入与特殊字符截断；
 * 3. MAX_BATCH_SIZE=64 分批保护：超过 64 个 ID 时自动切片，避免超出 SQLite 变量与 SQL 语句长度上限；
 * 4. 3000ms 超时熔断保护：查询耗时超 3000ms 自动熔断超时；
 * 5. 有界并发逐项降级：批量 IN 查询发生错误或超时时，自动降级为限制并发（默认 3）的单行逐项重试，
 *    单个异常或不存在的 ID 绝不拖垮同批其他正常查询；单条降级使用收紧后的超时，避免锁表长时间阻塞；
 * 6. 短时 LRU 缓存（默认 TTL 3000ms、上限 500 条）：高频视图重新渲染时直接命中内存，降低思源内核 SQLite 互斥锁竞争；
 * 7. 列裁剪：仅查 IAL 的调用只读取 `id, ial`，不再拉取完整 `content`；
 * 8. 依赖注入与独立实例构造：支持自定义 sqlExecutor 构造独立实例以供单元测试进行精确计数断言。
 */

import { querySql } from "./client";
import { SQL_CHUNK_LIMIT } from "../libs/core/lv-concurrency";

export interface BlockIalRecord {
    id: string;
    ial: string;
    content: string;
    updated?: string;
    created?: string;
}

export interface SQLQueryCoalescerOptions {
    sqlExecutor?: <T = any>(stmt: string, options?: { signal?: AbortSignal }) => Promise<T[]>;
    timeoutMs?: number;
    /** 单条降级查询的超时时间；缺省为 min(timeoutMs, 1200ms)。 */
    fallbackTimeoutMs?: number;
    cacheTTL?: number;
    maxBatchSize?: number;
    fallbackConcurrency?: number;
    /** 多批次处理的有限并发（默认 3，限制在 2–3 之间；单批次不受影响）。 */
    chunkConcurrency?: number;
    /** 全局可选取消信号；单次查询也可通过 options.signal 覆盖/补充。 */
    signal?: AbortSignal;
    /** 内存缓存最大条目数；达到上限按 LRU 淘汰最久未访问条目。 */
    cacheMaxEntries?: number;
}

export interface SQLQueryOptions {
    signal?: AbortSignal;
}

interface Waiter<T> {
    resolve: (val: T) => void;
    reject: (err: any) => void;
    signal?: AbortSignal;
    settled: boolean;
    cleanup: () => void;
    entry: PendingEntry;
}

interface CacheEntry {
    record: BlockIalRecord | null;
    expireAt: number;
    epochKey: string;
    /** 是否包含完整列（content/updated/created）；仅 IAL 的缓存条目不用于回答完整记录请求。 */
    full: boolean;
}

interface PendingEntry {
    key: string;
    id: string;
    epochKey: string;
    full: boolean;
    /** 当前批查/单条降级共用的内部信号上下文，仅当本批全部 waiter 已 abort 时才 abort 底层 SQL。 */
    query?: { controller: AbortController; chunk: PendingEntry[] };
}

function abortError(): Error {
    const error = new Error("[SQLQueryCoalescer] aborted");
    error.name = "AbortError";
    return error;
}

export const MAX_BATCH_SIZE = SQL_CHUNK_LIMIT;
export const DEFAULT_TIMEOUT_MS = 3000;
export const DEFAULT_FALLBACK_TIMEOUT_MS = 1200;
export const DEFAULT_CACHE_TTL = 3000;
export const DEFAULT_CACHE_MAX_ENTRIES = 500;
export const DEFAULT_FALLBACK_CONCURRENCY = 3;
export const DEFAULT_CHUNK_CONCURRENCY = 3;

export class SQLQueryCoalescer {
    private readonly sqlExecutor: <T = any>(stmt: string, options?: { signal?: AbortSignal }) => Promise<T[]>;
    private readonly timeoutMs: number;
    private readonly fallbackTimeoutMs: number;
    private readonly cacheTTL: number;
    private readonly cacheMaxEntries: number;
    private readonly maxBatchSize: number;
    private readonly fallbackConcurrency: number;
    private readonly chunkConcurrency: number;
    private readonly abortSignal?: AbortSignal;

    private epochSeq = 0;
    private globalEpoch = 0;
    private readonly idEpochs = new Map<string, number>();
    private readonly waiters = new Map<string, Array<Waiter<BlockIalRecord | null>>>();
    private readonly inFlight = new Map<string, PendingEntry>();
    private readonly pendingEntries = new Map<string, PendingEntry>();
    private readonly cache = new Map<string, CacheEntry>();
    private scheduled = false;

    constructor(options?: SQLQueryCoalescerOptions) {
        this.sqlExecutor = options?.sqlExecutor ?? ((stmt, executorOptions) => querySql<any>(stmt, { dedupe: false, signal: executorOptions?.signal }));
        this.timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        this.fallbackTimeoutMs = options?.fallbackTimeoutMs ?? Math.min(this.timeoutMs, DEFAULT_FALLBACK_TIMEOUT_MS);
        this.cacheTTL = options?.cacheTTL ?? DEFAULT_CACHE_TTL;
        this.cacheMaxEntries = Math.max(1, options?.cacheMaxEntries ?? DEFAULT_CACHE_MAX_ENTRIES);
        this.maxBatchSize = Math.max(1, Math.min(SQL_CHUNK_LIMIT, options?.maxBatchSize ?? MAX_BATCH_SIZE));
        this.fallbackConcurrency = Math.max(1, options?.fallbackConcurrency ?? DEFAULT_FALLBACK_CONCURRENCY);
        this.chunkConcurrency = Math.max(1, Math.min(3, options?.chunkConcurrency ?? DEFAULT_CHUNK_CONCURRENCY));
        this.abortSignal = options?.signal;
    }

    private epochOf(id: string): string {
        return `${this.globalEpoch}:${this.idEpochs.get(id) ?? 0}`;
    }

    private waiterKey(id: string, epochKey: string, full: boolean): string {
        return `${epochKey}\u0000${full ? "full" : "ial"}\u0000${id}`;
    }

    private readCache(id: string, epochKey: string, full: boolean): BlockIalRecord | null | undefined {
        const entry = this.cache.get(id);
        if (!entry) return undefined;
        if (entry.expireAt <= Date.now() || entry.epochKey !== epochKey) {
            this.cache.delete(id);
            return undefined;
        }
        if (full && !entry.full) return undefined;
        // LRU：命中后移到 Map 尾部，淘汰时从头部删除最久未使用条目。
        this.cache.delete(id);
        this.cache.set(id, entry);
        return entry.record;
    }

    private writeCache(id: string, record: BlockIalRecord | null, epochKey: string, full: boolean): void {
        if (this.cache.has(id)) this.cache.delete(id);
        while (this.cache.size >= this.cacheMaxEntries) {
            const oldest = this.cache.keys().next().value;
            if (oldest === undefined) break;
            this.cache.delete(oldest);
        }
        this.cache.set(id, { record, expireAt: Date.now() + this.cacheTTL, epochKey, full });
    }

    /** 清空指定 ID 或全部内存缓存，并使用单调递增复合代际键隔离进行中批次 */
    clearCache(id?: string): void {
        if (id) {
            this.cache.delete(id);
            this.idEpochs.set(id, ++this.epochSeq);
        } else {
            this.cache.clear();
            this.globalEpoch = ++this.epochSeq;
            this.idEpochs.clear();
        }
    }

    private async queryRecord(id: string, full: boolean, signal?: AbortSignal): Promise<BlockIalRecord | null> {
        if (!id) return null;
        const effectiveSignal = signal ?? this.abortSignal;
        if (effectiveSignal?.aborted) throw abortError();

        const epochKey = this.epochOf(id);
        const cached = this.readCache(id, epochKey, full);
        if (cached !== undefined) {
            return cached;
        }

        const key = this.waiterKey(id, epochKey, full);
        const existingEntry = this.inFlight.get(key);
        const entry: PendingEntry = existingEntry ?? { key, id, epochKey, full };
        return new Promise<BlockIalRecord | null>((resolve, reject) => {
            let waiter!: Waiter<BlockIalRecord | null>;
            const finishResolve = (val: BlockIalRecord | null) => {
                if (waiter.settled) return;
                waiter.settled = true;
                waiter.cleanup();
                resolve(val);
            };
            const finishReject = (err: any) => {
                if (waiter.settled) return;
                waiter.settled = true;
                waiter.cleanup();
                reject(err);
            };
            waiter = { resolve: finishResolve, reject: finishReject, signal: effectiveSignal, settled: false, cleanup: () => {}, entry };
            const list = this.waiters.get(key);
            if (list) list.push(waiter);
            else this.waiters.set(key, [waiter]);
            if (effectiveSignal) {
                const onAbort = () => this.abortWaiter(entry, waiter);
                effectiveSignal.addEventListener("abort", onAbort, { once: true });
                waiter.cleanup = () => effectiveSignal.removeEventListener("abort", onAbort);
            }
            if (!existingEntry) {
                this.inFlight.set(key, entry);
                this.pendingEntries.set(key, entry);
                this.scheduleFlush();
            }
        });
    }

    /** 单个 waiter 取消：只拒绝该 waiter；仅当整批/共享查询的全部 waiter 都已取消时才中止底层 SQL。 */
    private abortWaiter(entry: PendingEntry, waiter: Waiter<BlockIalRecord | null>): void {
        if (waiter.settled) return;
        const list = this.waiters.get(entry.key);
        if (list) {
            const idx = list.indexOf(waiter);
            if (idx >= 0) list.splice(idx, 1);
        }
        const remaining = this.waiters.get(entry.key)?.length ?? 0;
        if (remaining === 0 && this.inFlight.get(entry.key) === entry) {
            this.waiters.delete(entry.key);
            this.inFlight.delete(entry.key);
            this.pendingEntries.delete(entry.key);
        }
        const query = entry.query;
        if (query) {
            const anyActive = query.chunk.some((item) =>
                this.inFlight.get(item.key) === item && (this.waiters.get(item.key)?.length ?? 0) > 0
            );
            if (!anyActive && !query.controller.signal.aborted) query.controller.abort();
        }
        waiter.reject(abortError());
    }

    /** 查询单个块的记录（包含 id, ial, content, updated, created）；同代际在途请求直接复用 Promise */
    async queryBlockRecord(id: string, options?: SQLQueryOptions): Promise<BlockIalRecord | null> {
        return this.queryRecord(id, true, options?.signal);
    }

    /** 快捷查询单个块的 IAL 字符串（只读取 id, ial 列，不拉取完整 content） */
    async queryBlockIal(id: string, options?: SQLQueryOptions): Promise<string> {
        const record = await this.queryRecord(id, false, options?.signal);
        return record?.ial ?? "";
    }

    /** 批量查询多个块的 IAL 字符串字典（仅读取必要列） */
    async queryBlocksIal(ids: readonly string[], options?: SQLQueryOptions): Promise<Map<string, string>> {
        const uniqueIds = [...new Set(ids.filter(Boolean))];
        const values = await Promise.all(uniqueIds.map((id) => this.queryBlockIal(id, options)));
        const map = new Map<string, string>();
        for (let i = 0; i < uniqueIds.length; i++) {
            if (values[i]) map.set(uniqueIds[i], values[i]);
        }
        return map;
    }

    /** 批量查询多个块的元数据（含 ial / updated / created） */
    async queryBlocksMeta(ids: readonly string[], options?: SQLQueryOptions): Promise<Map<string, BlockIalRecord>> {
        const uniqueIds = [...new Set(ids.filter(Boolean))];
        const records = await Promise.all(uniqueIds.map((id) => this.queryBlockRecord(id, options)));
        const map = new Map<string, BlockIalRecord>();
        for (let i = 0; i < uniqueIds.length; i++) {
            const rec = records[i];
            if (rec) {
                map.set(uniqueIds[i], rec);
            }
        }
        return map;
    }

    private scheduleFlush(): void {
        if (this.scheduled) return;
        this.scheduled = true;

        queueMicrotask(async () => {
            this.scheduled = false;
            const batch = Array.from(this.pendingEntries.values());
            this.pendingEntries.clear();
            if (batch.length === 0) return;

            // 依据 MAX_BATCH_SIZE 分批切片执行；多批次按有限并发（默认 3，最多 3）调度。
            const chunks: PendingEntry[][] = [];
            for (let i = 0; i < batch.length; i += this.maxBatchSize) {
                chunks.push(batch.slice(i, i + this.maxBatchSize));
            }

            let nextIndex = 0;
            const workerCount = Math.min(this.chunkConcurrency, chunks.length);
            const workers = Array.from({ length: workerCount }, async () => {
                while (true) {
                    const index = nextIndex++;
                    if (index >= chunks.length) return;
                    await this.processChunk(chunks[index]);
                }
            });
            await Promise.all(workers);
        });
    }

    private rejectChunkEntries(chunk: PendingEntry[], error: Error): void {
        for (const entry of chunk) {
            if (this.inFlight.get(entry.key) !== entry) continue;
            const key = entry.key;
            const waiters = this.waiters.get(key);
            this.waiters.delete(key);
            this.inFlight.delete(key);
            if (waiters) {
                for (const w of waiters) w.reject(error);
            }
        }
    }

    private async processChunk(chunk: PendingEntry[]): Promise<void> {
        const active = chunk.filter((entry) =>
            this.inFlight.get(entry.key) === entry && (this.waiters.get(entry.key)?.length ?? 0) > 0
        );
        if (active.length === 0) return;
        const query = { controller: new AbortController(), chunk: active };
        for (const entry of active) entry.query = query;
        const signal = query.controller.signal;
        try {
            // 严格单引号 SQL 转义
            const uniqueIds = [...new Set(active.map((entry) => entry.id))];
            const inList = uniqueIds.map((id) => `'${id.replace(/'/g, "''")}'`).join(",");
            const selectFull = active.some((entry) => entry.full);
            const columns = selectFull ? "id, ial, content, updated, created" : "id, ial";
            const stmt = `SELECT ${columns} FROM blocks WHERE id IN (${inList}) AND type = 'd' LIMIT ${uniqueIds.length}`;

            const rows = await this.withTimeout(
                this.sqlExecutor<{ id: string; ial?: string; content?: string; updated?: string; created?: string }>(
                    stmt,
                    { signal },
                ),
                this.timeoutMs,
                `[SQLQueryCoalescer] queryBlocks batch timed out after ${this.timeoutMs}ms`,
                signal,
            );

            const recordMap = new Map<string, BlockIalRecord>();
            if (Array.isArray(rows)) {
                for (const r of rows) {
                    if (r && typeof r.id === "string") {
                        recordMap.set(r.id, {
                            id: r.id,
                            ial: typeof r.ial === "string" ? r.ial : "",
                            content: selectFull && typeof r.content === "string" ? r.content : "",
                            ...(selectFull && typeof r.updated === "string" ? { updated: r.updated } : {}),
                            ...(selectFull && typeof r.created === "string" ? { created: r.created } : {}),
                        });
                    }
                }
            }

            for (const entry of active) {
                if (this.inFlight.get(entry.key) !== entry) continue;
                const fullRecord = recordMap.get(entry.id) ?? null;
                const record = fullRecord && (selectFull || entry.full) ? fullRecord : fullRecord ? { ...fullRecord, content: "" } : null;
                if (this.epochOf(entry.id) === entry.epochKey) {
                    // 批查若混有完整记录请求，结果已含完整列，可同时服务两类后续请求。
                    this.writeCache(entry.id, selectFull ? fullRecord : record, entry.epochKey, selectFull);
                }
                const key = entry.key;
                const waiters = this.waiters.get(key);
                this.waiters.delete(key);
                this.inFlight.delete(key);
                if (waiters) {
                    for (const w of waiters) w.resolve(record);
                }
            }
        } catch (batchErr) {
            if (signal.aborted) {
                this.rejectChunkEntries(active, abortError());
                return;
            }
            // 批量失败或超时熔断：有界并发逐项降级，单项异常不拖垮同批
            console.warn("[SQLQueryCoalescer] batch query failed or timed out, degrading to individual queries:", batchErr);
            await this.degradeChunk(active);
        } finally {
            for (const entry of active) {
                if (entry.query === query) entry.query = undefined;
            }
        }
    }

    private async degradeChunk(chunk: PendingEntry[]): Promise<void> {
        let index = 0;
        const workerCount = Math.min(this.fallbackConcurrency, chunk.length);
        const workers = Array.from({ length: workerCount }, async () => {
            while (index < chunk.length) {
                const currentIdx = index++;
                const entry = chunk[currentIdx];
                const key = entry.key;
                if (this.inFlight.get(key) !== entry) continue;
                const waiters = this.waiters.get(key);
                if (!waiters || waiters.length === 0) {
                    this.waiters.delete(key);
                    this.inFlight.delete(key);
                    continue;
                }
                const query = { controller: new AbortController(), chunk: [entry] };
                entry.query = query;
                const signal = query.controller.signal;
                try {
                    const safeId = entry.id.replace(/'/g, "''");
                    const columns = entry.full ? "id, ial, content, updated, created" : "id, ial";
                    const singleStmt = `SELECT ${columns} FROM blocks WHERE id = '${safeId}' AND type = 'd' LIMIT 1`;
                    const singleRows = await this.withTimeout(
                        this.sqlExecutor<{ id: string; ial?: string; content?: string; updated?: string; created?: string }>(
                            singleStmt,
                            { signal },
                        ),
                        this.fallbackTimeoutMs,
                        `[SQLQueryCoalescer] individual query timed out for ${entry.id}`,
                        signal,
                    );

                    if (this.inFlight.get(key) !== entry) continue;
                    let record: BlockIalRecord | null = null;
                    if (Array.isArray(singleRows) && singleRows.length > 0 && singleRows[0]?.id) {
                        const r = singleRows[0];
                        record = {
                            id: r.id,
                            ial: typeof r.ial === "string" ? r.ial : "",
                            content: entry.full && typeof r.content === "string" ? r.content : "",
                            ...(entry.full && typeof r.updated === "string" ? { updated: r.updated } : {}),
                            ...(entry.full && typeof r.created === "string" ? { created: r.created } : {}),
                        };
                    }

                    if (this.epochOf(entry.id) === entry.epochKey) {
                        this.writeCache(entry.id, record, entry.epochKey, entry.full);
                    }
                    const currentWaiters = this.waiters.get(key) ?? [];
                    this.waiters.delete(key);
                    this.inFlight.delete(key);
                    for (const w of currentWaiters) w.resolve(record);
                } catch (singleErr) {
                    if (this.inFlight.get(key) !== entry) continue;
                    const currentWaiters = this.waiters.get(key) ?? [];
                    this.waiters.delete(key);
                    this.inFlight.delete(key);
                    for (const w of currentWaiters) w.reject(singleErr);
                } finally {
                    if (entry.query === query) entry.query = undefined;
                }
            }
        });

        await Promise.all(workers);
    }

    private withTimeout<T>(promise: Promise<T>, ms: number, errMsg: string, signal?: AbortSignal): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            let settled = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const cleanup = () => {
                if (timer !== undefined) clearTimeout(timer);
                signal?.removeEventListener("abort", onAbort);
            };
            const onAbort = () => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(abortError());
            };
            if (signal?.aborted) {
                onAbort();
                return;
            }
            timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    cleanup();
                    reject(new Error(errMsg));
                }
            }, ms);
            signal?.addEventListener("abort", onAbort, { once: true });

            promise.then(
                (val) => {
                    if (!settled) {
                        settled = true;
                        cleanup();
                        resolve(val);
                    }
                },
                (err) => {
                    if (!settled) {
                        settled = true;
                        cleanup();
                        reject(err);
                    }
                },
            );
        });
    }
}

/** 全局单例 */
export const sqlCoalescer = new SQLQueryCoalescer();

/** 快捷方法：查询单个文档的 IAL */
export function queryBlockIal(id: string, options?: SQLQueryOptions): Promise<string> {
    return sqlCoalescer.queryBlockIal(id, options);
}

/** 快捷方法：批量查询多个文档的 IAL 字典 */
export function queryBlocksIal(ids: readonly string[], options?: SQLQueryOptions): Promise<Map<string, string>> {
    return sqlCoalescer.queryBlocksIal(ids, options);
}

/** 快捷方法：批量查询多个文档的元数据字典（含 ial / updated / created） */
export function queryBlocksMeta(ids: readonly string[], options?: SQLQueryOptions): Promise<Map<string, BlockIalRecord>> {
    return sqlCoalescer.queryBlocksMeta(ids, options);
}

/** 清空文档块元数据查询缓存 */
export function clearBlocksMetaCache(id?: string): void {
    sqlCoalescer.clearCache(id);
}
