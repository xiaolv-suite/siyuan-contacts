import type { Plugin } from "siyuan";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage.ts";
import { SETTINGS_REPAIR_LOCK_KEY } from "../data/settings-repair.ts";
import {
    isExternalBridgeProfileEnabled,
    isExternalBridgeWriteEnabled,
    normalizeSettings,
    SETTINGS_STORAGE_KEY,
    type ContactsSettings,
    type ExternalBridgeGatePatch,
} from "../domain/model.ts";

/**
 * 只更新服务桥的两项显式授权（扩展资料读取 / 写入），保留其余设置字段；
 * 缺省均关闭，false 不落盘，读时一律按 true 才生效。
 */
export async function saveExternalBridgeGate(plugin: Plugin, patch: ExternalBridgeGatePatch): Promise<ContactsSettings> {
    if (!patch || typeof patch !== "object") throw new Error("服务桥权限参数无效，未修改设置");
    return withStoreLock(SETTINGS_REPAIR_LOCK_KEY, async () => {
        const current = normalizeSettings(await loadJsonStrict(plugin, SETTINGS_STORAGE_KEY));
        if (!current) throw new Error("联系人设置缺失或格式无效，未修改服务桥权限");
        const profileEnabled = patch.profileEnabled === undefined
            ? isExternalBridgeProfileEnabled(current)
            : patch.profileEnabled === true;
        const writeEnabled = patch.writeEnabled === undefined
            ? isExternalBridgeWriteEnabled(current)
            : patch.writeEnabled === true;
        const updated = normalizeSettings({
            ...current,
            externalBridgeProfileEnabled: profileEnabled,
            externalBridgeWriteEnabled: writeEnabled,
        });
        if (!updated) throw new Error("联系人设置格式无效，未修改服务桥权限");
        await saveJsonVerified(plugin, SETTINGS_STORAGE_KEY, updated);
        return updated;
    });
}

/**
 * 只更新受控写入 MCP（lv_contacts_write）开关：默认关闭，仅字面 true 落盘；
 * 与 externalBridgeProfileEnabled / externalBridgeWriteEnabled 互不代替。
 */
export async function saveMcpWriteGate(plugin: Plugin, enabled: boolean): Promise<ContactsSettings> {
    return withStoreLock(SETTINGS_REPAIR_LOCK_KEY, async () => {
        const current = normalizeSettings(await loadJsonStrict(plugin, SETTINGS_STORAGE_KEY));
        if (!current) throw new Error("联系人设置缺失或格式无效，未修改 MCP 写入开关");
        const updated = normalizeSettings({ ...current, mcpWritesEnabled: enabled === true });
        if (!updated) throw new Error("联系人设置格式无效，未修改 MCP 写入开关");
        await saveJsonVerified(plugin, SETTINGS_STORAGE_KEY, updated);
        return updated;
    });
}
