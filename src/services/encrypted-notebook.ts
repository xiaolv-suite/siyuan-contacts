/**
 * 加密笔记本准入（SiYuan 3.9 适配）· 人脉薄适配器。
 *
 * 3.9 起加密笔记本内统一拒绝闪卡 / 标签 / 资源写入，内核直接返回
 * `Conf.Language(313)` 之类无法解释的错误。人脉会写闪卡文档（正文 + `custom-riff-decks`
 * 属性）、头像 / 名片属性与日记行，落在加密笔记本时必须先在入口给出可读提示，
 * 而不是把内核错误原样丢给用户或静默跳过。
 *
 * 判定与缓存内核统一委托 `src/libs/lv-encrypted-notebook.ts`（doc#139 v2 契约 A 唯一事实源），
 * 本文件只保留人脉的 `kernelPost` / SQL / 异常文案适配，避免五仓继续分叉：
 * - 只拦「已确认属于加密笔记本」的写入口；取不到清单或块归属时放行给内核兜底，
 *   并且不缓存坏结果（下一次入口仍会重试）。
 * - 读 / 搜索不受影响：本模块只提供写入口卫兵。
 * - 加密本即使已解锁也一律拒绝写入：跨接口读写与 `?box=` 资源语义不稳定。
 */
import { listNotebooks, querySql } from "../api/client.ts";
import {
    createBlockNotebookLookup,
    createEncryptedNotebookGate,
    EncryptedNotebookError,
    formatEncryptedNotebookBlocked,
} from "../libs/lv-encrypted-notebook.ts";

export type {
    BlockNotebookLookup,
    BlockNotebookLookupOptions,
    EncryptedCheckResult,
    EncryptedNotebookBlockedFormatOptions,
    EncryptedNotebookGate,
    EncryptedNotebookGateDeps,
    NotebookAccessLike,
} from "../libs/lv-encrypted-notebook.ts";

export {
    createEncryptedNotebookGate,
    EncryptedNotebookError,
    isEncryptedNotebook,
    isEncryptedNotebookError,
    notebookIDOfAssetPath,
} from "../libs/lv-encrypted-notebook.ts";

/** 块 ID → 所属笔记本（`blocks.box`）：共享分片查询器 + 上限缓存。 */
const blockNotebookLookup = createBlockNotebookLookup(
    (stmt) => querySql<{ id?: string; box?: string }>(stmt),
);

export function lookupBlockNotebooks(blockIDs: readonly string[]): Promise<Map<string, string>> {
    return blockNotebookLookup.lookup(blockIDs);
}

/** 人脉共用的加密本 gate（真实内核 IO）。 */
export const contactEncryptedNotebooks = createEncryptedNotebookGate({
    listNotebooks: () => listNotebooks(),
    blockNotebooks: (ids) => lookupBlockNotebooks(ids),
});

/** 中文兜底文案；界面可用 i18n `encryptedNotebookBlocked` + `{name}` 覆盖。 */
export function encryptedNotebookBlockedText(notebookName: string): string {
    return formatEncryptedNotebookBlocked(notebookName, { action: "生成闪卡文档" });
}

/** 写入口卫兵：目标笔记本是加密本时抛 EncryptedNotebookError。 */
export async function assertNotebookWritable(notebookID: string, action?: string): Promise<void> {
    const hit = await contactEncryptedNotebooks.checkNotebook(notebookID);
    if (hit.ok) return;
    const name = hit.names[0] || hit.notebookIDs[0];
    throw new EncryptedNotebookError(name, formatEncryptedNotebookBlocked(name, { action }));
}

/** 写入口卫兵：文档 / 块落在加密本内时抛 EncryptedNotebookError。 */
export async function assertBlocksWritable(blockIDs: readonly string[], action?: string): Promise<void> {
    const hit = await contactEncryptedNotebooks.checkBlocks(blockIDs);
    if (hit.ok) return;
    const name = hit.names[0] || hit.notebookIDs[0];
    throw new EncryptedNotebookError(name, formatEncryptedNotebookBlocked(name, { action }));
}
