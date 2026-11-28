/**
 * 生日/纪念日投影：从联系人的生日字段算"下一次 occurrence"。
 * 纯函数，本地时区日期；农历生日按"存储日期的月日为农历月日"计算
 * （WOLB/时光序同语义），年龄按农历年份粗算。
 */
import { lunarLeapMonth, lunarToSolar, solarToLunar, formatLunar } from "./lunar.ts";
import type { ContactSummary } from "./person";

export interface BirthdayProjection {
    /** 下一次生日的本地日期（零点） */
    date: Date;
    /** 距今天数（今天=0） */
    daysUntil: number;
    /** 届时满的周岁（未知出生年份为 undefined） */
    age?: number;
    /** 展示用日期文本（农历生日显示农历月日） */
    label: string;
}

/**
 * 将资料中存储的生日转换为用户可读的日期。
 *
 * 农历生日仍以 YYYY-MM-DD 保存（年份是出生年份，月日是农历月日），
 * 直接把该值显示成公历格式很容易让人误以为两种日期相同。列表、详情
 * 和导入预览统一使用此函数，明确显示农历月日和出生年份。
 */
export function formatBirthdayDisplay(birthday: string, isLunar: boolean, lunarLeap = false): string {
    const parts = birthday.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!parts) return birthday;
    const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];

    if (!isLunar) {
        const parsed = parseLocalDate(birthday);
        if (!parsed) return `${birthday}（公历，日期待核实）`;
        return `${birthday}（公历）`;
    }
    const checkYear = year === 0 ? 2000 : year;
    const valid = month >= 1 && month <= 12 && day >= 1 && day <= 30 && (
        year === 0
            ? (lunarToSolar(checkYear, month, day) || (day === 30 && lunarToSolar(checkYear, month, 29)))
            : (lunarToSolar(year, month, day, lunarLeap) || (day === 30 && lunarToSolar(year, month, 29, lunarLeap)))
    );
    if (!valid) {
        return `${birthday}（农历，日期待核实）`;
    }
    const label = formatLunar({
        year: checkYear,
        month,
        day,
        leap: lunarLeap,
    });
    return year > 0 ? `${label}（农历，出生年 ${year}）` : `${label}（农历）`;
}

/** YYYY-MM-DD → 本地零点 Date；年份为 0000 时以 2000 润年校验月日；非法返回 undefined */
function parseLocalDate(value: string): Date | undefined {
    const parts = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!parts) return undefined;
    const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
    if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
    const checkYear = year === 0 ? 2000 : year;
    const date = new Date(checkYear, month - 1, day);
    if (date.getFullYear() !== checkYear || date.getMonth() !== month - 1 || date.getDate() !== day) return undefined;
    return date;
}

