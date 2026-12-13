/**
 * E-33 联系人软删除回收站服务层（Trash & Soft Delete Buffer）
 * 支持移入回收站并解绑、一键恢复联系人及元数据快照、列表查询与清空。
 */

import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model.ts";
import { formatLunarBirthdayAttr, LUNAR_BIRTHDAY_ATTR, validateDraft, type ContactDraft, type ContactSummary } from "../domain/person.ts";
import { findDuplicatePairs } from "../domain/duplicate-check.ts";
import {
    clearTrashBin,
    dropTrashEntryUnlocked,
    listTrashEntries,
    loadTrashStoreStrict,
    markTrashArchiveRestoredUnlocked,
    pushTrashEntriesUnlocked,
    pushTrashEntryUnlocked,
    runWithTrashLock,
} from "../data/trash.ts";
import { addTrashEntries, createTrashEntry, TrashRestoreLocationPersistError, type TrashArchiveRecord, type TrashContactEntry } from "../domain/trash.ts";
import { removeContact, removeContacts, writeDraftCells } from "./contacts.ts";
import { bindDocsAsRows, mapBoundDocIds } from "../api/av.ts";
import { documentExists, findDocumentByHPath, readDocumentLocation, setBlockAttrs, type DocumentLocation } from "../api/blocks.ts";
import { createDocWithMd, moveDocs } from "../api/client.ts";
import { parentDocId, parentDocumentPath, TRASH_ARCHIVE_FOLDER_TITLE, trashArchiveFolderHPath } from "../domain/format.ts";
import { lvSnapshotVault, withDocLock } from "../libs/lv-notice-kit.ts";
import { withPreMigrationSnapshot } from "../libs/lv-en-wire.ts";
import { getRoster, invalidateRoster } from "./roster.ts";
import { addRelation } from "./relations.ts";
import { enrichContactProfiles } from "./people-profiles";
import { syncFullPersonDocument } from "./doc-section.ts";
import { emitDataChanged } from "../libs/data-events.ts";

export type TrashRestoreDuplicateChoice = "cancel" | "merge" | "restore_separate";

export interface RestoreTrashDuplicateDecision {
    choice: TrashRestoreDuplicateChoice;
    targetDocId?: string;
}

export interface RestoreTrashOptions {
    duplicateResolution?: TrashRestoreDuplicateChoice;
    mergeTargetDocId?: string;
    onDuplicateChoice?: (ctx: {
        entry: TrashContactEntry;
        duplicates: ContactSummary[];
    }) => Promise<RestoreTrashDuplicateDecision> | RestoreTrashDuplicateDecision;
}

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

