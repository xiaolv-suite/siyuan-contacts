import type { PersonCadence } from "./cadence.ts";
import { computeRelationshipHealth } from "./cadence.ts";
import { nextBirthday } from "./occasions.ts";
import type { ContactSummary } from "./person.ts";

export type PeopleSortMode =
    | "name"
    | "group"
    | "birthday"
    | "recent"
    | "frequency"
    | "created"
    | "updated"
    | "stale";

export const PEOPLE_SORT_MODES: readonly PeopleSortMode[] = [
    "name",
    "group",
    "birthday",
    "recent",
    "frequency",
    "created",
    "updated",
    "stale",
] as const;

export function isPeopleSortMode(value: unknown): value is PeopleSortMode {
    return typeof value === "string" && (PEOPLE_SORT_MODES as readonly string[]).includes(value);
}

/**
 * 只有用户在非临时深链覆写状态下手动切换排序下拉框，且目标值与当前默认排序不同时，
 * 才持久化写回 preferences.peopleSort；临时深链或保存视图不静默改写默认偏好。
 */
export function shouldPersistManualSortChange(input: {
    nextSort: PeopleSortMode;
    currentDefaultSort: PeopleSortMode;
    hasDeepLinkOverride: boolean;
}): boolean {
    if (input.hasDeepLinkOverride) return false;
    return input.nextSort !== input.currentDefaultSort;
}

/**
 * 将思源 14 位时间戳（YYYYMMDDHHmmss）、思源节点 ID（YYYYMMDDHHmmss-xxxxxxx）、
 * 毫秒数字或日期字符串安全解析为毫秒时间戳；无效输入返回 undefined（绝不返回 NaN）。
 */
export function parseContactTimestamp(value: unknown): number | undefined {
    if (typeof value === "number") {
        return Number.isFinite(value) && value > 0 ? value : undefined;
    }
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (!trimmed) return undefined;

    const siyuanMatch = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:-[0-9a-z]+)?$/i.exec(trimmed);
    if (siyuanMatch) {
        const year = Number(siyuanMatch[1]);
        const month = Number(siyuanMatch[2]);
        const day = Number(siyuanMatch[3]);
        const hour = Number(siyuanMatch[4]);
        const minute = Number(siyuanMatch[5]);
        const second = Number(siyuanMatch[6]);
        if (
            year < 1970 || year > 9999
            || month < 1 || month > 12
            || day < 1 || day > 31
            || hour < 0 || hour > 23
            || minute < 0 || minute > 59
            || second < 0 || second > 59
        ) {
            return undefined;
        }
        const date = new Date(year, month - 1, day, hour, minute, second);
        if (
            date.getFullYear() !== year
            || date.getMonth() !== month - 1
            || date.getDate() !== day
            || date.getHours() !== hour
            || date.getMinutes() !== minute
            || date.getSeconds() !== second
        ) {
            return undefined;
        }
        const ms = date.getTime();
        return Number.isFinite(ms) && ms > 0 ? ms : undefined;
    }

    if (/^\d+$/.test(trimmed)) {
        const num = Number(trimmed);
        return Number.isFinite(num) && num > 0 ? num : undefined;
    }

    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * 求解联系人「最近编辑更新」排序键：
 * 优先取 updatedAt，缺省时安全回退 createdAt，再回退 docId 内嵌时间戳，最终保底 0（绝不产生 NaN）。
 */
export function resolveContactUpdatedAt(
    person: Pick<ContactSummary, "docId" | "updatedAt" | "createdAt">,
): number {
    if (typeof person.updatedAt === "number" && Number.isFinite(person.updatedAt) && person.updatedAt > 0) {
        return person.updatedAt;
    }
    if (typeof person.createdAt === "number" && Number.isFinite(person.createdAt) && person.createdAt > 0) {
        return person.createdAt;
    }
    return parseContactTimestamp(person.docId) ?? 0;
}

