/**
 * 加密笔记本准入（SiYuan 3.9 适配）。
 *
 * 背景：3.9 起加密笔记本内统一拒绝闪卡 / 标签 / 资源写入，内核直接返回
 * `Conf.Language(313)` 之类无法解释的错误。人脉会写闪卡文档（正文 + `custom-riff-decks`
 * 属性），落在加密笔记本时必须先在入口给出可读提示，而不是把内核错误原样丢给用户。
 *
 * 契约（与拾遗 / 闪卡同一约定）：
 * - 只拦「已确认属于加密笔记本」的目标；取不到清单或块归属时放行给内核兜底，
 *   并且不缓存坏结果（下一次入口仍会重试）。
 * - 读 / 搜索不受影响：本模块只提供写入口卫兵。
 * - 加密本即使已解锁也一律拒绝写入：跨接口读写与 `?box=` 资源语义不稳定。
 * - 判定逻辑各仓一份，不下沉 lv-kit（冻结期）。
 */
import { listNotebooks, querySql, escapeSqlString } from "../api/client.ts";

const BLOCK_BOX_CACHE_LIMIT = 2_000;
const BLOCK_LOOKUP_CHUNK = 500;
const ENCRYPTED_STATES = new Set(["Locked", "Unlocked", "Unlocking", "Locking"]);

export interface NotebookAccessLike {
    id: string;
    name?: string;
    encrypted?: boolean;
    unlocked?: boolean;
    closed?: boolean;
    state?: string;
}

export interface EncryptedCheckResult {
    ok: boolean;
    /** 命中的加密笔记本 ID（去重、按发现顺序）。 */
    notebookIDs: string[];
    /** 命中的加密笔记本名称（与 notebookIDs 等长，缺失名称时回退 ID）。 */
    names: string[];
    /** 加密笔记本内的块 ID（checkBlocks 才有）。 */
    blockedBlockIDs: string[];
}

export interface EncryptedNotebookGateDeps {
    /** 全量笔记本（含已关闭）：3.9 加密本未解锁时通常是 closed=true。 */
    listNotebooks: () => Promise<NotebookAccessLike[]>;
    /** 块 ID → 所属笔记本 ID；查不到的块不出现在 Map 中。 */
    blockNotebooks: (blockIDs: readonly string[]) => Promise<Map<string, string>>;
}

export interface EncryptedNotebookGate {
    /** 丢弃缓存；同步 / 切换工作空间 / 用户解锁加密本后调用。 */
    invalidate(): void;
    /** 用一份最新笔记本列表刷新缓存（内部已拉过列表时顺手同步）。 */
    prime(notebooks: readonly NotebookAccessLike[]): void;
    encryptedNotebookIDs(): string[];
    isEncryptedNotebookID(notebookID: string): boolean;
    /** 已缓存的加密本名称（未知返回空串）。 */
    encryptedNotebookName(notebookID: string): string;
    /** 单个笔记本准入（闪卡文档落点、导入目标）。 */
    checkNotebook(notebookID: string): Promise<EncryptedCheckResult>;
    /** 批量块准入（来源块 / 宿主文档）。 */
    checkBlocks(blockIDs: readonly string[]): Promise<EncryptedCheckResult>;
}

/** 加密本判定：3.9 起 lsNotebooks 给 encrypted，同时可能带 unlocked/state。 */
export function isEncryptedNotebook(notebook: NotebookAccessLike | null | undefined): boolean {
    if (!notebook) return false;
    if (notebook.encrypted === true) return true;
    if (notebook.unlocked === true) return true;
    return ENCRYPTED_STATES.has(String(notebook.state ?? "").trim());
}

function emptyResult(): EncryptedCheckResult {
    return { ok: true, notebookIDs: [], names: [], blockedBlockIDs: [] };
}

function collect(
    notebookMap: Map<string, string>,
    ids: Iterable<string>,
    blockedBlockIDs: string[] = [],
): EncryptedCheckResult {
    const notebookIDs: string[] = [];
    const names: string[] = [];
    for (const id of ids) {
        if (!id || !notebookMap.has(id) || notebookIDs.includes(id)) continue;
        notebookIDs.push(id);
        names.push(notebookMap.get(id) || id);
    }
    return { ok: notebookIDs.length === 0, notebookIDs, names, blockedBlockIDs };
}

/**
 * 缓存「笔记本是否加密」的 gate。列表读取按需发生；失败时放行且不写坏缓存。
 */
