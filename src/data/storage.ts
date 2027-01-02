/**
 * 插件自管 JSON 的存储纪律层（唯一允许碰 loadData/saveData 的地方）。
 * 纪律来自小驴打卡 D-138/139/141/221/222：
 * - saveData 的 Promise 完成只代表宿主接受了写请求，必须写后回读验证；
 * - 读-改-写临界区用 Web Locks 排他，防多窗口并发互相覆盖；
 * - onDataChanged 必须被插件覆写，否则宿主会整插件重载（见 index.ts）。
 *
 * T-P0-02c：在统一读写口上接入磁盘指纹基线（lv-sync-safe-persist）：
 * - 读成功/写收敛后记录磁盘指纹基线；
 * - 写前乐观锁：磁盘指纹与基线不一致（另一设备经同步改写）时拒绝旧内存覆盖并抛出 SyncConflictError；
 * - checkStorageDiskChanged 供 sync-end / sync-fail 业务级热刷新只重载真正变动的键。
 */
import type { Plugin } from "siyuan";
import { compareDiskFingerprint, diskFingerprint } from "../libs/core/lv-sync-safe-persist.ts";

export interface StorageConflictInfo {
    key: string;
    expectedHash: string | null;
    diskHash: string | null;
    diskValue: unknown;
}

export class SyncConflictError extends Error {
    readonly code = "SYNC_CONFLICT";
    readonly info: StorageConflictInfo;
    readonly key: string;
    readonly expectedHash: string | null;
    readonly diskHash: string | null;
    readonly diskValue: unknown;

    constructor(info: StorageConflictInfo) {
        super(`存储数据 [${info.key}] 已被其他设备更新，已阻止旧内存覆盖写入`);
        this.name = "SyncConflictError";
        this.info = info;
        this.key = info.key;
        this.expectedHash = info.expectedHash;
        this.diskHash = info.diskHash;
        this.diskValue = info.diskValue;
    }
}

const localQueues = new Map<string, Promise<void>>();
const diskBaselines = new WeakMap<object, Map<string, DiskBaseline>>();

interface DiskBaseline {
    hash: string | null;
    /** 基线记录时的对象引用；宿主把本地对象引用直接当磁盘值（测试/缓存实现）时用于区分本地别名与外部改写。 */
    ref: object | null;
}
const conflictListeners = new WeakMap<object, Set<(info: StorageConflictInfo) => void>>();
const writeQueues = new WeakMap<object, Map<string, Promise<void>>>();

function pluginObject(plugin: Plugin): object | null {
    return plugin && (typeof plugin === "object" || typeof plugin === "function") ? (plugin as unknown as object) : null;
}

function baselineMapFor(plugin: Plugin): Map<string, DiskBaseline> | null {
    const target = pluginObject(plugin);
    if (!target) return null;
    let map = diskBaselines.get(target);
    if (!map) {
        map = new Map();
        diskBaselines.set(target, map);
    }
    return map;
}

function rememberBaseline(plugin: Plugin, key: string, value: unknown): void {
    const map = baselineMapFor(plugin);
    if (!map) return;
    map.set(key, {
        hash: diskFingerprint(value),
        ref: value && typeof value === "object" ? value as object : null,
    });
}

/** 磁盘值是否只是基线里同一对象引用的本地别名（宿主未做序列化克隆时，本地改动会同时出现在该引用上）。 */
function isBaselineAlias(entry: DiskBaseline, diskValue: unknown): boolean {
    return entry.ref !== null && diskValue === entry.ref;
}

/** 查询某键当前已登记的磁盘指纹基线（供诊断/测试）。 */
export function getStorageBaseline(plugin: Plugin, key: string): { known: boolean; hash: string | null } {
    const target = pluginObject(plugin);
    const map = target ? diskBaselines.get(target) : undefined;
    if (!map || !map.has(key)) return { known: false, hash: null };
    return { known: true, hash: map.get(key)?.hash ?? null };
}

/** 热刷新/合并完成后登记新的磁盘基线（不触发写盘）。 */
export function markStorageBaseline(plugin: Plugin, key: string, value: unknown): void {
    rememberBaseline(plugin, key, value);
}

