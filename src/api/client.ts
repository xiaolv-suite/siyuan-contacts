/**
 * 内核 HTTP 传输层：api/ 目录是唯一允许发内核请求的地方。
 * 全部端点形状经 M0 spike 在 v3.8.5 真内核实证（scripts/spike/）。
 * CODE-02.6 API 边界：统一超时/取消与错误解码；仅登记的只读端点允许并发去重，
 * 仅传输失败可限次重试。写入不自动去重或重试，避免把未知结果变成重复数据。
 */
import { AsyncAbortError, AsyncTimeoutError, withTimeout } from "../shared/async";
import { newNodeId, validateDocumentTitle } from "../domain/format.ts";
import {
    EncryptedNotebookError,
    formatEncryptedNotebookBlocked,
    isEncryptedNotebookBlocked,
} from "../libs/lv-encrypted-notebook.ts";
import { parseAvIdFromBlockMarkdown } from "../domain/init-plan.ts";
import { createLinkedTimeoutSignal } from "../libs/core/lv-http.ts";
import { isHostReadOnly, hostReadOnlyMessage } from "../libs/core/lv-host-readonly";
import { t as runtimeText, tError } from "../shared/i18n-runtime";
import {
    assertKernelArray,
    assertKernelRecord,
    decodeKernelResponse,
    decodeNodeId,
    KernelProtocolError,
    KernelResponseError,
    KernelTransportError,
} from "./kernel-contract.ts";

export type {
    KernelDataState,
    KernelFailureKind,
    KernelResponse,
} from "./kernel-contract.ts";
export {
    assertKernelArray,
    assertKernelRecord,
    classifyKernelData,
    decodeKernelResponse,
    KernelError,
    KernelPermissionError,
    KernelProtocolError,
    KernelResponseError,
    KernelTransportError,
} from "./kernel-contract.ts";

/** 内核请求等待上限；宿主卡顿时以超时拒绝，用户可在界面重试（写入严禁自动重试） */
export const kernelConfig = { timeoutMs: 15_000 };

/**
 * 可注入的最小 HTTP 传输接口：默认实现走思源 SDK（桌面/移动行为不变）；
 * 无头 MCP / 测试可注入基于 HTTP + Token 的 `createHttpKernelTransport`，从而在
 * 不挂载 contact-facade-methods.ts 的前提下复用 src/domain/* 与 JSON 存储。
 */
export interface KernelTransport {
    /** 发送单次内核 API 请求，返回原始响应（通常为 { code, msg, data } 信封）。 */
    post(route: string, body: Record<string, unknown>, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<unknown>;
}

export interface HttpKernelTransportOptions {
    /** 思源内核地址，如 http://127.0.0.1:6806 */
    baseUrl: string;
    /** 思源 API Token（Authorization: Token <token>） */
    token: string;
    fetchImpl?: typeof fetch;
    headers?: Record<string, string>;
}

export function createHttpKernelTransport(options: HttpKernelTransportOptions): KernelTransport {
    const baseUrl = String(options.baseUrl ?? "").trim().replace(/\/+$/, "");
    const token = String(options.token ?? "").trim();
    if (!baseUrl) throw new Error("HTTP kernel transport requires baseUrl");
    if (!token) throw new Error("HTTP kernel transport requires Token");
    const fetchImpl = options.fetchImpl ?? (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : undefined);
    if (!fetchImpl) throw new Error("fetch is unavailable; cannot create HTTP kernel transport");
    const auth = /^Token\s+/i.test(token) ? token : `Token ${token}`;
    return {
        async post(route, body, requestOptions = {}) {
            const url = `${baseUrl}${route.startsWith("/") ? route : `/${route}`}`;
            const timeoutMs = typeof requestOptions.timeoutMs === "number" && requestOptions.timeoutMs > 0
                ? requestOptions.timeoutMs
                : kernelConfig.timeoutMs;
            const linked = createLinkedTimeoutSignal(requestOptions.signal, timeoutMs);
            const timeoutError = () => new KernelTransportError(route, new Error(`请求超时（${timeoutMs}ms）`));
            try {
                let response: Response;
                try {
                    response = await fetchImpl(url, {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            Authorization: auth,
                            ...(options.headers ?? {}),
                        },
                        body: JSON.stringify(body ?? {}),
                        signal: linked.signal,
                    });
                } catch (error) {
                    if (linked.timedOut()) throw timeoutError();
                    throw new KernelTransportError(route, error);
                }
                if (!response.ok) throw new KernelTransportError(route, `HTTP ${response.status}`);
                try {
                    return await response.json();
                } catch (error) {
                    if (linked.timedOut()) throw timeoutError();
                    throw new KernelTransportError(route, error);
                }
            } finally {
                linked.cleanup();
            }
        },
    };
}

let sdkAdapterPromise: Promise<KernelTransport> | null = null;

function importSiYuanSdkAdapter(): Promise<{ createSiYuanSdkTransport(): KernelTransport }> {
    return import("./siyuan-sdk-adapter");
}

/** 按需加载浏览器专用 SDK 适配器；无 `siyuan` 的 Node/Goja 环境在注入 HTTP 传输前不会触发。 */
function loadSiYuanSdkTransport(): Promise<KernelTransport> {
    if (!sdkAdapterPromise) {
        sdkAdapterPromise = importSiYuanSdkAdapter().then(
            (mod) => mod.createSiYuanSdkTransport(),
            (error) => {
                sdkAdapterPromise = null;
                throw error;
            },
        );
    }
    return sdkAdapterPromise;
}

// 模块初始化时即预加载适配器：首次内核请求无需额外等待动态模块解析；
// 无头/无 siyuan 环境下失败被吞掉并复位，仅在真正调用默认 SDK 传输时再抛出明确错误。
void loadSiYuanSdkTransport().catch(() => {
    sdkAdapterPromise = null;
});

function createLazySiYuanSdkTransport(): KernelTransport {
    return {
        post(route, body, options) {
            return loadSiYuanSdkTransport().then((transport) => transport.post(route, body, options));
        },
    };
}

const defaultSiYuanSdkTransport = createLazySiYuanSdkTransport();
let activeTransport: KernelTransport | null = null;

