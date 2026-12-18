/**
 * 高德 JS API 2.0 官方 Loader 的动态加载模块（P1）。
 *
 * 边界与安全：
 * - 仅在用户主动开启在线底图且已保存本机 Key 后才被调用；未调用不创建任何 script；
 * - 唯一包含官方 Loader URL / 全局安全配置 / Loader 调用的源码模块；
 * - 用 document.createElement("script") 注入官方脚本，不直接发网络请求；
 * - 错误消息统一为通用文案，不回显 Key / 安全密钥 / URL，不 console 输出凭据；
 * - 并发调用去重并复用已注入脚本；脚本加载失败/超时会移除失败脚本，之后可手动重试；
 * - 安全配置只在本次仍持有该配置时清理，不破坏其它高德使用。
 */

export const AMAP_JS_LOADER_URL = "https://webapi.amap.com/loader.js";
export const AMAP_JS_LOADER_SCRIPT_ID = "lvct-amap-js-loader";
export const AMAP_JS_VERSION = "2.0";
export const AMAP_JS_DEFAULT_TIMEOUT_MS = 15000;
export const AMAP_JS_GENERIC_ERROR = "高德在线底图加载失败，请检查网络、Key/安全密钥或浏览器限制后重试";

/** 失败分类（仅内部/UI 提示用，不携带 Key、安全密钥或 URL） */
export type AmapJsFailureCode =
    | "network"
    | "timeout"
    | "key-type"
    | "security-code"
    | "domain"
    | "quota"
    | "load-failed"
    | "environment";

export interface AmapJsFailureInfo {
    code: AmapJsFailureCode;
    /** 仅保留大写错误码 token（已剔除 Key/安全密钥/URL），用于折叠区展示 */
    detail?: string;
}

export class AmapJsLoadError extends Error implements AmapJsFailureInfo {
    code: AmapJsFailureCode;
    detail?: string;

    constructor(code: AmapJsFailureCode = "load-failed", detail?: string) {
        super(AMAP_JS_GENERIC_ERROR);
        this.name = "AmapJsLoadError";
        this.code = code;
        if (detail) this.detail = detail;
    }
}

export interface AmapJsSecurityConfigLike {
    securityJsCode?: string;
    [key: string]: unknown;
}

export interface AmapJsNamespaceLike {
    Map: new (...args: any[]) => any;
    Marker: new (...args: any[]) => any;
    [key: string]: unknown;
}

export interface AmapJsLoaderLike {
    load(options: { key: string; version: string }): Promise<AmapJsNamespaceLike> | AmapJsNamespaceLike;
}

export interface AmapJsLoaderWindowLike {
    _AMapSecurityConfig?: AmapJsSecurityConfigLike;
    AMapLoader?: AmapJsLoaderLike;
    AMap?: AmapJsNamespaceLike;
    [key: string]: unknown;
}

export interface AmapJsLoaderScriptLike {
    id?: string;
    src?: string;
    async?: boolean;
    onload?: ((event?: unknown) => void) | null;
    onerror?: ((event?: unknown) => void) | null;
    parentNode?: { removeChild?(child: AmapJsLoaderScriptLike): unknown } | null;
    setAttribute?(name: string, value: string): void;
    remove?(): void;
}

interface AmapJsAppendableLike {
    appendChild(child: AmapJsLoaderScriptLike): unknown;
}

export interface AmapJsLoaderDocumentLike {
    createElement(tagName: string): AmapJsLoaderScriptLike;
    head?: AmapJsAppendableLike | null;
    body?: AmapJsAppendableLike | null;
}

export interface AmapJsLoaderEnvironment {
    window?: AmapJsLoaderWindowLike | null;
    document?: AmapJsLoaderDocumentLike | null;
    setTimeout?: (callback: () => void, ms: number) => unknown;
    clearTimeout?: (handle: unknown) => void;
}

export interface AmapJsLoadOptions {
    key: string;
    securityCode?: string;
    timeoutMs?: number;
    /** 仅用于测试/嵌入环境注入；默认使用全局 window/document/timer */
    env?: AmapJsLoaderEnvironment;
}

export interface AmapJsLoadResult {
    AMap: AmapJsNamespaceLike;
    /** 释放本次调用持有的安全配置引用（幂等；全部持有者释放且仍为本次配置时清理） */
    releaseSecurityConfig: () => void;
}

