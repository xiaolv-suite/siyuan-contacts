import type { Plugin } from "siyuan";
import { loadJsonStrict, loadJson, saveJsonVerified, withStoreLock } from "./storage.ts";
import { VIEW_PREFERENCES_STORAGE_KEY } from "../domain/preferences.ts";
import { SETTINGS_STORAGE_KEY } from "../domain/model.ts";
import type { ViewPreferences } from "../domain/preferences";
import { applyPreferencePatch, decodeViewPreferences } from "../domain/preferences-concurrency.ts";
import type { PreferencePatch } from "../domain/preferences-concurrency";
import { readSyncOptInSeed, rememberSyncOptInSeed } from "./sync-reminder-log.ts";

/**
 * 判定首次升级前是否已有旧安装：
 * - 本地视图偏好文件存在但缺 syncOccasionsToCheckin 字段 → 旧安装（保留旧隐式 true）；
 * - 文件不存在时，若同插件数据目录已有联系人设置（前一版本初始化过）→ 老用户；否则首装新用户（默认 false）。
 * 首装判定写入设备本地种子，之后新装初始化出设置文件也不会被误判为老用户。
 */
async function detectLegacyInstall(plugin: Plugin): Promise<boolean> {
    const seeded = readSyncOptInSeed();
    if (seeded) return seeded === "legacy";
    let legacy = false;
    try {
        legacy = (await loadJson(plugin, SETTINGS_STORAGE_KEY)) !== null;
    } catch {
        legacy = false;
    }
    rememberSyncOptInSeed(legacy ? "legacy" : "new");
    return legacy;
}

export async function readViewPreferences(plugin: Plugin): Promise<ViewPreferences> {
    const raw = await loadJsonStrict(plugin, VIEW_PREFERENCES_STORAGE_KEY);
    if (raw === null || raw === "") {
        const legacy = await detectLegacyInstall(plugin);
        return decodeViewPreferences(null, { legacyImplicitSyncOptIn: legacy });
    }
    const legacyImplicit = typeof raw === "object" && raw !== null && !Array.isArray(raw)
        && typeof (raw as Record<string, unknown>).syncOccasionsToCheckin !== "boolean";
    return decodeViewPreferences(raw, { legacyImplicitSyncOptIn: legacyImplicit });
}

export async function writeViewPreferencePatch(plugin: Plugin, patch: PreferencePatch): Promise<ViewPreferences> {
    return withStoreLock(VIEW_PREFERENCES_STORAGE_KEY, async () => {
        const latest = await readViewPreferences(plugin);
        const next = applyPreferencePatch(latest, patch);
        if (next !== latest) await saveJsonVerified(plugin, VIEW_PREFERENCES_STORAGE_KEY, next);
        return next;
    });
}
