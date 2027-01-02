/**
 * T-P2-07：换公司履历时间轴（纯函数）。
 * 将正式组织成员关系与轻量单位合并为工作履历条目，按当前在前、其余按结束/开始日期倒序排列。
 * 只展示职业相关归属（work / unspecified），学校与家庭归属不混入换公司履历。
 */
import { toLocalDateKey } from "./date-key.ts";

export type CareerTimelineSource = "formal" | "lightweight";
export type CareerTimelineStatus = "active" | "former" | "unknown";

export interface CareerTimelineMembershipInput {
    id: string;
    orgName?: string;
    orgDocId?: string;
    affiliationKind?: string;
    department?: string;
    title?: string;
    joinedOn?: string;
    leftOn?: string;
    status?: string;
    archived?: boolean;
    removed?: boolean;
    note?: string;
}

export interface CareerTimelineLightweightInput {
    id: string;
    company?: string;
    kind?: string;
    department?: string;
    title?: string;
}

export interface CareerTimelineEntry {
    id: string;
    source: CareerTimelineSource;
    orgName: string;
    affiliationKind: "work" | "unspecified";
    department: string;
    title: string;
    joinedOn: string;
    leftOn: string;
    status: CareerTimelineStatus;
    current: boolean;
    periodLabel: string;
    durationLabel: string;
    note: string;
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateKey(value: string): boolean {
    if (!DATE_KEY.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function clean(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

export function careerAffiliationKind(value: unknown): "work" | "unspecified" | null {
    if (value === "work") return "work";
    if (value === "unspecified" || value === undefined || value === null || value === "") return "unspecified";
    return null;
}

/** 计算某段履历的时长展示文案；日期未知、非法或倒挂返回空串。 */
export function formatCareerDuration(joinedOn: string, leftOn: string, today: string): string {
    if (!isValidDateKey(joinedOn)) return "";
    const end = leftOn ? leftOn : today;
    if (!isValidDateKey(end) || end < joinedOn) return "";
    const [sy, sm, sd] = joinedOn.split("-").map(Number);
    const [ey, em, ed] = end.split("-").map(Number);
    let months = (ey - sy) * 12 + (em - sm);
    if (ed < sd) months -= 1;
    if (months < 1) return "不足1个月";
    const years = Math.floor(months / 12);
    const rest = months % 12;
    if (years > 0 && rest > 0) return `${years}年${rest}个月`;
    if (years > 0) return `${years}年`;
    return `${rest}个月`;
}

function formatPeriod(joinedOn: string, leftOn: string, status: CareerTimelineStatus): string {
    const start = joinedOn || "开始时间未知";
    if (leftOn) return `${start} – ${leftOn}`;
    if (status === "active") return `${start} – 至今`;
    return start;
}

function toEntry(
    raw: {
        id: string;
        source: CareerTimelineSource;
        orgName: string;
        affiliationKind: "work" | "unspecified";
        department: string;
        title: string;
        joinedOn: string;
        leftOn: string;
        status: CareerTimelineStatus;
        current: boolean;
        note: string;
    },
    today: string,
): CareerTimelineEntry {
    return {
        ...raw,
        periodLabel: formatPeriod(raw.joinedOn, raw.leftOn, raw.status),
        durationLabel: formatCareerDuration(raw.joinedOn, raw.current ? today : raw.leftOn, today),
    };
}

function entrySortValue(entry: CareerTimelineEntry): string {
    return entry.current ? entry.joinedOn || "9999-12-31" : entry.leftOn || entry.joinedOn || "";
}

/**
 * 合并正式组织成员与轻量单位，返回按时间倒序排列的换公司履历。
 * 当前在职条目优先；其余有日期条目按结束/开始日期倒序；完全无日期的条目排在最后并保持原顺序。
 */
export function buildCareerTimeline(
    memberships: readonly CareerTimelineMembershipInput[],
    lightweight: readonly CareerTimelineLightweightInput[] = [],
    today = toLocalDateKey(new Date()),
): CareerTimelineEntry[] {
    const entries: CareerTimelineEntry[] = [];

    for (const membership of memberships) {
        const kind = careerAffiliationKind(membership.affiliationKind);
        const orgName = clean(membership.orgName);
        if (!kind || !orgName) continue;
        const joinedOn = clean(membership.joinedOn);
        const leftOn = clean(membership.leftOn);
        const status: CareerTimelineStatus = membership.removed
            ? "unknown"
            : membership.status === "active" ? "active" : membership.status === "former" ? "former" : "unknown";
        entries.push(toEntry({
            id: `formal:${membership.id}`,
            source: "formal",
            orgName,
            affiliationKind: kind,
            department: clean(membership.department),
            title: clean(membership.title),
            joinedOn: isValidDateKey(joinedOn) ? joinedOn : "",
            leftOn: isValidDateKey(leftOn) ? leftOn : "",
            status,
            current: status === "active" && !membership.removed,
            note: clean(membership.note),
        }, today));
    }

    for (const item of lightweight) {
        const kind = careerAffiliationKind(item.kind);
        const orgName = clean(item.company);
        if (!kind || !orgName) continue;
        entries.push(toEntry({
            id: `lightweight:${item.id}`,
            source: "lightweight",
            orgName,
            affiliationKind: kind,
            department: clean(item.department),
            title: clean(item.title),
            joinedOn: "",
            leftOn: "",
            status: "unknown",
            current: false,
            note: "",
        }, today));
    }

    return entries
        .map((entry, index) => ({ entry, index }))
        .sort((a, b) => {
            if (a.entry.current !== b.entry.current) return a.entry.current ? -1 : 1;
            const av = entrySortValue(a.entry);
            const bv = entrySortValue(b.entry);
            if (av !== bv) {
                if (!av) return 1;
                if (!bv) return -1;
                return bv.localeCompare(av);
            }
            return a.index - b.index;
        })
        .map(({ entry }) => entry);
}
