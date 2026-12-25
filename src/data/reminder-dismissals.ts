/**
 * 提醒暂缓存储（插件自管 JSON）：Web Lock 临界区 + 写后回读。
 * 键：reminder-dismissals.json（契约见 docs/DATA-CONTRACT.md §3）。
 * 只屏蔽提醒呈现；统计与名单口径不受影响（D-0020）。
 */
import type { Plugin } from "siyuan";
import { loadJson, loadJsonStrict, saveJsonVerified, withStoreLock } from "./storage.ts";
import {
    normalizeDismissalStore,
    normalizeDismissalStoreForWrite,
    reminderDismissalKey,
} from "../domain/reminder-dismissals.ts";
import { isPersonDocId } from "../domain/cadence.ts";
import { isValidDateKey } from "../domain/date-key.ts";
import type { AnyReminderDismissal, AnniversaryReminderDismissal, ReminderDismissal, ReminderDismissalKind, ReminderDismissalStore } from "../domain/reminder-dismissals.ts";

export const REMINDER_DISMISSALS_STORAGE_KEY = "reminder-dismissals.json";

/** 展示用容错读取（仅生日/久未联系，供设置页与文档区块兼容） */
export async function loadReminderDismissals(plugin: Plugin): Promise<ReminderDismissal[]> {
    return normalizeDismissalStore(await loadJson(plugin, REMINDER_DISMISSALS_STORAGE_KEY)).dismissals
        .filter((entry): entry is ReminderDismissal => entry.kind !== "anniversary");
}

/** 全量读取（含独立纪念日提醒暂缓） */
export async function loadAllReminderDismissals(plugin: Plugin): Promise<AnyReminderDismissal[]> {
    return normalizeDismissalStore(await loadJson(plugin, REMINDER_DISMISSALS_STORAGE_KEY)).dismissals;
}

/** FUNC-01.12 严格展示读：键不存在返回空列表；读取失败/损坏抛错（首页提醒据此显式降级提示） */
export async function loadReminderDismissalsStrict(plugin: Plugin): Promise<AnyReminderDismissal[]> {
    return normalizeDismissalStoreForWrite(await loadJsonStrict(plugin, REMINDER_DISMISSALS_STORAGE_KEY)).dismissals;
}

async function readStoreStrict(plugin: Plugin): Promise<ReminderDismissalStore> {
    const raw = await loadJsonStrict(plugin, REMINDER_DISMISSALS_STORAGE_KEY);
    return normalizeDismissalStoreForWrite(raw);
}

/** 暂缓某人的某类提醒；生日/久未联系按 personDocId+kind 覆盖，纪念日按 personDocId+anniversaryId 独立覆盖。until 为 YYYY-MM-DD 或空串（长期） */
export async function dismissReminder(
    plugin: Plugin,
    personDocId: string,
    kind: ReminderDismissalKind,
    until: string,
    anniversaryId?: string,
    anniversaryTitle?: string,
    anniversaryDate?: string,
): Promise<void> {
    if (!isPersonDocId(personDocId)) throw new Error("人物文档 ID 无效");
    if (kind !== "birthday" && kind !== "stale" && kind !== "anniversary") throw new Error("提醒类型无效");
    if (until !== "" && !isValidDateKey(until)) throw new Error("提醒暂缓日期无效，未写入");
    const normalizedAnniversaryId = kind === "anniversary" ? String(anniversaryId ?? "").trim() : "";
    if (kind === "anniversary" && (!normalizedAnniversaryId || normalizedAnniversaryId.length > 160)) {
        throw new Error("纪念日提醒缺少有效纪念日标识，未写入");
    }
    const entry: AnyReminderDismissal = kind === "anniversary"
        ? {
            personDocId,
            kind: "anniversary",
            until,
            anniversaryId: normalizedAnniversaryId,
            ...(anniversaryTitle?.trim() ? { anniversaryTitle: anniversaryTitle.trim().slice(0, 200) } : {}),
            ...(anniversaryDate && isValidDateKey(anniversaryDate) ? { anniversaryDate } : {}),
        }
        : { personDocId, kind, until };
    const key = reminderDismissalKey(entry);
    return withStoreLock(REMINDER_DISMISSALS_STORAGE_KEY, async () => {
        const store = await readStoreStrict(plugin);
        const rest = store.dismissals.filter((existing) => reminderDismissalKey(existing) !== key);
        rest.push(entry);
        await saveJsonVerified(plugin, REMINDER_DISMISSALS_STORAGE_KEY, {
            schemaVersion: 1,
            dismissals: rest,
        });
    });
}

/** 恢复（删除对应条目）；不存在时静默幂等。纪念日必须传 anniversaryId，绝不误删生日/久未联系 */
export async function resumeReminder(
    plugin: Plugin,
    personDocId: string,
    kind: ReminderDismissalKind,
    anniversaryId?: string,
): Promise<void> {
    if (!isPersonDocId(personDocId)) throw new Error("人物文档 ID 无效");
    if (kind !== "birthday" && kind !== "stale" && kind !== "anniversary") throw new Error("提醒类型无效");
    const normalizedAnniversaryId = kind === "anniversary" ? String(anniversaryId ?? "").trim() : "";
    if (kind === "anniversary" && !normalizedAnniversaryId) throw new Error("纪念日提醒缺少有效纪念日标识");
    const key = reminderDismissalKey({ personDocId, kind, anniversaryId: normalizedAnniversaryId || undefined });
    return withStoreLock(REMINDER_DISMISSALS_STORAGE_KEY, async () => {
        const store = await readStoreStrict(plugin);
        const rest = store.dismissals.filter((entry) => reminderDismissalKey(entry) !== key);
        if (rest.length === store.dismissals.length) return;
        await saveJsonVerified(plugin, REMINDER_DISMISSALS_STORAGE_KEY, { schemaVersion: 1, dismissals: rest });
    });
}

/** C08 迁移包恢复：包内条目覆盖合并（同 personDocId+kind 覆盖、新增补入） */
export async function mergeReminderDismissals(
    plugin: Plugin,
    incoming: readonly AnyReminderDismissal[],
): Promise<number> {
    const safeIncoming = normalizeDismissalStoreForWrite({ schemaVersion: 1, dismissals: incoming }).dismissals;
    return withStoreLock(REMINDER_DISMISSALS_STORAGE_KEY, async () => {
        const store = await readStoreStrict(plugin);
        const byKey = new Map(store.dismissals.map((entry) => [reminderDismissalKey(entry), entry]));
        let merged = 0;
        for (const entry of safeIncoming) {
            byKey.set(reminderDismissalKey(entry), entry);
            merged += 1;
        }
        await saveJsonVerified(plugin, REMINDER_DISMISSALS_STORAGE_KEY, {
            schemaVersion: 1,
            dismissals: [...byKey.values()],
        });
        return merged;
    });
}

export type { AnyReminderDismissal, AnniversaryReminderDismissal, ReminderDismissal, ReminderDismissalKind };