function startOfToday(now: Date): Date {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function daysBetween(from: Date, to: Date): number {
    return Math.round((to.getTime() - from.getTime()) / 86400000);
}

/** 计算某农历月日在"目标农历年"的公历日期；若遇到小建29天月份且指定为30日，自适应回退到当月第29天；若当年无该闰月，回退到平月。 */
function lunarOccurrenceIn(lunarYear: number, month: number, day: number, leap = false): Date | undefined {
    const effectiveLeap = leap && lunarLeapMonth(lunarYear) === month;
    const direct = lunarToSolar(lunarYear, month, day, effectiveLeap);
    if (direct) return direct;
    if (day === 30) {
        const adjusted = lunarToSolar(lunarYear, month, 29, effectiveLeap);
        if (adjusted) return adjusted;
    }
    if (effectiveLeap) {
        const fallback = lunarToSolar(lunarYear, month, day, false);
        if (fallback) return fallback;
        if (day === 30) {
            return lunarToSolar(lunarYear, month, 29, false);
        }
    }
    return undefined;
}

/**
 * 下一次生日。birthday 为 "YYYY-MM-DD"；isLunar=true 时该日期按农历解读。
 * 支持 0000-MM-DD 未知年份生日；公历 2月29日生日在平年顺延到 3月1日（保守可预期）。
 */
export function nextBirthday(birthday: string, isLunar: boolean, now: Date = new Date(), lunarLeap = false): BirthdayProjection | undefined {
    const parts = birthday.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!parts) return undefined;
    const [rawYear, rawMonth, rawDay] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
    const today = startOfToday(now);

    if (!isLunar) {
        const isFeb29 = rawMonth === 2 && rawDay === 29;
        let parsed = parseLocalDate(birthday);
        if (!parsed) {
            if (isFeb29 && rawMonth >= 1 && rawMonth <= 12 && rawDay >= 1 && rawDay <= 31) {
                parsed = new Date(rawYear || 2000, 1, 29);
            } else {
                return undefined;
            }
        }
        const bMonth = rawMonth - 1;
        const bDay = rawDay;
        let target = new Date(today.getFullYear(), bMonth, bDay);
        // 2/29 → 平年自动变成 3/1（Date 规范化），保持顺延语义即可
        if (daysBetween(today, target) < 0) {
            target = new Date(today.getFullYear() + 1, bMonth, bDay);
        }
        return {
            date: target,
            daysUntil: daysBetween(today, target),
            age: rawYear > 0 ? target.getFullYear() - rawYear : undefined,
            label: isFeb29 ? "2月29日" : `${rawMonth}月${rawDay}日`,
        };
    }

    // 农历：存储值的年份只作为出生年份，月日直接是农历月日。
    // 不能先把整个值当公历再调用 solarToLunar：例如输入 1990-01-01
    // 表示农历正月初一，而不是公历 1990-01-01 对应的腊月初五。
    const birthLunar = {
        year: rawYear,
        month: rawMonth,
        day: rawDay,
        leap: lunarLeap,
    } as const;
    // 出生年份为 0000（未知年份）时以 2000 校验月日合法性；无效的农历日期不进入提醒或排序。
    const checkYear = rawYear > 0 ? rawYear : 2000;
    if (rawYear > 0) {
        if (!lunarToSolar(checkYear, birthLunar.month, birthLunar.day, lunarLeap) &&
            !(birthLunar.day === 30 && lunarToSolar(checkYear, birthLunar.month, 29, lunarLeap))) {
            return undefined;
        }
    } else if (!lunarToSolar(checkYear, birthLunar.month, birthLunar.day) &&
        !lunarToSolar(checkYear, birthLunar.month, Math.min(birthLunar.day, 29))) {
        return undefined;
    }
    const todayLunar = solarToLunar(today);
    if (!todayLunar) return undefined;

    let targetYear = todayLunar.year;
    let target = lunarOccurrenceIn(targetYear, birthLunar.month, birthLunar.day, lunarLeap);
    if (!target || daysBetween(today, target) < 0) {
        targetYear += 1;
        target = lunarOccurrenceIn(targetYear, birthLunar.month, birthLunar.day, lunarLeap);
    }
    if (!target) return undefined;
    return {
        date: target,
        daysUntil: daysBetween(today, target),
        age: rawYear > 0 ? targetYear - birthLunar.year : undefined,
        label: formatLunar(birthLunar),
    };
}

/** 提醒分桶：今天 / 7 天内 / 30 天内 / 更远 */
export type BirthdayBucket = "today" | "week" | "month" | "later";

export function bucketOf(daysUntil: number): BirthdayBucket {
    if (daysUntil <= 0) return "today";
    if (daysUntil <= 7) return "week";
    if (daysUntil <= 30) return "month";
    return "later";
}

export interface UpcomingBirthday {
    person: ContactSummary;
    projection: BirthdayProjection;
    bucket: BirthdayBucket;
}

/** 全员生日投影，按天数升序，过滤无生日者 */
export function upcomingBirthdays(people: readonly ContactSummary[], now: Date = new Date()): UpcomingBirthday[] {
    const result: UpcomingBirthday[] = [];
    for (const person of people) {
        if (!person.birthday) continue;
        const projection = nextBirthday(person.birthday, person.isLunar, now, Boolean(person.lunarLeap));
        if (!projection) continue;
        result.push({ person, projection, bucket: bucketOf(projection.daysUntil) });
    }
    result.sort((a, b) => a.projection.daysUntil - b.projection.daysUntil);
    return result;
}
