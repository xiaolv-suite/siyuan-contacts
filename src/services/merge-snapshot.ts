/**
 * 重复联系人合并快照 / 失败补偿回滚 / 7 天撤销服务（E-31）。
 *
 * 快照在合并任何写操作之前落盘（contact-merge-snapshots.json）：
 * - 捕获主次人物摘要、所有会被迁移改写的插件自管存储原始值、人物文档自定义属性；
 * - 合并失败自动写回快照并标记 rolled_back / rollback_failed；
 * - 合并成功后保留 7 天，可由设置页撤销或调用 undoContactMerge 恢复。
 */
import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model.ts";
import type { ContactDraft, ContactSummary } from "../domain/person.ts";
import {
    MERGE_SNAPSHOT_LIMIT,
    MERGE_SNAPSHOT_STORAGE_KEY,
    MERGE_SNAPSHOT_TTL_MS,
    createMergeSnapshotId,
    isMergeUndoActive,
    normalizeMergeSnapshotStore,
    pruneMergeSnapshots,
    toMergeUndoSummary,
    type MergeSnapshotEntry,
    type MergeSnapshotStore,
    type MergeSnapshotStoreValue,
    type MergeUndoSummary,
} from "../domain/merge-snapshot.ts";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage.ts";
import { getBlockAttrs, setBlockAttrs } from "../api/blocks.ts";
import { bindDocsAsRows, mapBoundDocIds } from "../api/av.ts";
import { writeDraftCells } from "./contacts.ts";
import { invalidateRoster } from "./roster.ts";
import { INTERACTION_STORAGE_KEY } from "../data/interactions.ts";
import { FOLLOW_UP_STORAGE_KEY } from "../data/followups.ts";
import { TOPICS_STORAGE_KEY } from "../data/topics.ts";
import { GIFT_IDEAS_STORAGE_KEY } from "../data/gift-ideas.ts";
import { EXCHANGE_STORAGE_KEY } from "../data/exchanges.ts";
import { ORG_MEMBERSHIP_STORAGE_KEY } from "../data/org-membership.ts";
import { ANNIVERSARIES_STORAGE_KEY } from "../data/anniversaries.ts";
import { PERSON_PROMISES_STORAGE_KEY } from "../data/promises.ts";
import { PERSON_KINSHIP_STORAGE_KEY } from "../data/kinship.ts";
import { PERSON_SOCIAL_PREFERENCES_STORAGE_KEY } from "../data/social-preferences.ts";
import { PERSON_SCRATCHPAD_STORAGE_KEY } from "../data/person-scratchpad.ts";
import { ITINERARIES_STORAGE_KEY } from "../data/itineraries.ts";
import { PERSON_PROJECTS_STORAGE_KEY } from "../data/projects.ts";
import { CADENCE_STORAGE_KEY } from "../data/cadences.ts";
import { PERSON_LIFECYCLE_STORAGE_KEY } from "../data/lifecycle-stage.ts";
import { PERSON_ALIAS_STORAGE_KEY } from "../data/person-aliases.ts";
import { PERSON_ORIGIN_STORAGE_KEY } from "../data/person-origins.ts";
import { RELATIONSHIP_LABEL_STORAGE_KEY } from "../data/person-relationship-labels.ts";
import { OCCASIONS_STORAGE_KEY } from "../data/occasions.ts";
import { REMINDER_DISMISSALS_STORAGE_KEY } from "../data/reminder-dismissals.ts";
import { REGISTRY_STORAGE_KEY } from "../data/registry.ts";
import { RELATION_META_STORAGE_KEY } from "../domain/relation-meta.ts";
import { TRASH_STORAGE_KEY } from "../data/trash.ts";
import { SECTION_HASHES_STORAGE_KEY } from "../data/section-hashes.ts";

/** 合并会改写的全部自管 JSON 存储键（顺序固定，便于测试与审计）。 */
export const MERGE_SNAPSHOT_STORE_KEYS: readonly string[] = [
    INTERACTION_STORAGE_KEY,
    FOLLOW_UP_STORAGE_KEY,
    TOPICS_STORAGE_KEY,
    GIFT_IDEAS_STORAGE_KEY,
    EXCHANGE_STORAGE_KEY,
    ORG_MEMBERSHIP_STORAGE_KEY,
    ANNIVERSARIES_STORAGE_KEY,
    PERSON_PROMISES_STORAGE_KEY,
    PERSON_KINSHIP_STORAGE_KEY,
    PERSON_SOCIAL_PREFERENCES_STORAGE_KEY,
    PERSON_SCRATCHPAD_STORAGE_KEY,
    ITINERARIES_STORAGE_KEY,
    PERSON_PROJECTS_STORAGE_KEY,
    CADENCE_STORAGE_KEY,
    PERSON_LIFECYCLE_STORAGE_KEY,
    PERSON_ALIAS_STORAGE_KEY,
    PERSON_ORIGIN_STORAGE_KEY,
    RELATIONSHIP_LABEL_STORAGE_KEY,
    OCCASIONS_STORAGE_KEY,
    REMINDER_DISMISSALS_STORAGE_KEY,
    REGISTRY_STORAGE_KEY,
    RELATION_META_STORAGE_KEY,
    TRASH_STORAGE_KEY,
    SECTION_HASHES_STORAGE_KEY,
];