/** 注入传输层；传 null 恢复默认思源 SDK 传输。 */
export function setKernelTransport(transport: KernelTransport | null): void {
    activeTransport = transport;
}

export function getKernelTransport(): KernelTransport {
    return activeTransport ?? defaultSiYuanSdkTransport;
}

export function createDefaultKernelTransport(): KernelTransport {
    return createLazySiYuanSdkTransport();
}

/** 只允许明确的读取端点共享并发请求/进行一次传输失败重试。 */
const SAFE_READ_ROUTES = new Set([
    "/api/notebook/lsNotebooks",
    "/api/query/sql",
    "/api/av/renderAttributeView",
    "/api/av/getAttributeView",
    "/api/av/getAttributeViewItemIDsByBoundIDs",
]);
/** Non-content routes still used through kernelPost, explicitly kept outside notebook write admission. */
const NON_CONTENT_WRITE_ROUTES = new Set([
    "/api/ai/chat",
    "/api/ai/chatGPT",
    "/api/attr/getBlockAttrs",
    "/api/block/getBlockDOM",
    "/api/block/getBlockKramdown",
    "/api/block/getBlockInfo",
    "/api/block/getChildBlocks",
    "/api/export/exportMdContent",
    "/api/filetree/getIDsByHPath",
    "/api/filetree/listDocsByPath",
    "/api/notebook/createNotebook",
    "/api/notebook/getNotebookConf",
    "/api/notebook/openNotebook",
    "/api/sqlite/flushTransaction",
    "/api/template/renderSprig",
]);
const MAX_READ_TRANSPORT_RETRIES = 1;
const NODE_ID_RE = /^\d{14}-[a-z0-9]{7}$/;
const READ_RETRY_DELAY_MS = 80;
const SYNC_LOCK_RETRY_DELAYS_MS = [600, 1400] as const;
const SYNC_LOCK_MSG_RE = /正在应用同步改动|处理或取消恢复结束后可继续编辑|applying\s*sync|sync\s*(?:lock|in\s*progress)/i;
const inFlightReads = new Map<string, Promise<unknown>>();

function isSyncLockKernelEnvelope(response: unknown): boolean {
    if (typeof response !== "object" || response === null || Array.isArray(response)) return false;
    const rec = response as { code?: unknown; msg?: unknown };
    return rec.code === -1 && typeof rec.msg === "string" && SYNC_LOCK_MSG_RE.test(rec.msg);
}

function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    if (typeof value === "object" && value !== null) {
        const record = value as Record<string, unknown>;
        return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
    }
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new TypeError(tError("client.nonSerializableBody", "内核请求体包含不可序列化的值"));
    return encoded;
}

function isSafeRead(route: string, body: Record<string, unknown>): boolean {
    if (!SAFE_READ_ROUTES.has(route)) return false;
    // querySql is a general SQL transport. Only a single SELECT statement is
    // provably read-only here; callers using UPDATE/INSERT/CTE or multiple
    // statements get ordinary no-retry, no-dedupe semantics.
    if (route === "/api/query/sql") {
        const statement = body.stmt;
        return typeof statement === "string" && /^\s*SELECT\b/i.test(statement) && !statement.includes(";");
    }
    return true;
}

/** 宿主只读时仍放行的只读/非内容路由（写路由一律在发请求前拒绝）。 */
function isHostReadOnlyAllowedRoute(route: string, body: Record<string, unknown>): boolean {
    if (isSafeRead(route, body)) return true;
    return NON_CONTENT_WRITE_ROUTES.has(route) && route !== "/api/notebook/createNotebook";
}

function hostReadOnlyError(): Error {
    return new Error(hostReadOnlyMessage((key, fallback) => runtimeText(key, fallback)));
}

function waitBeforeRetry(route: string, delayMs: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new AsyncAbortError(route));
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", abort);
            resolve();
        }, delayMs);
        const abort = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
            reject(new AsyncAbortError(route));
        };
        signal?.addEventListener("abort", abort, { once: true });
    });
}

export interface KernelPostOptions<T> {
    timeoutMs?: number;
    signal?: AbortSignal;
    /** Freshness-sensitive callers can bypass in-flight sharing while keeping retry/timeout policy. */
    dedupe?: boolean;
    decode?: (data: unknown) => T;
}

function kernelPost<T>(
    route: string,
    body: Record<string, unknown> = {},
    options: KernelPostOptions<T> = {},
): Promise<T> {
    if (options.signal?.aborted) return Promise.reject(new AsyncAbortError(route));
    const timeoutMs = options.timeoutMs ?? kernelConfig.timeoutMs;
    const safeRead = isSafeRead(route, body);
    if (!isHostReadOnlyAllowedRoute(route, body) && isHostReadOnly()) {
        return Promise.reject(hostReadOnlyError());
    }
    // A caller-supplied signal belongs to that consumer. It cannot safely control a
    // request shared with other readers, so signalled reads stay independent.
    const canShareRead = safeRead && options.dedupe !== false && !options.signal;
    const sendOnce = () => getKernelTransport().post(route, body, { timeoutMs, signal: options.signal });

    // SDK transport shims used by unit tests and isolated previews do not expose
    // the live SiYuan websocket. The production host does, and always runs the
    // admission check before sending any non-read request.
    const writeAdmission = isSafeRead(route, body) || !hasSiYuanRuntime()
        ? Promise.resolve()
        : assertWriteAdmission(route, body);

    const sendWithPolicy = async (): Promise<unknown> => {
        await writeAdmission;
        const deadline = Date.now() + timeoutMs;
        let attempt = 0;
        let syncLockAttempt = 0;
        while (true) {
            const remainingMs = deadline - Date.now();
            if (remainingMs <= 0) throw new AsyncTimeoutError(route, timeoutMs);
            try {
                const response = await withTimeout(sendOnce, remainingMs, route, { signal: options.signal });
                if (isSyncLockKernelEnvelope(response) && syncLockAttempt < SYNC_LOCK_RETRY_DELAYS_MS.length) {
                    const syncDelay = Math.min(
                        SYNC_LOCK_RETRY_DELAYS_MS[syncLockAttempt] ?? 600,
                        Math.max(0, deadline - Date.now()),
                    );
                    if (syncDelay > 0) {
                        syncLockAttempt += 1;
                        await waitBeforeRetry(route, syncDelay, options.signal);
                        continue;
                    }
                }
                return response;
            } catch (error) {
                if (!safeRead || !(error instanceof KernelTransportError) || attempt >= MAX_READ_TRANSPORT_RETRIES) throw error;
                attempt += 1;
                const delay = Math.min(READ_RETRY_DELAY_MS, Math.max(0, deadline - Date.now()));
                if (delay <= 0) throw error;
                await waitBeforeRetry(route, delay, options.signal);
            }
        }
    };

    let rawRequest: Promise<unknown>;
    let key: string | undefined;
    if (canShareRead) {
        key = `${route}\n${timeoutMs}\n${canonicalJson(body)}`;
        const existing = inFlightReads.get(key);
        if (existing) rawRequest = existing;
        else {
            rawRequest = sendWithPolicy();
            inFlightReads.set(key, rawRequest);
            void rawRequest.finally(() => {
                if (inFlightReads.get(key!) === rawRequest) inFlightReads.delete(key!);
            }).catch(() => undefined);
        }
    } else {
        rawRequest = sendWithPolicy();
    }

    // Each caller owns its cancellation; aborting one consumer must not cancel a read
    // shared with another consumer. fetchPost itself has no cancellation API, so a
    // timeout/abort only ends this caller's wait; the host operation may still finish.
    return withTimeout(() => rawRequest, timeoutMs, route, { signal: options.signal }).then((response) => {
        const envelope = decodeKernelResponse<T>(route, response);
        return options.decode ? options.decode(envelope.data) : envelope.data;
    });
}

