/**
 * 统一农历/公历生日编解码单一事实口径（BirthDateCodec）
 * 贯通建档、编辑、重复合并、回收站、属性投影与 .ics 未来 N 年公历展开。
 * 纯函数，零外部依赖（严格遵守 domain/ 架构约束）。
 */
import { isValidDateKey } from "./date-key.ts";
import { formatLunar, lunarLeapMonth, lunarToSolar, solarToLunar } from "./lunar.ts";

export const LUNAR_BIRTHDAY_ATTR = "custom-lvct-lunar-birthday";
export const BIRTHDAY_UNKNOWN_YEAR_BASE = 2000;

export interface BirthDateSpec {
    birthday: string;
    isLunar: boolean;
    lunarLeap?: boolean;
}

export interface DecodedLunarAttr {
    birthday: string;
    lunarLeap: boolean;
}

export interface SolarOccurrenceItem {
    year: number;
    ymd: string;
    dateKey: string;
    date: Date;
}

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

function formatYmdDash(d: Date): string {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatYmdCompact(d: Date): string {
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
}

function effectiveYearForCheck(year: number): number {
    return year === 0 ? BIRTHDAY_UNKNOWN_YEAR_BASE : year;
}

/**
 * 统一解析某农历 (year, month, day, lunarLeap) 在指定农历年的公历 Date：
 * - year === 0 未知年份统一按基准年 2000 或指定 targetYear 换算；
 * - 遇到小月 30 日自动回退到 29 日；
 * - 目标年份无对应闰月时回退到平月。
 */
export function resolveLunarToSolarDate(
    lunarYear: number,
    month: number,
    day: number,
    lunarLeap = false,
): Date | undefined {
    const effYear = effectiveYearForCheck(lunarYear);
    if (month < 1 || month > 12 || day < 1 || day > 30) return undefined;
    const effectiveLeap = Boolean(lunarLeap && (lunarYear === 0 || lunarLeapMonth(effYear) === month));
    const direct = lunarToSolar(effYear, month, day, effectiveLeap);
    if (direct) return direct;
    if (day === 30) {
        const adj = lunarToSolar(effYear, month, 29, effectiveLeap);
        if (adj) return adj;
    }
    if (effectiveLeap) {
        const plain = lunarToSolar(effYear, month, day, false);
        if (plain) return plain;
        if (day === 30) {
            return lunarToSolar(effYear, month, 29, false);
        }
    }
    return undefined;
}

export function encodeLunarBirthdayAttr(spec: BirthDateSpec): string {
    const clean = (spec.birthday ?? "").trim();
    if (!spec.isLunar || !/^\d{4}-\d{2}-\d{2}$/.test(clean)) return "";
    return `${clean}${spec.lunarLeap ? "L" : ""}`;
}

export function decodeLunarBirthdayAttr(raw: string | undefined): DecodedLunarAttr | null {
    if (!raw) return null;
    const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})(L)?$/i);
    if (!m) return null;
    const birthday = m[1];
    const lunarLeap = Boolean(m[2]);
    const [year, month, day] = birthday.split("-").map(Number);
    if (month < 1 || month > 12 || day < 1 || day > 30) return null;
    if (year > 0) {
        if (lunarLeap && lunarLeapMonth(year) !== month) return null;
        if (!lunarToSolar(year, month, day, lunarLeap) && !(day === 30 && lunarToSolar(year, month, 29, lunarLeap))) {
            return null;
        }
    }
    return { birthday, lunarLeap };
}

export function validateBirthDateSpec(spec: BirthDateSpec): string | null {
    const birthday = (spec.birthday ?? "").trim();
    if (!birthday) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday)) {
        return "生日日期格式不正确";
    }
    const [year, month, day] = birthday.split("-").map(Number);
    if (spec.isLunar) {
        const leap = Boolean(spec.lunarLeap);
        const checkYear = effectiveYearForCheck(year);
        if (leap && year > 0 && lunarLeapMonth(year) !== month) {
            return "该农历年份没有对应的闰月";
        }
        if (
            day < 1 ||
            day > 30 ||
            month < 1 ||
            month > 12 ||
            (!lunarToSolar(checkYear, month, day, leap) && !(day === 30 && lunarToSolar(checkYear, month, 29, leap)))
        ) {
            return "农历生日不是有效日期";
        }
        return null;
    }
    if (toAvTimestampMs({ birthday, isLunar: false }) === null) {
        return "生日不是有效日期";
    }
    return null;
}

/** "YYYY-MM-DD" → 当地时区当日零点的毫秒时间戳；未知年份（0000）农历按基准年 2000 换算；无效返回 null */
export function toAvTimestampMs(spec: BirthDateSpec): number | null {
    const birthday = (spec.birthday ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday)) return null;
    const [year, month, day] = birthday.split("-").map(Number);
    if (spec.isLunar) {
        if (day < 1 || day > 30) return null;
        const effectiveYear = effectiveYearForCheck(year);
        const solar = lunarToSolar(effectiveYear, month, day, Boolean(spec.lunarLeap))
            ?? (day === 30 ? lunarToSolar(effectiveYear, month, 29, Boolean(spec.lunarLeap)) : null);
        return solar ? solar.getTime() : null;
    }
    if (!isValidDateKey(birthday)) return null;
    return new Date(year, month - 1, day).getTime();
}

