/**
 * 活动参与者：纯函数域（无 DOM / 无 IO，node --test 可直接跑）。
 *
 * 除了原有的姓名过滤与快速新建判定外，本文件集中提供：
 * 1. 姓名 / 拼音首字母 / 单位 / 分组 / 手机号尾号检索；
 * 2. 动态分组计数与按组过滤；
 * 3. 同名联系人区分（单位或手机号后四位）；
 * 4. 全选 / 取消当前可见结果；
 * 5. 批量粘贴名单解析（已匹配 / 同名需手选 / 未在名册）；
 * 6. 复用上次同类活动的参与者提取。
 */
import { BLOCK_ID_REGEX } from "./format.ts";
import { getPinyinInitials } from "./pinyin.ts";
import { primaryContactOrgDisplay } from "./people-profiles.ts";
import type { ContactSummary } from "./person.ts";
import type { OccasionAttendee, OccasionEntity, OccasionType } from "./occasion-cluster.ts";

/** 旧调用方的默认截断值；新选人器不再传入 limit，默认全量展示。 */
export const ATTENDEE_SUGGESTION_LIMIT = 12;

export type AttendeeGroupKey = "all" | "recent" | `group:${string}`;

export interface AttendeeGroupFacet {
    key: AttendeeGroupKey;
    /** 原始分组名；all / recent 为空，由 UI 换成文案。 */
    name: string;
    count: number;
    kind: "all" | "recent" | "group";
}

export interface AttendeeBatchAmbiguous {
    name: string;
    candidates: ContactSummary[];
}

export interface AttendeeBatchResult {
    matched: ContactSummary[];
    ambiguous: AttendeeBatchAmbiguous[];
    missing: string[];
}

export interface RecentOccasionAttendees {
    occasion: OccasionEntity;
    attendees: ContactSummary[];
}

export function normalizeAttendeeQuery(raw: string | undefined | null): string {
    return String(raw ?? "").trim().toLocaleLowerCase();
}

function phoneDigits(phone: string | undefined | null): string {
    return String(phone ?? "").replace(/\D/g, "");
}

export function attendeePhoneTail(phone: string | undefined | null): string {
    const digits = phoneDigits(phone);
    return digits.length >= 4 ? digits.slice(-4) : "";
}

function attendeeSearchHaystack(person: ContactSummary): string {
    const org = primaryContactOrgDisplay(person, "all").trim();
    const tags = Array.isArray(person.tags) ? person.tags.join(" ") : "";
    const phone = String(person.phone ?? "");
    return [
        person.name,
        getPinyinInitials(person.name ?? ""),
        person.group,
        org,
        tags,
        phone,
        attendeePhoneTail(phone),
    ].filter(Boolean).join(" ").toLocaleLowerCase();
}

/**
 * 按姓名、拼音首字母、单位、分组、标签、手机号（含尾号）过滤。
 * 不传 limit 时返回全部匹配项；旧调用方传数字时仍按旧语义截断（最小 1）。
 */
export function filterAttendeeCandidates(
    people: readonly ContactSummary[],
    query: string,
    limit?: number,
): ContactSummary[] {
    const q = normalizeAttendeeQuery(query);
    const matched = q
        ? people.filter((person) => attendeeSearchHaystack(person).includes(q))
        : people.slice();
    if (limit === undefined) return matched;
    const normalized = Number.isFinite(limit) ? Math.floor(limit) : matched.length;
    const safeLimit = Math.max(1, Math.min(people.length, normalized));
    return matched.slice(0, safeLimit);
}

export function hasExactAttendeeName(
    people: readonly ContactSummary[],
    name: string | undefined | null,
): boolean {
    const q = normalizeAttendeeQuery(name);
    if (!q) return false;
    return people.some((person) => normalizeAttendeeQuery(person.name) === q);
}

export function canShowQuickCreateAttendee(
    query: string | undefined | null,
    people: readonly ContactSummary[],
    hasCreateHandler: boolean,
): boolean {
    return Boolean(String(query ?? "").trim()) && hasCreateHandler && !hasExactAttendeeName(people, query);
}

/** 兼容旧提示：新选人器默认全量展示，不再使用此截断提示。 */
export function shouldShowAttendeeMoreHint(total: number, shown: number): boolean {
    return total > shown && shown > 0;
}

function compareGroupNames(a: string, b: string): number {
    return a.localeCompare(b, "zh-Hans-CN");
}

/** 全部 / 最近联系 / 各已有分组的动态计数。 */
export function buildAttendeeGroupFacets(
    people: readonly ContactSummary[],
    recentDocIds: readonly string[] = [],
): AttendeeGroupFacet[] {
    const recentSet = new Set(recentDocIds);
    const counts = new Map<string, number>();
    for (const person of people) {
        const group = String(person.group ?? "").trim() || "未分组";
        counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    const groups = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || compareGroupNames(a[0], b[0]))
        .map(([name, count]): AttendeeGroupFacet => ({
            key: `group:${name}`,
            name,
            count,
            kind: "group",
        }));
    return [
        { key: "all", name: "", count: people.length, kind: "all" },
        {
            key: "recent",
            name: "",
            count: people.filter((person) => recentSet.has(person.docId)).length,
            kind: "recent",
        },
        ...groups,
    ];
}