/** 订阅写前乐观锁冲突（返回取消订阅函数）。 */
export function onStorageConflict(plugin: Plugin, listener: (info: StorageConflictInfo) => void): () => void {
    const target = pluginObject(plugin);
    if (!target || typeof listener !== "function") return () => {};
    let set = conflictListeners.get(target);
    if (!set) {
        set = new Set();
        conflictListeners.set(target, set);
    }
    set.add(listener);
    return () => {
        const current = conflictListeners.get(target);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) conflictListeners.delete(target);
    };
}

function notifyConflict(plugin: Plugin, info: StorageConflictInfo): void {
    const target = pluginObject(plugin);
    const listeners = target ? conflictListeners.get(target) : undefined;
    if (!listeners) return;
    for (const listener of [...listeners]) {
        try { listener(info); } catch { /* 监听器异常不得阻断冲突保护 */ }
    }
}

/** 原始穿透读：清除 host 内存缓存后直接读盘，不更新基线。 */
async function readDiskValue(plugin: Plugin, key: string): Promise<unknown | null> {
    try {
        if (plugin && typeof (plugin as any).data === "object" && (plugin as any).data !== null && Object.prototype.hasOwnProperty.call((plugin as any).data, key)) {
            delete (plugin as any).data[key];
        }
        return (await plugin.loadData(key)) ?? null;
    } catch (cause) {
        throw new Error(`存储读取失败，操作已停止: ${key}`, { cause });
    }
}

/** 写操作的前置读取：读取异常必须传递，不能按空库覆盖已有数据。
 *  依据思源官方 loadData 缓存契约：loadData 在失败时会回退兑现 plugin.data[key] 内存缓存；
 *  为确保穿透磁盘与回读验证绝对真实，调用前显式清除该键缓存；成功后登记磁盘指纹基线。 */
export async function loadJsonStrict(plugin: Plugin, key: string): Promise<unknown | null> {
    const value = await readDiskValue(plugin, key);
    rememberBaseline(plugin, key, value);
    return value;
}

/** 读原始 JSON；键不存在或读取失败一律返回 null，绝不阻断启动 */
export async function loadJson(plugin: Plugin, key: string): Promise<unknown | null> {
    try {
        return await loadJsonStrict(plugin, key);
    } catch {
        return null;
    }
}

/** 同键写入串行化：避免同进程并发 saveJsonVerified 在「写前读盘 → 写」之间交错。 */
function enqueueWrite<T>(plugin: Plugin, key: string, task: () => Promise<T>): Promise<T> {
    const target = pluginObject(plugin);
    if (!target) return task();
    let map = writeQueues.get(target);
    if (!map) {
        map = new Map();
        writeQueues.set(target, map);
    }
    const previous = map.get(key) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(task);
    const completion = run.then(() => {}, () => {});
    map.set(key, completion);
    void completion.then(() => {
        if (map!.get(key) === completion) map!.delete(key);
    });
    return run;
}

/**
 * 写入并回读验证：两次不收敛按真失败抛错（调用方决定如何提示）。
 * 写前乐观锁：若该键已有基线且当前磁盘指纹已变化（另一设备同步写入），阻止旧内存覆盖并抛出 SyncConflictError。
 */
export async function saveJsonVerified(plugin: Plugin, key: string, value: unknown): Promise<void> {
    return enqueueWrite(plugin, key, async () => {
        const expected = JSON.stringify(value);
        const target = pluginObject(plugin);
        const baselines = target ? diskBaselines.get(target) : undefined;
        if (baselines && baselines.has(key)) {
            const entry = baselines.get(key)!;
            const diskValue = await readDiskValue(plugin, key);
            const check = compareDiskFingerprint(entry.hash, diskValue);
            if (!check.ok && !isBaselineAlias(entry, diskValue)) {
                const info: StorageConflictInfo = {
                    key,
                    expectedHash: check.expectedHash,
                    diskHash: check.diskHash,
                    diskValue,
                };
                notifyConflict(plugin, info);
                throw new SyncConflictError(info);
            }
        }
        for (let attempt = 0; attempt < 2; attempt += 1) {
            await plugin.saveData(key, value);
            const reread = await readDiskValue(plugin, key);
            let comparable = reread;
            if (typeof reread === "string" && typeof value === "object" && value !== null) {
                try { comparable = JSON.parse(reread); } catch {}
            }
            if (JSON.stringify(comparable) === expected) {
                rememberBaseline(plugin, key, reread);
                return;
            }
        }
        throw new Error(`存储写入未收敛: ${key}`);
    });
}

