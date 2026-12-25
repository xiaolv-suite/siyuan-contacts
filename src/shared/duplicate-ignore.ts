import { duplicatePairKey, filterIgnoredDuplicatePairs, type DuplicatePair } from "../domain/duplicate-check";

export const DUPLICATE_IGNORED_PAIRS_STORAGE_KEY = "lvct-duplicate-ignored-pairs-v1";

function storage(): Storage | null {
    try {
        return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
    } catch {
        return null;
    }
}

export function loadDuplicateIgnoredPairKeys(): string[] {
    const store = storage();
    if (!store) return [];
    try {
        const parsed: unknown = JSON.parse(store.getItem(DUPLICATE_IGNORED_PAIRS_STORAGE_KEY) ?? "[]");
        return Array.isArray(parsed) ? [...new Set(parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0))] : [];
    } catch {
        return [];
    }
}

export function saveDuplicateIgnoredPairKeys(keys: readonly string[]): string[] {
    const unique = [...new Set(keys.map((key) => key.trim()).filter(Boolean))];
    const store = storage();
    if (store) {
        try { store.setItem(DUPLICATE_IGNORED_PAIRS_STORAGE_KEY, JSON.stringify(unique)); } catch { /* 存储不可用时仅保留当前会话内存忽略 */ }
    }
    return unique;
}

export function addIgnoredDuplicatePair(keys: readonly string[], pair: DuplicatePair): string[] {
    const key = duplicatePairKey(pair.a, pair.b);
    if (keys.includes(key)) return [...keys];
    return saveDuplicateIgnoredPairKeys([...keys, key]);
}

export function clearIgnoredDuplicatePairs(): string[] {
    const store = storage();
    if (store) {
        try { store.removeItem(DUPLICATE_IGNORED_PAIRS_STORAGE_KEY); } catch { /* ignore */ }
    }
    return [];
}

export function visibleDuplicatePairs(pairs: readonly DuplicatePair[], ignoredKeys: readonly string[]): DuplicatePair[] {
    return filterIgnoredDuplicatePairs(pairs, ignoredKeys);
}
