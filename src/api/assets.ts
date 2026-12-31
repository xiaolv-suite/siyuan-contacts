/**
 * 工作区资源文件（assets）写入与回读。
 *
 * RM6：
 * - 新增图片先上传为思源资源文件，回读字节一致后才允许调用方切换引用；
 * - 上传或回读失败抛出可读错误，调用方保留原图/原引用；
 * - 本模块是唯一发送 `/api/asset/*` 请求的地方（api/ 边界）。
 */
import { isManagedAssetPath, splitEmbeddedImageDataUrl } from "../domain/media-reference.ts";

/** 单张图片写入资源文件的上限；头像/名片/Logo 压缩后远小于该值。 */
export const MAX_ASSET_IMAGE_BYTES = 8 * 1024 * 1024;
/** 资源上传/回读默认超时；避免宿主无响应时引用切换永久挂起。 */
export const ASSET_FETCH_TIMEOUT_MS = 15_000;

const EXTENSION_BY_MIME: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/svg+xml": "svg",
};

export interface UploadImageAssetOptions {
    /** 资源文件名前缀，便于在 `assets/` 中辨认来源；只保留安全字符。 */
    namePrefix?: string;
    /** 宿主/测试替换用；默认使用同源 fetch。 */
    fetchImpl?: typeof fetch;
    /** 单次上传/回读请求超时（毫秒），默认 ASSET_FETCH_TIMEOUT_MS。 */
    timeoutMs?: number;
}

async function fetchWithAbortTimeout(
    fetchImpl: typeof fetch,
    input: string,
    init: RequestInit,
    timeoutMs: number,
): Promise<Response> {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : ASSET_FETCH_TIMEOUT_MS;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (controller) {
        timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, effectiveTimeout);
    }
    try {
        return await fetchImpl(input, controller ? {...init, signal: controller.signal} : init);
    } catch (error) {
        if (timedOut) throw new Error(`请求超时（${effectiveTimeout}ms）`, { cause: error });
        throw error;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function safeNamePrefix(prefix: string | undefined): string {
    const cleaned = String(prefix ?? "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
    return (cleaned || "lvct-image").slice(0, 60);
}

function decodeBase64(base64: string): Uint8Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
}

/**
 * 解析 `/api/asset/upload` 的成功响应，返回受信任的资源相对路径。
 * 只接受 code=0、无错误文件、succMap 恰好一个值且形如 `assets/<安全文件名>` 的响应。
 */
export function decodeAssetUploadPath(payload: unknown): string {
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return "";
    const envelope = payload as Record<string, unknown>;
    if (envelope.code !== 0) return "";
    const data = envelope.data;
    if (typeof data !== "object" || data === null || Array.isArray(data)) return "";
    const record = data as Record<string, unknown>;
    if (Array.isArray(record.errFiles) && record.errFiles.length > 0) return "";
    const succMap = record.succMap;
    if (typeof succMap !== "object" || succMap === null || Array.isArray(succMap)) return "";
    const values = Object.values(succMap).filter((value): value is string => typeof value === "string");
    if (values.length !== 1) return "";
    const path = values[0].trim().replace(/^\/+/, "");
    return isManagedAssetPath(path) ? path : "";
}

/** GET 回读资源，要求 HTTP 成功且字节数与写入内容一致。 */
async function readBackAsset(path: string, expectedBytes: number, fetchImpl: typeof fetch, timeoutMs: number): Promise<void> {
    let response: Response;
    try {
        response = await fetchWithAbortTimeout(
            fetchImpl,
            encodeURI(`/${path}`) + `?rm6=${Date.now().toString(36)}`,
            { method: "GET", cache: "no-store" },
            timeoutMs,
        );
    } catch (error) {
        throw new Error(`资源回读失败，已保留原图：${errorMessage(error)}`, { cause: error });
    }
    if (!response.ok) {
        throw new Error(`资源回读失败（HTTP ${response.status}），已保留原图`);
    }
    const contentType = typeof response.headers?.get === "function" ? (response.headers.get("content-type") ?? "") : "";
    if (contentType && !/^image\//i.test(contentType) && !/^application\/octet-stream/i.test(contentType)) {
        throw new Error(`资源回读内容不是图片（${contentType}），已保留原图`);
    }
    let bytes: Uint8Array;
    try {
        bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
        throw new Error(`资源回读内容不完整，已保留原图：${errorMessage(error)}`, { cause: error });
    }
    if (expectedBytes >= 0 && bytes.byteLength !== expectedBytes) {
        throw new Error(`资源回读字节不一致（${bytes.byteLength}/${expectedBytes}），已保留原图`);
    }
    if (bytes.byteLength <= 0) throw new Error("资源回读为空，已保留原图");
}

/**
 * 上传内嵌图片为工作区资源文件，并在回读成功后才返回资源路径。
 * 任一步失败都会抛错且不返回路径；调用方必须保留原图/原引用。
 */
export async function uploadImageAsset(dataUrl: string, options: UploadImageAssetOptions = {}): Promise<string> {
    const decoded = splitEmbeddedImageDataUrl(dataUrl);
    if (!decoded) throw new Error("图片内容不是受支持的 data URL，未写入资源文件，已保留原图");
    const bytes = decodeBase64(decoded.base64);
    if (bytes.byteLength <= 0) throw new Error("图片内容为空，未写入资源文件，已保留原图");
    if (bytes.byteLength > MAX_ASSET_IMAGE_BYTES) throw new Error("图片超过资源文件大小上限，已保留原图");
    const fetchImpl = options.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
    if (!fetchImpl) throw new Error("当前环境不支持资源文件上传，已保留原图");

    const fileName = `${safeNamePrefix(options.namePrefix)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${EXTENSION_BY_MIME[decoded.mime] ?? "png"}`;
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const form = new FormData();
    form.append("assetsDirPath", "/assets/");
    form.append("file[]", new Blob([buffer], { type: decoded.mime }), fileName);

    let response: Response;
    const timeoutMs = options.timeoutMs ?? ASSET_FETCH_TIMEOUT_MS;
    try {
        response = await fetchWithAbortTimeout(fetchImpl, "/api/asset/upload", { method: "POST", body: form }, timeoutMs);
    } catch (error) {
        throw new Error(`图片写入资源文件失败，已保留原图：${errorMessage(error)}`, { cause: error });
    }
    let payload: unknown = null;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    if (!response.ok) throw new Error(`图片写入资源文件失败（HTTP ${response.status}），已保留原图`);
    const path = decodeAssetUploadPath(payload);
    if (!path) {
        const message = typeof payload === "object" && payload !== null && typeof (payload as { msg?: unknown }).msg === "string"
            ? (payload as { msg: string }).msg
            : "未返回受信任的资源路径";
        throw new Error(`图片写入资源文件失败（${message}），已保留原图`);
    }
    await readBackAsset(path, bytes.byteLength, fetchImpl, timeoutMs);
    return path;
}

/** 已有资源文件在切换引用前先回读核实；失败抛错，调用方保留原引用。 */
export async function verifyManagedAssetReadable(
    path: string,
    options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<void> {
    const clean = typeof path === "string" ? path.trim().replace(/^\/+/, "") : "";
    if (!isManagedAssetPath(clean)) throw new Error("资源路径不是受信任的工作区资源文件，未切换引用");
    const fetchImpl = options.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
    if (!fetchImpl) throw new Error("当前环境不支持资源文件回读，未切换引用");
    await readBackAsset(clean, -1, fetchImpl, options.timeoutMs ?? ASSET_FETCH_TIMEOUT_MS);
}