const MERGE_SNAPSHOT_LOCK_KEY = `${MERGE_SNAPSHOT_STORAGE_KEY}:lock`;

export interface MergeRollbackReport {
    ok: boolean;
    errors: string[];
    restoredStores: number;
    restoredPrimaryAttrs: boolean;
    restoredSecondaryAttrs: boolean;
    reboundSecondary: boolean;
}

export interface UndoContactMergeResult {
    snapshotId: string;
    primaryDocId: string;
    secondaryDocId: string;
    report: MergeRollbackReport;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function cloneJson<T>(value: T): T {
    if (value === null || value === undefined) return value;
    try {
        return structuredClone(value);
    } catch {
        return JSON.parse(JSON.stringify(value)) as T;
    }
}

export function draftFromContactSummary(person: ContactSummary): ContactDraft {
    return {
        name: person.name,
        phone: person.phone ?? "",
        email: person.email ?? "",
        wechat: person.wechat ?? "",
        website: person.website ?? "",
        birthday: person.birthday ?? "",
        isLunar: Boolean(person.isLunar),
        lunarLeap: Boolean(person.lunarLeap),
        group: person.group ?? "",
        tags: [...(person.tags ?? [])],
    };
}

function pickRestorableAttrs(attrs: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(attrs)) {
        if (key.startsWith("custom-") || key === "alias" || key === "icon") out[key] = value;
    }
    return out;
}

async function readDocAttrsOrNull(docId: string): Promise<Record<string, string> | null> {
    try {
        const attrs = await getBlockAttrs(docId);
        return pickRestorableAttrs(attrs);
    } catch {
        return null;
    }
}

async function loadSnapshotStore(plugin: Plugin): Promise<MergeSnapshotStore> {
    return normalizeMergeSnapshotStore(await loadJsonStrict(plugin, MERGE_SNAPSHOT_STORAGE_KEY));
}

async function saveSnapshotStore(plugin: Plugin, store: MergeSnapshotStore, now = Date.now()): Promise<MergeSnapshotStore> {
    const pruned = pruneMergeSnapshots(store, now);
    await saveJsonVerified(plugin, MERGE_SNAPSHOT_STORAGE_KEY, pruned);
    return pruned;
}

/** 合并前落盘快照日志。任一存储读取或快照写入失败即抛错，调用方不得继续合并。 */
export async function captureContactMergeSnapshot(
    plugin: Plugin,
    plan: { primary: ContactSummary; secondary: ContactSummary },
    now = Date.now(),
): Promise<MergeSnapshotEntry> {
    const stores: Record<string, MergeSnapshotStoreValue> = {};
    for (const key of MERGE_SNAPSHOT_STORE_KEYS) {
        const raw = await loadJsonStrict(plugin, key);
        const present = raw !== null && raw !== undefined;
        stores[key] = { present, value: present ? cloneJson(raw) : null };
    }
    const [primaryAttrs, secondaryAttrs] = await Promise.all([
        readDocAttrsOrNull(plan.primary.docId),
        readDocAttrsOrNull(plan.secondary.docId),
    ]);
    const entry: MergeSnapshotEntry = {
        id: createMergeSnapshotId(now),
        createdAt: now,
        expiresAt: now + MERGE_SNAPSHOT_TTL_MS,
        status: "pending",
        primary: cloneJson(plan.primary),
        secondary: cloneJson(plan.secondary),
        stores,
        primaryAttrs,
        secondaryAttrs,
    };
    return withStoreLock(MERGE_SNAPSHOT_LOCK_KEY, async () => {
        const store = await loadSnapshotStore(plugin);
        const existingOtherPending = store.snapshots.filter((item) => item.status === "pending" && item.id !== entry.id);
        if (existingOtherPending.length > 0) {
            throw new Error("检测到未收尾的合并快照（可能存在中断的合并），请先核对或撤销后再合并");
        }
        const pruned = pruneMergeSnapshots(store, now);
        pruned.snapshots.push(entry);
        const saved = await saveSnapshotStore(plugin, pruned, now);
        return saved.snapshots.find((item) => item.id === entry.id) ?? entry;
    });
}

