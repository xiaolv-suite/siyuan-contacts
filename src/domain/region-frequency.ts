/**
 * 省/市/区县使用频次统计、本地持久化累加与 Top-N 排序（纯函数层）
 * - 结合现有联系人已存常住地/籍贯实时频次 + localStorage 历史选用频次
 * - 离线安全、容量有界、绝不抛异常
 */
import {
    parseChinaRegionFromText,
    resolveChinaCity,
    type ContactLocation,
} from "./china-regions.ts";
import {
    extractLocationsFromPerson,
    extractNormalizedRegion,
    type Person,
} from "./region.ts";

export const REGION_FREQUENCY_STORAGE_KEY = "lvct:region-usage-frequency:v1";
export const MAX_FREQUENT_REGIONS = 5;
export const MAX_PERSISTED_ENTRIES_PER_LEVEL = 120;
const MAX_SINGLE_COUNT = 1_000_000;

export interface RegionUsageCounts {
    provinces: Record<string, number>;
    cities: Record<string, number>;
    districts: Record<string, number>;
}

export interface RegionSelectionDelta {
    provinceCode?: string;
    cityCode?: string;
    districtCode?: string;
}

export interface RegionFrequencyStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

let usageRevision = 0;
const usageListeners = new Set<() => void>();

export function getRegionUsageRevision(): number {
    return usageRevision;
}

export function subscribeRegionUsageChanges(listener: () => void): () => void {
    usageListeners.add(listener);
    return () => {
        usageListeners.delete(listener);
    };
}

function notifyUsageListeners(): void {
    usageRevision += 1;
    for (const listener of usageListeners) {
        try {
            listener();
        } catch {}
    }
}

export function emptyRegionUsageCounts(): RegionUsageCounts {
    return {
        provinces: {},
        cities: {},
        districts: {},
    };
}

function sanitizeCountMap(
    raw: unknown,
    maxEntries = MAX_PERSISTED_ENTRIES_PER_LEVEL,
): Record<string, number> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const entries: Array<[string, number]> = [];
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const code = k.trim();
        if (!code || code.length > 32) continue;
        if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) continue;
        entries.push([code, Math.min(MAX_SINGLE_COUNT, Math.floor(v))]);
    }
    if (entries.length > maxEntries) {
        entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        entries.length = maxEntries;
    }
    return Object.fromEntries(entries);
}

function addCount(map: Record<string, number>, code: string | undefined, delta = 1): void {
    const clean = code?.trim();
    if (!clean || !Number.isFinite(delta) || delta <= 0) return;
    map[clean] = Math.min(MAX_SINGLE_COUNT, (map[clean] ?? 0) + Math.floor(delta));
}

function resolveLocationCodes(loc: ContactLocation): RegionSelectionDelta {
    let provinceCode = loc.provinceCode?.trim() || undefined;
    let cityCode = loc.cityCode?.trim() || undefined;
    let districtCode = loc.districtCode?.trim() || undefined;

    if ((!provinceCode || !cityCode || !districtCode) && loc.rawText) {
        const parsed = parseChinaRegionFromText(loc.rawText, loc.kind);
        if (parsed) {
            provinceCode = provinceCode || parsed.provinceCode;
            cityCode = cityCode || parsed.cityCode;
            districtCode = districtCode || parsed.districtCode;
        }
    }

    if (!provinceCode && (cityCode || loc.cityName)) {
        const resolved = resolveChinaCity(cityCode || loc.cityName);
        if (resolved) {
            provinceCode = resolved.provinceCode;
            cityCode = cityCode || resolved.cityCode;
        }
    }

    return { provinceCode, cityCode, districtCode };
}

/**
 * 从现有联系人列表实时统计常住地与籍贯/老家的省、市、区县出现频次
 */
export function extractRegionUsageCountsFromPeople(people: readonly Person[]): RegionUsageCounts {
    const counts = emptyRegionUsageCounts();
    if (!Array.isArray(people) || people.length === 0) return counts;

    for (const person of people) {
        if (!person) continue;
        const locs = extractLocationsFromPerson(person);

        if (locs.resident) {
            const codes = resolveLocationCodes(locs.resident);
            addCount(counts.provinces, codes.provinceCode);
            addCount(counts.cities, codes.cityCode);
            addCount(counts.districts, codes.districtCode);
        } else {
            const norm = extractNormalizedRegion(person);
            if (norm.provinceCode || norm.cityCode || norm.districtCode) {
                addCount(counts.provinces, norm.provinceCode);
                addCount(counts.cities, norm.cityCode);
                addCount(counts.districts, norm.districtCode);
            }
        }

        if (locs.hometown) {
            const codes = resolveLocationCodes(locs.hometown);
            addCount(counts.provinces, codes.provinceCode);
            addCount(counts.cities, codes.cityCode);
            addCount(counts.districts, codes.districtCode);
        }
    }

    return counts;
}

/**
 * 合并多个频次来源（如联系人实时频次 + 本地历史选用频次）
 */