export interface ContactDocMetaPatch {
    avatar?: string;
    updatedAt?: number;
    createdAt?: number;
}

/**
 * 将同轮或先完成的名册元数据（updatedAt / createdAt / avatar）安全并入名册快照。
 * 无论异步元数据回填与完整名册投影（project）谁先完成，均保留已取得的最新元数据。
 */
export function mergeContactDocMeta<T extends ContactSummary>(
    target: readonly T[],
    metaMap: ReadonlyMap<string, ContactDocMetaPatch>,
    fallbackPeople: readonly ContactSummary[] = [],
): T[] {
    if (metaMap.size === 0 && fallbackPeople.length === 0) return [...target];
    const fallbackByDocId = new Map<string, ContactSummary>();
    for (const person of fallbackPeople) {
        if (person.docId) fallbackByDocId.set(person.docId, person);
    }
    return target.map((person) => {
        const patch = metaMap.get(person.docId);
        const existing = fallbackByDocId.get(person.docId);
        const avatar = person.avatar || patch?.avatar || existing?.avatar;
        const updatedAt = patch?.updatedAt ?? existing?.updatedAt ?? person.updatedAt;
        const createdAt = patch?.createdAt ?? existing?.createdAt ?? person.createdAt;
        if (
            avatar === person.avatar
            && updatedAt === person.updatedAt
            && createdAt === person.createdAt
        ) {
            return person;
        }
        return {
            ...person,
            ...(avatar ? { avatar } : {}),
            ...(updatedAt !== undefined ? { updatedAt } : {}),
            ...(createdAt !== undefined ? { createdAt } : {}),
        };
    });
}

export interface SortPeopleOptions {
    sortMode: PeopleSortMode;
    recent?: Readonly<Record<string, { occurredAt: number; localDate?: string; count?: number }>>;
    recentReady?: boolean;
    cadences?: Readonly<Record<string, PersonCadence>>;
    defaultCadenceDays?: number;
    starredDocIds?: ReadonlySet<string> | readonly string[];
    pinStarredFirst?: boolean;
    nowTime?: number;
}

/**
 * 纯函数联系人列表排序：
 * - 支持全量 8 种排序维度（含 updated / stale）；
 * - 支持「星标/重点置顶」组合排序（先按星标分层，层内再按所选维度排列）；
 * - recent 未就绪时对依赖互动数据的排序（recent / frequency / stale）安全回退按姓名。
 */