async function updateSnapshotEntry(
    plugin: Plugin,
    id: string,
    mutator: (entry: MergeSnapshotEntry) => void,
    now = Date.now(),
): Promise<MergeSnapshotEntry> {
    return withStoreLock(MERGE_SNAPSHOT_LOCK_KEY, async () => {
        const store = await loadSnapshotStore(plugin);
        const entry = store.snapshots.find((item) => item.id === id);
        if (!entry) throw new Error("未找到对应的合并快照（可能已过期或已清理）");
        mutator(entry);
        await saveSnapshotStore(plugin, store, now);
        return entry;
    });
}

export async function markMergeSnapshotCommitted(
    plugin: Plugin,
    id: string,
    warnings: string[] = [],
    now = Date.now(),
): Promise<MergeSnapshotEntry> {
    return updateSnapshotEntry(plugin, id, (entry) => {
        entry.status = "committed";
        entry.warnings = [...warnings];
    }, now);
}

export function attachMergeRollbackReport(error: unknown, report: MergeRollbackReport): void {
    if (error && typeof error === "object") {
        try {
            (error as { rollback?: MergeRollbackReport }).rollback = report;
        } catch { /* frozen error object: keep report out-of-band */ }
    }
    if (error instanceof Error) {
        const suffix = report.ok
            ? " 已按合并前快照自动回滚本次合并改动。"
            : ` 自动回滚未完全成功（${report.errors.slice(0, 3).join("；")}${report.errors.length > 3 ? " 等" : ""}），请核对快照日志。`;
        if (!error.message.includes("已按合并前快照自动回滚") && !error.message.includes("自动回滚未完全成功")) {
            error.message += suffix;
        }
    }
}

export async function finishMergeSnapshotFailure(
    plugin: Plugin,
    snapshotId: string,
    error: unknown,
    report: MergeRollbackReport,
    now = Date.now(),
): Promise<void> {
    await updateSnapshotEntry(plugin, snapshotId, (entry) => {
        entry.status = report.ok ? "rolled_back" : "rollback_failed";
        entry.failure = errorMessage(error).slice(0, 500);
        entry.rollbackErrors = report.errors.length ? report.errors.slice(0, 20) : undefined;
        entry.rollbackAt = now;
    }, now);
}

async function restoreStoreSnapshot(plugin: Plugin, key: string, snap: MergeSnapshotStoreValue): Promise<boolean> {
    return withStoreLock(key, async () => {
        const current = await loadJsonStrict(plugin, key);
        const expected = snap.present ? snap.value : null;
        // 未发生变化的存储不写回：避免把“从未存在的键”写成 null，也减少无谓的宿主写入
        if (JSON.stringify(current ?? null) === JSON.stringify(expected ?? null)) return false;
        await saveJsonVerified(plugin, key, snap.present ? cloneJson(snap.value) : null);
        return true;
    });
}

async function restoreDocAttrs(
    docId: string,
    before: Record<string, string>,
): Promise<boolean> {
    const current = await getBlockAttrs(docId);
    const currentPicked = pickRestorableAttrs(current);
    const keys = new Set([...Object.keys(before), ...Object.keys(currentPicked)]);
    const patch: Record<string, string | null> = {};
    for (const key of keys) {
        const expected = Object.prototype.hasOwnProperty.call(before, key) ? before[key] : null;
        const actual = Object.prototype.hasOwnProperty.call(currentPicked, key) ? currentPicked[key] : null;
        if (expected !== actual) patch[key] = expected;
    }
    if (Object.keys(patch).length === 0) return true;
    await setBlockAttrs(docId, patch);
    return true;
}

/**
 * 用快照回滚：恢复自管存储、人物文档属性、主人物 AV 字段；若次人物已解绑则重新绑回并恢复字段。
 * 全程收集错误不中途放弃，保证尽量多恢复；返回 report 由调用方决定状态与告警。
 */