export function filterPeopleByAttendeeGroup(
    people: readonly ContactSummary[],
    groupKey: string,
    recentDocIds: readonly string[] = [],
): ContactSummary[] {
    if (groupKey === "all") return people.slice();
    if (groupKey === "recent") {
        const recentSet = new Set(recentDocIds);
        return people.filter((person) => recentSet.has(person.docId));
    }
    if (groupKey.startsWith("group:")) {
        const name = groupKey.slice("group:".length);
        return people.filter((person) => (String(person.group ?? "").trim() || "未分组") === name);
    }
    return people.slice();
}

/** 同名计数：以小写姓名为键，用于副标题与已选胶囊的区分。 */
export function buildAttendeeNameCounts(people: readonly ContactSummary[]): Map<string, number> {
    const counts = new Map<string, number>();
    for (const person of people) {
        const key = normalizeAttendeeQuery(person.name);
        if (!key) continue;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
}

/** 同名时优先手机号尾号，其次单位；不同名返回空串。 */
export function attendeeDisambiguation(
    person: ContactSummary,
    nameCounts: ReadonlyMap<string, number>,
): string {
    const key = normalizeAttendeeQuery(person.name);
    if ((nameCounts.get(key) ?? 0) <= 1) return "";
    const tail = attendeePhoneTail(person.phone);
    if (tail) return `尾号 ${tail}`;
    return primaryContactOrgDisplay(person, "all").trim() || String(person.group ?? "").trim();
}

export function attendeeSubtitle(
    person: ContactSummary,
    nameCounts: ReadonlyMap<string, number>,
): string {
    return [
        String(person.group ?? "").trim(),
        primaryContactOrgDisplay(person, "all").trim(),
        attendeeDisambiguation(person, nameCounts),
    ].filter(Boolean).join(" · ");
}

/** 将当前可见联系人并入已选，保持原有顺序并去重。 */
export function selectAttendeesFromPeople(
    selected: readonly OccasionAttendee[],
    people: readonly ContactSummary[],
): OccasionAttendee[] {
    const seen = new Set(selected.map((attendee) => attendee.personDocId));
    const next = selected.slice();
    for (const person of people) {
        if (!person.docId || seen.has(person.docId)) continue;
        seen.add(person.docId);
        next.push({ personDocId: person.docId, name: person.name, role: "guest" });
    }
    return next;
}

/** 从已选中移除当前可见联系人，保留其余人。 */
export function clearAttendeesFromPeople(
    selected: readonly OccasionAttendee[],
    people: readonly ContactSummary[],
): OccasionAttendee[] {
    const remove = new Set(people.map((person) => person.docId).filter(Boolean));
    return selected.filter((attendee) => !remove.has(attendee.personDocId));
}

/** 支持顿号、逗号、分号、换行；按姓名精确匹配（忽略大小写）。 */
export function parseAttendeeBatch(
    raw: string,
    people: readonly ContactSummary[],
): AttendeeBatchResult {
    const names = Array.from(new Set(
        String(raw ?? "")
            .split(/[、,，;；\n\r]+/)
            .map((name) => name.trim())
            .filter(Boolean),
    ));
    const matched: ContactSummary[] = [];
    const ambiguous: AttendeeBatchAmbiguous[] = [];
    const missing: string[] = [];
    const seenDocIds = new Set<string>();
    for (const name of names) {
        const key = normalizeAttendeeQuery(name);
        const hits = people.filter((person) => normalizeAttendeeQuery(person.name) === key);
        if (hits.length === 1) {
            if (!seenDocIds.has(hits[0].docId)) {
                seenDocIds.add(hits[0].docId);
                matched.push(hits[0]);
            }
        } else if (hits.length > 1) {
            ambiguous.push({ name, candidates: hits });
        } else {
            missing.push(name);
        }
    }
    return { matched, ambiguous, missing };
}

/**
 * 找最近一次活动：优先当前活动类型，其次任意最近有有效参与人的活动。
 * 只返回仍在当前联系人名册中的参与者，避免把已删除联系人带回。
 */
export function pickRecentOccasionAttendees(
    occasions: readonly OccasionEntity[],
    people: readonly ContactSummary[],
    currentType?: OccasionType,
): RecentOccasionAttendees | null {
    const peopleById = new Map(people.map((person) => [person.docId, person]));
    const ordered = occasions.slice().sort((a, b) => {
        const byDate = String(b.date ?? "").localeCompare(String(a.date ?? ""));
        if (byDate !== 0) return byDate;
        return (b.createdAt ?? 0) - (a.createdAt ?? 0);
    });
    const sameType = currentType ? ordered.filter((occasion) => occasion.type === currentType) : [];
    const pools = sameType.length ? [sameType, ordered] : [ordered];
    const visited = new Set<string>();
    for (const pool of pools) {
        for (const occasion of pool) {
            if (visited.has(occasion.id)) continue;
            visited.add(occasion.id);
            const seen = new Set<string>();
            const attendees: ContactSummary[] = [];
            for (const attendee of occasion.attendees ?? []) {
                const person = peopleById.get(attendee.personDocId);
                if (!person || seen.has(person.docId)) continue;
                seen.add(person.docId);
                attendees.push(person);
            }
            if (attendees.length > 0) return { occasion, attendees };
        }
    }
    return null;
}

/** 手动文档 ID 规范化（保持原行为）。 */
export function normalizeManualDocId(raw: string | undefined | null): string {
    const compact = String(raw ?? "").replace(/\s+/g, "");
    return BLOCK_ID_REGEX.test(compact) ? compact : "";
}
