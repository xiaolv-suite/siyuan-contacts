/**
 * E-33 联系人回收站存储（插件自管 JSON）：Web Lock 临界区 + 写后回读。
 * 键：trash-bin.json
 */

import type { Plugin } from "siyuan";
import { loadJson, loadJsonStrict, saveJsonVerified, withStoreLock } from "./storage.ts";
import {
    addTrashEntries,
    createTrashEntry,
    normalizeTrashStore,
    normalizeTrashStoreForWrite,
    pruneExpiredTrash,
    removeTrashEntry,
} from "../domain/trash.ts";
import type { TrashArchiveRecord, TrashContactEntry, TrashStore } from "../domain/trash.ts";
import type { ContactSummary } from "../domain/person.ts";

export const TRASH_STORAGE_KEY = "trash-bin.json";

/** 容错读取（展示使用） */
export async function loadTrashStore(plugin: Plugin): Promise<TrashStore> {
    return normalizeTrashStore(await loadJson(plugin, TRASH_STORAGE_KEY));
}

/** 严格读取（写前检查使用） */
export async function loadTrashStoreStrict(plugin: Plugin): Promise<TrashStore> {
    return normalizeTrashStoreForWrite(await loadJsonStrict(plugin, TRASH_STORAGE_KEY));
}

/** 列出回收站条目（自动剔除已过期项，按移除时间倒序） */
export async function listTrashEntries(plugin: Plugin): Promise<TrashContactEntry[]> {
    const store = await loadTrashStore(plugin);
    return pruneExpiredTrash(store).entries;
}

/**
 * 在回收站存储锁内执行完整生命周期（移动→写快照→解绑 / 恢复→绑行→删快照）。
 * 清空与过期清理使用同一把锁，抢锁失败会抛 StoreLockTimeoutError，不得删除在途状态。
 */
export async function runWithTrashLock<T>(fn: () => Promise<T>): Promise<T> {
    return withStoreLock(TRASH_STORAGE_KEY, fn);
}

/** 把一次联系人移除写入回收站缓冲（同一人物去重，保留最新快照） */
export async function pushTrashEntry(
    plugin: Plugin,
    person: ContactSummary,
    relatedDocIds?: readonly string[],
    archive?: TrashArchiveRecord,
): Promise<TrashContactEntry[]> {
    return pushTrashEntries(plugin, [{ person, relatedDocIds, archive }]);
}

/** 批量把多位联系人移除写入同一把回收站锁，先清过期再校验容量，绝不驱逐未到期 30 天快照 */
export async function pushTrashEntries(
    plugin: Plugin,
    items: ReadonlyArray<{ person: ContactSummary; relatedDocIds?: readonly string[]; archive?: TrashArchiveRecord }>,
): Promise<TrashContactEntry[]> {
    return runWithTrashLock(() => pushTrashEntriesUnlocked(plugin, items));
}

/** 已持有回收站锁时写入快照（避免嵌套 withStoreLock 自锁）；调用方必须先持有 runWithTrashLock。 */
export async function pushTrashEntriesUnlocked(
    plugin: Plugin,
    items: ReadonlyArray<{ person: ContactSummary; relatedDocIds?: readonly string[]; archive?: TrashArchiveRecord }>,
): Promise<TrashContactEntry[]> {
    if (items.length === 0) return listTrashEntries(plugin);
    const now = Date.now();
    const store = normalizeTrashStoreForWrite(await loadJsonStrict(plugin, TRASH_STORAGE_KEY));
    const entries = items.map((item) => createTrashEntry(item.person, now, item.relatedDocIds, item.archive));
    const updated = addTrashEntries(store, entries, now);
    await saveJsonVerified(plugin, TRASH_STORAGE_KEY, updated);
    return updated.entries;
}

export async function pushTrashEntryUnlocked(
    plugin: Plugin,
    person: ContactSummary,
    relatedDocIds?: readonly string[],
    archive?: TrashArchiveRecord,
): Promise<TrashContactEntry[]> {
    return pushTrashEntriesUnlocked(plugin, [{ person, relatedDocIds, archive }]);
}

/** 从回收站移除一条记录（恢复成功或用户显式清空时使用） */
export async function dropTrashEntry(plugin: Plugin, entryId: string): Promise<TrashContactEntry[]> {
    return runWithTrashLock(() => dropTrashEntryUnlocked(plugin, entryId));
}