function decodeNotebookList(route: string, data: unknown): NotebookMeta[] {
    const record = assertKernelRecord(route, data);
    const notebooks = assertKernelArray<unknown>(route, record.notebooks);
    if (notebooks.some((notebook) => {
        if (typeof notebook !== "object" || notebook === null || Array.isArray(notebook)) return true;
        const candidate = notebook as Record<string, unknown>;
        return typeof candidate.id !== "string" || typeof candidate.name !== "string";
    })) {
        throw new KernelProtocolError(route, tError("client.protocolNotebooksShape", "{route} 返回异常形状（notebooks 项缺 id/name）", { route }));
    }
    return notebooks.map((notebook) => toNotebookMeta(notebook as Record<string, unknown>));
}

function decodeString(route: string, data: unknown): string {
    if (typeof data !== "string") {
        throw new KernelProtocolError(route, tError("client.protocolNotString", "{route} 返回异常形状（非字符串）", { route }));
    }
    return data;
}

function decodeDocumentExport(route: string, data: unknown): { hPath: string; content: string } {
    const record = assertKernelRecord(route, data);
    if (typeof record.hPath !== "string" || typeof record.content !== "string") {
        throw new KernelProtocolError(route, tError("client.protocolExportShape", "{route} 返回异常形状（缺 hPath/content）", { route }));
    }
    return { hPath: record.hPath, content: record.content };
}

function decodeStringMap(route: string, data: unknown): Record<string, string> {
    const record = assertKernelRecord(route, data);
    /* 思源不同版本对 getAttributeViewItemIDsByBoundIDs 有两种成功形状：
       直接返回 {boundId: itemId}，或包在 itemIDsByBoundBlockIDs 下。 */
    const mapping = assertKernelRecord(route, Object.hasOwn(record, "itemIDsByBoundBlockIDs")
        ? record.itemIDsByBoundBlockIDs
        : record);
    for (const value of Object.values(mapping)) {
        if (typeof value !== "string") throw new KernelProtocolError(route, tError("client.protocolStringMapShape", "{route} 返回异常形状（映射值非字符串）", { route }));
    }
    return mapping as Record<string, string>;
}

function decodeArray<T>(route: string, data: unknown): T[] {
    return assertKernelArray<T>(route, data);
}

export {
    decodeArray,
    decodeDocumentExport,
    decodeNodeId,
    decodeNotebookList,
    decodeString,
    decodeStringMap,
};

export { newNodeId };

/* ---------- notebook / filetree ---------- */

export interface NotebookMeta {
    id: string;
    name: string;
    /** 思源加密笔记本在重启后处于 closed=true（密码未输入则锁定），内核不索引其块到 SQL。 */
    closed?: boolean;
    /** 3.9 起 lsNotebooks 返回的加密标记；保留 false 以确认普通笔记本。 */
    encrypted?: boolean;
    /** 3.9 起 lsNotebooks 返回的解锁标记；仅在明确为 true 时保留。 */
    unlocked?: boolean;
    /** 3.9 起 lsNotebooks 返回的加密状态（Locked/Unlocked/Unlocking/Locking）。 */
    state?: string;
}

/** lsNotebooks 原始条目 → 准入视图：只保留布尔/非空字符串形态，避免脏值参与加密判定。 */
export function toNotebookMeta(raw: Record<string, unknown>): NotebookMeta {
    const notebook: NotebookMeta = { id: String(raw.id), name: String(raw.name) };
    if (typeof raw.closed === "boolean") notebook.closed = raw.closed;
    if (typeof raw.encrypted === "boolean") notebook.encrypted = raw.encrypted;
    if (typeof raw.unlocked === "boolean") notebook.unlocked = raw.unlocked;
    if (typeof raw.state === "string" && raw.state.trim()) notebook.state = raw.state.trim();
    return notebook;
}

export async function listNotebooks(
    options: Pick<KernelPostOptions<NotebookMeta[]>, "dedupe" | "signal" | "timeoutMs"> = {},
): Promise<NotebookMeta[]> {
    return kernelPost("/api/notebook/lsNotebooks", {}, { ...options, decode: (data) => decodeNotebookList("/api/notebook/lsNotebooks", data) });
}

/** 打开关闭的笔记本（加密笔记本输入密码后由内核自动解锁并开始索引）。 */
export async function openNotebook(notebookId: string): Promise<void> {
    await kernelPost("/api/notebook/openNotebook", { notebook: notebookId });
}

