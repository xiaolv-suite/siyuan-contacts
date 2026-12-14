/**
 * E-49 联系人自管社交偏好与交往忌口档案存储层（插件自管 JSON）：Web Lock 临界区 + 写后回读。
 * 键：person-social-preferences.json
 */

import type { Plugin } from "siyuan";
import { loadJson, loadJsonStrict, saveJsonVerified, withStoreLock } from "./storage.ts";
import {
    addSocialPreference,
    filterDeletedSocialPreferences,
    mergeSocialPreferencesStoreData,
    normalizeSocialPreferencesStore,
    normalizeSocialPreferencesStoreForWrite,
    purgePersonSocialPreferencesStore,
    removeSocialPreference,
    updateSocialPreference,
    type PersonSocialPreferenceItem,
    type PersonSocialPreferencesStore,
} from "../domain/social-preferences.ts";

export const PERSON_SOCIAL_PREFERENCES_STORAGE_KEY = "person-social-preferences.json";

/** 容错读取（展示使用） */
export async function loadSocialPreferencesStore(plugin: Plugin): Promise<PersonSocialPreferencesStore> {
    return normalizeSocialPreferencesStore(await loadJson(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY));
}

/** 严格读取（写前检查使用） */
export async function loadSocialPreferencesStoreStrict(plugin: Plugin): Promise<PersonSocialPreferencesStore> {
    return normalizeSocialPreferencesStoreForWrite(await loadJsonStrict(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY));
}

/** 读取指定人物的社交偏好与忌口清单 */
export async function loadPersonSocialPreferences(
    plugin: Plugin,
    personDocId: string,
): Promise<PersonSocialPreferenceItem[]> {
    const store = await loadSocialPreferencesStore(plugin);
    return store.preferences[personDocId] ? [...store.preferences[personDocId]] : [];
}

/** 为指定人物新增或更新偏好忌口并落盘 */
export async function addPersonSocialPreference(
    plugin: Plugin,
    item: PersonSocialPreferenceItem,
): Promise<PersonSocialPreferenceItem[]> {
    return withStoreLock(PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, async () => {
        const store = normalizeSocialPreferencesStoreForWrite(await loadJsonStrict(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY));
        const updated = addSocialPreference(store, item);
        await saveJsonVerified(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, updated);
        return updated.preferences[item.personDocId] ? [...updated.preferences[item.personDocId]] : [];
    });
}

/** 更新指定偏好忌口属性并落盘 */
export async function updatePersonSocialPreference(
    plugin: Plugin,
    personDocId: string,
    prefId: string,
    patch: Partial<Omit<PersonSocialPreferenceItem, "id" | "personDocId" | "createdAt">>,
): Promise<PersonSocialPreferenceItem[]> {
    return withStoreLock(PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, async () => {
        const store = normalizeSocialPreferencesStoreForWrite(await loadJsonStrict(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY));
        const updated = updateSocialPreference(store, personDocId, prefId, patch);
        await saveJsonVerified(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, updated);
        return updated.preferences[personDocId] ? [...updated.preferences[personDocId]] : [];
    });
}

/** 彻底清理指定联系人的社交偏好与忌口记录，防孤儿数据残留；保留整人删除墓碑阻止旧备份复活 */
export async function purgePersonSocialPreferences(plugin: Plugin, personDocId: string): Promise<void> {
    if (!personDocId) return;
    return withStoreLock(PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, async () => {
        const store = normalizeSocialPreferencesStoreForWrite(await loadJsonStrict(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY));
        const next = purgePersonSocialPreferencesStore(store, personDocId);
        if (JSON.stringify(next) !== JSON.stringify(store)) {
            await saveJsonVerified(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, next);
        }
    });
}

/** 移除指定偏好忌口并落盘；同时留下单项删除墓碑，合并旧备份时不复活 */
export async function removePersonSocialPreference(
    plugin: Plugin,
    personDocId: string,
    prefId: string,
): Promise<PersonSocialPreferenceItem[]> {
    return withStoreLock(PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, async () => {
        const store = normalizeSocialPreferencesStoreForWrite(await loadJsonStrict(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY));
        const updated = removeSocialPreference(store, personDocId, prefId);
        if (JSON.stringify(updated) !== JSON.stringify(store)) {
            await saveJsonVerified(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, updated);
        }
        return updated.preferences[personDocId] ? [...updated.preferences[personDocId]] : [];
    });
}

/**
 * 受控回填：只把正文里仍存在、且未被墓碑删除的偏好补回存储；
 * 已删除项（单项墓碑/整人墓碑）一律忽略，读路径不再复活它们。
 */
export async function importPersonSocialPreferences(
    plugin: Plugin,
    personDocId: string,
    items: readonly PersonSocialPreferenceItem[],
): Promise<PersonSocialPreferenceItem[]> {
    if (!personDocId || items.length === 0) {
        return personDocId ? loadPersonSocialPreferences(plugin, personDocId) : [];
    }
    return withStoreLock(PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, async () => {
        const store = normalizeSocialPreferencesStoreForWrite(await loadJsonStrict(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY));
        const visible = filterDeletedSocialPreferences(store, personDocId, items);
        let next = store;
        for (const item of visible) {
            try { next = addSocialPreference(next, { ...item, personDocId }); }
            catch { /* 单项墓碑/坏条目：保持不复活 */ }
        }
        if (JSON.stringify(next) !== JSON.stringify(store)) {
            await saveJsonVerified(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, next);
        }
        return next.preferences[personDocId] ? [...next.preferences[personDocId]] : [];
    });
}

/** 迁移恢复合并：墓碑取并集、删除优先，返回受影响人物供逐人刷新详情区块 */
export async function mergeSocialPreferencesStore(
    plugin: Plugin,
    incoming: PersonSocialPreferencesStore,
): Promise<{ merged: number; skipped: number; removed: number; personDocIds: string[] }> {
    return withStoreLock(PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, async () => {
        const current = normalizeSocialPreferencesStoreForWrite(await loadJsonStrict(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY));
        const result = mergeSocialPreferencesStoreData(current, normalizeSocialPreferencesStoreForWrite(incoming));
        if (JSON.stringify(result.store) !== JSON.stringify(current)) {
            await saveJsonVerified(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, result.store);
        }
        return { merged: result.merged, skipped: result.skipped, removed: result.removed, personDocIds: result.personDocIds };
    });
}
