/**
 * T-P0-02c：业务级 sync-end / sync-fail 磁盘指纹热刷新。
 *
 * 思源同步结束（或失败回退）后，不无条件重载全部页面：
 * 1. 只对已登记基线且磁盘指纹确实变化的键触发刷新；
 * 2. 无变化时 0 重载、0 广播（幂等）；
 * 3. 变化时先回调业务刷新（名册失效、设置/偏好重读），成功后推进基线，避免下一次重复刷新。
 */
import type { Plugin } from "siyuan";
import {
    checkStorageDiskChanged,
    markStorageBaseline,
    type StorageConflictInfo,
} from "../data/storage.ts";
import { SETTINGS_STORAGE_KEY } from "../domain/model.ts";
import { VIEW_PREFERENCES_STORAGE_KEY } from "../domain/preferences.ts";

/** 同步结束需要巡检的插件自管 JSON 键。 */
export const SYNC_WATCHED_KEYS: readonly string[] = Object.freeze([
    SETTINGS_STORAGE_KEY,
    VIEW_PREFERENCES_STORAGE_KEY,
    "person-anniversaries.json",
    "person-cadences.json",
    "exchange-records.json",
    "follow-up-create-requests.json",
    "follow-ups.json",
    "gift-ideas.json",
    "interaction-events.json",
    "person-itineraries.json",
    "person-kinship.json",
    "person-lifecycle-stage.json",
    "occasions.json",
    "org-membership.json",
    "organization-default-seeds.json",
    "organization-operations.json",
    "organization-profiles.json",
    "person-aliases.json",
    "person-relationship-labels.json",
    "person-scratchpads.json",
    "person-projects.json",
    "person-promises.json",
    "person-registry.json",
    "reminder-dismissals.json",
    "managed-section-hashes.json",
    "managed-section-review.json",
    "self-identity.json",
    "person-social-preferences.json",
    "interaction-templates.json",
    "person-topics.json",
    "trash-bin.json",
    "contact-merge-snapshots.json",
    "lvct-migration-bundle",
    "migration-manifest.json",
    "person-origins.json",
    "relation-edge-meta.json",
    "settings-repair-checkpoint.json",
    "lvct:region-usage-frequency:v1",
    "lvct-duplicate-ignored-pairs-v1",
    "checkin-reconcile.json",
    "demo-people.json",
    "org-projection-checkpoints.json",
    "self-profile-checkpoint.json",
    "bridge-requests.json",
]);

export interface SyncHotRefreshResult {
    refreshedKeys: string[];
    unchangedKeys: string[];
}

export interface SyncHotRefreshOptions {
    watchedKeys?: readonly string[];
    isActive?: () => boolean;
    onRefresh?: (changes: readonly StorageConflictInfo[], changedKeys: readonly string[]) => void | Promise<void>;
}

/**
 * 执行一次同步结束指纹巡检；只有磁盘指纹确实变化的键才进入 onRefresh，
 * 成功后推进基线（再次调用幂等返回空 refreshedKeys）。
 */
export async function runSyncHotRefresh(
    plugin: Plugin,
    options: SyncHotRefreshOptions = {},
): Promise<SyncHotRefreshResult> {
    const watched = options.watchedKeys ?? SYNC_WATCHED_KEYS;
    const isActive = options.isActive ?? (() => true);
    if (!isActive()) return { refreshedKeys: [], unchangedKeys: [...watched] };
    const changes = await checkStorageDiskChanged(plugin, watched);
    const changedKeys = changes.map((change) => change.key);
    const changedSet = new Set(changedKeys);
    const unchangedKeys = watched.filter((key) => !changedSet.has(key));
    if (changes.length === 0) return { refreshedKeys: [], unchangedKeys };
    if (!isActive()) return { refreshedKeys: [], unchangedKeys };
    if (options.onRefresh) {
        await options.onRefresh(changes, changedKeys);
    }
    if (!isActive()) return { refreshedKeys: [], unchangedKeys };
    for (const change of changes) {
        markStorageBaseline(plugin, change.key, change.diskValue);
    }
    return { refreshedKeys: changedKeys, unchangedKeys };
}
