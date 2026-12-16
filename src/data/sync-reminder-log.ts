/**
 * 「同步与提醒」设备本地状态存取：只写 localStorage（不进插件同步目录），
 * 内容仅为结果计数/时间/导出文件名；任何写失败都静默降级，不阻断同步本身。
 */
import {
    EMPTY_SYNC_REMINDER_LOG,
    normalizeSyncReminderLog,
    type CheckinSyncLog,
    type HomeSyncLog,
    type IcsExportLog,
    type SyncReminderLog,
} from "../domain/sync-reminders.ts";

export const SYNC_REMINDER_LOG_STORAGE_KEY = "lvct:sync-reminder-log:v1";
export const SYNC_OPTIN_NOTICE_DISMISSED_KEY = "lvct:sync-optin-notice-dismissed:v1";
const SYNC_OPTIN_SEED_KEY = "lvct:sync-optin-seed:v1";

type StorageLike = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
};

function safeStorage(): StorageLike | null {
    try {
        const host = (globalThis as { localStorage?: StorageLike }).localStorage;
        if (host && typeof host.getItem === "function" && typeof host.setItem === "function") return host;
    } catch {
        // 无权限/SSR 环境：设备本地状态降级为空
    }
    return null;
}

export function loadSyncReminderLog(): SyncReminderLog {
    const storage = safeStorage();
    if (!storage) return { ...EMPTY_SYNC_REMINDER_LOG };
    try {
        const raw = storage.getItem(SYNC_REMINDER_LOG_STORAGE_KEY);
        return raw ? normalizeSyncReminderLog(JSON.parse(raw)) : { ...EMPTY_SYNC_REMINDER_LOG };
    } catch {
        return { ...EMPTY_SYNC_REMINDER_LOG };
    }
}

function saveSyncReminderLog(patch: Partial<SyncReminderLog>): SyncReminderLog {
    const next = normalizeSyncReminderLog({ ...loadSyncReminderLog(), ...patch });
    try {
        safeStorage()?.setItem(SYNC_REMINDER_LOG_STORAGE_KEY, JSON.stringify(next));
    } catch {
        // 存储不可用不影响同步结果回执
    }
    return next;
}

export function recordCheckinSyncResult(result: {
    ok: boolean;
    birthdaysSynced: number;
    anniversariesPushed: number;
    failed?: number;
    skipped?: string;
}): CheckinSyncLog {
    const entry: CheckinSyncLog = {
        at: new Date().toISOString(),
        ok: result.ok === true,
        birthdays: Math.max(0, Math.floor(Number(result.birthdaysSynced) || 0)),
        anniversaries: Math.max(0, Math.floor(Number(result.anniversariesPushed) || 0)),
        failed: Math.max(0, Math.floor(Number(result.failed) || 0)),
        skipped: typeof result.skipped === "string" ? result.skipped : "",
    };
    saveSyncReminderLog({ checkin: entry });
    return entry;
}

export function recordHomeSyncResult(result: {
    synced: number;
    failed: number;
    skipped?: string;
}): HomeSyncLog {
    const entry: HomeSyncLog = {
        at: new Date().toISOString(),
        ok: typeof result.skipped !== "string" || result.skipped.length === 0 ? result.failed === 0 : false,
        synced: Math.max(0, Math.floor(Number(result.synced) || 0)),
        failed: Math.max(0, Math.floor(Number(result.failed) || 0)),
        skipped: typeof result.skipped === "string" ? result.skipped : "",
    };
    saveSyncReminderLog({ home: entry });
    return entry;
}

export function recordIcsExport(filename: string): IcsExportLog {
    const entry: IcsExportLog = {
        at: new Date().toISOString(),
        filename: String(filename || "").slice(0, 160),
    };
    saveSyncReminderLog({ ics: entry });
    return entry;
}

/** 仅用于区分「首装新用户」与「升级老用户」：一旦判定即固定，不随设置初始化改变。 */
export function readSyncOptInSeed(): "new" | "legacy" | null {
    try {
        const value = safeStorage()?.getItem(SYNC_OPTIN_SEED_KEY);
        return value === "legacy" || value === "new" ? value : null;
    } catch {
        return null;
    }
}

export function rememberSyncOptInSeed(value: "new" | "legacy"): void {
    try {
        safeStorage()?.setItem(SYNC_OPTIN_SEED_KEY, value);
    } catch {
        // ignore
    }
}

export function isSyncOptInNoticeDismissed(): boolean {
    try {
        return safeStorage()?.getItem(SYNC_OPTIN_NOTICE_DISMISSED_KEY) === "1";
    } catch {
        return false;
    }
}

export function dismissSyncOptInNotice(): void {
    try {
        safeStorage()?.setItem(SYNC_OPTIN_NOTICE_DISMISSED_KEY, "1");
    } catch {
        // ignore
    }
}