/** 思源在部分版本下 createNotebook 的返回值不是 ID，创建后统一重新列表获取（spike 结论） */
export async function createNotebook(name: string): Promise<NotebookMeta> {
    const existing = (await listNotebooks()).find((notebook) => notebook.name === name);
    if (existing) throw new Error(tError("client.notebookExists", "已存在同名笔记本「{name}」", { name }));
    await kernelPost<unknown>("/api/notebook/createNotebook", { name });
    const created = (await listNotebooks()).find((notebook) => notebook.name === name);
    if (!created) throw new Error(tError("client.notebookMissingAfterCreate", "笔记本「{name}」创建后未在列表中出现", { name }));
    return created;
}

/**
 * SiYuan 3.8.8+/3.8.9 真内核实证：
 * 1) 刚启动或 createNotebook 后异步初始化 docMetadata，短暂返回 code=-1 "document metadata is not ready"；
 * 2) 3.8.9 起对父路径尚不存在的多级 hPath（如 "/人脉/张三"）直接调 createDocWithMd，内核自动补建父级时
 *    因父级 docMetadata 尚未刷入索引会持续返回 "document metadata is not ready"（零落盘）。
 * 正常路径零额外请求；仅在命中该明确拒绝错误时按需逐级确保父文档就绪并重试。
 */
async function ensureAncestorHPathsReady(notebookId: string, hPath: string): Promise<void> {
    const segments = hPath.split("/").map((s) => s.trim()).filter(Boolean);
    if (segments.length <= 1) return;
    let prefix = "";
    for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i];
        prefix += `/${seg}`;
        const ids = await kernelPost<string[]>("/api/filetree/getIDsByHPath", { notebook: notebookId, path: prefix }, {
            decode: (data) => Array.isArray(data) ? data.filter((item): item is string => typeof item === "string") : [],
        });
        if (ids.length === 0) {
            await retryWhileDocMetadataNotReady(() =>
                kernelPost("/api/filetree/createDocWithMd", { notebook: notebookId, path: prefix, markdown: `# ${seg}\n\n` }, {
                    decode: (data) => decodeNodeId("/api/filetree/createDocWithMd", data),
                }),
            );
            await kernelPost("/api/sqlite/flushTransaction").catch(() => undefined);
        }
    }
}

export async function retryWhileDocMetadataNotReady<T>(
    operation: () => Promise<T>,
    onNotReady?: (attempt: number) => Promise<void>,
): Promise<T> {
    const MAX_ATTEMPTS = 20;
    for (let attempt = 1; ; attempt++) {
        try {
            return await operation();
        } catch (error) {
            const notReady = error instanceof KernelResponseError
                && /document metadata is not ready/i.test(error.responseMessage ?? "");
            if (!notReady || attempt >= MAX_ATTEMPTS) throw error;
            await new Promise((resolve) => setTimeout(resolve, Math.min(400, 100 * attempt)));
            if (onNotReady) await onNotReady(attempt);
        }
    }
}

/** 写入前的每项准入读最多等待 1.2 秒；超时停止写入，调用方可显式重试。 */
const ENCRYPTED_WRITE_CHECK_TIMEOUT_MS = 1200;

export class ContactWriteAdmissionError extends Error {
    constructor(action: string, detail: string, options?: ErrorOptions) {
        super(tError("admission.notVerified", "{action}前未能核实目标笔记本（{detail}），已停止写入，请检查后重试。", { action, detail }), options);
        this.name = "ContactWriteAdmissionError";
    }
}

export { EncryptedNotebookError };

function isKernel38ForWriteAdmission(): boolean {
    const version = typeof window !== "undefined"
        ? (window as unknown as { siyuan?: { config?: { system?: { kernelVersion?: unknown } } } }).siyuan?.config?.system?.kernelVersion
        : undefined;
    return typeof version === "string" && /^3\.8(?:\.|$)/.test(version.trim());
}

function hasSiYuanRuntime(): boolean {
    if (typeof window === "undefined") return false;
    const runtime = (window as unknown as { siyuan?: unknown }).siyuan;
    return typeof runtime === "object" && runtime !== null;
}

export function isKernel38WriteCompatibilityMode(): boolean {
    return isKernel38ForWriteAdmission();
}

function writeAdmissionFailure(action: string, detail: string, cause?: unknown): ContactWriteAdmissionError {
    return new ContactWriteAdmissionError(action, detail, cause === undefined ? undefined : { cause });
}

async function readNotebooksForWrite(action: string): Promise<NotebookMeta[]> {
    try {
        return await listNotebooks({ dedupe: false, timeoutMs: ENCRYPTED_WRITE_CHECK_TIMEOUT_MS });
    } catch (error) {
        throw writeAdmissionFailure(action, tError("admission.detail.notebookListFailed", "清单读取失败或超时"), error);
    }
}

async function assertNotebooksWritableForWrite(notebookIDs: readonly string[], action: string): Promise<void> {
    const ids = [...new Set(notebookIDs.map((id) => String(id ?? "").trim()).filter(Boolean))];
    if (ids.length === 0) throw writeAdmissionFailure(action, tError("admission.detail.notebookIdMissing", "目标笔记本 ID 缺失"));
    const notebooks = await readNotebooksForWrite(action);
    for (const notebookID of ids) {
        const matches = notebooks.filter((notebook) => notebook.id === notebookID);
        if (matches.length !== 1) throw writeAdmissionFailure(action, tError("admission.detail.notebookNotFound", "笔记本 {notebookId} 不存在或身份重复", { notebookId: notebookID }));
        const notebook = matches[0];
        if (isEncryptedNotebookBlocked(notebook)) {
            const name = notebook.name || notebookID;
            throw new EncryptedNotebookError(name, formatEncryptedNotebookBlocked(name, { action }));
        }
        const explicitlyPlain = notebook.encrypted === false || notebook.state?.toLowerCase() === "normal";
        if (!explicitlyPlain && !isKernel38ForWriteAdmission()) {
            throw writeAdmissionFailure(action, tError("admission.detail.notebookEncryptionUnconfirmed", "笔记本 {notebook} 的加密状态未确认", { notebook: notebook.name || notebookID }));
        }
    }
}

type AdmissionBlock = { id: string; box: string; type: string; parent_id?: string; markdown?: string };
/** 写入准入主键 IN 查询分片上限（≤64，附显式 LIMIT，避免内核默认截断与变量上限）。 */
const WRITE_ADMISSION_ID_CHUNK = 64;

