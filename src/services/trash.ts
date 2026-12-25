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
    markTrashEntryMergedUnlocked,
    runWithTrashLock,
} from "../data/trash.ts";
import { TrashRestoreLocationPersistError, type TrashArchiveRecord, type TrashContactEntry } from "../domain/trash.ts";
import { buildDefaultMergePlan } from "../domain/duplicate-merge.ts";
import { mergeContactRecords } from "./duplicate-merge.ts";
import { landedUnderTarget, resolveRestoreTarget } from "./trash-removal.ts";
export { removeContactToTrash, removeContactsToTrash, type ContactRemovalMode, type RemoveContactOptions } from "./trash-removal.ts";
import { writeDraftCells } from "./contacts.ts";
import { bindDocsAsRows, mapBoundDocIds } from "../api/av.ts";
import { documentExists, findDocumentByHPath, readDocumentLocation, setBlockAttrs, type DocumentLocation } from "../api/blocks.ts";
import { moveDocs } from "../api/client.ts";
import { parentDocumentPath } from "../domain/format.ts";
import { lvSnapshotVault, withDocLock } from "../libs/lv-notice-kit.ts";
import { withPreMigrationSnapshot } from "../libs/lv-en-wire.ts";
import { getRoster, invalidateRoster } from "./roster.ts";
import { addRelation } from "./relations.ts";
import { enrichContactProfiles } from "./people-profiles.ts";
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

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function trashEntryToContactSummary(entry: TrashContactEntry): ContactSummary {
    return {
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
        tags: [...(entry.snapshot.tags ?? [])],
        relatedItemIds: [...(entry.snapshot.relatedItemIds ?? [])],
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
    // 已并入主人物的条目仅保留去向供追溯：禁止再次当独立联系人绑定/写入成空壳
    if (entry.mergedIntoDocId) {
        return {
            docId: entry.docId,
            itemId: "",
            name: entry.name,
            cancelled: true,
            mergedIntoDocId: entry.mergedIntoDocId,
        };
    }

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
                if (!target || target.docId === entry.docId) {
                    throw new Error("合并目标联系人无效，已保留回收站快照");
                }
                // 全量复用重复合并引擎（互动/关系/纪念日/备忘/单位/备注/关系边元数据等），
                // 次人物此时已在回收站，不再二次移入；合并成功后记录去向并保留快照供追溯。
                const secondary = trashEntryToContactSummary(entry);
                const mergePlan = buildDefaultMergePlan(target, secondary);
                const mergeResult = await mergeContactRecords(plugin, settings, mergePlan);
                await markTrashEntryMergedUnlocked(plugin, entry.id, target.docId);
                invalidateRoster();
                emitDataChanged({ topics: ["people"], docIds: [target.docId, entry.docId] });
                return {
                    docId: target.docId,
                    itemId: target.itemId,
                    name: target.name,
                    ...(mergeResult.warnings?.length ? { warnings: mergeResult.warnings } : {}),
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
