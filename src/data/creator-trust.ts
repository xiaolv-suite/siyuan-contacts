/**
 * T-P1-08 自媒体博主信任清单存储（插件自管 JSON）：Web Lock 临界区 + 写后回读。
 * 键：creator-trust.json（独立于 AV 名册，绝不混入现实人脉）。
 */
import type { Plugin } from "siyuan";
import { loadJson, loadJsonStrict, saveJsonVerified, withStoreLock } from "./storage.ts";
import {
    CREATOR_TRUST_STORAGE_KEY,
    normalizeCreatorTrustStore,
    parseCreatorTrustStoreForWrite,
    type CreatorTrustStore,
} from "../domain/creator-trust.ts";

export const CREATOR_TRUST_KEY = CREATOR_TRUST_STORAGE_KEY;

/** 容错读取（展示 / 只读查询用） */
export async function loadCreatorTrustStore(plugin: Plugin): Promise<CreatorTrustStore> {
    return normalizeCreatorTrustStore(await loadJson(plugin, CREATOR_TRUST_KEY));
}

/** 严格读取（写前检查用） */
export async function loadCreatorTrustStoreStrict(plugin: Plugin): Promise<CreatorTrustStore> {
    return parseCreatorTrustStoreForWrite(await loadJsonStrict(plugin, CREATOR_TRUST_KEY));
}

export async function saveCreatorTrustStore(plugin: Plugin, store: CreatorTrustStore): Promise<void> {
    await saveJsonVerified(plugin, CREATOR_TRUST_KEY, { schemaVersion: 1, records: store.records });
}

export { withStoreLock };
