/**
 * 高德在线底图（JS API 2.0）本机凭据存储（P1）。
 *
 * 边界：
 * - 只使用浏览器 localStorage 的独立键（lvct:amap-js-key:v1 / lvct:amap-js-security-code:v1）；
 * - 与地址搜索用的 Web 服务 Key 存储模块（amap-key-storage.ts）严格隔离，互不复用；
 * - 纯前端只能明文保存在本机，不进入插件设置、偏好、迁移包、备份、导出或云同步；
 * - 任何读写清空异常都静默回退为空/失败结果，不抛错、不 console 回显凭据。
 */

export const AMAP_JS_KEY_STORAGE_KEY = "lvct:amap-js-key:v1";
export const AMAP_JS_SECURITY_CODE_STORAGE_KEY = "lvct:amap-js-security-code:v1";
export const AMAP_JS_CREDENTIAL_MAX_LENGTH = 128;

const SAFE_CREDENTIAL_RE = /^[A-Za-z0-9_-]+$/;

export interface AmapJsKeyStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

export interface AmapJsCredentials {
    key: string;
    securityCode: string;
}

export type AmapJsCredentialWriteError = "invalid-key" | "invalid-security-code" | "unavailable" | "write-failed";

export interface AmapJsCredentialWriteResult extends AmapJsCredentials {
    ok: boolean;
    error?: AmapJsCredentialWriteError;
}

/** 安全取得本机 localStorage；SSR、无权限或访问抛错时返回 null。 */
export function defaultAmapJsKeyStorage(): AmapJsKeyStorage | null {
    try {
        if (typeof localStorage === "undefined") return null;
        localStorage.getItem(AMAP_JS_KEY_STORAGE_KEY);
        return localStorage;
    } catch {
        return null;
    }
}

function normalizeCredential(raw: unknown): string {
    if (typeof raw !== "string") return "";
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > AMAP_JS_CREDENTIAL_MAX_LENGTH) return "";
    return SAFE_CREDENTIAL_RE.test(trimmed) ? trimmed : "";
}

/** 规范化并校验 Web 端 JS API Key：trim、1-128 位、仅 [A-Za-z0-9_-]；非法返回空串。 */
export function normalizeAmapJsKey(raw: unknown): string {
    return normalizeCredential(raw);
}

/** 规范化并校验安全密钥：trim、1-128 位、仅 [A-Za-z0-9_-]；非法返回空串。 */
export function normalizeAmapJsSecurityCode(raw: unknown): string {
    return normalizeCredential(raw);
}

/** 读取本机 JS API Key；缺失/非法/异常时返回空串。 */
export function readAmapJsKey(storage: AmapJsKeyStorage | null = defaultAmapJsKeyStorage()): string {
    if (!storage) return "";
    try {
        return normalizeAmapJsKey(storage.getItem(AMAP_JS_KEY_STORAGE_KEY));
    } catch {
        return "";
    }
}

/** 读取本机安全密钥；缺失/非法/异常时返回空串。 */
export function readAmapJsSecurityCode(storage: AmapJsKeyStorage | null = defaultAmapJsKeyStorage()): string {
    if (!storage) return "";
    try {
        return normalizeAmapJsSecurityCode(storage.getItem(AMAP_JS_SECURITY_CODE_STORAGE_KEY));
    } catch {
        return "";
    }
}

/** 同时读取本机 JS API Key 与可选安全密钥；不抛错。 */
export function readAmapJsCredentials(
    storage: AmapJsKeyStorage | null = defaultAmapJsKeyStorage(),
): AmapJsCredentials {
    return {
        key: readAmapJsKey(storage),
        securityCode: readAmapJsSecurityCode(storage),
    };
}

/**
 * 写入本机 Key 与可选安全密钥：
 * - 非法 Key / 非法安全密钥直接拒绝，不覆盖已有内容；
 * - securityCode 为空时清除已存安全密钥；
 * - 无 localStorage 或写入异常返回 ok=false，不抛错。
 */
export function writeAmapJsCredentials(
    keyRaw: unknown,
    securityCodeRaw: unknown,
    storage: AmapJsKeyStorage | null = defaultAmapJsKeyStorage(),
): AmapJsCredentialWriteResult {
    const key = normalizeAmapJsKey(keyRaw);
    if (!key) return { ok: false, key: "", securityCode: "", error: "invalid-key" };
    const rawSecurity = typeof securityCodeRaw === "string" ? securityCodeRaw.trim() : "";
    const securityCode = rawSecurity ? normalizeAmapJsSecurityCode(rawSecurity) : "";
    if (rawSecurity && !securityCode) {
        return { ok: false, key: "", securityCode: "", error: "invalid-security-code" };
    }
    if (!storage) return { ok: false, key: "", securityCode: "", error: "unavailable" };
    try {
        storage.setItem(AMAP_JS_KEY_STORAGE_KEY, key);
        if (securityCode) storage.setItem(AMAP_JS_SECURITY_CODE_STORAGE_KEY, securityCode);
        else storage.removeItem(AMAP_JS_SECURITY_CODE_STORAGE_KEY);
        return { ok: true, key, securityCode };
    } catch {
        return { ok: false, key: "", securityCode: "", error: "write-failed" };
    }
}

/** 清除本机保存的 Key 与安全密钥；失败静默。 */
export function clearAmapJsCredentials(storage: AmapJsKeyStorage | null = defaultAmapJsKeyStorage()): void {
    if (!storage) return;
    try {
        storage.removeItem(AMAP_JS_KEY_STORAGE_KEY);
        storage.removeItem(AMAP_JS_SECURITY_CODE_STORAGE_KEY);
    } catch {
        // 忽略：存储不可用时等同于未配置。
    }
}