async function readBlocksForWrite(stmt: string, action: string): Promise<AdmissionBlock[]> {
    try {
        const rows = await querySql<unknown>(stmt, { dedupe: false, timeoutMs: ENCRYPTED_WRITE_CHECK_TIMEOUT_MS });
        return rows.map((raw) => {
            const row = assertKernelRecord("/api/query/sql", raw);
            if (typeof row.id !== "string" || !NODE_ID_RE.test(row.id)
                || typeof row.box !== "string" || !row.box.trim() || typeof row.type !== "string" || !row.type) {
                throw new KernelProtocolError("/api/query/sql", tError("client.admissionBlockInfoInvalid", "写入目标的块归属信息异常"));
            }
            return {
                id: row.id,
                box: row.box,
                type: row.type,
                ...(typeof row.parent_id === "string" ? { parent_id: row.parent_id } : {}),
                ...(typeof row.markdown === "string" ? { markdown: row.markdown } : {}),
            };
        });
    } catch (error) {
        throw writeAdmissionFailure(action, tError("admission.detail.blockOwnershipReadFailed", "块归属读取失败或超时"), error);
    }
}

/**
 * 刚创建的块可能尚未进入 blocks 索引；以 flushTransaction 为栅栏做有界重试，
 * 但最终仍要求每个块唯一命中，绝不放宽归属核实。
 */
async function readBlocksWithIndexRetry(
    stmt: string,
    requiredIDs: readonly string[],
    action: string,
): Promise<AdmissionBlock[]> {
    const ids = [...new Set(requiredIDs)];
    let rows = await readBlocksForWrite(stmt, action);
    for (let attempt = 0; attempt < 3; attempt++) {
        if (ids.every((id) => rows.filter((row) => row.id === id).length === 1)) return rows;
        await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)));
        await kernelPost("/api/sqlite/flushTransaction").catch(() => undefined);
        rows = await readBlocksForWrite(stmt, action);
    }
    return rows;
}

async function readBlocksByIdChunks(ids: readonly string[], action: string): Promise<AdmissionBlock[]> {
    const uniqueIds = [...new Set(ids)];
    const rows: AdmissionBlock[] = [];
    for (let i = 0; i < uniqueIds.length; i += WRITE_ADMISSION_ID_CHUNK) {
        const chunk = uniqueIds.slice(i, i + WRITE_ADMISSION_ID_CHUNK);
        const stmt = `SELECT id, box, type FROM blocks WHERE id IN (${chunk.map((id) => `'${id}'`).join(", ")}) LIMIT ${chunk.length}`;
        rows.push(...await readBlocksWithIndexRetry(stmt, chunk, action));
    }
    return rows;
}

export async function assertBlocksWritableForWrite(blockIDs: readonly string[], action: string, requiredType?: string): Promise<void> {
    if (isHostReadOnly()) throw hostReadOnlyError();
    if (!hasSiYuanRuntime()) return;
    const ids = [...new Set(blockIDs.map((id) => String(id ?? "").trim()).filter(Boolean))];
    if (ids.length === 0 || ids.some((id) => !NODE_ID_RE.test(id))) {
        throw writeAdmissionFailure(action, tError("admission.detail.blockIdInvalid", "块 ID 缺失或格式异常"));
    }
    const rows = await readBlocksByIdChunks(ids, action);
    const notebooks: string[] = [];
    for (const id of ids) {
        const matches = rows.filter((row) => row.id === id);
        if (matches.length !== 1 || (requiredType && matches[0].type !== requiredType)) {
            throw writeAdmissionFailure(action, tError("admission.detail.blockMismatch", "块 {id} 不存在、身份重复或类型不符", { id }));
        }
        notebooks.push(matches[0].box);
    }
    await assertNotebooksWritableForWrite(notebooks, action);
}

export async function assertNotebookWritableForWrite(notebookID: string, action: string): Promise<void> {
    if (isHostReadOnly()) throw hostReadOnlyError();
    if (!hasSiYuanRuntime()) return;
    await assertNotebooksWritableForWrite([notebookID], action);
}

async function lookupAttributeViewNotebook(avID: string, expectedCarrierID: string | undefined, action: string): Promise<string> {
    if (!NODE_ID_RE.test(avID)) throw writeAdmissionFailure(action, tError("admission.detail.avIdInvalid", "AV ID 格式异常"));
    const carrierStatement = `SELECT id, box, type, parent_id, markdown FROM blocks WHERE type = 'av' AND markdown LIKE '%data-av-id="${avID}"%' ORDER BY id LIMIT 64`;
    let rows = await readBlocksForWrite(carrierStatement, action);
    // 新建数据库块时 markdown 可能晚于事务提交才进入索引；只对“暂时查不到”做有界等待，
    // 一旦出现多个载体立即按身份不明拒绝。
    for (let attempt = 0; attempt < 3 && rows.length === 0; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)));
        await kernelPost("/api/sqlite/flushTransaction").catch(() => undefined);
        rows = await readBlocksForWrite(carrierStatement, action);
    }
    const carriers = rows.filter((row) => row.type === "av" && row.parent_id
        && parseAvIdFromBlockMarkdown(row.markdown) === avID
        && (!expectedCarrierID || row.id === expectedCarrierID));
    if (carriers.length !== 1 || !carriers[0].parent_id) {
        throw writeAdmissionFailure(action, tError("admission.detail.avCarrierUnverified", "AV 载体或宿主身份未核实"));
    }
    const carrier = carriers[0];
    const hostID = carrier.parent_id;
    if (!hostID) throw writeAdmissionFailure(action, tError("admission.detail.avCarrierUnverified", "AV 载体或宿主身份未核实"));
    const hosts = await readBlocksWithIndexRetry(
        `SELECT id, box, type FROM blocks WHERE id = '${hostID}'`,
        [hostID],
        action,
    );
    if (hosts.length !== 1 || hosts[0].type !== "d" || hosts[0].box !== carrier.box) {
        throw writeAdmissionFailure(action, tError("admission.detail.avHostNotebookMismatch", "AV 宿主与载体笔记本不一致"));
    }
    return carrier.box;
}