interface NormalizedEnvironment {
    window: AmapJsLoaderWindowLike | null;
    document: AmapJsLoaderDocumentLike | null;
    setTimeout?: (callback: () => void, ms: number) => unknown;
    clearTimeout?: (handle: unknown) => void;
}

interface FlightState {
    promise: Promise<AmapJsNamespaceLike>;
    acquire: () => () => void;
}

let injectedScript: AmapJsLoaderScriptLike | null = null;
let injectedWindow: AmapJsLoaderWindowLike | null = null;
let scriptLoadPromise: Promise<void> | null = null;
let inFlightFlight: FlightState | null = null;

function genericError(code: AmapJsFailureCode = "load-failed", detail?: string): AmapJsLoadError {
    return new AmapJsLoadError(code, detail);
}

function errorText(raw: unknown): string {
    if (!raw) return "";
    try {
        if (typeof raw === "string") return raw;
        const message = (raw as { message?: unknown })?.message;
        return typeof message === "string" ? message : String(raw);
    } catch {
        return "";
    }
}

function stripSecrets(text: string, secrets: readonly string[]): string {
    let out = text;
    for (const secret of secrets) {
        if (secret) out = out.split(secret).join(" ");
    }
    return out;
}

/** 仅提取大写错误码 token（如 INVALID_USER_KEY）；剔除密钥、URL 及其它自由文本。 */
function sanitizeErrorDetail(raw: unknown, secrets: readonly string[]): string | undefined {
    const text = stripSecrets(errorText(raw), secrets);
    if (!text) return undefined;
    const tokens = [...text.matchAll(/\b[A-Z][A-Z0-9_]{3,40}\b/g)].map((match) => match[0]);
    const unique = [...new Set(tokens)]
        .filter((token) => !secrets.some((secret) => secret && token.includes(secret)))
        .slice(0, 3);
    return unique.length ? unique.join(", ").slice(0, 120) : undefined;
}

function classifyLoadFailure(raw: unknown, secrets: readonly string[]): AmapJsFailureInfo {
    const text = stripSecrets(errorText(raw), secrets);
    const detail = sanitizeErrorDetail(raw, secrets);
    let code: AmapJsFailureCode = "load-failed";
    if (/SCODE|SECURITY_?CODE|INVALID_USER_SECURITY/i.test(text)) code = "security-code";
    else if (/USERKEY_PLAT_NOMATCH|INVALID_USER_KEY|KEY_TYPE|INVALID_USER_KEY_TYPE/i.test(text)) code = "key-type";
    else if (/DOMAIN|WHITELIST/i.test(text)) code = "domain";
    else if (/OVER_LIMIT|RATE_LIMIT|QUOTA|EXCEED/i.test(text)) code = "quota";
    else if (/TIMEOUT|TIMED_?OUT/i.test(text)) code = "timeout";
    else if (/NETWORK|FAILED_TO_FETCH|LOAD_?ERROR/i.test(text)) code = "network";
    return detail ? { code, detail } : { code };
}

function normalizeEnvironment(env?: AmapJsLoaderEnvironment): NormalizedEnvironment {
    const hasWindow = Boolean(env && Object.prototype.hasOwnProperty.call(env, "window"));
    const hasDocument = Boolean(env && Object.prototype.hasOwnProperty.call(env, "document"));
    return {
        window: hasWindow
            ? (env?.window ?? null)
            : (typeof window !== "undefined" ? (window as unknown as AmapJsLoaderWindowLike) : null),
        document: hasDocument
            ? (env?.document ?? null)
            : (typeof document !== "undefined" ? (document as unknown as AmapJsLoaderDocumentLike) : null),
        setTimeout: env?.setTimeout,
        clearTimeout: env?.clearTimeout,
    };
}

function normalizeTimeout(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value > 0
        ? value
        : AMAP_JS_DEFAULT_TIMEOUT_MS;
}

function scheduleTimeout(
    env: NormalizedEnvironment,
    callback: () => void,
    ms: number,
): { clear: () => void } {
    const set = env.setTimeout ?? (typeof setTimeout === "function" ? (fn: () => void, delay: number) => setTimeout(fn, delay) : undefined);
    const clear = env.clearTimeout ?? (typeof clearTimeout === "function" ? (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>) : undefined);
    let scheduled = false;
    let handle: unknown;
    if (set) {
        try {
            handle = set(callback, ms);
            scheduled = true;
        } catch {
            scheduled = false;
        }
    }
    return {
        clear() {
            if (!scheduled || !clear) return;
            scheduled = false;
            try {
                clear(handle);
            } catch {
                // 忽略清理异常
            }
        },
    };
}

