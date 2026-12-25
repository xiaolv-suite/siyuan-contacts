/**
 * E-33 联系人移入回收站与归档移除服务层（独立模块：供 duplicate-merge 前置校验与静态导入，
 * 避免 trash / duplicate-merge 循环依赖）。
 */

import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model.ts";
import type { ContactSummary } from "../domain/person.ts";
import {
    loadTrashStoreStrict,
    pushTrashEntriesUnlocked,
    pushTrashEntryUnlocked,
    runWithTrashLock,
    saveTrashStoreSnapshotUnlocked,
} from "../data/trash.ts";
import { addTrashEntries, createTrashEntry, type TrashArchiveRecord, type TrashStore } from "../domain/trash.ts";
import { removeContact, removeContacts } from "./contacts.ts";
import { findDocumentByHPath, readDocumentLocation, type DocumentLocation } from "../api/blocks.ts";
import { createDocWithMd, moveDocs } from "../api/client.ts";
import { parentDocId, parentDocumentPath, TRASH_ARCHIVE_FOLDER_TITLE, trashArchiveFolderHPath } from "../domain/format.ts";
import { getRoster, invalidateRoster } from "./roster.ts";

/**
 * 移除联系人时的文档处理方式：
 * - roster-only（默认，保持既有语义）：只解绑数据库行，人物文档留在原位置；
 * - archive-document（用户明确选择）：先把人物文档移动到「已删除人脉」，
 *   再写 30 天插件快照并解绑；任一步失败都不解绑，移动失败时回滚到原路径。
 */
export type ContactRemovalMode = "roster-only" | "archive-document";

export interface RemoveContactOptions {
    mode?: ContactRemovalMode;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * 非归档移除在“先写回收站快照 → 后解绑 AV”失败时撤回脏快照：
 * - 若能回读名册且联系人仍绑定：恢复该 docId 的旧条目（或删除本次新增条目）；
 * - 若联系人已不在名册（解绑实际成功）或名册不可读：保留快照，绝不丢恢复保障。
 */
async function withdrawDirtyTrashSnapshots(
    plugin: Plugin,
    settings: ContactsSettings,
    targets: readonly ContactSummary[],
    previousStore: TrashStore,
): Promise<void> {
    let boundItemIds: Set<string>;
    try {
        invalidateRoster();
        const roster = await getRoster(settings);
        boundItemIds = new Set(roster.map((person) => person.itemId));
    } catch {
        return;
    }
    const stillBoundDocIds = new Set(targets.filter((person) => boundItemIds.has(person.itemId)).map((person) => person.docId));
    if (stillBoundDocIds.size === 0) return;
    const current = await loadTrashStoreStrict(plugin);
    const kept = current.entries.filter((entry) => !stillBoundDocIds.has(entry.docId));
    const restored = previousStore.entries.filter((entry) => stillBoundDocIds.has(entry.docId));
    await saveTrashStoreSnapshotUnlocked(plugin, {
        schemaVersion: 1,
        entries: [...restored, ...kept],
    });
}

/** 读取回收站里已有的归档记录（重试时复用原路径，避免把已归档文档当成无记录）。 */
async function existingArchiveByDocId(plugin: Plugin): Promise<Map<string, TrashArchiveRecord>> {
    const store = await loadTrashStoreStrict(plugin);
    const map = new Map<string, TrashArchiveRecord>();
    for (const entry of store.entries) {
        if (entry.archive) map.set(entry.docId, entry.archive);
    }
    return map;
}

/** 归档前预检 30 天快照容量，避免先移动文档再因容量不足回滚。 */
async function preflightTrashCapacity(
    plugin: Plugin,
    items: ReadonlyArray<{ person: ContactSummary; relatedDocIds?: readonly string[] }>,
): Promise<void> {
    if (items.length === 0) return;
    const now = Date.now();
    const store = await loadTrashStoreStrict(plugin);
    addTrashEntries(store, items.map((item) => createTrashEntry(item.person, now, item.relatedDocIds)), now);
}

/** 确保「已删除人脉」文件夹文档存在；已存在时复用，避免同路径重复建文档。 */
async function ensureArchiveFolder(settings: ContactsSettings): Promise<DocumentLocation> {
    const hpath = trashArchiveFolderHPath(settings);
    const existing = await findDocumentByHPath(settings.notebookId, hpath);
    if (existing) return existing;
    const docId = await createDocWithMd(
        settings.notebookId,
        hpath,
        `# ${TRASH_ARCHIVE_FOLDER_TITLE}\n\n> 本文件夹由小驴人脉自动维护。仅在用户明确选择「移动到已删除人脉」时，人物文档才会被移动到这里；恢复联系人时会自动移回原位置。\n\n`,
    );
    const created = await findDocumentByHPath(settings.notebookId, hpath);
    if (!created || created.docId !== docId) throw new Error("「已删除人脉」文件夹创建后未能核实，已取消归档（未移动文档、未解绑联系人）");
    return created;
}

export interface RestoreTarget {
    path: string;
    warning?: string;
}

class ArchiveMoveFailure extends Error {
    readonly docId: string;
    readonly originalDocPath: string;
    readonly notebookId: string;