async function assertAttributeViewRowsWritable(body: Record<string, unknown>, action: string): Promise<void> {
    const srcs = body.srcs;
    if (!Array.isArray(srcs) || srcs.length === 0) throw writeAdmissionFailure(action, tError("admission.detail.bindDocsMissing", "待绑定文档列表缺失"));
    const ids = srcs.map((source) => {
        if (typeof source !== "object" || source === null || Array.isArray(source)) return "";
        return String((source as Record<string, unknown>).id ?? "").trim();
    });
    await assertBlocksWritableForWrite(ids, action, "d");
}

async function assertWriteAdmission(route: string, body: Record<string, unknown>): Promise<void> {
    if (isHostReadOnly()) throw hostReadOnlyError();
    const action = runtimeText("err.admission.action.genericWrite", "写入");
    switch (route) {
        case "/api/filetree/createDocWithMd":
        case "/api/filetree/createDailyNote":
            await assertNotebooksWritableForWrite([String(body.notebook ?? "")], route.includes("createDailyNote")
                ? runtimeText("err.admission.action.createDiary", "创建日记")
                : runtimeText("err.admission.action.createDoc", "创建文档"));
            return;
        case "/api/filetree/renameDoc": {
            const notebookID = String(body.notebook ?? "");
            const physicalPath = String(body.path ?? "");
            const docID = /(?:^|\/)(\d{14}-[a-z0-9]{7})\.sy$/.exec(physicalPath)?.[1] ?? "";
            if (!docID) throw writeAdmissionFailure(runtimeText("err.admission.action.renameDoc", "改名文档"), tError("admission.detail.docPathUnverified", "文档路径未核实"));
            const rows = await readBlocksWithIndexRetry(`SELECT id, box, type FROM blocks WHERE id = '${docID}'`, [docID], runtimeText("err.admission.action.renameDoc", "改名文档"));
            if (rows.length !== 1 || rows[0].type !== "d" || rows[0].box !== notebookID) {
                throw writeAdmissionFailure(runtimeText("err.admission.action.renameDoc", "改名文档"), tError("admission.detail.docNotebookMismatch", "文档与目标笔记本归属不一致"));
            }
            await assertNotebooksWritableForWrite([notebookID], runtimeText("err.admission.action.renameDoc", "改名文档"));
            return;
        }
        case "/api/filetree/moveDocs": {
            const paths = body.fromPaths;
            if (!Array.isArray(paths) || paths.length === 0) throw writeAdmissionFailure(runtimeText("err.admission.action.moveDocs", "移动文档"), tError("admission.detail.sourceDocsMissing", "来源文档缺失"));
            const ids = paths.map((value) => typeof value === "string" ? /(?:^|\/)(\d{14}-[a-z0-9]{7})\.sy$/.exec(value)?.[1] ?? "" : "");
            if (ids.some((id) => !id)) throw writeAdmissionFailure(runtimeText("err.admission.action.moveDocs", "移动文档"), tError("admission.detail.sourceDocPathUnverified", "来源文档路径未核实"));
            const rows = await readBlocksByIdChunks(ids, runtimeText("err.admission.action.moveDocs", "移动文档"));
            if (ids.some((id) => rows.filter((row) => row.id === id).length !== 1 || rows.find((row) => row.id === id)?.type !== "d")) {
                throw writeAdmissionFailure(runtimeText("err.admission.action.moveDocs", "移动文档"), tError("admission.detail.sourceDocOwnershipUnverified", "来源文档归属未核实"));
            }
            const toNotebook = String(body.toNotebook ?? "").trim();
            const toPath = String(body.toPath ?? "").trim();
            if (toPath !== "/") {
                const parentID = /^\/(?:\d{14}-[a-z0-9]{7}\/)*(\d{14}-[a-z0-9]{7})\.sy$/.exec(toPath)?.[1] ?? "";
                if (!parentID) throw writeAdmissionFailure(runtimeText("err.admission.action.moveDocs", "移动文档"), tError("admission.detail.targetParentPathUnverified", "目标父文档路径未核实"));
                const parents = await readBlocksWithIndexRetry(`SELECT id, box, type FROM blocks WHERE id = '${parentID}'`, [parentID], runtimeText("err.admission.action.moveDocs", "移动文档"));
                if (parents.length !== 1 || parents[0].type !== "d" || parents[0].box !== toNotebook) {
                    throw writeAdmissionFailure(runtimeText("err.admission.action.moveDocs", "移动文档"), tError("admission.detail.targetParentNotebookMismatch", "目标父文档与目标笔记本归属不一致"));
                }
            }
            await assertNotebooksWritableForWrite([...rows.map((row) => row.box), toNotebook], runtimeText("err.admission.action.moveDocs", "移动文档"));
            return;
        }
        case "/api/block/insertBlock":
        case "/api/block/appendBlock": {
            const parentID = String(body.parentID ?? "").trim();
            const previousID = String(body.previousID ?? "").trim();
            if (!previousID) {
                await assertBlocksWritableForWrite([parentID], runtimeText("err.admission.action.appendBlock", "追加内容块"));
                return;
            }
            if (parentID === previousID || !NODE_ID_RE.test(parentID) || !NODE_ID_RE.test(previousID)) {
                throw writeAdmissionFailure(runtimeText("err.admission.action.appendBlock", "追加内容块"), tError("admission.detail.parentOrPreviousUnverified", "父块或前置块身份未核实"));
            }
            const rows = await readBlocksWithIndexRetry(
                `SELECT id, box, type, parent_id FROM blocks WHERE id IN ('${parentID}', '${previousID}')`,
                [parentID, previousID],
                runtimeText("err.admission.action.appendBlock", "追加内容块"),
            );
            const parent = rows.filter((row) => row.id === parentID);
            const previous = rows.filter((row) => row.id === previousID);
            if (parent.length !== 1 || previous.length !== 1 || previous[0].parent_id !== parentID || previous[0].box !== parent[0].box) {
                throw writeAdmissionFailure(runtimeText("err.admission.action.appendBlock", "追加内容块"), tError("admission.detail.previousNotUnderParent", "前置块与目标父块不属于同一位置"));
            }
            await assertNotebooksWritableForWrite([parent[0].box, previous[0].box], runtimeText("err.admission.action.appendBlock", "追加内容块"));
            return;
        }
        case "/api/block/updateBlock":
        case "/api/block/deleteBlock":
        case "/api/block/updateTaskListItemMarker":
        case "/api/attr/setBlockAttrs":
            await assertBlocksWritableForWrite([String(body.id ?? "")], runtimeText("err.admission.action.modifyBlock", "修改内容块"));
            return;
        case "/api/av/addAttributeViewKey":
        case "/api/av/removeAttributeViewBlocks":
        case "/api/av/setAttributeViewBlockAttr":
            await assertNotebooksWritableForWrite([await lookupAttributeViewNotebook(String(body.avID ?? ""), undefined, action)], action);
            return;
        case "/api/av/addAttributeViewBlocks":
            await assertNotebooksWritableForWrite([await lookupAttributeViewNotebook(String(body.avID ?? ""), String(body.blockID ?? ""), action)], action);
            await assertAttributeViewRowsWritable(body, action);
            return;
        case "/api/transactions": {
            const transactions = body.transactions;
            const avIDs: string[] = [];
            if (!Array.isArray(transactions) || transactions.length === 0) {
                throw writeAdmissionFailure(runtimeText("err.admission.action.avTransaction", "AV 事务"), tError("admission.detail.transactionTargetUnverified", "事务目标未核实"));
            }
            for (const transaction of transactions) {
                if (typeof transaction !== "object" || transaction === null || Array.isArray(transaction)) {
                    throw writeAdmissionFailure(runtimeText("err.admission.action.avTransaction", "AV 事务"), tError("admission.detail.transactionShapeUnverified", "事务结构未核实"));
                }
                const operations = (transaction as Record<string, unknown>).doOperations;
                if (!Array.isArray(operations) || operations.length === 0) {
                    throw writeAdmissionFailure(runtimeText("err.admission.action.avTransaction", "AV 事务"), tError("admission.detail.transactionOpsUnverified", "事务操作未核实"));
                }
                for (const operation of operations) {
                    if (typeof operation !== "object" || operation === null || Array.isArray(operation)) {
                        throw writeAdmissionFailure(runtimeText("err.admission.action.avTransaction", "AV 事务"), tError("admission.detail.transactionOpShapeUnverified", "事务操作结构未核实"));
                    }
                    const item = operation as Record<string, unknown>;
                    const avID = String(item.avID ?? "").trim();
                    if (item.action !== "updateAttrViewColRelation" || !avID) {
                        throw writeAdmissionFailure(runtimeText("err.admission.action.avTransaction", "AV 事务"), tError("admission.detail.unrecognizedWriteOp", "存在未识别的写入操作"));
                    }
                    avIDs.push(avID);
                }
            }
            if (avIDs.length === 0) throw writeAdmissionFailure(runtimeText("err.admission.action.avTransaction", "AV 事务"), tError("admission.detail.transactionTargetUnverified", "事务目标未核实"));
            const notebookIDs = await Promise.all([...new Set(avIDs)].map((avID) => lookupAttributeViewNotebook(avID, undefined, runtimeText("err.admission.action.avTransaction", "AV 事务"))));
            await assertNotebooksWritableForWrite(notebookIDs, runtimeText("err.admission.action.avTransaction", "AV 事务"));
            return;
        }
        default:
            if (NON_CONTENT_WRITE_ROUTES.has(route)) return;
            throw writeAdmissionFailure(action, tError("admission.detail.routeNotAllowed", "路由 {route} 没有明确的写入准入规则", { route }));
    }
}