/** 仅测试用：清空模块级脚本/并发状态（不触碰传入的 fake window 全局）。 */
export function resetAmapJsLoaderStateForTest(): void {
    injectedScript = null;
    injectedWindow = null;
    scriptLoadPromise = null;
    inFlightFlight = null;
}

function createSecurityLease(
    win: AmapJsLoaderWindowLike,
    securityCode: string,
): { acquire: () => () => void } {
    if (!securityCode) return { acquire: () => () => {} };
    let previous: AmapJsSecurityConfigLike | undefined;
    let previousCode: unknown;
    let hadPreviousCode = false;
    try {
        previous = win._AMapSecurityConfig;
        if (previous && typeof previous === "object") {
            hadPreviousCode = Object.prototype.hasOwnProperty.call(previous, "securityJsCode");
            previousCode = previous.securityJsCode;
        }
    } catch {
        previous = undefined;
    }
    const config: AmapJsSecurityConfigLike = {
        ...(previous && typeof previous === "object" ? previous : {}),
        securityJsCode: securityCode,
    };
    try {
        win._AMapSecurityConfig = config;
    } catch {
        // 无法设置全局配置时让后续 Loader 调用按统一错误失败
    }
    let refs = 0;
    let cleaned = false;
    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        try {
            const current = win._AMapSecurityConfig;
            if (current !== config) return;
            if (!current || typeof current !== "object") return;
            if (current.securityJsCode !== securityCode) return;
            if (hadPreviousCode) current.securityJsCode = String(previousCode);
            else delete current.securityJsCode;
            if (Object.keys(current).length === 0) {
                try {
                    delete win._AMapSecurityConfig;
                } catch {
                    win._AMapSecurityConfig = undefined;
                }
            }
        } catch {
            // 清理失败不抛出、不输出凭据
        }
    };
    return {
        acquire() {
            if (cleaned) return () => {};
            refs += 1;
            let released = false;
            return () => {
                if (released) return;
                released = true;
                refs -= 1;
                if (refs <= 0) cleanup();
            };
        },
    };
}

function detachScript(script: AmapJsLoaderScriptLike): void {
    try {
        const parent = script.parentNode;
        if (parent && typeof parent.removeChild === "function") {
            parent.removeChild(script);
            return;
        }
    } catch {
        // 继续尝试 script.remove()
    }
    try {
        script.remove?.();
    } catch {
        // 忽略
    }
}

function ensureLoaderScript(
    env: NormalizedEnvironment,
    timeoutMs: number,
    win: AmapJsLoaderWindowLike,
    doc: AmapJsLoaderDocumentLike,
): Promise<void> {
    if (win.AMapLoader && typeof win.AMapLoader.load === "function") {
        return Promise.resolve();
    }
    if (scriptLoadPromise) {
        if (injectedWindow === win) return scriptLoadPromise;
        // 不同窗口环境（测试/嵌入）：丢弃旧状态，按新环境重新注入
        injectedScript = null;
        injectedWindow = null;
        scriptLoadPromise = null;
    }
    const parent = doc.head ?? doc.body;
    if (!parent || typeof parent.appendChild !== "function") return Promise.reject(genericError("environment"));
    let script: AmapJsLoaderScriptLike;
    try {
        script = doc.createElement("script");
    } catch {
        return Promise.reject(genericError("environment"));
    }
    script.id = AMAP_JS_LOADER_SCRIPT_ID;
    script.async = true;
    script.src = AMAP_JS_LOADER_URL;
    try {
        script.setAttribute?.("data-lvct-amap-loader", "true");
    } catch {
        // 忽略
    }

    let resolveOuter: (() => void) | null = null;
    let rejectOuter: ((error: Error) => void) | null = null;
    const promise = new Promise<void>((resolve, reject) => {
        resolveOuter = resolve;
        rejectOuter = reject;
    });
    scriptLoadPromise = promise;
    injectedScript = script;
    injectedWindow = win;

    let settled = false;
    let timer: { clear: () => void } | null = null;
    const cleanupHandlers = () => {
        script.onload = null;
        script.onerror = null;
    };
    const finish = (ok: boolean, failureCode: AmapJsFailureCode = "network") => {
        if (settled) return;
        settled = true;
        timer?.clear();
        cleanupHandlers();
        if (ok) {
            injectedScript = script;
            injectedWindow = win;
            scriptLoadPromise = null;
            resolveOuter?.();
            return;
        }
        detachScript(script);
        if (injectedScript === script) injectedScript = null;
        injectedWindow = null;
        scriptLoadPromise = null;
        rejectOuter?.(genericError(failureCode));
    };
    script.onload = () => finish(true);
    script.onerror = () => finish(false, "network");
    timer = scheduleTimeout(env, () => finish(false, "timeout"), timeoutMs);
    try {
        parent.appendChild(script);
    } catch {
        finish(false, "environment");
    }
    return promise;
}