export async function rollbackMergeSnapshot(
    plugin: Plugin,
    settings: ContactsSettings,
    entry: MergeSnapshotEntry,
    options: { fullUndo?: boolean; now?: number } = {},
): Promise<MergeRollbackReport> {
    const report: MergeRollbackReport = {
        ok: true,
        errors: [],
        restoredStores: 0,
        restoredPrimaryAttrs: false,
        restoredSecondaryAttrs: false,
        reboundSecondary: false,
    };
    const pushError = (msg: string) => {
        report.ok = false;
        report.errors.push(msg);
    };

    for (const [key, snap] of Object.entries(entry.stores)) {
        try {
            if (await restoreStoreSnapshot(plugin, key, snap)) report.restoredStores += 1;
        } catch (error) {
            pushError(`恢复存储 ${key} 失败：${errorMessage(error)}`);
        }
    }

    if (entry.primaryAttrs !== null) {
        try {
            report.restoredPrimaryAttrs = await restoreDocAttrs(entry.primary.docId, entry.primaryAttrs);
        } catch (error) {
            pushError(`恢复主人物属性失败：${errorMessage(error)}`);
        }
    }
    if (entry.secondaryAttrs !== null) {
        try {
            report.restoredSecondaryAttrs = await restoreDocAttrs(entry.secondary.docId, entry.secondaryAttrs);
        } catch (error) {
            pushError(`恢复次人物属性失败：${errorMessage(error)}`);
        }
    }

    // 主人物字段恢复：用合并前摘要生成完整 ContactDraft，mode=edit 恢复含清空语义的全部标准字段
    try {
        const write = await writeDraftCells(settings, entry.primary.itemId, draftFromContactSummary(entry.primary), {
            mode: "edit",
            expected: { docId: entry.primary.docId, itemId: entry.primary.itemId },
        });
        if (!write.complete) {
            const detail = write.unresolved.map((u) => `${u.label}（${u.message}）`).join("、") || "部分字段未核实";
            throw new Error(detail);
        }
    } catch (error) {
        pushError(`恢复主人物字段失败：${errorMessage(error)}`);
    }

    // 次人物：撤销时已移入回收站并解绑，需要重新绑定 AV 行并写回合并前字段；失败回滚通常尚未解绑
    try {
        let boundMap: Record<string, string> | null = null;
        try {
            boundMap = await mapBoundDocIds(settings.avId, [entry.secondary.docId]);
        } catch (error) {
            pushError(`读取次人物 AV 绑定失败：${errorMessage(error)}`);
        }
        let secondaryItemId = boundMap?.[entry.secondary.docId] ?? "";
        const wasUnbound = Boolean(boundMap) && !secondaryItemId;
        if (wasUnbound && boundMap) {
            await bindDocsAsRows(settings.avId, settings.dbBlockId, [{
                id: entry.secondary.docId,
                content: entry.secondary.name,
            }]);
            const fresh = await mapBoundDocIds(settings.avId, [entry.secondary.docId]);
            secondaryItemId = fresh[entry.secondary.docId] ?? "";
            if (!secondaryItemId) throw new Error("次人物行重新绑定后未收敛");
            report.reboundSecondary = true;
        }
        if (secondaryItemId && (options.fullUndo || wasUnbound)) {
            const write = await writeDraftCells(settings, secondaryItemId, draftFromContactSummary(entry.secondary), {
                mode: "create",
            });
            if (!write.complete) {
                const detail = write.unresolved.map((u) => `${u.label}（${u.message}）`).join("、") || "部分字段未核实";
                throw new Error(detail);
            }
        }
    } catch (error) {
        pushError(`恢复次人物失败：${errorMessage(error)}`);
    }

    invalidateRoster();
    return report;
}

/** 列出 7 天内可撤销的成功合并（按时间倒序）。 */
export async function listMergeUndoEntries(plugin: Plugin, now = Date.now()): Promise<MergeUndoSummary[]> {
    const store = await loadSnapshotStore(plugin);
    return store.snapshots
        .filter((entry) => isMergeUndoActive(entry, now))
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, MERGE_SNAPSHOT_LIMIT)
        .map(toMergeUndoSummary);
}

/** 撤销一次 7 天内的合并：恢复快照并标记 undone；失败保留 rollback_failed 供核对。 */
export async function undoContactMerge(
    plugin: Plugin,
    settings: ContactsSettings,
    snapshotId: string,
    now = Date.now(),
): Promise<UndoContactMergeResult> {
    const store = await loadSnapshotStore(plugin);
    const entry = store.snapshots.find((item) => item.id === snapshotId);
    if (!entry) throw new Error("未找到对应的合并撤销快照（可能已超过 7 天被清理）");
    if (entry.status === "undone") throw new Error("该次合并已经撤销过，无需重复操作");
    if (entry.status !== "committed") throw new Error("该合并快照不是可撤销的成功合并记录");
    if (entry.expiresAt <= now) throw new Error("该合并已超过 7 天撤销期，快照已失效；请从备份恢复或人工核对数据");

    const report = await rollbackMergeSnapshot(plugin, settings, entry, { fullUndo: true, now });
    await updateSnapshotEntry(plugin, entry.id, (target) => {
        target.status = report.ok ? "undone" : "rollback_failed";
        target.rollbackErrors = report.errors.length ? report.errors.slice(0, 20) : undefined;
        target.rollbackAt = now;
        if (report.ok) target.undoneAt = now;
    }, now);
    if (!report.ok) {
        throw new Error(`撤销合并未完全成功：${report.errors.slice(0, 3).join("；")}${report.errors.length > 3 ? " 等" : ""}；快照已保留供核对`);
    }
    return {
        snapshotId: entry.id,
        primaryDocId: entry.primary.docId,
        secondaryDocId: entry.secondary.docId,
        report,
    };
}