interface RestoreTarget {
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
function landedUnderTarget(docPath: string, targetPath: string): boolean {
    try {
        const parent = parentDocumentPath(docPath);
        return targetPath === "/" ? parent === null : parent === targetPath;
    } catch {
        return false;
    }
}

/** 恢复目标：原父文档当时的物理路径（读 ID 当前位置，兼容父文档改名/移位）；缺失则退回根目录。 */
async function resolveRestoreTarget(originalDocPath: string): Promise<RestoreTarget> {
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

/** 恢复落点异常时把文档移回归档夹；返回空串表示已在归档夹。 */
async function rollbackRestoreToArchive(entry: TrashContactEntry, archive: TrashArchiveRecord): Promise<string> {
    try {
        const current = await readDocumentLocation(entry.docId);
        if (!current) return `人物文档 ${entry.docId} 当前不可达，未能自动移回归档夹`;
        const folder = await findDocumentByHPath(archive.notebookId, archive.archiveFolderHPath);
        if (!folder) return "「已删除人脉」文件夹当前不可达，未能自动移回";
        if (parentDocumentPath(current.path) === folder.path) return "";
        await moveDocs([current.path], archive.notebookId, folder.path);
        const after = await readDocumentLocation(entry.docId);
        return after && parentDocumentPath(after.path) === folder.path ? "" : "未能自动移回「已删除人脉」";
    } catch (error) {
        return `自动移回归档夹失败：${errorMessage(error)}`;
    }
}

/**
 * 恢复时把已归档人物文档移回原父文档；落点必须是解析后的目标父文档且 docId 不变。
 * 父文档改名/移位后按解析后的当前路径判等；父缺失时退回根目录并返回 warning。
 * 只有父存在但落点不在该父下、或 docId 变化才移回归档夹并中止。
 */
async function restoreArchivedDocument(entry: TrashContactEntry): Promise<string | undefined> {
    const archive = entry.archive;
    if (!archive) return;
    const current = await readDocumentLocation(entry.docId);
    if (!current) throw new Error(`原人物文档「${entry.name}」（${entry.docId}）不可达，无法移回原路径；回收站快照已保留`);
    const target = await resolveRestoreTarget(archive.originalDocPath);
    if (current.path === archive.originalDocPath || landedUnderTarget(current.path, target.path)) return target.warning;
    let moveError: unknown;
    try {
        await moveDocs([current.path], archive.notebookId, target.path);
    } catch (error) {
        // 响应丢失时仍以回读落点为准。
        moveError = error;
    }
    let after: DocumentLocation | null = null;
    try {
        after = await readDocumentLocation(entry.docId);
    } catch (error) {
        moveError = moveError ?? error;
    }
    const landed = Boolean(after && after.docId === entry.docId && landedUnderTarget(after.path, target.path));
    if (!landed) {
        const rollback = await rollbackRestoreToArchive(entry, archive);
        throw new Error(
            `人物文档「${entry.name}」恢复落点未核实（${after?.hpath ?? "回读失败"}），已中止恢复并保留回收站快照`
            + `${rollback ? `；${rollback}` : "，文档已移回「已删除人脉」"}`,
            { cause: moveError },
        );
    }
    return target.warning;
}

export async function findTrashRestoreDuplicates(
    settings: ContactsSettings,
    entry: TrashContactEntry,
): Promise<ContactSummary[]> {
    const roster = await getRoster(settings).catch(() => [] as ContactSummary[]);
    const others = roster.filter((p) => p.docId !== entry.docId && !p.isSelf);
    if (others.length === 0) return [];
    const synthetic: ContactSummary = {
        docId: entry.docId,
        itemId: entry.itemId || entry.id,
        name: entry.name,
        phone: entry.snapshot.phone ?? "",
        email: entry.snapshot.email ?? "",
        wechat: entry.snapshot.wechat ?? "",
        website: entry.snapshot.website ?? "",
        birthday: entry.snapshot.birthday ?? "",
        isLunar: Boolean(entry.snapshot.isLunar),
        lunarLeap: Boolean(entry.snapshot.lunarLeap),
        group: entry.snapshot.group ?? "",
        tags: entry.snapshot.tags ?? [],
        relatedItemIds: entry.snapshot.relatedItemIds ?? [],
    };
    const pairs = findDuplicatePairs([synthetic, ...others]);
    const matched = new Map<string, ContactSummary>();
    for (const pair of pairs) {
        if (pair.a.docId === synthetic.docId) matched.set(pair.b.docId, pair.b);
        else if (pair.b.docId === synthetic.docId) matched.set(pair.a.docId, pair.a);
    }
    return [...matched.values()];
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
        await pushTrashEntryUnlocked(plugin, snapshotPerson, relatedDocIds);
        await removeContact(settings, person);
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
        await pushTrashEntriesUnlocked(plugin, itemsToPush);
        const removedCount = await removeContacts(settings, targets.map((p) => p.itemId));
        invalidateRoster();
        return removedCount;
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

/**
 * 从回收站一键恢复联系人：
 * 1. 严格读取回收站，按 entryId 找到快照；
 * 2. 校验原人物文档物理存在性（documentExists），已物理删档时拒绝绑回 AV；
 * 3. 检查是否已被重新绑定；未绑定则调用 bindDocsAsRows 重新将文档绑定为数据库行；
 * 4. 换算得到新 itemId，调用 writeDraftCells 写回快照属性（电话/邮箱/微信/标签/生日等）；
 * 5. 同步恢复快照中记录的双向 related 关系；
 * 6. 从回收站移除该条目并失效名册缓存。
 */
export async function restoreContactFromTrash(
    plugin: Plugin,
    settings: ContactsSettings,
    entryId: string,
    options?: RestoreTrashOptions,
): Promise<{ docId: string; itemId: string; name: string; warnings?: string[]; pathWarnings?: string[]; cancelled?: boolean; mergedIntoDocId?: string }> {
    return runWithTrashLock(() => restoreContactFromTrashUnlocked(plugin, settings, entryId, options));
}

async function restoreContactFromTrashUnlocked(
    plugin: Plugin,
    settings: ContactsSettings,
    entryId: string,
    options?: RestoreTrashOptions,
): Promise<{ docId: string; itemId: string; name: string; warnings?: string[]; pathWarnings?: string[]; cancelled?: boolean; mergedIntoDocId?: string }> {
    const store = await loadTrashStoreStrict(plugin);
    const entry = store.entries.find((item) => item.id === entryId || item.docId === entryId);
    if (!entry) throw new Error("回收站未找到该条目或已被清理");

    // 校验思源人物文档是否仍物理存在；若已物理删除，严禁把不存在的 docId 绑回属性视图
    const exists = await documentExists(entry.docId);
    if (!exists) {
        throw new Error(`原人物文档「${entry.name}」（${entry.docId}）已不存在（可能已被物理删除），无法绑回名册；请先重建文档后再重试，或取消/清空该回收站记录。`);
    }

    // 恢复前保留旧人物快照，供缺管理哈希的老受控区块平滑升级（不把用户手改当成新基线）。
    let oldRestoredPerson: ContactSummary | undefined;
    try {
        const oldRoster = await getRoster(settings);
        oldRestoredPerson = oldRoster.find((p) => p.docId === entry.docId);
    } catch { /* ignore */ }

    const warnings: string[] = [];

    // 1. 先构造并校验快照草稿，校验通过才允许绑定数据库行（防止无效快照留下孤立已绑行）
    const draft: ContactDraft = {
        name: entry.name,
        phone: entry.snapshot.phone ?? "",
        email: entry.snapshot.email ?? "",
        wechat: entry.snapshot.wechat ?? "",
        website: entry.snapshot.website ?? "",
        birthday: entry.snapshot.birthday ?? "",
        isLunar: Boolean(entry.snapshot.isLunar),
        lunarLeap: Boolean(entry.snapshot.lunarLeap),
        group: entry.snapshot.group ?? "",
        tags: entry.snapshot.tags ?? [],
    };
    const draftErrors = validateDraft(draft);
    if (draftErrors.length > 0) {
        throw new Error(`回收站快照「${entry.name}」资料校验失败（${draftErrors.join("；")}），已停止恢复并保留原快照`);
    }

    // 1.5 恢复前查重三选一（取消恢复 / 并入现有联系人 / 仍作为独立联系人恢复）
    if (options?.onDuplicateChoice || options?.duplicateResolution) {
        const duplicates = await findTrashRestoreDuplicates(settings, entry);
        if (duplicates.length > 0) {
            const decision: RestoreTrashDuplicateDecision = options.duplicateResolution
                ? { choice: options.duplicateResolution, targetDocId: options.mergeTargetDocId }
                : await options.onDuplicateChoice!({ entry, duplicates });
            if (decision.choice === "cancel") {
                return { docId: entry.docId, itemId: "", name: entry.name, cancelled: true };
            }
            if (decision.choice === "merge") {
                const target = duplicates.find((d) => d.docId === decision.targetDocId) ?? duplicates[0];
                const mergedDraft: ContactDraft = {
                    name: target.name || draft.name,
                    phone: target.phone || draft.phone,
                    email: target.email || draft.email,
                    wechat: target.wechat || draft.wechat,
                    website: target.website || draft.website,
                    birthday: target.birthday || draft.birthday,
                    isLunar: target.birthday ? Boolean(target.isLunar) : draft.isLunar,
                    lunarLeap: target.birthday ? Boolean(target.lunarLeap) : Boolean(draft.lunarLeap),
                    group: target.group || draft.group,
                    tags: [...new Set([...(target.tags ?? []), ...(draft.tags ?? [])])],
                };
                const mergeWrite = await writeDraftCells(settings, target.itemId, mergedDraft, {
                    mode: "edit",
                    expected: { docId: target.docId, itemId: target.itemId },
                });
                if (!mergeWrite.complete) {
                    throw new Error(`合并回已有联系人「${target.name}」未完成，已保留回收站快照`);
                }
                const mergedLunarAttr = formatLunarBirthdayAttr(mergedDraft.birthday, mergedDraft.isLunar, Boolean(mergedDraft.lunarLeap));
                if (mergedLunarAttr) {
                    await withDocLock(target.docId, () => setBlockAttrs(target.docId, { [LUNAR_BIRTHDAY_ATTR]: mergedLunarAttr })).catch(() => {});
                }
                await dropTrashEntryUnlocked(plugin, entry.id);
                invalidateRoster();
                const [enrichedTarget] = await enrichContactProfiles([target], plugin).catch(() => [target]);
                await syncFullPersonDocument(plugin, { ...enrichedTarget, ...mergedDraft }, {
                    approvedProfileSnapshot: target,
                }).catch(() => {});
                emitDataChanged({ topics: ["people"], docIds: [target.docId, entry.docId] });
                return {
                    docId: target.docId,
                    itemId: target.itemId,
                    name: target.name,
                    mergedIntoDocId: target.docId,
                };
            }
        }
    }

    // 1.6 只有用户确认「仍作为独立联系人恢复」或无需查重时才移动文档回原路径；
    // 取消必须零移动副作用，合并后源文档留在「已删除人脉」，不产生回家的孤立文档。
    const pathWarnings: string[] = [];
    const restorePathWarning = await restoreArchivedDocument(entry);
    if (restorePathWarning) pathWarnings.push(restorePathWarning);

    // 1.7 文档一旦成功移回就立即持久化“已移回”状态；后续 bind/字段/关系任一步失败，
    // 刷新回收站也不会再把已回家的文档误报为仍在归档夹。持久化失败直接中止在绑定之前。
    if (entry.archive) {
        const current = await readDocumentLocation(entry.docId);
        if (!current) {
            const rollback = await rollbackRestoreToArchive(entry, entry.archive);
            if (!rollback) throw new Error("文档位置状态未能持久化（当前文档不可达），已取消恢复并把文档移回「已删除人脉」，请重试");
            throw new TrashRestoreLocationPersistError(
                `文档位置状态未能持久化（当前文档不可达），已取消恢复；${rollback}`,
            );
        }
        try {
            await markTrashArchiveRestoredUnlocked(plugin, entry.id, current.hpath);
        } catch (error) {
            // 不变量：没有 restoredAt 就不允许文档留在归档夹外。标记失败必须把文档移回归档夹。
            const rollback = await rollbackRestoreToArchive(entry, entry.archive);
            if (!rollback) {
                throw new Error(`文档位置状态未能持久化（${errorMessage(error)}），已取消恢复并把文档移回「已删除人脉」，请重试`, { cause: error });
            }
            // 回滚也失败时，再尝试补写一次实际位置；成功则至少展示状态与事实一致。
            try {
                await markTrashArchiveRestoredUnlocked(plugin, entry.id, current.hpath);
            } catch {
                throw new TrashRestoreLocationPersistError(
                    `文档位置状态未能持久化（${errorMessage(error)}），已取消恢复；${rollback}`,
                    current.hpath,
                    { cause: error },
                );
            }
            throw new Error(`文档位置状态未能持久化（${errorMessage(error)}），已取消恢复；文档已在原位置，请重试`, { cause: error });
        }
    }

    // 2. 检查是否已经在数据库中；未绑定才绑行
    const boundMap = await mapBoundDocIds(settings.avId, [entry.docId]);
    let newItemId = boundMap[entry.docId];

    if (!newItemId) {
        // 重新绑行为数据库行
        await bindDocsAsRows(settings.avId, settings.dbBlockId, [{ id: entry.docId, content: entry.name }]);
        const freshBound = await mapBoundDocIds(settings.avId, [entry.docId]);
        newItemId = freshBound[entry.docId];
        if (!newItemId) throw new Error("恢复联系人行绑定未收敛，请重试");
    }

    // 3. 写回快照属性并核实全部字段已收敛
    const writeReport = await writeDraftCells(settings, newItemId, draft, { mode: "create" });
    if (!writeReport.complete) {
        const failedDesc = writeReport.unresolved
            .map((u) => `${u.label}（${u.message}）`)
            .join("、") || "部分字段未能核实";
        throw new Error(`恢复联系人「${entry.name}」字段写回未完成（${failedDesc}），回收站快照已保留以便重试`);
    }

    // 3.5 同步恢复农历闰月属性（custom-lvct-lunar-birthday）
    const lunarAttr = formatLunarBirthdayAttr(draft.birthday, draft.isLunar, Boolean(draft.lunarLeap));
    if (lunarAttr) {
        await withDocLock(entry.docId, () => setBlockAttrs(entry.docId, { [LUNAR_BIRTHDAY_ATTR]: lunarAttr })).catch(() => {});
    }

    // 4. 同步恢复双向 related 关系（基于稳定 docId 优先匹配，兼容 itemId 回退）
    const snapRelatedDocIds = entry.snapshot.relatedDocIds ?? [];
    const snapRelatedItemIds = entry.snapshot.relatedItemIds ?? [];
    if (snapRelatedDocIds.length > 0 || snapRelatedItemIds.length > 0) {
        invalidateRoster();
        try {
            const roster = await getRoster(settings);
            const restoredPerson = roster.find((p) => p.docId === entry.docId && p.itemId === newItemId)
                ?? roster.find((p) => p.docId === entry.docId);
            if (!restoredPerson) {
                warnings.push("未能从名册核实已恢复联系人，关联关系未能恢复");
            } else {
                const targetDocSet = new Set(snapRelatedDocIds);
                const targetItemSet = new Set(snapRelatedItemIds);
                const counterparts = roster.filter(
                    (other) => other.docId !== restoredPerson.docId && other.itemId !== restoredPerson.itemId
                        && (targetDocSet.has(other.docId) || targetItemSet.has(other.itemId)),
                );
                const seenDocs = new Set<string>();
                for (const other of counterparts) {
                    if (seenDocs.has(other.docId)) continue;
                    seenDocs.add(other.docId);
                    try {
                        await addRelation(settings, restoredPerson, other);
                    } catch (err) {
                        const msg = err instanceof Error ? err.message : String(err);
                        warnings.push(`与「${other.name}」的关联关系恢复失败：${msg}`);
                        console.warn(`[LvContacts] 恢复联系人「${entry.name}」与「${other.name}」的关联关系未完成:`, err);
                    }
                }
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            warnings.push(`关系名册读取失败，关联关系未能恢复：${msg}`);
            console.warn(`[LvContacts] 恢复联系人「${entry.name}」关系名册读取未完成:`, err);
        }
    }

    // 5. 仅关联关系告警保留快照；restoredHPath 已在移回后立即写入，不改变快照消费条件。
    if (warnings.length === 0) {
        await dropTrashEntryUnlocked(plugin, entry.id);
    }
    invalidateRoster();
    // 恢复后必须按最新名册重新读取完整人物（channels / locations / lightweightOrgs 都在 IAL 里），
    // 不能只拿基础快照 draft 做全量投影，否则会把刚恢复的通讯与轻量组织抹空。
    let restoredFull: ContactSummary | undefined;
    try {
        const roster = await getRoster(settings);
        restoredFull = roster.find((p) => p.docId === entry.docId && p.itemId === newItemId)
            ?? roster.find((p) => p.docId === entry.docId);
    } catch (err) {
        console.warn(`[LvContacts] 恢复人物「${entry.name}」后重读名册未完成，将仅同步基础档案:`, err);
    }
    const syncPerson = (restoredFull ?? oldRestoredPerson ?? {
        ...draft,
        docId: entry.docId,
        itemId: newItemId,
    }) as ContactSummary;
    const [enrichedSyncPerson] = await enrichContactProfiles([syncPerson], plugin).catch(() => [syncPerson]);
    await syncFullPersonDocument(plugin, {
        ...enrichedSyncPerson,
        relatedItemIds: entry.snapshot.relatedItemIds ?? enrichedSyncPerson.relatedItemIds ?? [],
    }, {
        approvedProfileSnapshot: oldRestoredPerson,
    }).catch(() => {});
    emitDataChanged({ topics: ["people"], docIds: [entry.docId] });

    return {
        docId: entry.docId,
        itemId: newItemId,
        name: entry.name,
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(pathWarnings.length > 0 ? { pathWarnings } : {}),
    };
}

/** 查询当前未过期的回收站条目列表 */
export async function listTrash(plugin: Plugin): Promise<TrashContactEntry[]> {
    return listTrashEntries(plugin);
}

/** 彻底清空回收站（EN-03：批量不可逆操作前强制快照，失败即阻断） */
export async function emptyTrash(plugin: Plugin): Promise<void> {
    await withPreMigrationSnapshot({
        host: { runBackupNow: (_pluginId, opts) => lvSnapshotVault.runBackupNow("siyuan-contacts", opts) },
        pluginId: "siyuan-contacts",
        reason: "清空回收站",
    }, () => clearTrashBin(plugin));
}