export function mergeRegionUsageCounts(
    ...sources: ReadonlyArray<Partial<RegionUsageCounts> | null | undefined>
): RegionUsageCounts {
    const merged = emptyRegionUsageCounts();
    for (const src of sources) {
        if (!src) continue;
        if (src.provinces) {
            for (const [code, val] of Object.entries(src.provinces)) {
                addCount(merged.provinces, code, val);
            }
        }
        if (src.cities) {
            for (const [code, val] of Object.entries(src.cities)) {
                addCount(merged.cities, code, val);
            }
        }
        if (src.districts) {
            for (const [code, val] of Object.entries(src.districts)) {
                addCount(merged.districts, code, val);
            }
        }
    }
    return merged;
}

function pruneRecord(
    map: Record<string, number>,
    maxEntries: number,
): Record<string, number> {
    const keys = Object.keys(map);
    if (keys.length <= maxEntries) return map;
    const sorted = keys
        .map((k) => [k, map[k]] as const)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, maxEntries);
    return Object.fromEntries(sorted);
}

/**
 * 在已有频次快照上累加一次省/市/区县选用，并做有界裁剪
 */
export function recordRegionSelection(
    current: RegionUsageCounts,
    selection: RegionSelectionDelta,
    maxEntriesPerLevel = MAX_PERSISTED_ENTRIES_PER_LEVEL,
): RegionUsageCounts {
    const next: RegionUsageCounts = {
        provinces: { ...current.provinces },
        cities: { ...current.cities },
        districts: { ...current.districts },
    };
    addCount(next.provinces, selection.provinceCode, 1);
    addCount(next.cities, selection.cityCode, 1);
    addCount(next.districts, selection.districtCode, 1);

    return {
        provinces: pruneRecord(next.provinces, maxEntriesPerLevel),
        cities: pruneRecord(next.cities, maxEntriesPerLevel),
        districts: pruneRecord(next.districts, maxEntriesPerLevel),
    };
}

/**
 * 从候选行政区划节点列表中按使用频次降序取 Top N（同频次保留原全国区划顺序）
 */
export function rankFrequentItems<T extends { readonly code: string }>(
    items: readonly T[],
    counts: Readonly<Record<string, number>>,
    limit = MAX_FREQUENT_REGIONS,
): T[] {
    if (!Array.isArray(items) || items.length === 0 || limit <= 0) return [];
    const scored: Array<{ item: T; count: number; index: number }> = [];
    for (let index = 0; index < items.length; index++) {
        const item = items[index];
        const count = counts[item.code] ?? 0;
        if (count > 0) {
            scored.push({ item, count, index });
        }
    }
    scored.sort((a, b) => b.count - a.count || a.index - b.index);
    return scored.slice(0, limit).map((entry) => entry.item);
}

function resolveDefaultStorage(): RegionFrequencyStorage | null {
    try {
        if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
            return globalThis.localStorage;
        }
    } catch {}
    return null;
}

/**
 * 读取持久化于 localStorage 的本地选用频次（离线安全、绝不抛异常）
 */
export function readPersistedRegionUsageCounts(
    storage?: RegionFrequencyStorage | null,
): RegionUsageCounts {
    const target = storage === undefined ? resolveDefaultStorage() : storage;
    if (!target) return emptyRegionUsageCounts();
    try {
        const raw = target.getItem(REGION_FREQUENCY_STORAGE_KEY);
        if (!raw) return emptyRegionUsageCounts();
        const parsed = JSON.parse(raw) as Partial<RegionUsageCounts> | null;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return emptyRegionUsageCounts();
        }
        return {
            provinces: sanitizeCountMap(parsed.provinces),
            cities: sanitizeCountMap(parsed.cities),
            districts: sanitizeCountMap(parsed.districts),
        };
    } catch {
        return emptyRegionUsageCounts();
    }
}

/**
 * 写入本地选用频次到 localStorage（容量有界、绝不抛异常）
 */
export function writePersistedRegionUsageCounts(
    counts: RegionUsageCounts,
    storage?: RegionFrequencyStorage | null,
): void {
    const target = storage === undefined ? resolveDefaultStorage() : storage;
    if (!target) return;
    try {
        const bounded: RegionUsageCounts = {
            provinces: sanitizeCountMap(counts.provinces),
            cities: sanitizeCountMap(counts.cities),
            districts: sanitizeCountMap(counts.districts),
        };
        target.setItem(REGION_FREQUENCY_STORAGE_KEY, JSON.stringify(bounded));
    } catch {}
}

/**
 * 递增一次省/市/区县本地选用频次并持久化，同时通知同页选择器刷新置顶排序
 */
export function incrementPersistedRegionSelection(
    selection: RegionSelectionDelta,
    storage?: RegionFrequencyStorage | null,
): RegionUsageCounts {
    const hasAny = Boolean(selection.provinceCode?.trim() || selection.cityCode?.trim() || selection.districtCode?.trim());
    const current = readPersistedRegionUsageCounts(storage);
    if (!hasAny) return current;
    const next = recordRegionSelection(current, selection);
    writePersistedRegionUsageCounts(next, storage);
    notifyUsageListeners();
    return next;
}
