/**
 * RFC 5545 iCalendar (.ics) 日历格式序列化纯函数。
 * 纯函数：零外部依赖，严格遵守 domain/ 架构约束。
 * 支持联系人生日、结婚纪念、合作里程碑等重要日期的标准日历导出，
 * 兼容 Apple Calendar、Google Calendar、Outlook 及系统原生全端日历。
 */

import type { ContactSummary } from "./person.ts";
import { ANNIVERSARY_CATEGORY_LABELS, type AnniversaryItem } from "./anniversaries.ts";
import { sanitizeFileName } from "./format.ts";
import { toLocalDateKey } from "./date-key.ts";
import { BirthDateCodec } from "./birth-date-codec.ts";

export interface IcsEventItem {
    uid: string;
    summary: string;
    description?: string;
    startDateStr: string; // YYYYMMDD
    isAllDay: boolean;
    isYearly: boolean;
    categories?: string[];
    /** 单个提前提醒天数（0 = 当天 09:00，N >= 1 = 提前 N 天，负数禁用） */
    alarmDaysBefore?: number;
    /** 多档提前提醒天数（优先于 alarmDaysBefore；例如 [7, 1]） */
    alarmOffsets?: readonly number[];
}

export interface IcsExportOptions {
    includeBirthday?: boolean;
    includeAnniversaries?: boolean;
    /** 提前提醒天数：默认 1 天；0 表示当天 09:00 提醒；传负数（如 -1）禁用 VALARM */
    alarmDaysBefore?: number;
    /** 可选多档提醒天数（如 [7, 1]）；显式传入时覆盖默认单档 */
    alarmOffsets?: readonly number[];
    /** 农历事件展开起始公历年（默认当年） */
    baseYear?: number;
    /** 农历事件向后展开年数（默认 8 年，范围 1–20） */
    expandYears?: number;
}

/** 规范转义 RFC 5545 文本字符：反斜杠、分号、逗号和换行 */
export function escapeIcsText(text: string): string {
    if (!text) return "";
    return text
        .replace(/\\/g, "\\\\")
        .replace(/;/g, "\\;")
        .replace(/,/g, "\\,")
        .replace(/\r\n|\r|\n/g, "\\n");
}

/** RFC 5545 规定单行不可超过 75 字节（UTF-8 octets），超长需 CRLF + 空格折行 */
export function foldIcsLine(line: string): string {
    const codePoints: Array<{char: string; bytes: number}> = [];
    let totalBytes = 0;
    for (const char of line) {
        const codePoint = char.codePointAt(0)!;
        const bytes = codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
        totalBytes += bytes;
        codePoints.push({char, bytes});
    }
    if (totalBytes <= 75) return line;
    const parts: string[] = [];
    let current = "";
    let currentBytes = 0;
    let limit = 75;
    for (const {char, bytes} of codePoints) {
        if (currentBytes + bytes > limit) {
            parts.push(current);
            current = "";
            currentBytes = 0;
            // 续行以单个空格开头，前导空格也计入 75 字节上限。
            limit = 74;
        }
        current += char;
        currentBytes += bytes;
    }
    if (current) parts.push(current);
    return parts.join("\r\n ");
}

function normalizeDateToYmd(dateStr: string): string | null {
    if (!dateStr || typeof dateStr !== "string") return null;
    const trimmed = dateStr.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) return null;
    let year = match[1];
    const month = match[2];
    const day = match[3];
    if (year === "0000") {
        year = "2000"; // 未知年份以 2000 年做循环锚点
    }
    return `${year}${month}${day}`;
}