export function createEncryptedNotebookGate(deps: EncryptedNotebookGateDeps): EncryptedNotebookGate {
    const CACHE_TTL_MS = 30_000;
    let encrypted: Map<string, string> | null = null;
    let cachedAt = 0;
    let pending: Promise<Map<string, string>> | null = null;

    const buildMap = (list: readonly NotebookAccessLike[]): Map<string, string> => {
        const map = new Map<string, string>();
        for (const notebook of list ?? []) {
            const id = String(notebook?.id ?? "").trim();
            if (!id || !isEncryptedNotebook(notebook)) continue;
            map.set(id, String(notebook?.name ?? "").trim() || id);
        }
        return map;
    };

    const load = async (): Promise<Map<string, string>> => {
        if (encrypted && Date.now() - cachedAt <= CACHE_TTL_MS) return encrypted;
        if (pending) return pending;
        pending = deps.listNotebooks()
            .then((list) => {
                encrypted = buildMap(list);
                cachedAt = Date.now();
                return encrypted;
            })
            .catch(() => new Map<string, string>())
            .finally(() => {
                pending = null;
            });
        return pending;
    };

    return {
        invalidate() {
            encrypted = null;
            cachedAt = 0;
            pending = null;
        },
        prime(notebooks) {
            encrypted = buildMap(notebooks ?? []);
            cachedAt = Date.now();
        },
        encryptedNotebookIDs() {
            return encrypted ? [...encrypted.keys()] : [];
        },
        isEncryptedNotebookID(notebookID) {
            const id = String(notebookID ?? "").trim();
            return Boolean(id && encrypted?.has(id));
        },
        encryptedNotebookName(notebookID) {
            const id = String(notebookID ?? "").trim();
            return (id && encrypted?.get(id)) || "";
        },
        async checkNotebook(notebookID) {
            const id = String(notebookID ?? "").trim();
            if (!id) return emptyResult();
            return collect(await load(), [id]);
        },
        async checkBlocks(blockIDs) {
            const ids = [...new Set((blockIDs ?? []).map((id) => String(id ?? "").trim()).filter(Boolean))];
            if (ids.length === 0) return emptyResult();
            const map = await load();
            if (map.size === 0) return emptyResult();
            let blockMap: Map<string, string>;
            try {
                blockMap = await deps.blockNotebooks(ids);
            } catch {
                return emptyResult();
            }
            const blockedBlockIDs: string[] = [];
            const hitNotebooks: string[] = [];
            for (const blockID of ids) {
                const notebookID = String(blockMap?.get(blockID) ?? "").trim();
                if (!notebookID || !map.has(notebookID)) continue;
                blockedBlockIDs.push(blockID);
                if (!hitNotebooks.includes(notebookID)) hitNotebooks.push(notebookID);
            }
            return collect(map, hitNotebooks, blockedBlockIDs);
        },
    };
}

/** 块 ID → 所属笔记本（`blocks.box`）：只读 SELECT，失败抛给调用方由 gate 放行。 */
const blockBoxCache = new Map<string, string>();

export async function lookupBlockNotebooks(blockIDs: readonly string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const missing: string[] = [];
    for (const raw of blockIDs) {
        const id = String(raw ?? "").trim();
        if (!id) continue;
        const cached = blockBoxCache.get(id);
        if (cached) out.set(id, cached);
        else if (!missing.includes(id)) missing.push(id);
    }
    if (missing.length === 0) return out;
    for (let start = 0; start < missing.length; start += BLOCK_LOOKUP_CHUNK) {
        const chunk = missing.slice(start, start + BLOCK_LOOKUP_CHUNK);
        const quoted = chunk.map((id) => `'${escapeSqlString(id)}'`).join(",");
        const rows = await querySql<{ id?: string; box?: string }>(`SELECT id, box FROM blocks WHERE id IN (${quoted})`);
        for (const row of rows) {
            const id = String(row?.id ?? "").trim();
            const box = String(row?.box ?? "").trim();
            if (!id || !box) continue;
            out.set(id, box);
            if (blockBoxCache.size >= BLOCK_BOX_CACHE_LIMIT) blockBoxCache.clear();
            blockBoxCache.set(id, box);
        }
    }
    return out;
}

/** 人脉共用的加密本 gate（真实内核 IO）。 */
export const contactEncryptedNotebooks = createEncryptedNotebookGate({
    listNotebooks: () => listNotebooks(),
    blockNotebooks: (ids) => lookupBlockNotebooks(ids),
});

/** 加密本写入口拒绝异常：UI 可按 name/notebookName 走双语模板。 */
export class EncryptedNotebookError extends Error {
    readonly notebookName: string;
    constructor(notebookName: string, message?: string) {
        super(message ?? encryptedNotebookBlockedText(notebookName));
        this.name = "EncryptedNotebookError";
        this.notebookName = notebookName;
    }
}

export function isEncryptedNotebookError(error: unknown): error is EncryptedNotebookError {
    if (error instanceof EncryptedNotebookError) return true;
    return typeof error === "object" && error !== null
        && (error as { name?: unknown }).name === "EncryptedNotebookError"
        && typeof (error as { notebookName?: unknown }).notebookName === "string";
}

/** 中文兜底文案；界面可用 i18n `encryptedNotebookBlocked` + `{name}` 覆盖。 */
export function encryptedNotebookBlockedText(notebookName: string): string {
    const name = String(notebookName ?? "").trim();
    if (!name) return "内容位于加密笔记本，暂不支持生成闪卡文档。请改用普通笔记本。";
    return `「${name}」是加密笔记本，暂不支持生成闪卡文档。请改用普通笔记本。`;
}

/** 写入口卫兵：目标笔记本是加密本时抛 EncryptedNotebookError。 */
export async function assertNotebookWritable(notebookID: string): Promise<void> {
    const hit = await contactEncryptedNotebooks.checkNotebook(notebookID);
    if (!hit.ok) throw new EncryptedNotebookError(hit.names[0] || hit.notebookIDs[0]);
}

/** 写入口卫兵：文档 / 块落在加密本内时抛 EncryptedNotebookError。 */
export async function assertBlocksWritable(blockIDs: readonly string[]): Promise<void> {
    const hit = await contactEncryptedNotebooks.checkBlocks(blockIDs);
    if (!hit.ok) throw new EncryptedNotebookError(hit.names[0] || hit.notebookIDs[0]);
}

/** 资源写入路径（`/<box>/assets/...`）→ 笔记本 ID；非该形状返回空串（无法判定时放行）。 */
export function notebookIDOfAssetPath(path: string): string {
    const match = /^\/(\d{14}-[0-9a-z]{7})\/assets\//.exec(String(path ?? "").trim());
    return match ? match[1] : "";
}
