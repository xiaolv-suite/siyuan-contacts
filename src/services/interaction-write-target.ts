import type { Plugin } from "siyuan";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage.ts";
import { SETTINGS_REPAIR_LOCK_KEY } from "../data/settings-repair.ts";
import { normalizeInteractionWriteTarget, normalizeSettings, SETTINGS_STORAGE_KEY, type ContactsSettings, type InteractionWriteTarget } from "../domain/model.ts";

/**
 * 只更新互动写入位置，保留 settings 中其他可选字段（checkinItemId/rootPath 等）。
 * 走 settings 同一把锁，避免与字段修复/重绑互相覆盖。
 */
export async function saveInteractionWriteTarget(plugin: Plugin, target: InteractionWriteTarget): Promise<ContactsSettings> {
    const nextTarget = normalizeInteractionWriteTarget(target);
    return withStoreLock(SETTINGS_REPAIR_LOCK_KEY, async () => {
        const current = normalizeSettings(await loadJsonStrict(plugin, SETTINGS_STORAGE_KEY));
        if (!current) throw new Error("联系人设置缺失或格式无效，未切换互动写入位置");
        const updated: ContactsSettings = { ...current, interactionWriteTarget: nextTarget };
        await saveJsonVerified(plugin, SETTINGS_STORAGE_KEY, updated);
        return updated;
    });
}