function formatUtcTimestamp(date: Date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

/**
 * 计算全天事件排除性结束日期（RFC 5545 §3.6.1 / §3.8.2.2 规定全天事件 DTEND 为开始日期的次日）。
 */
export function nextDayYmd(ymd: string): string {
    if (!ymd || ymd.length !== 8) return ymd;
    const year = Number(ymd.slice(0, 4));
    const month = Number(ymd.slice(4, 6)) - 1;
    const day = Number(ymd.slice(6, 8));
    const d = new Date(Date.UTC(year, month, day + 1));
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

/** 归一化事件的 VALARM 提前天数列表（降序去重，范围 0..365）；负数显式关闭 */
export function normalizeIcsAlarmDays(
    item: Pick<IcsEventItem, "alarmDaysBefore" | "alarmOffsets">,
): number[] {
    if (Array.isArray(item.alarmOffsets)) {
        const clean = item.alarmOffsets
            .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
            .map((value) => Math.floor(value))
            .filter((value) => value >= 0 && value <= 365);
        return [...new Set(clean)].sort((a, b) => b - a);
    }
    if (typeof item.alarmDaysBefore === "number" && Number.isFinite(item.alarmDaysBefore)) {
        const days = Math.floor(item.alarmDaysBefore);
        if (days < 0) return [];
        return [Math.min(365, days)];
    }
    return [];
}

/** 生成符合 RFC 5545 §3.6.6 的 VALARM 原始行（未折行，由 serializeIcsCalendar 统一 foldIcsLine） */
export function buildIcsValarmLines(summary: string, daysBefore: number): string[] {
    const clamped = Math.max(0, Math.min(365, Math.floor(daysBefore)));
    const trigger = clamped === 0 ? "TRIGGER;RELATED=START:PT9H" : `TRIGGER:-P${clamped}D`;
    return [
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${escapeIcsText(summary || "提醒")}`,
        trigger,
        "END:VALARM",
    ];
}

export function serializeIcsCalendar(
    events: readonly IcsEventItem[],
    calName = "小驴人脉 · 重要日期与纪念日",
): string {
    const nowUtc = formatUtcTimestamp();
    const rawLines: string[] = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Lv Contacts//SiYuan Plugin//CN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        `X-WR-CALNAME:${escapeIcsText(calName)}`,
        "X-WR-TIMEZONE:Asia/Shanghai",
    ];

    for (const ev of events) {
        rawLines.push("BEGIN:VEVENT");
        rawLines.push(`UID:${ev.uid}`);
        rawLines.push(`DTSTAMP:${nowUtc}`);
        rawLines.push(`DTSTART;VALUE=DATE:${ev.startDateStr}`);
        if (ev.isAllDay) {
            rawLines.push(`DTEND;VALUE=DATE:${nextDayYmd(ev.startDateStr)}`);
        }
        if (ev.isYearly) {
            rawLines.push("RRULE:FREQ=YEARLY");
        }
        rawLines.push(`SUMMARY:${escapeIcsText(ev.summary)}`);
        if (ev.description) {
            rawLines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
        }
        if (ev.categories && ev.categories.length > 0) {
            rawLines.push(`CATEGORIES:${ev.categories.map((category) => escapeIcsText(category)).join(",")}`);
        }
        rawLines.push("TRANSP:TRANSPARENT");
        for (const days of normalizeIcsAlarmDays(ev)) {
            rawLines.push(...buildIcsValarmLines(ev.summary, days));
        }
        rawLines.push("END:VEVENT");
    }

    rawLines.push("END:VCALENDAR");

    return rawLines.map(foldIcsLine).join("\r\n") + "\r\n";
}

function expandLunarOccurrencesToSolarYmd(
    dateStr: string,
    lunarLeap: boolean,
    baseYear: number,
    expandYears: number,
): Array<{ year: number; ymd: string }> {
    return BirthDateCodec.expandSolarOccurrences(dateStr, lunarLeap, baseYear, expandYears)
        .map((item) => ({ year: item.year, ymd: item.ymd }));
}

function resolveOptionAlarmOffsets(options: IcsExportOptions): number[] | null {
    if (Array.isArray(options.alarmOffsets)) {
        return normalizeIcsAlarmDays({ alarmOffsets: options.alarmOffsets });
    }
    if (typeof options.alarmDaysBefore === "number" && Number.isFinite(options.alarmDaysBefore)) {
        return normalizeIcsAlarmDays({ alarmDaysBefore: options.alarmDaysBefore });
    }
    return null;
}

function resolveAnniversaryAlarmOffsets(anniv: AnniversaryItem, explicitOffsets: number[] | null): number[] {
    if (explicitOffsets !== null) return explicitOffsets;
    if (Array.isArray(anniv.remindOffsets) && anniv.remindOffsets.length > 0) {
        return normalizeIcsAlarmDays({ alarmOffsets: anniv.remindOffsets });
    }
    if (typeof anniv.remindDaysBefore === "number" && Number.isFinite(anniv.remindDaysBefore)) {
        return normalizeIcsAlarmDays({ alarmDaysBefore: anniv.remindDaysBefore });
    }
    return [1];
}

export function buildContactEventsForIcs(
    person: ContactSummary,
    anniversaries: readonly AnniversaryItem[] = [],
    options: IcsExportOptions = {},
): IcsEventItem[] {
    const events: IcsEventItem[] = [];
    const includeBirthday = options.includeBirthday !== false;
    const includeAnnivs = options.includeAnniversaries !== false;
    const personName = person.name.trim() || "联系人";
    const baseYear = Number.isFinite(options.baseYear) ? Math.floor(options.baseYear!) : new Date().getFullYear();
    const expandYears = Number.isFinite(options.expandYears)
        ? Math.max(1, Math.min(20, Math.floor(options.expandYears!)))
        : 8;
    const explicitAlarmOffsets = resolveOptionAlarmOffsets(options);
    const birthdayAlarmOffsets = explicitAlarmOffsets !== null ? explicitAlarmOffsets : [1];

    // 1. 生日
    if (includeBirthday && person.birthday) {
        if (person.isLunar) {
            const leapTag = person.lunarLeap ? " · 闰月" : "";
            const occurrences = expandLunarOccurrencesToSolarYmd(person.birthday, Boolean(person.lunarLeap), baseYear, expandYears);
            for (const occ of occurrences) {
                events.push({
                    uid: `bday-${person.docId || person.itemId}-${occ.year}@lv-contacts`,
                    summary: `🎂 ${personName} 的生日 (农历${leapTag})`,
                    description: `小驴人脉记录 · ${personName} 的生日 (农历${leapTag}，原始登记：${person.birthday})`,
                    startDateStr: occ.ymd,
                    isAllDay: true,
                    isYearly: false,
                    categories: ["生日", "人脉"],
                    ...(birthdayAlarmOffsets.length > 0 ? { alarmOffsets: birthdayAlarmOffsets } : {}),
                });
            }
        } else {
            const ymd = normalizeDateToYmd(person.birthday);
            if (ymd) {
                events.push({
                    uid: `bday-${person.docId || person.itemId}@lv-contacts`,
                    summary: `🎂 ${personName} 的生日`,
                    description: `小驴人脉记录 · ${personName} 的生日（原始登记：${person.birthday}）`,
                    startDateStr: ymd,
                    isAllDay: true,
                    isYearly: true,
                    categories: ["生日", "人脉"],
                    ...(birthdayAlarmOffsets.length > 0 ? { alarmOffsets: birthdayAlarmOffsets } : {}),
                });
            }
        }
    }

    // 2. 纪念日
    if (includeAnnivs && anniversaries.length > 0) {
        for (const anniv of anniversaries) {
            if (anniv.remindDisabled) continue;
            const catMeta = ANNIVERSARY_CATEGORY_LABELS[anniv.category] ?? { label: "纪念日", icon: "🌟" };
            const desc = anniv.note ? `${anniv.note}\n` : "";
            const annivAlarms = resolveAnniversaryAlarmOffsets(anniv, explicitAlarmOffsets);

            if (anniv.isLunar) {
                const leapTag = anniv.lunarLeap ? " · 闰月" : "";
                const occurrences = expandLunarOccurrencesToSolarYmd(anniv.date, Boolean(anniv.lunarLeap), baseYear, expandYears);
                for (const occ of occurrences) {
                    events.push({
                        uid: `anniv-${anniv.id}-${occ.year}@lv-contacts`,
                        summary: `${catMeta.icon} ${personName} · ${anniv.title} (农历${leapTag})`,
                        description: `${desc}小驴人脉记录 · 类别：${catMeta.label} (农历${leapTag}，原始登记：${anniv.date})`,
                        startDateStr: occ.ymd,
                        isAllDay: true,
                        isYearly: false,
                        categories: ["纪念日", catMeta.label, "人脉"],
                        ...(annivAlarms.length > 0 ? { alarmOffsets: annivAlarms } : {}),
                    });
                }
            } else {
                const ymd = normalizeDateToYmd(anniv.date);
                if (!ymd) continue;
                events.push({
                    uid: `anniv-${anniv.id}@lv-contacts`,
                    summary: `${catMeta.icon} ${personName} · ${anniv.title}`,
                    description: `${desc}小驴人脉记录 · 类别：${catMeta.label}（原始登记：${anniv.date}）`,
                    startDateStr: ymd,
                    isAllDay: true,
                    isYearly: true,
                    categories: ["纪念日", catMeta.label, "人脉"],
                    ...(annivAlarms.length > 0 ? { alarmOffsets: annivAlarms } : {}),
                });
            }
        }
    }

    return events;
}

export function serializePersonAnniversariesToIcs(
    person: ContactSummary,
    anniversaries: readonly AnniversaryItem[] = [],
    options: IcsExportOptions = {},
): string {
    const events = buildContactEventsForIcs(person, anniversaries, options);
    const personName = person.name.trim() || "联系人";
    return serializeIcsCalendar(events, `${personName} 的重要日期与纪念日`);
}

export function serializeBatchAnniversariesToIcs(
    peopleWithAnnivs: Array<{ person: ContactSummary; anniversaries: readonly AnniversaryItem[] }>,
    options: IcsExportOptions = {},
): string {
    const allEvents: IcsEventItem[] = [];
    for (const item of peopleWithAnnivs) {
        const evs = buildContactEventsForIcs(item.person, item.anniversaries, options);
        allEvents.push(...evs);
    }
    return serializeIcsCalendar(allEvents, "小驴人脉 · 全量重要日期与纪念日");
}

export function buildIcsFilename(personName: string, dateStr?: string): string {
    const safeName = sanitizeFileName(personName, "联系人", 40);
    const safeDate = (dateStr || toLocalDateKey(new Date())).trim();
    return `小驴人脉_纪念日_${safeName}_${safeDate}.ics`;
}

export function buildBatchIcsFilename(label = "全量纪念日", dateStr?: string): string {
    const safeLabel = sanitizeFileName(label, "纪念日", 40);
    const safeDate = (dateStr || toLocalDateKey(new Date())).trim();
    return `小驴人脉_${safeLabel}_${safeDate}.ics`;
}