/** 已持有回收站锁时移除记录；调用方必须先持有 runWithTrashLock。 */
export async function dropTrashEntryUnlocked(plugin: Plugin, entryId: string): Promise<TrashContactEntry[]> {
    const store = normalizeTrashStoreForWrite(await loadJsonStrict(plugin, TRASH_STORAGE_KEY));
    const updated = removeTrashEntry(store, entryId);
    await saveJsonVerified(plugin, TRASH_STORAGE_KEY, updated);
    return updated.entries;
}

/** 已持有回收站锁时记录“恢复并合并”去向：保留快照供追溯，禁止再次当普通条目恢复。 */
export async function markTrashEntryMergedUnlocked(
    plugin: Plugin,
    entryId: string,
    mergedIntoDocId: string,
): Promise<TrashContactEntry[]> {
    const targetDocId = String(mergedIntoDocId ?? "").trim();
    if (!/^\d{14}-[0-9a-z]{7}$/.test(targetDocId)) throw new Error("合并目标人物文档 ID 无效");
    const store = normalizeTrashStoreForWrite(await loadJsonStrict(plugin, TRASH_STORAGE_KEY));
    let changed = false;
    const entries = store.entries.map((entry) => {
        if (entry.id !== entryId && entry.docId !== entryId) return entry;
        if (entry.docId === targetDocId) throw new Error("不能把回收站条目合并到自身文档");
        if (entry.mergedIntoDocId === targetDocId) return entry;
        if (entry.mergedIntoDocId && entry.mergedIntoDocId !== targetDocId) {
            throw new Error("该回收站条目已记录合并到其他联系人，未覆盖原去向");
        }
        changed = true;
        return { ...entry, mergedIntoDocId: targetDocId };
    });
    if (!changed) return store.entries;
    const updated = { schemaVersion: 1 as const, entries };
    await saveJsonVerified(plugin, TRASH_STORAGE_KEY, updated);
    return updated.entries;
}

/** 已持有回收站锁时按严格校验回写完整快照（用于解绑失败后撤回本次新增/覆盖的脏快照）。 */
export async function saveTrashStoreSnapshotUnlocked(plugin: Plugin, snapshot: unknown): Promise<void> {
    const strict = normalizeTrashStoreForWrite(snapshot);
    await saveJsonVerified(plugin, TRASH_STORAGE_KEY, strict);
}

/**
 * 已持有回收站锁时记录“文档已移回、快照因关系告警保留”的状态。
 * 调用方必须先持有 runWithTrashLock；不改变快照消费条件。
 */
export async function markTrashArchiveRestoredUnlocked(
    plugin: Plugin,
    entryId: string,
    restoredHPath: string,
    restoredAt: number = Date.now(),
): Promise<TrashContactEntry[]> {
    const hpath = restoredHPath.trim();
    if (!hpath.startsWith("/")) throw new Error("已移回文档的 hpath 非法");
    if (!Number.isFinite(restoredAt)) throw new Error("已移回时间非法");
    const store = normalizeTrashStoreForWrite(await loadJsonStrict(plugin, TRASH_STORAGE_KEY));
    let changed = false;
    const entries = store.entries.map((entry) => {
        if (entry.id !== entryId && entry.docId !== entryId) return entry;
        if (!entry.archive) return entry;
        changed = true;
        return { ...entry, archive: { ...entry.archive, restoredHPath: hpath, restoredAt } };
    });
    if (!changed) return store.entries;
    const updated = { schemaVersion: 1 as const, entries };
    await saveJsonVerified(plugin, TRASH_STORAGE_KEY, updated);
    return updated.entries;
}

/** 清空回收站（仅删除缓冲记录，不动人物文档） */
export async function clearTrashBin(plugin: Plugin): Promise<void> {
    await withStoreLock(TRASH_STORAGE_KEY, async () => {
        normalizeTrashStoreForWrite(await loadJsonStrict(plugin, TRASH_STORAGE_KEY));
        await saveJsonVerified(plugin, TRASH_STORAGE_KEY, { schemaVersion: 1 as const, entries: [] });
    });
}

/** 清理已超期 30 天条目并落盘（启动与跨日巡检调用，防仅读内存剔除未落盘） */
export async function pruneExpiredTrashAndPersist(plugin: Plugin, nowTime: number = Date.now()): Promise<number> {
    return withStoreLock(TRASH_STORAGE_KEY, async () => {
        const store = normalizeTrashStoreForWrite(await loadJsonStrict(plugin, TRASH_STORAGE_KEY));
        const pruned = pruneExpiredTrash(store, nowTime);
        const removedCount = store.entries.length - pruned.entries.length;
        if (removedCount > 0) {
            await saveJsonVerified(plugin, TRASH_STORAGE_KEY, pruned);
        }
        return removedCount;
    });
}
