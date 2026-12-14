/**
 * 托管文档区块规范化内容哈希存储（R5 手改保护）：
 * 记录插件每次写入受控区块的规范化 SHA-256 指纹，供下次覆写前核验用户是否手工编辑。
 */
import type { Plugin } from "siyuan";
import { loadJson, loadJsonStrict, saveJsonVerified, withStoreLock } from "./storage.ts";

export const SECTION_HASHES_STORAGE_KEY = "managed-section-hashes.json";

export interface ManagedSectionHashesStore {
    schemaVersion: 1;
    /** key = `${docId}::${attrName}` -> normalized sha256Hex */
    hashes: Record<string, string>;
}

function emptyHashesStore(): ManagedSectionHashesStore {
    return { schemaVersion: 1, hashes: {} };
}

function normalizeHashesStore(raw: unknown): ManagedSectionHashesStore {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyHashesStore();
    const rec = raw as Record<string, unknown>;
    if (rec.schemaVersion !== 1 || !rec.hashes || typeof rec.hashes !== "object" || Array.isArray(rec.hashes)) {
        return emptyHashesStore();
    }
    const hashes: Record<string, string> = {};
    for (const [k, v] of Object.entries(rec.hashes as Record<string, unknown>)) {
        if (typeof v === "string" && /^[0-9a-f]{64}$/i.test(v)) {
            hashes[k] = v;
        }
    }
    return { schemaVersion: 1, hashes };
}

/** 读取完整管理哈希表（迁移包/快照备份用）。 */
export async function loadManagedSectionHashes(plugin: Plugin | undefined): Promise<ManagedSectionHashesStore> {
    if (!plugin || typeof (plugin as any).loadData !== "function") return emptyHashesStore();
    return normalizeHashesStore(await loadJson(plugin, SECTION_HASHES_STORAGE_KEY));
}

/** 跨机恢复：只补本机缺失的哈希，绝不覆盖本机已有指纹，避免把本机手改内容误标为托管内容。 */
export async function mergeManagedSectionHashes(plugin: Plugin | undefined, incomingRaw: unknown): Promise<number> {
    if (!plugin || typeof (plugin as any).loadData !== "function" || typeof (plugin as any).saveData !== "function") return 0;
    const incoming = normalizeHashesStore(incomingRaw);
    return withStoreLock(SECTION_HASHES_STORAGE_KEY, async () => {
        const current = normalizeHashesStore(await loadJsonStrict(plugin, SECTION_HASHES_STORAGE_KEY).catch(() => null));
        let added = 0;
        for (const [key, hash] of Object.entries(incoming.hashes)) {
            if (key in current.hashes) continue;
            current.hashes[key] = hash;
            added += 1;
        }
        if (added > 0) await saveJsonVerified(plugin, SECTION_HASHES_STORAGE_KEY, current);
        return added;
    });
}

export function sectionHashKey(docId: string, attrName: string): string {
    return `${docId}::${attrName}`;
}

export async function getManagedSectionHash(
    plugin: Plugin | undefined,
    docId: string,
    attrName: string,
): Promise<string | null> {
    if (!plugin || typeof (plugin as any).loadData !== "function") return null;
    const store = normalizeHashesStore(await loadJson(plugin, SECTION_HASHES_STORAGE_KEY));
    return store.hashes[sectionHashKey(docId, attrName)] ?? null;
}

export async function saveManagedSectionHash(
    plugin: Plugin | undefined,
    docId: string,
    attrName: string,
    hash: string,
): Promise<void> {
    if (!plugin || typeof (plugin as any).loadData !== "function" || typeof (plugin as any).saveData !== "function") {
        return;
    }
    const key = sectionHashKey(docId, attrName);
    await withStoreLock(SECTION_HASHES_STORAGE_KEY, async () => {
        const raw = await loadJsonStrict(plugin, SECTION_HASHES_STORAGE_KEY).catch(() => null);
        const store = normalizeHashesStore(raw);
        if (store.hashes[key] === hash) return;
        store.hashes[key] = hash;
        await saveJsonVerified(plugin, SECTION_HASHES_STORAGE_KEY, store);
    });
}

export async function clearManagedSectionHash(
    plugin: Plugin | undefined,
    docId: string,
    attrName: string,
): Promise<void> {
    if (!plugin || typeof (plugin as any).loadData !== "function" || typeof (plugin as any).saveData !== "function") {
        return;
    }
    const key = sectionHashKey(docId, attrName);
    await withStoreLock(SECTION_HASHES_STORAGE_KEY, async () => {
        const raw = await loadJsonStrict(plugin, SECTION_HASHES_STORAGE_KEY).catch(() => null);
        if (!raw) return;
        const store = normalizeHashesStore(raw);
        if (!(key in store.hashes)) return;
        delete store.hashes[key];
        await saveJsonVerified(plugin, SECTION_HASHES_STORAGE_KEY, store);
    });
}

/**
 * 30 天回滚：把迁移前的托管区块指纹补回本机。
 * 只补缺失键，绝不覆盖本机已有指纹（避免把迁移后的真实手改误标为托管内容）。
 */
export async function restoreManagedSectionHashes(
    plugin: Plugin | undefined,
    docId: string,
    hashes: Record<string, string>,
): Promise<number> {
    if (!plugin || typeof (plugin as any).loadData !== "function" || typeof (plugin as any).saveData !== "function") {
        return 0;
    }
    const incoming: Record<string, string> = {};
    for (const [attrName, hash] of Object.entries(hashes)) {
        if (!/^custom-[a-z0-9-]+$/.test(attrName) || !/^[0-9a-f]{64}$/i.test(hash)) continue;
        incoming[sectionHashKey(docId, attrName)] = hash;
    }
    if (Object.keys(incoming).length === 0) return 0;
    return mergeManagedSectionHashes(plugin, { schemaVersion: 1, hashes: incoming });
}
