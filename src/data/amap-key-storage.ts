/**
 * 高德 Web 服务 Key 的设备本地存储（Phase 2B）。
 *
 * 为什么不用 view-preferences.json：该文件位于思源 data/storage/petal/，会随整库云同步；
 * Key 必须只留在当前设备的 localStorage，不进入云同步目录、迁移包或任何导出。
 */
import { normalizeAmapWebServiceKey } from "../domain/amap-search.ts";

export const AMAP_WEB_KEY_STORAGE_KEY = "lvct:amap-web-key:v1";

export interface AmapKeyStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

/** 安全取得浏览器/宿主 localStorage；SSR、无权限或抛错时返回 null。 */
export function defaultAmapKeyStorage(): AmapKeyStorage | null {
    try {
        if (typeof localStorage === "undefined") return null;
        // 触发一次读写权限探测，隐私模式下 getItem 可能抛错。
        localStorage.getItem(AMAP_WEB_KEY_STORAGE_KEY);
        return localStorage;
    } catch {
        return null;
    }
}

/** 读取本机 Key；任何异常/缺失都静默回退空串（= 不联网）。 */
export function readAmapWebServiceKey(storage: AmapKeyStorage | null = defaultAmapKeyStorage()): string {
    if (!storage) return "";
    try {
        return normalizeAmapWebServiceKey(storage.getItem(AMAP_WEB_KEY_STORAGE_KEY));
    } catch {
        return "";
    }
}

/** 写入本机 Key；空值等价于清空。返回实际保存的规范化值。 */
export function writeAmapWebServiceKey(
    raw: string | undefined | null,
    storage: AmapKeyStorage | null = defaultAmapKeyStorage(),
): string {
    const key = normalizeAmapWebServiceKey(raw);
    if (!storage) return "";
    try {
        if (!key) storage.removeItem(AMAP_WEB_KEY_STORAGE_KEY);
        else storage.setItem(AMAP_WEB_KEY_STORAGE_KEY, key);
        return key;
    } catch {
        return "";
    }
}

/** 清空本机 Key；失败静默（下次读取仍会回退空串）。 */
export function clearAmapWebServiceKey(storage: AmapKeyStorage | null = defaultAmapKeyStorage()): void {
    if (!storage) return;
    try {
        storage.removeItem(AMAP_WEB_KEY_STORAGE_KEY);
    } catch {
        // 忽略：无 storage 权限时等同于未配置 Key。
    }
}