/** 遵循 DATA-CONTRACT §1：常规农历日期按 YYYY-MM-DD 毫秒保存；仅当公历日历校验不通过（如 02-30）时换算为公历毫秒 */
export function encodeContactAvBirthdayMs(spec: BirthDateSpec): number | null {
    const birthday = (spec.birthday ?? "").trim();
    if (!birthday) return null;
    const directMs = toAvTimestampMs({ birthday, isLunar: false });
    if (directMs !== null) return directMs;
    if (spec.isLunar) {
        return toAvTimestampMs({ birthday, isLunar: true, lunarLeap: Boolean(spec.lunarLeap) });
    }
    return null;
}

export function fromAvTimestampMs(ms: number | undefined): string {
    if (typeof ms !== "number" || !Number.isFinite(ms)) return "";
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return "";
    return formatYmdDash(date);
}

/** 将当前公历日期切换为农历规格；越界返回 null */
export function convertSolarDateToLunarSpec(solarDateKey: string): BirthDateSpec | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((solarDateKey ?? "").trim());
    if (!match) return null;
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (year === 0) {
        const d = new Date(BIRTHDAY_UNKNOWN_YEAR_BASE, month - 1, day);
        if (d.getFullYear() !== BIRTHDAY_UNKNOWN_YEAR_BASE || d.getMonth() !== month - 1 || d.getDate() !== day) {
            return null;
        }
        const lunar = solarToLunar(d);
        if (!lunar) return null;
        return {
            birthday: `0000-${pad2(lunar.month)}-${pad2(lunar.day)}`,
            isLunar: true,
            lunarLeap: Boolean(lunar.leap),
        };
    }
    if (!isValidDateKey(solarDateKey)) return null;
    const lunar = solarToLunar(new Date(year, month - 1, day));
    if (!lunar) return null;
    return {
        birthday: `${lunar.year}-${pad2(lunar.month)}-${pad2(lunar.day)}`,
        isLunar: true,
        lunarLeap: Boolean(lunar.leap),
    };
}

/** 将农历规格切换为公历 YYYY-MM-DD；支持 0000 未知年份（保留 0000 或按基准年换算） */
export function convertLunarSpecToSolarDateKey(spec: BirthDateSpec, preserveUnknownYear = false): string | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((spec.birthday ?? "").trim());
    if (!match) return null;
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const solar = resolveLunarToSolarDate(year, month, day, Boolean(spec.lunarLeap));
    if (!solar) return null;
    if (year === 0 && preserveUnknownYear) {
        return `0000-${pad2(solar.getMonth() + 1)}-${pad2(solar.getDate())}`;
    }
    return formatYmdDash(solar);
}

/** 展开农历生日/纪念日在未来 N 个公历年的准确公历日期 */
export function expandLunarOccurrences(
    dateStr: string,
    lunarLeap: boolean,
    baseYear: number,
    expandYears: number,
): SolarOccurrenceItem[] {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr ?? "").trim());
    if (!match) return [];
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 30) return [];

    const out: SolarOccurrenceItem[] = [];
    for (let offset = 0; offset < expandYears; offset += 1) {
        const y = baseYear + offset;
        const solar = resolveLunarToSolarDate(y, month, day, lunarLeap);
        if (solar) {
            out.push({
                year: y,
                ymd: formatYmdCompact(solar),
                dateKey: formatYmdDash(solar),
                date: solar,
            });
        }
    }
    return out;
}

export function formatBirthDateDisplay(spec: BirthDateSpec): string {
    const birthday = (spec.birthday ?? "").trim();
    const parts = birthday.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!parts) return birthday;
    const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];

    if (!spec.isLunar) {
        const checkYear = effectiveYearForCheck(year);
        const d = new Date(checkYear, month - 1, day);
        const valid = month >= 1 && month <= 12 && day >= 1 && day <= 31
            && d.getFullYear() === checkYear && d.getMonth() === month - 1 && d.getDate() === day;
        if (!valid) return `${birthday}（公历，日期待核实）`;
        return `${birthday}（公历）`;
    }

    const checkYear = effectiveYearForCheck(year);
    const leap = Boolean(spec.lunarLeap);
    const valid = month >= 1 && month <= 12 && day >= 1 && day <= 30 && (
        year === 0
            ? Boolean(lunarToSolar(checkYear, month, day, leap) || (day === 30 && lunarToSolar(checkYear, month, 29, leap)))
            : Boolean(lunarToSolar(year, month, day, leap) || (day === 30 && lunarToSolar(year, month, 29, leap)))
    );
    if (!valid) {
        return `${birthday}（农历，日期待核实）`;
    }
    const label = formatLunar({ year: checkYear, month, day, leap });
    return year > 0 ? `${label}（农历，出生年 ${year}）` : `${label}（农历）`;
}

export const BirthDateCodec = {
    LUNAR_BIRTHDAY_ATTR,
    UNKNOWN_YEAR_BASE: BIRTHDAY_UNKNOWN_YEAR_BASE,
    encodeAttr: encodeLunarBirthdayAttr,
    decodeAttr: decodeLunarBirthdayAttr,
    validate: validateBirthDateSpec,
    toAvTimestampMs,
    encodeContactAvBirthdayMs,
    fromAvTimestampMs,
    convertSolarToLunar: convertSolarDateToLunarSpec,
    convertLunarToSolar: convertLunarSpecToSolarDateKey,
    resolveLunarToSolarDate,
    expandSolarOccurrences: expandLunarOccurrences,
    formatDisplay: formatBirthDateDisplay,
} as const;