    constructor(message: string, detail: { docId: string; originalDocPath: string; notebookId: string; cause?: unknown }) {
        super(message, { cause: detail.cause });
        this.name = "ArchiveMoveFailure";
        this.docId = detail.docId;
        this.originalDocPath = detail.originalDocPath;
        this.notebookId = detail.notebookId;
    }
}

function isDirectChildOf(doc: DocumentLocation, folder: DocumentLocation): boolean {
    try {
        return parentDocumentPath(doc.path) === folder.path && doc.hpath.startsWith(`${folder.hpath}/`);
    } catch {
        return false;
    }
}

/** 恢复落点核对：目标为 "/" 时要求根级文档，否则父文档物理路径必须等于目标父路径。 */
export function landedUnderTarget(docPath: string, targetPath: string): boolean {
    try {
        const parent = parentDocumentPath(docPath);
        return targetPath === "/" ? parent === null : parent === targetPath;
    } catch {
        return false;
    }
}

/** 恢复目标：原父文档当时的物理路径（读 ID 当前位置，兼容父文档改名/移位）；缺失则退回根目录。 */
export async function resolveRestoreTarget(originalDocPath: string): Promise<RestoreTarget> {
    const parentPath = parentDocumentPath(originalDocPath);
    if (!parentPath) return { path: "/" };
    const parentId = /([0-9]{14}-[0-9a-z]{7})\.sy$/.exec(parentPath)?.[1];
    if (!parentId) return { path: "/", warning: "原父文档路径无法解析，已移动到笔记本根目录" };
    const parent = await readDocumentLocation(parentId);
    if (!parent) return { path: "/", warning: "原父文档已不存在，已移动到笔记本根目录" };
    return { path: parent.path };
}

/** 尽力把人物文档移回原路径；返回空串表示成功，否则返回可读的失败说明。 */
async function rollbackArchiveMove(docId: string, originalDocPath: string, notebookId: string): Promise<string> {
    try {
        const current = await readDocumentLocation(docId);
        if (!current) return `人物文档 ${docId} 当前不可达，未能自动移回`;
        if (current.path === originalDocPath || parentDocId(current.path) === parentDocId(originalDocPath)) return "";
        const target = await resolveRestoreTarget(originalDocPath);
        await moveDocs([current.path], notebookId, target.path);
        const after = await readDocumentLocation(docId);
        if (after && (after.path === originalDocPath || parentDocId(after.path) === parentDocId(originalDocPath))) return "";
        return `人物文档现位于「${after?.hpath ?? "未知位置"}」，未能自动移回原路径 ${originalDocPath}`;
    } catch (error) {
        return `自动移回原路径失败：${errorMessage(error)}`;
    }
}

/** 把人物文档移动到「已删除人脉」并回读核实；核实失败立即回滚，绝不进入解绑步骤。 */
async function movePersonDocumentToArchive(
    person: ContactSummary,
    settings: ContactsSettings,
    folder: DocumentLocation,
    previousArchive?: TrashArchiveRecord,
): Promise<TrashArchiveRecord> {
    const before = await readDocumentLocation(person.docId);
    if (!before) {
        throw new Error(`人物文档「${person.name}」（${person.docId}）不存在，已取消本次移除（未移动文档、未解绑联系人）`);
    }
    if (before.notebookId !== settings.notebookId) {
        throw new Error(`人物文档「${person.name}」不在当前人脉笔记本，已取消本次移除（未移动文档、未解绑联系人）`);
    }
    if (before.docId === folder.docId) {
        throw new Error("不能把「已删除人脉」文件夹本身作为人物文档归档");
    }
    if (before.hpath === folder.hpath || before.hpath.startsWith(`${folder.hpath}/`)) {
        if (previousArchive?.originalDocPath.endsWith(`/${person.docId}.sy`)) return previousArchive;
        throw new Error(`人物文档「${person.name}」已在「已删除人脉」中，但缺少原路径记录；请先手动移回原位置再重试移除`);
    }

    let moveError: unknown;
    try {
        await moveDocs([before.path], settings.notebookId, folder.path);
    } catch (error) {
        // 内核可能已经应用移动但响应丢失；下面仍以回读结果为准，不直接判失败。
        moveError = error;
    }
    let after: DocumentLocation | null = null;
    try {
        after = await readDocumentLocation(person.docId);
    } catch (error) {
        moveError = moveError ?? error;
    }
    if (!after || after.docId !== person.docId || after.notebookId !== settings.notebookId || !isDirectChildOf(after, folder)) {
        const rollback = await rollbackArchiveMove(person.docId, before.path, before.notebookId);
        throw new ArchiveMoveFailure(
            `人物文档「${person.name}」移动到「已删除人脉」未核实，已取消本次移除（未解绑联系人）${rollback ? `；${rollback}` : "，文档已回到原位置"}`,
            { docId: person.docId, originalDocPath: before.path, notebookId: before.notebookId, cause: moveError },
        );
    }
    return {
        originalDocPath: before.path,
        originalHPath: before.hpath,
        notebookId: before.notebookId,
        archiveFolderHPath: folder.hpath,
        archivedHPath: after.hpath,
        movedAt: Date.now(),
    };
}

/**
 * 移入回收站并解绑联系人：
 * 1. 收集双向关联人物（relatedItemIds + relatedDocIds）存入 30 天回收站缓冲区；
 * 2. 从属性视图安全解绑数据库行（保留思源人物文档）；
 * 3. 失效名册缓存。
 */
export async function removeContactToTrash(
    plugin: Plugin,
    settings: ContactsSettings,
    person: ContactSummary,
    options: RemoveContactOptions = {},
): Promise<void> {
    return runWithTrashLock(() => removeContactToTrashUnlocked(plugin, settings, person, options));
}

async function removeContactToTrashUnlocked(
    plugin: Plugin,
    settings: ContactsSettings,
    person: ContactSummary,
    options: RemoveContactOptions = {},
): Promise<void> {
    if (person.isSelf) {
        throw new Error("本人档案不可删除或移入回收站");
    }
    let relatedDocIds: string[] = [];
    let allRelatedItemIds = [...(person.relatedItemIds ?? [])];
    try {
        const roster = await getRoster(settings);
        const linkedOthers = roster.filter(
            (other) => other.docId !== person.docId && other.itemId !== person.itemId
                && ((person.relatedItemIds ?? []).includes(other.itemId) || (other.relatedItemIds ?? []).includes(person.itemId)),
        );
        relatedDocIds = linkedOthers.map((other) => other.docId).filter(Boolean);
        allRelatedItemIds = [...new Set([...allRelatedItemIds, ...linkedOthers.map((other) => other.itemId).filter(Boolean)])];
    } catch {
        /* 名册旁路失败时不阻断软删除 */
    }
    const snapshotPerson = { ...person, relatedItemIds: allRelatedItemIds };

    if (options.mode !== "archive-document") {
        const previousTrash = await loadTrashStoreStrict(plugin);
        await pushTrashEntryUnlocked(plugin, snapshotPerson, relatedDocIds);
        try {
            await removeContact(settings, person);
        } catch (error) {
            await withdrawDirtyTrashSnapshots(plugin, settings, [person], previousTrash).catch(() => {});
            invalidateRoster();
            throw error;
        }
        invalidateRoster();
        return;
    }

    // 归档模式：容量预检 → 移动并核实 → 写 30 天快照 → 解绑；任何失败都不解绑。
    await preflightTrashCapacity(plugin, [{ person: snapshotPerson, relatedDocIds }]);
    const folder = await ensureArchiveFolder(settings);
    const previousArchive = (await existingArchiveByDocId(plugin)).get(person.docId);
    const archive = await movePersonDocumentToArchive(snapshotPerson, settings, folder, previousArchive);
    try {
        await pushTrashEntryUnlocked(plugin, snapshotPerson, relatedDocIds, archive);
    } catch (error) {
        const rollback = await rollbackArchiveMove(person.docId, archive.originalDocPath, archive.notebookId);
        throw new Error(`写入回收站快照失败，已取消归档（未解绑联系人）${rollback ? `；${rollback}` : "，文档已回到原位置"}。原因：${errorMessage(error)}`, { cause: error });
    }
    await removeContact(settings, person);
    invalidateRoster();
}

/**
 * 批量移入回收站并解绑联系人（与单人 removeContactToTrash 保持一致的 30 天撤回能力）：
 * 1. 基于移除前名册一次性收集每位联系人的双向关联人物（relatedItemIds + relatedDocIds）；
 * 2. 在单把回收站锁内批量写入 30 天软删除缓冲快照；
 * 3. 调用批量安全移除从属性视图解绑数据库行（保留思源人物文档）；
 * 4. 失效名册缓存。
 */
export async function removeContactsToTrash(
    plugin: Plugin,
    settings: ContactsSettings,
    people: readonly ContactSummary[],
    options: RemoveContactOptions = {},
): Promise<number> {
    return runWithTrashLock(() => removeContactsToTrashUnlocked(plugin, settings, people, options));
}

async function removeContactsToTrashUnlocked(
    plugin: Plugin,
    settings: ContactsSettings,
    people: readonly ContactSummary[],
    options: RemoveContactOptions = {},
): Promise<number> {
    const uniqueByItem = new Map<string, ContactSummary>();
    for (const person of people) {
        const itemId = person.itemId?.trim();
        if (!itemId || uniqueByItem.has(itemId)) continue;
        uniqueByItem.set(itemId, person);
    }
    const targets = [...uniqueByItem.values()];
    if (targets.length === 0) return 0;
    if (targets.some((p) => p.isSelf)) {
        throw new Error("本人档案不可删除或移入回收站，已拒绝本次批量移除");
    }

    let roster: ContactSummary[] = [];
    try {
        roster = await getRoster(settings);
    } catch {
        /* 名册旁路失败时不阻断软删除 */
    }

    const itemsToPush = targets.map((person) => {
        let relatedDocIds: string[] = [];
        let allRelatedItemIds = [...(person.relatedItemIds ?? [])];
        if (roster.length > 0) {
            const linkedOthers = roster.filter(
                (other) => other.docId !== person.docId && other.itemId !== person.itemId
                    && ((person.relatedItemIds ?? []).includes(other.itemId) || (other.relatedItemIds ?? []).includes(person.itemId)),
            );
            relatedDocIds = linkedOthers.map((other) => other.docId).filter(Boolean);
            allRelatedItemIds = [...new Set([...allRelatedItemIds, ...linkedOthers.map((other) => other.itemId).filter(Boolean)])];
        }
        return {
            person: { ...person, relatedItemIds: allRelatedItemIds },
            relatedDocIds,
        };
    });

    if (options.mode !== "archive-document") {
        const previousTrash = await loadTrashStoreStrict(plugin);
        await pushTrashEntriesUnlocked(plugin, itemsToPush);
        try {
            const removedCount = await removeContacts(settings, targets.map((p) => p.itemId));
            invalidateRoster();
            return removedCount;
        } catch (error) {
            await withdrawDirtyTrashSnapshots(plugin, settings, targets, previousTrash).catch(() => {});
            invalidateRoster();
            throw error;
        }
    }

    // 归档模式：容量预检 → 逐位移入并核实（失败回滚已移动项）→ 批量写快照 → 批量解绑。
    await preflightTrashCapacity(plugin, itemsToPush);
    const folder = await ensureArchiveFolder(settings);
    const previousArchives = await existingArchiveByDocId(plugin);
    const archives = new Map<string, TrashArchiveRecord>();
    const moved: Array<{ docId: string; originalDocPath: string; notebookId: string; name: string }> = [];
    try {
        for (const item of itemsToPush) {
            const archive = await movePersonDocumentToArchive(item.person, settings, folder, previousArchives.get(item.person.docId));
            archives.set(item.person.itemId, archive);
            moved.push({
                docId: item.person.docId,
                originalDocPath: archive.originalDocPath,
                notebookId: archive.notebookId,
                name: item.person.name,
            });
        }
    } catch (error) {
        const rollbackNotes: string[] = [];
        // 当前这一位可能已被内核移动但回读/响应失败；失败项自身也要纳入回滚，不能只回滚已成功登记项。
        if (error instanceof ArchiveMoveFailure) {
            const note = await rollbackArchiveMove(error.docId, error.originalDocPath, error.notebookId);
            if (note) rollbackNotes.push(`${error.docId}：${note}`);
        }
        for (const item of [...moved].reverse()) {
            const note = await rollbackArchiveMove(item.docId, item.originalDocPath, item.notebookId);
            if (note) rollbackNotes.push(`${item.name}：${note}`);
        }
        throw new Error(`批量归档在第 ${moved.length + 1} 位联系人处失败，已取消本次移除（未解绑任何联系人）${rollbackNotes.length > 0 ? `；回滚提示：${rollbackNotes.join("；")}` : "，已移动文档均已回到原位置"}。原因：${errorMessage(error)}`, { cause: error });
    }

    try {
        const entriesWithArchive = itemsToPush.map((item) => {
            const archive = archives.get(item.person.itemId);
            if (!archive) throw new Error(`联系人「${item.person.name}」缺少归档路径记录，已停止写入快照`);
            return { ...item, archive };
        });
        await pushTrashEntriesUnlocked(plugin, entriesWithArchive);
    } catch (error) {
        const rollbackNotes: string[] = [];
        for (const item of [...moved].reverse()) {
            const note = await rollbackArchiveMove(item.docId, item.originalDocPath, item.notebookId);
            if (note) rollbackNotes.push(`${item.name}：${note}`);
        }
        throw new Error(`批量写入回收站快照失败，已取消归档（未解绑任何联系人）${rollbackNotes.length > 0 ? `；回滚提示：${rollbackNotes.join("；")}` : "，已移动文档均已回到原位置"}。原因：${errorMessage(error)}`, { cause: error });
    }

    const removedCount = await removeContacts(settings, targets.map((p) => p.itemId));
    invalidateRoster();
    return removedCount;
}