export async function createDocWithMd(notebookId: string, hPath: string, markdown: string): Promise<string> {
    let ancestorsEnsured = false;
    return retryWhileDocMetadataNotReady(
        () => kernelPost("/api/filetree/createDocWithMd", { notebook: notebookId, path: hPath, markdown }, {
            decode: (data) => decodeNodeId("/api/filetree/createDocWithMd", data),
        }),
        async () => {
            if (!ancestorsEnsured) {
                ancestorsEnsured = true;
                await ensureAncestorHPathsReady(notebookId, hPath);
            }
        },
    );
}

/** 创建或获取当天的日记文档（Daily Note） */
export async function createDailyNote(notebookId?: string, app = ""): Promise<string> {
    const payload: Record<string, unknown> = {};
    if (notebookId?.trim()) payload.notebook = notebookId.trim();
    if (app?.trim()) payload.app = app.trim();
    return retryWhileDocMetadataNotReady(() =>
        kernelPost("/api/filetree/createDailyNote", payload, {
            decode: (data) => decodeNodeId("/api/filetree/createDailyNote", data),
        }),
    );
}

/**
 * 文档改名（B13 组织改名）。spike:b13 通道7 实证（v3.8.6）：
 * path 参数必须是回读核实的物理路径（含嵌套父文档；传 hpath 报 invalid document path）；
 * 改名后 blocks.content（文档标题）更新，正文与 custom-* 标记块 IAL 保留。
 */
export async function renameDoc(notebookId: string, docId: string, title: string): Promise<void> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(docId)) throw new Error(tError("client.invalidDocId", "docId 不是合法的思源 ID"));
    if (!/^\d{14}-[0-9a-z]{7}$/.test(notebookId)) throw new Error(tError("client.invalidNotebookId", "notebookId 不是合法的思源 ID"));
    const titleError = validateDocumentTitle(title);
    if (titleError) throw new Error(titleError);
    await kernelPost("/api/sqlite/flushTransaction");
    const rows = await querySql<unknown>(`SELECT path, box, content FROM blocks WHERE type='d' AND id='${docId}'`);
    const target = rows.length === 1 ? assertKernelRecord("/api/query/sql", rows[0]) : null;
    if (!target || target.box !== notebookId || typeof target.content !== "string" || typeof target.path !== "string"
        || !/^\/(?:\d{14}-[0-9a-z]{7}\/)*\d{14}-[0-9a-z]{7}\.sy$/.test(target.path)
        || !target.path.endsWith(`/${docId}.sy`)) {
        throw new KernelProtocolError("/api/query/sql", tError("client.renameTargetUnverified", "改名目标的文档路径与笔记本尚未核实，未写入"));
    }
    const requestedTitle = title.trim();
    if (target.content === requestedTitle) return;
    let writeError: unknown;
    try {
        await kernelPost("/api/filetree/renameDoc", { notebook: notebookId, path: target.path, title: requestedTitle });
    } catch (error) {
        writeError = error;
    }
    try {
        await kernelPost("/api/sqlite/flushTransaction");
        const verifiedRows = await querySql<unknown>(`SELECT content, box FROM blocks WHERE type='d' AND id='${docId}'`);
        const verified = verifiedRows.length === 1 ? assertKernelRecord("/api/query/sql", verifiedRows[0]) : null;
        if (!verified || verified.box !== notebookId || verified.content !== requestedTitle) throw new Error(tError("client.renameTitleUnverified", "标题未核实"));
    } catch (cause) {
        throw new Error(tError("client.renameUnknown", "文档 {docId} 改名请求已发出，但结果未知；请先重新读取核实，未自动重放", { docId }), { cause: writeError ?? cause });
    }
}

