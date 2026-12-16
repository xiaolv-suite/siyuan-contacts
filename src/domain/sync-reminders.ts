/**
 * 「同步与提醒」一屏卡的设备本地同步状态模型（纯函数）。
 * 只保存最近一次同步/导出的结果统计与时间，不保存姓名、生日、电话等任何联系人明文；
 * 也不进入 view-preferences.json / 云同步目录 / 迁移包（与高德 Key 相同的设备本地口径）。
 */

export interface CheckinSyncLog {
    at: string;
    ok: boolean;
    birthdays: number;
    anniversaries: number;
    failed: number;
    skipped: string;
}

export interface HomeSyncLog {
    at: string;
    ok: boolean;
    synced: number;
    failed: number;
    skipped: string;
}

export interface IcsExportLog {
    at: string;
    filename: string;
}

export interface SyncReminderLog {
    checkin: CheckinSyncLog | null;
    home: HomeSyncLog | null;
    ics: IcsExportLog | null;
}

export const EMPTY_SYNC_REMINDER_LOG: SyncReminderLog = {
    checkin: null,
    home: null,
    ics: null,
};

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function safeText(value: unknown, maxLength = 200): string {
    return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function safeCount(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function normalizeIsoTime(value: unknown): string {
    const text = safeText(value, 40);
    if (!text) return "";
    const time = Date.parse(text);
    return Number.isFinite(time) ? new Date(time).toISOString() : "";
}

export function normalizeSyncReminderLog(raw: unknown): SyncReminderLog {
    const record = asRecord(raw);
    if (!record) return { ...EMPTY_SYNC_REMINDER_LOG };
    const checkinRaw = asRecord(record.checkin);
    const checkinAt = checkinRaw ? normalizeIsoTime(checkinRaw.at) : "";
    const checkin: CheckinSyncLog | null = checkinRaw && checkinAt ? {
        at: checkinAt,
        ok: checkinRaw.ok === true,
        birthdays: safeCount(checkinRaw.birthdays),
        anniversaries: safeCount(checkinRaw.anniversaries),
        failed: safeCount(checkinRaw.failed),
        skipped: safeText(checkinRaw.skipped, 40),
    } : null;
    const homeRaw = asRecord(record.home);
    const homeAt = homeRaw ? normalizeIsoTime(homeRaw.at) : "";
    const home: HomeSyncLog | null = homeRaw && homeAt ? {
        at: homeAt,
        ok: homeRaw.ok === true,
        synced: safeCount(homeRaw.synced),
        failed: safeCount(homeRaw.failed),
        skipped: safeText(homeRaw.skipped, 40),
    } : null;
    const icsRaw = asRecord(record.ics);
    const icsAt = icsRaw ? normalizeIsoTime(icsRaw.at) : "";
    const ics: IcsExportLog | null = icsRaw && icsAt ? {
        at: icsAt,
        filename: safeText(icsRaw.filename, 160),
    } : null;
    return { checkin, home, ics };
}

/** 设备本地时间展示：YYYY-MM-DD HH:mm（非法输入返回空串，调用方显示「尚未同步」）。 */
export function formatSyncReminderTime(iso: string): string {
    const time = Date.parse(iso);
    if (!Number.isFinite(time)) return "";
    const date = new Date(time);
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