export function sortPeopleList<T extends ContactSummary>(
    people: readonly T[],
    options: SortPeopleOptions,
): T[] {
    const {
        sortMode,
        recent = {},
        recentReady = true,
        cadences = {},
        defaultCadenceDays = 30,
        starredDocIds,
        pinStarredFirst = false,
        nowTime = Date.now(),
    } = options;

    const effectiveSortMode: PeopleSortMode = !recentReady
        && (sortMode === "recent" || sortMode === "frequency" || sortMode === "stale")
        ? "name"
        : sortMode;

    const starredSet = pinStarredFirst
        ? (starredDocIds instanceof Set ? starredDocIds : new Set(starredDocIds ?? []))
        : null;

    const birthdayDays = effectiveSortMode === "birthday"
        ? new Map(people.map((person) => [
            person.itemId,
            nextBirthday(person.birthday, person.isLunar, new Date(nowTime), Boolean(person.lunarLeap))?.daysUntil
                ?? Number.MAX_SAFE_INTEGER,
        ]))
        : null;

    const updatedMap = effectiveSortMode === "updated"
        ? new Map(people.map((person) => [person.itemId, resolveContactUpdatedAt(person)]))
        : null;

    const staleMap = effectiveSortMode === "stale"
        ? new Map(people.map((person) => {
            const cadence = cadences[person.docId];
            const paused = cadence?.paused === true;
            const rawTime = recent[person.docId]?.occurredAt;
            const occurredAt = typeof rawTime === "number" && Number.isFinite(rawTime) && rawTime > 0 ? rawTime : 0;
            const rawDays = typeof cadence?.days === "number" && Number.isFinite(cadence.days)
                ? cadence.days
                : defaultCadenceDays;
            const cadenceDays = Math.max(1, Math.min(365, Math.round(rawDays || 30)));
            const health = computeRelationshipHealth({
                cadenceDays,
                lastInteractionTime: occurredAt > 0 ? occurredAt : undefined,
                paused,
                nowTime,
            });
            const elapsedDays = health.elapsedDays ?? 0;
            return [person.itemId, {
                paused,
                neverContacted: occurredAt === 0,
                cadenceDays: health.cadenceDays,
                overdueDays: health.overdueDays,
                ratio: elapsedDays / health.cadenceDays,
                occurredAt,
            }] as const;
        }))
        : null;

    const result = [...people];
    result.sort((a, b) => {
        if (starredSet) {
            const starA = starredSet.has(a.docId) ? 1 : 0;
            const starB = starredSet.has(b.docId) ? 1 : 0;
            if (starA !== starB) return starB - starA;
        }

        if (effectiveSortMode === "group") {
            return a.group.localeCompare(b.group, "zh-CN") || a.name.localeCompare(b.name, "zh-CN");
        }
        if (effectiveSortMode === "birthday" && birthdayDays) {
            const dayA = birthdayDays.get(a.itemId) ?? Number.MAX_SAFE_INTEGER;
            const dayB = birthdayDays.get(b.itemId) ?? Number.MAX_SAFE_INTEGER;
            if (dayA !== dayB) return dayA - dayB;
            return a.name.localeCompare(b.name, "zh-CN");
        }
        if (effectiveSortMode === "recent") {
            const timeA = recent[a.docId]?.occurredAt ?? 0;
            const timeB = recent[b.docId]?.occurredAt ?? 0;
            if (timeB !== timeA) return timeB - timeA;
            return a.name.localeCompare(b.name, "zh-CN");
        }
        if (effectiveSortMode === "frequency") {
            const countA = recent[a.docId]?.count ?? 0;
            const countB = recent[b.docId]?.count ?? 0;
            return countB - countA || a.name.localeCompare(b.name, "zh-CN");
        }
        if (effectiveSortMode === "created") {
            return b.docId.localeCompare(a.docId) || a.name.localeCompare(b.name, "zh-CN");
        }
        if (effectiveSortMode === "updated" && updatedMap) {
            const updA = updatedMap.get(a.itemId) ?? 0;
            const updB = updatedMap.get(b.itemId) ?? 0;
            if (updB !== updA) return updB - updA;
            return a.name.localeCompare(b.name, "zh-CN");
        }
        if (effectiveSortMode === "stale" && staleMap) {
            const sA = staleMap.get(a.itemId)!;
            const sB = staleMap.get(b.itemId)!;
            if (sA.paused !== sB.paused) return sA.paused ? 1 : -1;
            if (sA.paused && sB.paused) {
                if (sA.occurredAt !== sB.occurredAt) return sA.occurredAt - sB.occurredAt;
                return a.name.localeCompare(b.name, "zh-CN");
            }
            if (sA.neverContacted !== sB.neverContacted) return sA.neverContacted ? -1 : 1;
            if (sA.neverContacted && sB.neverContacted) {
                if (sA.cadenceDays !== sB.cadenceDays) return sA.cadenceDays - sB.cadenceDays;
                return a.name.localeCompare(b.name, "zh-CN");
            }
            if (sB.overdueDays !== sA.overdueDays) return sB.overdueDays - sA.overdueDays;
            if (sB.ratio !== sA.ratio) return sB.ratio - sA.ratio;
            if (sA.occurredAt !== sB.occurredAt) return sA.occurredAt - sB.occurredAt;
            return a.name.localeCompare(b.name, "zh-CN");
        }
        return a.name.localeCompare(b.name, "zh-CN");
    });

    return result;
}