/**
 * 移动文档到目标笔记本的父文档下（隔离内核 spike 实证，scripts/spike/move-doc-spike.mjs）：
 * - fromPaths 使用 blocks.path（如 `/父ID/文档ID.sy`）；
 * - toPath 只接受目标父文档的物理 path（必须以 .sy 结尾），父目录 hpath 会被内核拒绝；
 * - 根目录用 "/"；移动保留文档 ID、正文、属性与子块，失败时返回 code!=0 且原文档不动。
 */
export async function moveDocs(fromPaths: readonly string[], toNotebook: string, toPath: string): Promise<void> {
    const paths = fromPaths.map((item) => item.trim()).filter(Boolean);
    if (paths.length === 0) return;
    const docPathRe = /^\/(?:\d{14}-[0-9a-z]{7}\/)*\d{14}-[0-9a-z]{7}\.sy$/;
    if (!paths.every((item) => docPathRe.test(item))) throw new Error(tError("client.moveSourceInvalid", "移动来源必须是回读核实的文档物理路径"));
    if (!/^\d{14}-[0-9a-z]{7}$/.test(toNotebook)) throw new Error(tError("client.moveTargetNotebookInvalid", "目标笔记本 ID 非法"));
    if (toPath !== "/" && !docPathRe.test(toPath)) throw new Error(tError("client.moveTargetPathInvalid", "移动目标必须是父文档物理路径（.sy）或根目录 /"));
    await kernelPost("/api/filetree/moveDocs", { fromPaths: paths, toNotebook, toPath });
}

/* ---------- SQL（仅用于文档/块查询；数据库没有 SQL 表，见 DATA-CONTRACT §1.5） ---------- */

export interface DocRow {
    id: string;
    content: string;
    hpath: string;
    box?: string;
}

import { assertSafeBlockId, BLOCK_ID_REGEX, cleanBlockRefText, escapeSqlString } from "../domain/format.ts";

export { assertSafeBlockId, BLOCK_ID_REGEX, cleanBlockRefText, escapeSqlString };

/** 跑一条只读 SQL；思源索引异步刷新，写后立刻查可能短暂滞后 */
export async function querySql<T = Record<string, unknown>>(
    stmt: string,
    options: Pick<KernelPostOptions<T[]>, "dedupe" | "signal" | "timeoutMs"> = {},
): Promise<T[]> {
    if (!/^\s*SELECT\s/i.test(stmt)) {
        throw new Error(tError("client.readOnlySelectOnly", "仅允许只读 SELECT 语句"));
    }
    return kernelPost("/api/query/sql", { stmt }, {
        ...options,
        decode: (data) => decodeArray<T>("/api/query/sql", data),
    });
}

/* ---------- block ---------- */

interface DoOperation {
    id: string;
    action: string;
}

interface TransactionResult {
    operations?: DoOperation[];
    doOperations?: DoOperation[];
}

/**
 * insertBlock 等写入端点的 data 形状：
 * v3.8.5 实测（spike/init-resume 通道）是**事务结果数组** `[{doOperations:[…]}]`，
 * 早期代码按对象读导致首次引导在建库一步抛"未返回新块 ID"。
 * 两种形状都容忍，取第一个带 id 的操作。
 */
export type InsertBlockData = TransactionResult[] | TransactionResult;

function isDoOperation(value: unknown): value is DoOperation {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const candidate = value as Record<string, unknown>;
    return typeof candidate.id === "string" && typeof candidate.action === "string";
}

function isTransactionResult(value: unknown): value is TransactionResult {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const candidate = value as Record<string, unknown>;
    const hasOperations = Array.isArray(candidate.operations) || Array.isArray(candidate.doOperations);
    return hasOperations
        && (candidate.operations === undefined || (Array.isArray(candidate.operations) && candidate.operations.every(isDoOperation)))
        && (candidate.doOperations === undefined || (Array.isArray(candidate.doOperations) && candidate.doOperations.every(isDoOperation)));
}

export function decodeInsertBlockData(route: string, data: unknown): InsertBlockData {
    if (Array.isArray(data)) {
        if (!data.every(isTransactionResult)) {
            throw new KernelProtocolError(route, tError("client.protocolTxArrayShape", "{route} 返回异常形状（事务结果数组非法）", { route }));
        }
        return data as TransactionResult[];
    }
    if (isTransactionResult(data)) return data;
    throw new KernelProtocolError(route, tError("client.protocolTxShape", "{route} 返回异常形状（事务结果非法）", { route }));
}

export function firstOperationId(data: InsertBlockData | undefined): string {
    const results: TransactionResult[] = Array.isArray(data) ? data : data ? [data] : [];
    for (const result of results) {
        const operation = result?.doOperations?.[0] ?? result?.operations?.[0];
        if (operation?.id) return operation.id;
    }
    return "";
}

/** 向文档追加一个块（DOM），返回新块 ID */
export async function appendBlockDom(parentBlockId: string, dom: string): Promise<string> {
    const data = await kernelPost("/api/block/insertBlock", {
        dataType: "dom",
        parentID: parentBlockId,
        data: dom,
    }, { decode: (value) => decodeInsertBlockData("/api/block/insertBlock", value) });
    const id = firstOperationId(data);
    if (!id) throw new KernelProtocolError("/api/block/insertBlock", tError("client.protocolInsertBlockNoId", "/api/block/insertBlock 返回异常形状（未返回新块 ID）"));
    return id;
}

export { kernelPost };