/** 比对磁盘指纹与已登记基线；仅返回确实被外部/另一设备改写的键。 */
export async function checkStorageDiskChanged(plugin: Plugin, keys: readonly string[]): Promise<StorageConflictInfo[]> {
    const target = pluginObject(plugin);
    if (!target) return [];
    const baselines = diskBaselines.get(target);
    if (!baselines) return [];
    const changed: StorageConflictInfo[] = [];
    const seen = new Set<string>();
    for (const key of keys) {
        if (seen.has(key) || !baselines.has(key)) continue;
        seen.add(key);
        const entry = baselines.get(key)!;
        const expectedHash = entry.hash ?? null;
        let diskValue: unknown | null;
        try {
            diskValue = await readDiskValue(plugin, key);
        } catch {
            continue;
        }
        const check = compareDiskFingerprint(expectedHash, diskValue);
        if (!check.ok && !isBaselineAlias(entry, diskValue)) {
            changed.push({ key, expectedHash: check.expectedHash, diskHash: check.diskHash, diskValue });
        }
    }
    return changed;
}

export const storeLockConfig = {
    acquireTimeoutMs: 5_000,
    acquireRetryCount: 1,
};

export class StoreLockTimeoutError extends Error {
    readonly key: string;
    readonly timeoutMs: number;
    readonly attempts: number;

    constructor(key: string, timeoutMs: number, attempts: number) {
        super(`存储仍被其他操作占用，等待超时（每次 ${timeoutMs}ms，共 ${attempts} 次）: ${key}。此次操作尚未执行，请等待原操作结束并核实结果后重试。`);
        this.name = "StoreLockTimeoutError";
        this.key = key;
        this.timeoutMs = timeoutMs;
        this.attempts = attempts;
    }
}

function isAbortError(error: unknown): boolean {
    return typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError";
}

async function requestLockGuarded<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const { acquireTimeoutMs, acquireRetryCount } = storeLockConfig;
    if (!Number.isSafeInteger(acquireTimeoutMs) || acquireTimeoutMs < 1 || acquireTimeoutMs > 2_147_483_647
        || !Number.isSafeInteger(acquireRetryCount) || acquireRetryCount < 0) {
        throw new RangeError("存储锁等待时长必须为正整数，重试次数必须为非负整数");
    }
    for (let attempt = 0; attempt <= acquireRetryCount; attempt += 1) {
        const controller = new AbortController();
        let acquired = false;
        const timer = setTimeout(() => controller.abort(), acquireTimeoutMs);
        try {
            return await navigator.locks.request(`lvct-${key}`, { signal: controller.signal }, () => {
                acquired = true;
                clearTimeout(timer);
                return fn();
            });
        } catch (error) {
            if (acquired || !controller.signal.aborted || !isAbortError(error)) throw error;
            if (attempt === acquireRetryCount) throw new StoreLockTimeoutError(key, acquireTimeoutMs, attempt + 1);
        } finally {
            clearTimeout(timer);
        }
    }
    throw new StoreLockTimeoutError(key, acquireTimeoutMs, acquireRetryCount + 1);
}

export async function withStoreLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (typeof navigator !== "undefined" && typeof navigator.locks?.request === "function") {
        return requestLockGuarded(key, fn);
    }
    const previous = localQueues.get(key) ?? Promise.resolve();
    const task = previous.then(fn);
    const completion = task.then(() => {}, () => {});
    localQueues.set(key, completion);
    try {
        return await task;
    } finally {
        if (localQueues.get(key) === completion) localQueues.delete(key);
    }
}
