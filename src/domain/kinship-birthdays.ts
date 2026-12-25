/**
 * 亲属生日只读投影（Wave D1）：
 * 将 FamilyKinshipTree 的 birthYearOrDate（仅完整 MM-DD 生日，纯年份只作年龄展示）
 * 投影为即将到来的纪念日提醒，复用既有 reminder-dismissals；不写 anniversaries 表、
 * 不改思源原文 Markdown。纯函数：无 DOM、无 IO。
 */
import type { KinshipMemberItem, KinshipRole, PersonKinshipStore } from "./kinship.ts";
import type { AnniversaryItem, AnniversaryProjection } from "./anniversaries.ts";
import { upcomingAnniversaries } from "./anniversaries.ts";

export const KINSHIP_BIRTHDAY_ID_PREFIX = "kinship:";

const KINSHIP_ROLE_FALLBACK: Record<KinshipRole, string> = {
    parent: "父母",
    spouse: "伴侣",
    sibling: "手足",
    child: "子女",
    relative: "亲属",
};

export interface ParsedKinshipBirthday {
    year?: number;
    month: number;
    day: number;
    dateKey: string;
}

export function isKinshipBirthdayId(id: unknown): id is string {
    return typeof id === "string" && id.startsWith(KINSHIP_BIRTHDAY_ID_PREFIX);
}

function validMonthDay(month: number, day: number): boolean {
    if (!Number.isInteger(month) || month < 1 || month > 12) return false;
    if (!Number.isInteger(day) || day < 1 || day > 31) return false;
    const maxDays = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    return day <= maxDays;
}

/** 解析 birthYearOrDate：只接受完整公历月日（MM-DD / YYYY-MM-DD 等），纯年份返回 null。 */
export function parseKinshipBirthday(raw: unknown): ParsedKinshipBirthday | null {
    if (typeof raw !== "string") return null;
    const value = raw.trim();
    if (!value) return null;
    let year: number | undefined;
    let month = 0;
    let day = 0;
    let match = value.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/);
    if (match) {
        year = Number(match[1]);
        month = Number(match[2]);
        day = Number(match[3]);
        if (!Number.isInteger(year) || year < 1850 || year > 2100) return null;
    } else {
        match = value.match(/^(\d{1,2})[-/.月](\d{1,2})日?$/);
        if (!match) return null;
        month = Number(match[1]);
        day = Number(match[2]);
    }
    if (!validMonthDay(month, day)) return null;
    if (year !== undefined) {
        const probe = new Date(year, month - 1, day);
        if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) return null;
    }
    const mm = String(month).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    return {
        ...(year !== undefined ? { year } : {}),
        month,
        day,
        dateKey: `${year !== undefined ? String(year).padStart(4, "0") : "0000"}-${mm}-${dd}`,
    };
}

/** 生成「亲属 · 某某之女」形式的中文称谓后缀。 */
export function kinshipBirthdayRelationText(member: Pick<KinshipMemberItem, "role" | "relationLabel">): string {
    const label = typeof member.relationLabel === "string" ? member.relationLabel.trim() : "";
    if (label) {
        if (/女(?:儿)?$/.test(label)) return "女";
        if (/子$/.test(label)) return "子";
        if (/父(?:亲)?$/.test(label)) return "父";
        if (/母(?:亲)?$/.test(label)) return "母";
        if (/妻(?:子)?$/.test(label)) return "妻";
        if (/夫$/.test(label)) return "夫";
        return label;
    }
    return KINSHIP_ROLE_FALLBACK[member.role] ?? "亲属";
}

export function kinshipBirthdayTitle(ownerName: string, member: Pick<KinshipMemberItem, "role" | "relationLabel">): string {
    const owner = ownerName.trim() || "联系人";
    return `亲属 · ${owner}之${kinshipBirthdayRelationText(member)}`;
}

/** 单条亲属亲属生日 → 只读 AnniversaryItem（合成 id，不落盘）。 */
export function kinshipBirthdayToAnniversaryItem(
    ownerDocId: string,
    ownerName: string,
    member: KinshipMemberItem,
): AnniversaryItem | null {
    if (!ownerDocId || !member?.id) return null;
    const parsed = parseKinshipBirthday(member.birthYearOrDate);
    if (!parsed) return null;
    return {
        id: `${KINSHIP_BIRTHDAY_ID_PREFIX}${ownerDocId}:${member.id}`,
        personDocId: ownerDocId,
        title: kinshipBirthdayTitle(ownerName, member),
        category: "other",
        date: parsed.dateKey,
        isLunar: false,
        remindOffsets: [30, 14, 7, 1],
        note: `亲属生日只读投影 · ${member.name}`,
        createdAt: member.createdAt || 0,
        updatedAt: member.createdAt || 0,
    };
}

/**
 * 将全库亲属树中的亲属生日只读投影为窗口内即将到来的纪念日提醒。
 * 仅投影能解析出完整 MM-DD 的条目；纯年份/无法解析的 birthYearOrDate 保持仅作年龄展示。
 */
export function projectKinshipBirthdayProjections(
    kinships: PersonKinshipStore["kinships"] | Readonly<Record<string, readonly KinshipMemberItem[]>>,
    people: readonly { docId: string; name: string }[],
    windowDays: number = 30,
    now: Date = new Date(),
): AnniversaryProjection[] {
    const ownerNames = new Map(people.map((person) => [person.docId, person.name]));
    const items: AnniversaryItem[] = [];
    for (const [ownerDocId, list] of Object.entries(kinships ?? {})) {
        const ownerName = ownerNames.get(ownerDocId);
        if (!ownerName || !Array.isArray(list)) continue;
        for (const member of list) {
            const item = kinshipBirthdayToAnniversaryItem(ownerDocId, ownerName, member);
            if (item) items.push(item);
        }
    }
    if (items.length === 0) return [];
    return upcomingAnniversaries(items, windowDays, now);
}