function withTimeout<T>(
    promise: Promise<T>,
    env: NormalizedEnvironment,
    timeoutMs: number,
): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        let done = false;
        const timer = scheduleTimeout(env, () => {
            if (done) return;
            done = true;
            reject(genericError("timeout"));
        }, timeoutMs);
        Promise.resolve(promise).then(
            (value) => {
                if (done) return;
                done = true;
                timer.clear();
                resolve(value);
            },
            (reason) => {
                if (done) return;
                done = true;
                timer.clear();
                reject(reason);
            },
        );
    });
}

async function runAmapJsLoad(
    key: string,
    securityCode: string,
    env: NormalizedEnvironment,
    timeoutMs: number,
): Promise<AmapJsNamespaceLike> {
    const win = env.window;
    const doc = env.document;
    if (!win || !doc) throw genericError("environment");
    await ensureLoaderScript(env, timeoutMs, win, doc);
    const loader = win.AMapLoader;
    if (!loader || typeof loader.load !== "function") throw genericError("load-failed");
    let loaded: unknown;
    try {
        loaded = await withTimeout(
            Promise.resolve().then(() => loader.load({ key, version: AMAP_JS_VERSION })),
            env,
            timeoutMs,
        );
    } catch (err) {
        if (err instanceof AmapJsLoadError) throw err;
        const secrets = [key, securityCode].filter(Boolean);
        const classified = classifyLoadFailure(err, secrets);
        throw genericError(classified.code, classified.detail);
    }
    const namespace = (loaded && typeof loaded === "object" ? loaded : win.AMap) as AmapJsNamespaceLike | undefined;
    if (!namespace || typeof namespace !== "object" || typeof namespace.Map !== "function") {
        throw genericError("load-failed");
    }
    return namespace;
}

/**
 * 动态加载高德 JS API 2.0：
 * - 校验必须有非空 Key；内部对并发调用去重，每个调用独立持有安全配置引用；
 * - 任何脚本/Loader/超时/命名空间失败统一拒绝为通用错误文案（不含 Key/URL）；
 *   错误对象附带 code（network/timeout/key-type/security-code/domain/quota/load-failed/environment）
 *   与仅含大写错误码 token 的 detail，供 UI 给出下一步提示并把原始错误码放折叠区。
 * - 成功结果需由调用方在关闭/卸载时调用 releaseSecurityConfig()。
 */
export function loadAmapJs(options: AmapJsLoadOptions): Promise<AmapJsLoadResult> {
    const key = typeof options?.key === "string" ? options.key.trim() : "";
    if (!key) return Promise.reject(genericError("environment"));
    const env = normalizeEnvironment(options?.env);
    const timeoutMs = normalizeTimeout(options?.timeoutMs);
    const securityCode = typeof options?.securityCode === "string" ? options.securityCode.trim() : "";
    const win = env.window;
    const doc = env.document;
    if (!win || !doc) return Promise.reject(genericError("environment"));

    let flight = inFlightFlight;
    if (!flight) {
        const lease = createSecurityLease(win, securityCode);
        const promise = runAmapJsLoad(key, securityCode, env, timeoutMs);
        const created: FlightState = { promise, acquire: lease.acquire };
        inFlightFlight = created;
        const clearFlight = () => {
            if (inFlightFlight === created) inFlightFlight = null;
        };
        promise.then(clearFlight, clearFlight);
        flight = created;
    }
    const release = flight.acquire();
    return flight.promise.then(
        (AMap) => ({ AMap, releaseSecurityConfig: release }),
        (error: unknown) => {
            release();
            if (error instanceof AmapJsLoadError) throw genericError(error.code, error.detail);
            throw genericError();
        },
    );
}
