/**
 * 块级操作：插入/更新/删除markdown 块，以及按块属性定位块。
 * 用于维护人物文档的"相关人物"区块（带 custom-lvct-related 属性标记）。
 * SQL 组装遵守 DATA-CONTRACT §4：进入语句的值仅限严格校验过的思源 ID。
 */
import {
    assertKernelRecord,
    assertSafeBlockId,
    BLOCK_ID_REGEX,
    cleanBlockRefText,
    escapeSqlString,
    decodeDocumentExport,
    decodeInsertBlockData,
    firstOperationId,
    KernelProtocolError,
    kernelPost,
    newNodeId,
    querySql,
} from "./client";
import { organizationIalAttributes, sameOrganizationIal, ORGANIZATION_ATTR, ORGANIZATION_DRAFT_ATTR } from "../domain/organization-operations.ts";
import type { OrganizationFact } from "../domain/organization-operations.ts";
import { buildPersonNoteDom, PERSON_NOTE_ATTR, PERSON_NOTE_DETACHED_ATTR, PERSON_NOTE_FORMAT_ATTR } from "../domain/person-note.ts";
import type { PersonNoteBlock } from "../domain/person-note.ts";
import { buildDocumentSearchSql, escapeSqlLike } from "../domain/document-search.ts";
import { formatIalLine } from "../libs/core/lv-ial.ts";
import { t as runtimeText, tError } from "../shared/i18n-runtime";

export { buildDocumentSearchSql, escapeSqlLike } from "../domain/document-search.ts";

export class OrganizationWriteNotSentError extends Error {}

const NODE_ID = /^\d{14}-[0-9a-z]{7}$/;
const BLOCKS_SQL_ROUTE = "/api/query/sql";
function assertNodeId(value: string, label = runtimeText("blocks.label.blockId", "块 ID")): void {
    if (typeof value !== "string" || !NODE_ID.test(value)) throw new Error(tError("blocks.invalidNodeId", "{label}不是合法的思源 ID", { label }));
}

export async function readOrganizationFact(docId: string): Promise<OrganizationFact> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(docId)) throw new Error(tError("blocks.invalidOrgDocId", "组织文档 ID 非法"));
    await flushBlockIndex();
    const rows = await querySql<unknown>(`SELECT id, content, box, path FROM blocks WHERE type='d' AND id='${docId}'`);
    const doc = rows.length === 1 ? assertKernelRecord(BLOCKS_SQL_ROUTE, rows[0]) : null;
    if (!doc || doc.id !== docId || typeof doc.content !== "string" || !doc.content.trim()
        || typeof doc.box !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(doc.box)
        || typeof doc.path !== "string" || !/^\/(?:\d{14}-[0-9a-z]{7}\/)*\d{14}-[0-9a-z]{7}\.sy$/.test(doc.path)
        || !doc.path.endsWith(`/${docId}.sy`)) throw new KernelProtocolError("/api/query/sql", tError("blocks.orgDocUnverified", "组织文档身份或物理路径未核实"));
    const markers = await querySql<unknown>(`SELECT id, root_id, box, ial, markdown, type FROM blocks WHERE root_id='${docId}' AND ial LIKE '%custom-lvct-org="%' ORDER BY id LIMIT 2`);
    const marker = markers.length === 1 ? assertKernelRecord("/api/query/sql", markers[0]) : null;
    if (!marker || typeof marker.id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(marker.id) || marker.id === docId
        || marker.root_id !== docId || marker.box !== doc.box || marker.type !== "p"
        || typeof marker.markdown !== "string" || typeof marker.ial !== "string") {
        throw new KernelProtocolError("/api/query/sql", tError("blocks.orgMarkerNotUnique", "组织标记未唯一核实，未自动选择、追加或删除"));
    }
    const attributes = organizationIalAttributes(marker.ial);
    const value = attributes[ORGANIZATION_ATTR];
    if (value !== "1" && value !== "archived" || attributes.id !== undefined && attributes.id !== marker.id) {
        throw new KernelProtocolError("/api/query/sql", tError("blocks.orgMarkerUnknown", "组织标记属性值或块身份未知"));
    }
    return { docId, name: doc.content, notebookId: doc.box, path: doc.path,
        marker: { id: marker.id, markdown: marker.markdown, ial: marker.ial, value } };
}

export async function findOrganizationRequest(requestId: string): Promise<{ docId: string; markerId: string; notebookId: string } | null> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(requestId)) throw new Error(tError("blocks.invalidOrgRequestId", "组织创建请求 ID 非法"));
    await flushBlockIndex();
    const rows = await querySql<unknown>(`SELECT id, root_id, box, ial FROM blocks WHERE ial LIKE '%${ORGANIZATION_DRAFT_ATTR}="${requestId}"%' ORDER BY id LIMIT 2`);
    if (!rows.length) return null;
    const marker = rows.length === 1 ? assertKernelRecord("/api/query/sql", rows[0]) : null;
    if (!marker || typeof marker.id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(marker.id)
        || typeof marker.root_id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(marker.root_id)
        || typeof marker.box !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(marker.box)
        || typeof marker.ial !== "string" || organizationIalAttributes(marker.ial)[ORGANIZATION_DRAFT_ATTR] !== requestId) {
        throw new KernelProtocolError("/api/query/sql", tError("blocks.orgRequestMarkerDamaged", "原组织请求标记重复或损坏，未按同名对应文档"));
    }
    return { docId: marker.root_id, markerId: marker.id, notebookId: marker.box };
}

async function assertOrganizationWriteFact(expected: OrganizationFact): Promise<void> {
    const current = await readOrganizationFact(expected.docId);
    if (current.name !== expected.name || current.path !== expected.path || current.notebookId !== expected.notebookId
        || current.marker.id !== expected.marker.id || current.marker.markdown !== expected.marker.markdown
        || !sameOrganizationIal(current.marker.ial, expected.marker.ial)) {
        throw new OrganizationWriteNotSentError(tError("blocks.orgFactChanged", "组织事实在发送前变化，请重新核实，未发送请求"));
    }
}

export async function renameOrganizationTitle(expected: OrganizationFact, title: string): Promise<void> {
    await assertOrganizationWriteFact(expected);
    await kernelPost("/api/filetree/renameDoc", { notebook: expected.notebookId, path: expected.path, title });
}

export async function updateOrganizationMarker(expected: OrganizationFact, markdown: string): Promise<void> {
    await assertOrganizationWriteFact(expected);
    await updateBlockMd(expected.marker.id, `${markdown}\n${expected.marker.ial}`);
}

/** 在容器块（通常是文档根）末尾追加一个 markdown 块，返回新块 ID */
export async function appendBlockMd(parentId: string, markdown: string): Promise<string> {
    assertNodeId(parentId, runtimeText("blocks.label.parentBlockId", "父块 ID"));
    if (typeof markdown !== "string") throw new Error(tError("blocks.markdownMustBeText", "块内容必须是文本"));
    const data = await kernelPost("/api/block/insertBlock", {
        dataType: "markdown",
        parentID: parentId,
        data: markdown,
    }, { decode: (value) => decodeInsertBlockData("/api/block/insertBlock", value) });
    const id = firstOperationId(data);
    if (!id) throw new KernelProtocolError("/api/block/insertBlock", tError("client.protocolInsertBlockNoId", "/api/block/insertBlock 返回异常形状（未返回新块 ID）"));
    return id;
}

/** 在指定前置块之后插入同级 markdown 块（用于落入「#### 🐴 小驴记录」折叠区），返回新块 ID */
export async function insertBlockAfterMd(previousId: string, parentId: string, markdown: string): Promise<string> {
    assertNodeId(previousId, runtimeText("blocks.label.previousBlockId", "前置块 ID"));
    assertNodeId(parentId, runtimeText("blocks.label.parentBlockId", "父块 ID"));
    if (typeof markdown !== "string") throw new Error(tError("blocks.markdownMustBeText", "块内容必须是文本"));
    const data = await kernelPost("/api/block/insertBlock", {
        dataType: "markdown",
        previousID: previousId,
        parentID: parentId,
        data: markdown,
    }, { decode: (value) => decodeInsertBlockData("/api/block/insertBlock", value) });
    const id = firstOperationId(data);
    if (!id) throw new KernelProtocolError("/api/block/insertBlock", tError("client.protocolInsertBlockNoId", "/api/block/insertBlock 返回异常形状（未返回新块 ID）"));
    return id;
}

/** 供共享 lv-notice-kit.ensureXiaolvDiaryZone 复用的 api 层内核通道适配器 */
export async function diaryZoneKernelPost(
    endpoint: string,
    payload: Record<string, unknown>,
): Promise<{ code: number; msg?: string; data?: any }> {
    try {
        const data = await kernelPost<any>(endpoint, payload);
        return { code: 0, data };
    } catch (err) {
        return { code: -1, msg: err instanceof Error ? err.message : String(err) };
    }
}

/** 整块更新为新的 markdown（保留原块 ID） */
export async function updateBlockMd(blockId: string, markdown: string): Promise<void> {
    assertNodeId(blockId);
    if (typeof markdown !== "string") throw new Error(tError("blocks.markdownMustBeText", "块内容必须是文本"));
    await kernelPost<unknown>("/api/block/updateBlock", { id: blockId, dataType: "markdown", data: markdown });
}

export async function deleteBlock(blockId: string): Promise<void> {
    assertNodeId(blockId);
    await kernelPost<unknown>("/api/block/deleteBlock", { id: blockId });
}

export async function flushBlockIndex(): Promise<void> {
    await kernelPost("/api/sqlite/flushTransaction");
}

export const VCARD_REQUEST_ATTR = "custom-lvct-vcard";
export const SELF_DRAFT_ATTR = "custom-lvct-self-draft";
export const CONTACT_DRAFT_ATTR = "custom-lvct-contact-draft";

export async function readNotebookDocument(notebookId: string, docId: string): Promise<{ docId: string; name: string } | null> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(notebookId) || !/^\d{14}-[0-9a-z]{7}$/.test(docId)) throw new Error(tError("blocks.invalidNotebookOrDocId", "笔记本或文档 ID 非法"));
    await flushBlockIndex();
    const docs = await querySql<unknown>(`SELECT id, content FROM blocks WHERE type='d' AND box='${notebookId}' AND id='${docId}'`);
    if (!docs.length) return null;
    const doc = docs.length === 1 ? assertKernelRecord("/api/query/sql", docs[0]) : null;
    if (!doc || doc.id !== docId || typeof doc.content !== "string") throw new KernelProtocolError("/api/query/sql", tError("blocks.personDocUnverified", "原请求人物文档尚未核实"));
    return { docId, name: doc.content };
}

export async function documentExists(docId: string): Promise<boolean> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(docId)) throw new Error(tError("blocks.invalidDocId", "文档 ID 非法"));
    await flushBlockIndex();
    const rows = await querySql<unknown>(`SELECT id FROM blocks WHERE id = '${docId}' AND type = 'd' LIMIT 2`);
    if (!rows.length) return false;
    if (rows.length !== 1 || assertKernelRecord("/api/query/sql", rows[0]).id !== docId) {
        throw new KernelProtocolError("/api/query/sql", tError("blocks.docReadbackShapeInvalid", "目标文档回读形状异常，尚未核实可达性"));
    }
    return true;
}

export interface DocumentLocation {
    docId: string;
    notebookId: string;
    path: string;
    hpath: string;
}

const DOC_PATH = /^\/(?:\d{14}-[0-9a-z]{7}\/)*\d{14}-[0-9a-z]{7}\.sy$/;

/** 回读文档物理位置（移动归档/恢复前核实身份与路径，路径滞后时先 flush 索引）。 */
export async function readDocumentLocation(docId: string): Promise<DocumentLocation | null> {
    if (!NODE_ID.test(docId)) throw new Error(tError("blocks.invalidDocId", "文档 ID 非法"));
    await flushBlockIndex();
    const rows = await querySql<unknown>(`SELECT id, box, path, hpath FROM blocks WHERE type='d' AND id='${docId}'`);
    if (rows.length === 0) return null;
    if (rows.length !== 1) throw new KernelProtocolError("/api/query/sql", tError("blocks.docLocationDuplicate", "文档位置回读出现重复记录"));
    const doc = assertKernelRecord("/api/query/sql", rows[0]);
    if (doc.id !== docId || typeof doc.box !== "string" || !NODE_ID.test(doc.box)
        || typeof doc.path !== "string" || !DOC_PATH.test(doc.path) || !doc.path.endsWith(`/${docId}.sy`)
        || typeof doc.hpath !== "string" || !doc.hpath.startsWith("/")) {
        throw new KernelProtocolError("/api/query/sql", tError("blocks.docIdentityUnverified", "文档身份或物理路径未核实"));
    }
    return { docId, notebookId: doc.box, path: doc.path, hpath: doc.hpath };
}

/** 按 hpath 精确查找笔记本内文档（归档文件夹复用，避免 createDocWithMd 同路径重复建文档）。 */
export async function findDocumentByHPath(notebookId: string, hPath: string): Promise<DocumentLocation | null> {
    if (!NODE_ID.test(notebookId)) throw new Error(tError("blocks.invalidNotebookId", "笔记本 ID 非法"));
    const normalized = hPath.trim().replace(/\\/g, "/");
    if (!normalized.startsWith("/") || /[\u0000-\u001f\u007f]/.test(normalized)) throw new Error(tError("blocks.invalidHpath", "文档 hpath 非法"));
    await flushBlockIndex();
    const rows = await querySql<unknown>(
        `SELECT id, box, path, hpath FROM blocks WHERE type='d' AND box='${notebookId}' AND hpath='${escapeSqlString(normalized)}' LIMIT 2`,
    );
    if (rows.length === 0) return null;
    if (rows.length !== 1) throw new KernelProtocolError("/api/query/sql", tError("blocks.hpathDocNotUnique", "同 hpath 文档不唯一，未自动选择"));
    const doc = assertKernelRecord("/api/query/sql", rows[0]);
    if (typeof doc.id !== "string" || !NODE_ID.test(doc.id) || doc.box !== notebookId
        || typeof doc.path !== "string" || !DOC_PATH.test(doc.path) || !doc.path.endsWith(`/${doc.id}.sy`)
        || doc.hpath !== normalized) {
        throw new KernelProtocolError("/api/query/sql", tError("blocks.hpathDocUnverified", "按 hpath 找到的文档身份未核实"));
    }
    return { docId: doc.id, notebookId, path: doc.path, hpath: doc.hpath };
}

export async function findVcardRequestDoc(notebookId: string, requestId: string): Promise<{ docId: string; name: string } | null> {
    return findCreationRequestDoc(notebookId, requestId, VCARD_REQUEST_ATTR);
}

export async function findCreationRequestDoc(notebookId: string, requestId: string, attrName: typeof VCARD_REQUEST_ATTR | typeof SELF_DRAFT_ATTR | typeof CONTACT_DRAFT_ATTR): Promise<{ docId: string; name: string } | null> {
    if (attrName !== VCARD_REQUEST_ATTR && attrName !== SELF_DRAFT_ATTR && attrName !== CONTACT_DRAFT_ATTR) throw new Error(tError("blocks.invalidCreationRequestAttr", "建档请求属性非法"));
    if (!/^\d{14}-[0-9a-z]{7}$/.test(notebookId) || !/^\d{14}-[0-9a-z]{7}$/.test(requestId)) throw new Error(tError("blocks.invalidVcardRequestIds", "vCard 请求标记或笔记本 ID 非法"));
    await flushBlockIndex();
    const roots = await querySql<unknown>(`SELECT DISTINCT root_id FROM blocks WHERE box='${notebookId}' AND ial LIKE '%${attrName}="${requestId}"%' LIMIT 2`);
    if (!roots.length) return null;
    if (roots.length !== 1) throw new KernelProtocolError("/api/query/sql", tError("blocks.vcardRequestMultipleDocs", "vCard 请求对应多个文档，未自动选择"));
    const root = assertKernelRecord("/api/query/sql", roots[0]);
    if (typeof root.root_id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(root.root_id)) throw new KernelProtocolError("/api/query/sql", tError("blocks.vcardInvalidRootDoc", "vCard 请求标记返回非法根文档"));
    const docs = await querySql<unknown>(`SELECT id, content FROM blocks WHERE type='d' AND box='${notebookId}' AND id='${root.root_id}'`);
    const doc = docs.length === 1 ? assertKernelRecord("/api/query/sql", docs[0]) : null;
    if (!doc || doc.id !== root.root_id || typeof doc.content !== "string") throw new KernelProtocolError("/api/query/sql", tError("blocks.vcardPersonDocUnverified", "vCard 请求人物文档尚未核实"));
    return { docId: root.root_id, name: doc.content };
}

/**
 * 在文档内查找带指定 custom-* 块属性的块。
 * 自定义属性存储在 blocks.ial（JSON 字符串）列——attributes 表已弃用（内核源码实证）。
 * attrName 是本插件的常量（custom- 前缀小写），rootId 必须是合法节点 ID，均受控后才进语句。
 */
export async function findBlockIdByCustomAttr(rootId: string, attrName: string): Promise<string | undefined> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(rootId)) throw new Error(tError("blocks.invalidRootId", "rootId 不是合法的思源 ID"));
    if (!/^custom-[a-z0-9-]+$/.test(attrName)) throw new Error(tError("blocks.invalidAttrName", "attrName 必须是 custom- 前缀的小写属性名"));
    const rows = await querySql<unknown>(
        `SELECT id FROM blocks WHERE root_id = '${rootId}' AND ial LIKE '%${attrName}="%' LIMIT 1`,
    );
    if (rows.length === 0) return undefined;
    const row = assertKernelRecord("/api/query/sql", rows[0]);
    if (typeof row.id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(row.id)) {
        throw new KernelProtocolError("/api/query/sql", tError("blocks.attrQueryInvalidBlockId", "属性标记查询返回非法块 ID"));
    }
    return row.id;
}

export async function readMarkedBlocks(rootId: string, attrName: string): Promise<Array<{ id: string; markdown: string }>> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(rootId)) throw new Error(tError("blocks.invalidRootId", "rootId 不是合法的思源 ID"));
    if (!/^custom-[a-z0-9-]+$/.test(attrName)) throw new Error(tError("blocks.invalidAttrName", "attrName 必须是 custom- 前缀的小写属性名"));
    await kernelPost("/api/sqlite/flushTransaction");
    const roots = await querySql<unknown>(`SELECT id FROM blocks WHERE id = '${rootId}' AND type = 'd' LIMIT 1`);
    if (roots.length !== 1 || assertKernelRecord("/api/query/sql", roots[0]).id !== rootId) {
        throw new Error(tError("blocks.markedDocUnreachable", "目标文档不可达，标记区块尚未核实"));
    }
    const rows = await querySql<unknown>(
        `SELECT id, markdown FROM blocks WHERE root_id = '${rootId}' AND ial LIKE '%${attrName}="%' ORDER BY id LIMIT 2`,
    );
    return rows.map((raw) => {
        const row = assertKernelRecord("/api/query/sql", raw);
        if (typeof row.id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(row.id) || typeof row.markdown !== "string") {
            throw new KernelProtocolError("/api/query/sql", tError("blocks.markedReadbackCorruptRow", "标记区块回读返回损坏行"));
        }
        return { id: row.id, markdown: row.markdown };
    });
}

/** 批量读取多篇人物文档中带指定 custom-* 标记的首个区块正文（分片 ≤64 且 keyset 分页 + 显式 LIMIT，规避内核默认 64 行截断）。 */
export async function readMarkedBlocksByRoots(
    rootIds: readonly string[],
    attrName: string,
): Promise<Record<string, string>> {
    if (!/^custom-[a-z0-9-]+$/.test(attrName)) throw new Error(tError("blocks.invalidAttrName", "attrName 必须是 custom- 前缀的小写属性名"));
    const validIds = [...new Set(rootIds.filter((id) => /^\d{14}-[0-9a-z]{7}$/.test(id)))];
    if (validIds.length === 0) return {};
    const out: Record<string, string> = {};
    const CHUNK = 64;
    const PAGE_SIZE = 64;
    const MAX_PAGES_PER_CHUNK = 500;
    for (let i = 0; i < validIds.length; i += CHUNK) {
        const slice = validIds.slice(i, i + CHUNK);
        const inList = slice.map((id) => `'${id}'`).join(",");
        let afterId = "";
        for (let page = 0; page < MAX_PAGES_PER_CHUNK; page++) {
            const afterClause = afterId ? ` AND id > '${escapeSqlString(afterId)}'` : "";
            const rows = await querySql<unknown>(
                `SELECT id, root_id, markdown FROM blocks WHERE root_id IN (${inList}) AND ial LIKE '%${attrName}="%'${afterClause} ORDER BY id LIMIT ${PAGE_SIZE}`,
            );
            if (rows.length === 0) break;
            let lastId = "";
            for (const raw of rows) {
                const row = assertKernelRecord("/api/query/sql", raw);
                if (typeof row.id === "string" && row.id.length > 0) lastId = row.id;
                if (typeof row.root_id === "string" && typeof row.markdown === "string" && !(row.root_id in out)) {
                    out[row.root_id] = row.markdown;
                }
            }
            if (rows.length < PAGE_SIZE || !lastId || lastId === afterId) break;
            afterId = lastId;
        }
    }
    return out;
}

/** 单次 flush + keyset 分页 SQL 批量核对同一文档内多个受控属性的重复块（规避内核默认 64 行截断），供全量同步收尾使用。 */
export async function findDuplicateMarkedAttrs(
    rootId: string,
    attrNames: readonly string[],
): Promise<Array<{ attrName: string; blockIds: string[] }>> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(rootId)) throw new Error(tError("blocks.invalidRootId", "rootId 不是合法的思源 ID"));
    const attrs = [...new Set(attrNames)].filter((attrName) => /^custom-[a-z0-9-]+$/.test(attrName));
    if (attrs.length === 0) return [];
    await kernelPost("/api/sqlite/flushTransaction");
    const roots = await querySql<unknown>(`SELECT id FROM blocks WHERE id = '${rootId}' AND type = 'd' LIMIT 1`);
    if (roots.length !== 1 || assertKernelRecord("/api/query/sql", roots[0]).id !== rootId) {
        throw new Error(tError("blocks.markedDocUnreachable", "目标文档不可达，标记区块尚未核实"));
    }
    const found = new Map<string, string[]>();
    const PAGE_SIZE = 64;
    const MAX_PAGES = 500;
    let afterId = "";
    for (let page = 0; page < MAX_PAGES; page++) {
        const afterClause = afterId ? ` AND id > '${escapeSqlString(afterId)}'` : "";
        const rows = await querySql<unknown>(
            `SELECT id, ial FROM blocks WHERE root_id = '${rootId}' AND ial LIKE '%custom-lvct-%'${afterClause} ORDER BY id LIMIT ${PAGE_SIZE}`,
        );
        if (rows.length === 0) break;
        let lastId = "";
        for (const raw of rows) {
            const row = assertKernelRecord("/api/query/sql", raw);
            if (typeof row.id === "string" && row.id.length > 0) lastId = row.id;
            if (typeof row.id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(row.id)) continue;
            if (typeof row.ial !== "string") continue;
            let parsed: Record<string, string> = {};
            try { parsed = organizationIalAttributes(row.ial); } catch { continue; }
            for (const attrName of attrs) {
                if (typeof parsed[attrName] !== "string" || !parsed[attrName]) continue;
                found.set(attrName, [...(found.get(attrName) ?? []), row.id]);
            }
        }
        if (rows.length < PAGE_SIZE || !lastId || lastId === afterId) break;
        afterId = lastId;
    }
    return [...found.entries()]
        .filter(([, blockIds]) => blockIds.length > 1)
        .map(([attrName, blockIds]) => ({ attrName, blockIds }));
}

function unwrapSuperBlockBody(text: string): string {
    const trimmed = text.trim();
    const match = trimmed.match(/^\{\{\{(?:row|col)\n([\s\S]*?)\n*\}\}\}$/);
    return match ? match[1].trim() : trimmed;
}

function wrapMultiBlockMarkdown(markdown: string): string {
    const trimmed = markdown.replace(/\r\n/g, "\n").trim();
    const isMultiBlock = trimmed.includes("\n\n") || /\n(?:#{1,6}\s|[-*+]\s|\d+\.\s)/.test(trimmed);
    if (!trimmed || !isMultiBlock || /^\{\{\{(?:row|col)\n/.test(trimmed)) return trimmed;
    return `{{{row\n${trimmed}\n\n}}}`;
}

/** 去掉目标属性对应的末尾 IAL 行及多段原子超级块外壳，保留正文作为写后核验事实。 */
export function markedBlockContent(markdown: string, attrName?: string): string {
    const normalized = markdown.replace(/\r\n/g, "\n").trim();
    // The marker is appended as the final line by upsertMarkedBlock. Keep
    // IAL-looking lines in the body: they may be literal user text.
    const withoutIal = !attrName
        ? normalized
        : normalized.replace(
            new RegExp(`\\n\\s*\\{:[^\\n]*\\b${attrName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}="[^"\\n]*"[^}\\n]*\\}\\s*$`),
            "",
        ).trim();
    return unwrapSuperBlockBody(withoutIal);
}

/** 插件受控注释（单键/多键、原始与 Lute 转义形态）；仅用于回读比较，不改变落盘正文。 */
const MANAGED_COMMENT_RE = /(?:&lt;|\\<|<)\s*!--\s*(?:id|chk|stage|kind|self|ts|until)\s*:[^\n]*?--\s*(?:&gt;|\\>|>)/gi;

/** 规范化 SiYuan Lute 落盘时会自动调整的纯版式差异（标题后空行、标签尾#、自动链接、转义符号、插件受控注释与空白），不吞掉正文实际改动。 */
export function normalizeLuteComparableMarkdown(markdown: string): string {
    return markdown
        .replace(/\r\n/g, "\n")
        // 思源 Lute 落盘时会把块级/子块 IAL 行（如列表项后的 {: custom-lvct-channel-id="c1"}）
        // 收入块 IAL，正文 markdown 不再保留该行；比较与哈希必须同时忽略合法 IAL-only 行，
        // 否则模板（含 IAL）永远无法与真实回读（已由 Lute 收走 IAL）收敛（F1/F2）。
        // 仅忽略完整、合法的 key="value" IAL 行；正文里的「{: 用户原文}」等形态文本仍参与比较。
        .replace(/^[ \t]*\{:[ \t]*(?:[A-Za-z_][\w-]*="[^"\n]*"[ \t]*)+\}[ \t]*$/gm, "")
        .replace(/^(#{1,6}[ \t]+[^\n]+)\n(?!\n)/gm, "$1\n\n")
        .replace(/\n{3,}/g, "\n\n")
        .replace(MANAGED_COMMENT_RE, "")
        .replace(/(^|[\s：:])#([^\s#<>\n]+)#(?=$|[\s,，。；;])/gm, "$1#$2")
        .replace(/\[([^\]]+)\]\(mailto:\1\)/g, "$1")
        .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (_, target: string) => target.replace(/^mailto:/, ""))
        .replace(/\\([*()[\]_])/g, "$1")
        .split("\n")
        .map((line) => line.replace(/[ \t]+$/g, ""))
        .join("\n")
        .trim();
}

function markedContentMatches(actualMarkdown: string, expectedMarkdown: string, attrName: string): boolean {
    const actualBody = markedBlockContent(actualMarkdown, attrName);
    const expectedBody = markedBlockContent(expectedMarkdown);
    if (actualBody === expectedBody) return true;
    return normalizeLuteComparableMarkdown(actualBody) === normalizeLuteComparableMarkdown(expectedBody);
}

/** 回读拒绝不能作为原写请求被拒绝的证据。 */
export class MarkedBlockWriteUnknownError extends Error {
    readonly cause: unknown;

    constructor(cause: unknown) {
        super(tError("blocks.markedWriteUnknown", "标记区块写入请求已接受，但回读未核实预期内容"));
        this.name = "MarkedBlockWriteUnknownError";
        this.cause = cause;
    }
}

/** 同一属性存在多个受控块：写请求无法唯一收敛，需用户保留一个规范块后再同步。 */
export class DuplicateMarkedBlockError extends Error {
    readonly rootId: string;
    readonly attrName: string;
    readonly blockIds: string[];

    constructor(rootId: string, attrName: string, blockIds: readonly string[]) {
        super(tError("blocks.duplicateMarkedBlocks", "检测到 {count} 个「{attr}」标记区块，无法确认唯一规范块；请在文档中保留一个正确区块并删除其余副本后重试同步", { count: blockIds.length, attr: attrName }));
        this.name = "DuplicateMarkedBlockError";
        this.rootId = rootId;
        this.attrName = attrName;
        this.blockIds = [...blockIds];
    }
}

/** 写入后必须重新读取唯一标记块；响应成功只代表请求被接受，不能代表正文已收敛。 */
async function verifyMarkedBlockWrite(rootId: string, attrName: string, expectedMarkdown: string): Promise<void> {
    try {
        let verified = await readMarkedBlocks(rootId, attrName);
        const matchesNow = () => (
            expectedMarkdown
                ? verified.length === 1 && markedContentMatches(verified[0].markdown, expectedMarkdown, attrName)
                : verified.length === 0
        );
        if (!matchesNow() && Boolean((globalThis as { window?: { siyuan?: { ws?: unknown } } }).window?.siyuan?.ws)) {
            for (let retry = 0; retry < 3 && !matchesNow(); retry++) {
                await new Promise((r) => setTimeout(r, 150));
                verified = await readMarkedBlocks(rootId, attrName);
            }
        }
        if (expectedMarkdown && verified.length > 1) {
            throw new DuplicateMarkedBlockError(rootId, attrName, verified.map((block) => block.id));
        }
        if (!matchesNow()) {
            throw new KernelProtocolError("/api/query/sql", tError("blocks.markedReadbackMismatch", "标记区块回读未核实预期内容"));
        }
    } catch (error) {
        if (error instanceof DuplicateMarkedBlockError) throw error;
        throw new MarkedBlockWriteUnknownError(error);
    }
}

/** 个人备注按单段落 content 回读；Markdown 会丢失软换行/空白，不能作文本事实源。 */
export async function readPersonNoteBlocks(rootId: string): Promise<PersonNoteBlock[]> {
    assertNodeId(rootId, runtimeText("blocks.label.personDocId", "人物文档 ID"));
    await flushBlockIndex();
    const roots = await querySql<unknown>(`SELECT id FROM blocks WHERE id = '${rootId}' AND type = 'd' LIMIT 1`, { dedupe: false });
    if (roots.length !== 1 || assertKernelRecord("/api/query/sql", roots[0]).id !== rootId) {
        throw new Error(tError("blocks.noteDocUnreachable", "目标文档不可达，人物备注尚未核实"));
    }
    const rows = await querySql<unknown>(`SELECT id, root_id, parent_id, type, content, markdown, ial FROM blocks WHERE root_id = '${rootId}' AND ial LIKE '%${PERSON_NOTE_ATTR}="%' ORDER BY id LIMIT 2`, { dedupe: false });
    const blocks = rows.map((raw): PersonNoteBlock => {
        const row = assertKernelRecord("/api/query/sql", raw);
        if (typeof row.id !== "string" || !NODE_ID.test(row.id) || row.id === rootId || row.root_id !== rootId
            || typeof row.parent_id !== "string" || row.parent_id !== rootId
            || typeof row.type !== "string" || typeof row.content !== "string" || typeof row.markdown !== "string"
            || typeof row.ial !== "string") throw new KernelProtocolError("/api/query/sql", tError("blocks.noteBlockShapeInvalid", "人物备注块回读形状异常"));
        const attrs = organizationIalAttributes(row.ial);
        if (attrs[PERSON_NOTE_ATTR] !== "1" || attrs.id !== undefined && attrs.id !== row.id) {
            throw new KernelProtocolError("/api/query/sql", tError("blocks.noteMarkerUnknown", "人物备注标记值或块身份未知"));
        }
        return { id: row.id, parentId: row.parent_id, type: row.type, content: row.content, markdown: row.markdown, format: attrs[PERSON_NOTE_FORMAT_ATTR] };
    });
    if (blocks.length !== 1 || blocks[0].format !== undefined || blocks[0].type !== "p") return blocks;
    // 旧实现只给末段打标记。仅紧邻前置标题能证明它是完整的单段备注。
    const data = await kernelPost<unknown>("/api/block/getChildBlocks", { id: rootId });
    if (!Array.isArray(data)) throw new KernelProtocolError("/api/block/getChildBlocks", tError("blocks.childBlocksShapeInvalid", "人物文档子块回读形状异常"));
    const children = data.map((raw) => {
        const child = assertKernelRecord("/api/block/getChildBlocks", raw);
        if (typeof child.id !== "string" || !NODE_ID.test(child.id) || typeof child.type !== "string" || typeof child.markdown !== "string") {
            throw new KernelProtocolError("/api/block/getChildBlocks", tError("blocks.childBlocksIdentityUnknown", "人物文档子块身份未知"));
        }
        return child;
    });
    const index = children.findIndex((child) => child.id === blocks[0].id);
    const previous = index > 0 ? children[index - 1] : undefined;
    blocks[0].legacyTitleBefore = previous?.type === "p" && previous.markdown === "**人物备注**";
    return blocks;
}

export interface PersonNoteSourceBlock extends PersonNoteBlock {
    marker?: string;
    detached?: string;
}

/** 按已确认的块 ID 回读，解除标记后仍能核实原文和直接归属。 */
export async function readPersonNoteSourceBlock(rootId: string, blockId: string): Promise<PersonNoteSourceBlock> {
    assertNodeId(rootId, runtimeText("blocks.label.personDocId", "人物文档 ID"));
    assertNodeId(blockId, runtimeText("blocks.label.oldNoteBlockId", "旧备注块 ID"));
    if (blockId === rootId) throw new Error(tError("blocks.oldNoteCannotReplaceDoc", "旧备注块不能替代人物文档"));
    await flushBlockIndex();
    const roots = await querySql<unknown>(`SELECT id FROM blocks WHERE id = '${rootId}' AND type = 'd' LIMIT 1`, { dedupe: false });
    if (roots.length !== 1 || assertKernelRecord("/api/query/sql", roots[0]).id !== rootId) throw new KernelProtocolError("/api/query/sql", tError("blocks.oldNoteDetachUnverified", "目标文档不可达，旧备注解除结果尚未核实"));
    const rows = await querySql<unknown>(`SELECT id, root_id, parent_id, type, content, markdown, ial FROM blocks WHERE id = '${blockId}' LIMIT 2`, { dedupe: false });
    if (rows.length !== 1) throw new KernelProtocolError("/api/query/sql", tError("blocks.oldNoteSourceMissing", "旧备注原块不存在或身份不唯一，解除结果尚未核实"));
    const row = assertKernelRecord("/api/query/sql", rows[0]);
    if (row.id !== blockId || row.root_id !== rootId || row.parent_id !== rootId || row.type !== "p"
        || typeof row.content !== "string" || typeof row.markdown !== "string" || typeof row.ial !== "string") {
        throw new KernelProtocolError("/api/query/sql", tError("blocks.oldNoteSourceUnverified", "旧备注原块正文、类型或直接归属尚未核实"));
    }
    const attrs = organizationIalAttributes(row.ial);
    if (attrs.id !== undefined && attrs.id !== blockId) throw new KernelProtocolError("/api/query/sql", tError("blocks.oldNoteAttrIdentityMismatch", "旧备注原块属性身份不一致"));
    return { id: blockId, parentId: rootId, type: "p", content: row.content, markdown: row.markdown,
        format: attrs[PERSON_NOTE_FORMAT_ATTR], marker: attrs[PERSON_NOTE_ATTR], detached: attrs[PERSON_NOTE_DETACHED_ATTR] };
}

/** DOM 在同一次块写入中携带标记，保证空行和用户输入不会拆成多个块。 */
export async function upsertPersonNoteBlock(rootId: string, note: string, existingId?: string): Promise<void> {
    assertNodeId(rootId, runtimeText("blocks.label.personDocId", "人物文档 ID"));
    if (existingId !== undefined) assertNodeId(existingId);
    if (!note) {
        if (existingId) await deleteBlock(existingId);
        return;
    }
    const id = existingId ?? newNodeId();
    const dom = buildPersonNoteDom(note, id);
    if (existingId) {
        await kernelPost("/api/block/updateBlock", { id, dataType: "dom", data: dom });
    } else {
        const data = await kernelPost("/api/block/insertBlock", { parentID: rootId, dataType: "dom", data: dom }, {
            decode: (value) => decodeInsertBlockData("/api/block/insertBlock", value),
        });
        if (firstOperationId(data) !== id) throw new KernelProtocolError("/api/block/insertBlock", tError("blocks.noteNewBlockIdUnverified", "人物备注新块 ID 未核实"));
    }
}

/**
 * 文档内所有出链指向的文档 ID（去重）——"从笔记捕获人脉"的确定性识别来源：
 * 笔记里链接了谁（siyuan://blocks 双链/块引），refs 索引里就有谁。
 */
export async function findOutgoingLinkRoots(rootId: string): Promise<string[]> {
    assertSafeBlockId(rootId, "rootId");
    const out: string[] = [];
    const PAGE_SIZE = 64;
    const MAX_PAGES = 500;
    let afterId = "";
    for (let page = 0; page < MAX_PAGES; page++) {
        const afterClause = afterId ? ` AND def_block_root_id > '${escapeSqlString(afterId)}'` : "";
        const rows = await querySql<unknown>(
            `SELECT DISTINCT def_block_root_id AS docId FROM refs WHERE root_id = '${rootId}' AND def_block_root_id != ''${afterClause} ORDER BY def_block_root_id LIMIT ${PAGE_SIZE}`,
        );
        if (rows.length === 0) break;
        let lastDocId = "";
        for (const raw of rows) {
            const row = assertKernelRecord("/api/query/sql", raw);
            if (typeof row.docId !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(row.docId)) {
                throw new KernelProtocolError("/api/query/sql", tError("blocks.outgoingLinksInvalidDocId", "出链查询返回非法目标文档 ID"));
            }
            lastDocId = row.docId;
            out.push(row.docId);
        }
        if (rows.length < PAGE_SIZE || !lastDocId || lastDocId === afterId) break;
        afterId = lastDocId;
    }
    return out;
}

export interface BacklinkMentionItem {
    blockId: string;
    rootId: string;
    content: string;
    docTitle: string;
    hpath: string;
    created: string;
    updated: string;
    date: string;
    kind: "link" | "mention";
}

/**
 * 检索某人物文档的外部反向链接（Backlinks，双链引用及正文提及）
 * 严格经过 assertSafeBlockId 正则校验防御注入。
 */
export async function findPersonBacklinks(
    personDocId: string,
    personName?: string,
    limit = 50,
    aliases: readonly string[] = [],
): Promise<BacklinkMentionItem[]> {
    assertSafeBlockId(personDocId, "人物文档 ID");
    const safeLimit = Math.max(1, Math.min(limit, 200));
    // 1. 显式双链引用 (kind: "link")
    const linkRows = await querySql<unknown>(
        `SELECT r.block_id AS blockId, r.root_id AS rootId, r.content, b.hpath, b.content AS docTitle, b.created, b.updated ` +
        `FROM refs r ` +
        `LEFT JOIN blocks b ON r.block_id = b.id ` +
        `WHERE (r.def_block_root_id = '${personDocId}' OR r.def_block_id = '${personDocId}') AND r.root_id != '${personDocId}' ` +
        `ORDER BY b.updated DESC LIMIT ${safeLimit}`,
    );
    const linkItems: BacklinkMentionItem[] = [];
    const seenBlockIds = new Set<string>();
    for (const raw of linkRows) {
        const row = assertKernelRecord("/api/query/sql", raw);
        const blockId = typeof row.blockId === "string" ? row.blockId : "";
        if (!blockId || seenBlockIds.has(blockId)) continue;
        seenBlockIds.add(blockId);
        const hpath = typeof row.hpath === "string" ? row.hpath : "";
        const docTitle = typeof row.docTitle === "string" && row.docTitle.trim()
            ? row.docTitle.trim()
            : (hpath ? hpath.split("/").filter(Boolean).pop() || runtimeText("blocks.untitledDoc", "未命名文档") : runtimeText("blocks.untitledDoc", "未命名文档"));
        const created = typeof row.created === "string" ? row.created : "";
        const updated = typeof row.updated === "string" ? row.updated : "";
        let date = "";
        const stamp = created || updated;
        if (stamp.length >= 8) {
            date = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
        }
        const rawContent = typeof row.content === "string" ? row.content : "";
        linkItems.push({
            blockId,
            rootId: typeof row.rootId === "string" ? row.rootId : "",
            content: cleanBlockRefText(rawContent),
            docTitle,
            hpath,
            created,
            updated,
            date,
            kind: "link",
        });
    }

    // 2. 正文提及嗅探 (kind: "mention")：主姓名 + 文档 blocks.alias + 传入人脉别名，过滤 <2 字噪声词
    let docAliases: string[] = [];
    try {
        const docRows = await querySql<unknown>(`SELECT alias FROM blocks WHERE id = '${personDocId}' LIMIT 1`);
        if (docRows.length > 0) {
            const docRow = assertKernelRecord("/api/query/sql", docRows[0]);
            if (typeof docRow.alias === "string" && docRow.alias.trim()) {
                docAliases = docRow.alias.split(/[,，;；、]+/).map((s) => s.trim()).filter(Boolean);
            }
        }
    } catch {
        // 别名字段读取失败静默降级
    }
    const mentionTerms = [...new Set([personName ?? "", ...docAliases, ...aliases].map((s) => s.trim()).filter((s) => s.length >= 2))].slice(0, 12);

    const mentionItems: BacklinkMentionItem[] = [];
    if (mentionTerms.length > 0) {
        const likeClauses = mentionTerms.map((term) => `content LIKE '%${escapeSqlLike(term)}%' ESCAPE '\\'`).join(" OR ");
        try {
            // 只匹配叶子文本块：列表项容器（type='i'）的 content 聚合了子段落文本，
            // 与内部段落（type='p'）同时命中会把同一条反链显示/转录两次。
            const mentionRows = await querySql<unknown>(
                `SELECT id AS blockId, root_id AS rootId, content, hpath, ` +
                `(SELECT content FROM blocks d WHERE d.id = blocks.root_id) AS docTitle, created, updated ` +
                `FROM blocks ` +
                `WHERE type IN ('p', 'h') ` +
                `  AND (${likeClauses}) ` +
                `  AND root_id != '${personDocId}' ` +
                `ORDER BY updated DESC LIMIT ${safeLimit}`,
            );
            for (const raw of mentionRows) {
                const row = assertKernelRecord("/api/query/sql", raw);
                const blockId = typeof row.blockId === "string" ? row.blockId : "";
                if (!blockId || seenBlockIds.has(blockId)) continue;
                seenBlockIds.add(blockId);
                const hpath = typeof row.hpath === "string" ? row.hpath : "";
                const docTitle = typeof row.docTitle === "string" && row.docTitle.trim()
                    ? row.docTitle.trim()
                    : (hpath ? hpath.split("/").filter(Boolean).pop() || runtimeText("blocks.untitledDoc", "未命名文档") : runtimeText("blocks.untitledDoc", "未命名文档"));
                const created = typeof row.created === "string" ? row.created : "";
                const updated = typeof row.updated === "string" ? row.updated : "";
                let date = "";
                const stamp = created || updated;
                if (stamp.length >= 8) {
                    date = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
                }
                const rawContent = typeof row.content === "string" ? row.content : "";
                mentionItems.push({
                    blockId,
                    rootId: typeof row.rootId === "string" ? row.rootId : "",
                    content: cleanBlockRefText(rawContent),
                    docTitle,
                    hpath,
                    created,
                    updated,
                    date,
                    kind: "mention" as const,
                });
            }
        } catch {
            // 提及查询失败静默降级，不阻断双链反链
        }
    }

    // 3. 合并并按更新时间倒序
    const all = [...linkItems, ...mentionItems];
    all.sort((a, b) => b.updated.localeCompare(a.updated));
    return all.slice(0, safeLimit);
}

/**
 * 兼容历史重复转录：批量读取指定块 ID 的祖先链（父/祖父/…，不含自身）。
 * 只读 blocks 表；SQL 内仅嵌入严格校验的思源 ID。任何异常降级为空映射，绝不阻断洞察展示。
 */
export async function loadBlockAncestorIndex(blockIds: readonly string[]): Promise<Record<string, string[]>> {
    const ids = [...new Set(blockIds)].filter((id) => typeof id === "string" && BLOCK_ID_REGEX.test(id)).slice(0, 80);
    const result: Record<string, string[]> = {};
    if (ids.length === 0) return result;
    try {
        // 逐层向上读取 parent_id（只发 SELECT；最多 24 层防止异常数据成环）。
        const owners = new Map<string, Set<string>>();
        for (const id of ids) owners.set(id, new Set([id]));
        for (let depth = 0; depth < 24 && owners.size > 0; depth++) {
            const frontier = [...owners.keys()];
            const rows: unknown[] = [];
            for (let i = 0; i < frontier.length; i += 64) {
                const chunk = frontier.slice(i, i + 64);
                const chunkRows = await querySql<unknown>(
                    `SELECT id, parent_id FROM blocks WHERE id IN (${chunk.map((id) => `'${id}'`).join(",")}) LIMIT ${chunk.length}`,
                );
                rows.push(...chunkRows);
            }
            const nextOwners = new Map<string, Set<string>>();
            for (const raw of rows) {
                const row = assertKernelRecord("/api/query/sql", raw);
                if (typeof row.id !== "string" || typeof row.parent_id !== "string") continue;
                const origins = owners.get(row.id);
                if (!origins || !origins.size) continue;
                const parent = row.parent_id;
                if (!BLOCK_ID_REGEX.test(parent) || parent === row.id) continue;
                for (const origin of origins) {
                    if (parent === origin) continue;
                    const chain = result[origin] ?? (result[origin] = []);
                    if (chain.includes(parent)) continue;
                    chain.push(parent);
                    let set = nextOwners.get(parent);
                    if (!set) {
                        set = new Set<string>();
                        nextOwners.set(parent, set);
                    }
                    set.add(origin);
                }
            }
            owners.clear();
            for (const [blockId, origins] of nextOwners) owners.set(blockId, origins);
        }
    } catch {
        // 祖先查询失败时保留原始事件，不做有损去重
    }
    return result;
}

export const NOTEBOOK_DOC_PAGE_SIZE = 500;

/** 某笔记本下的文档清单（收编候选的数据源；按 id 分页，支持安全续扫） */
export async function listNotebookDocs(
    notebookId: string,
    limit: number = NOTEBOOK_DOC_PAGE_SIZE,
    offset: number = 0,
    afterDocId?: string,
): Promise<Array<{ id: string; content: string; hpath: string }>> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(notebookId)) throw new Error(tError("client.invalidNotebookId", "notebookId 不是合法的思源 ID"));
    if (afterDocId !== undefined && !/^\d{14}-[0-9a-z]{7}$/.test(afterDocId)) throw new Error(tError("blocks.invalidAfterDocId", "afterDocId 不是合法的思源 ID"));
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error(tError("blocks.limitMustBePositiveInt", "limit 必须是正整数"));
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error(tError("blocks.offsetMustBeNonNegativeInt", "offset 必须是非负整数"));
    const safeLimit = Math.min(limit, NOTEBOOK_DOC_PAGE_SIZE);
    const safeOffset = offset;
    const afterClause = afterDocId ? ` AND id > '${afterDocId}'` : "";
    const rows = await querySql<unknown>(
        `SELECT id, content, hpath FROM blocks WHERE type='d' AND box='${notebookId}'${afterClause} ORDER BY id LIMIT ${safeLimit} OFFSET ${safeOffset}`,
        // 搜索条件在服务层按关键词过滤；同一页的两次扫描可能属于不同搜索代次，
        // 不能共享旧的 in-flight SQL，否则新关键词会被旧响应卡住。
        { dedupe: false },
    );
    return rows.map((row) => {
        const record = assertKernelRecord("/api/query/sql", row);
        if (typeof record.id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(record.id)
            || typeof record.content !== "string" || typeof record.hpath !== "string") {
            throw new KernelProtocolError("/api/query/sql", tError("blocks.docRowShapeInvalid", "/api/query/sql 返回异常形状（文档行缺 id/content/hpath）"));
        }
        return { id: record.id, content: record.content, hpath: record.hpath };
    });
}

/** 文档搜索结果（只读）：id 为文档块 ID，content 为标题，hpath 为人类可读路径。 */
export interface DocumentSearchHit {
    id: string;
    content: string;
    hpath: string;
}

/**
 * 只读搜索全库思源文档（标题/路径关键字），供活动弹窗关联文档选择器使用。
 * 绝不修改正文；空关键字返回空数组，避免无界全库扫描。
 */
export async function searchDocuments(keyword: string, limit = 12): Promise<DocumentSearchHit[]> {
    const built = buildDocumentSearchSql(keyword, limit);
    if (!built) return [];
    const rows = await querySql<unknown>(built.sql, { dedupe: false });
    const hits: DocumentSearchHit[] = [];
    for (const raw of rows) {
        const row = assertKernelRecord("/api/query/sql", raw);
        if (typeof row.id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(row.id)) continue;
        if (typeof row.content !== "string" || typeof row.hpath !== "string") continue;
        hits.push({ id: row.id, content: row.content, hpath: row.hpath });
    }
    return hits;
}

/** 某笔记本下的文档总数（仅用于扫描进度，不参与候选采纳） */
export async function countNotebookDocs(notebookId: string): Promise<number> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(notebookId)) throw new Error(tError("client.invalidNotebookId", "notebookId 不是合法的思源 ID"));
    const rows = await querySql<unknown>(
        `SELECT COUNT(*) AS total FROM blocks WHERE type='d' AND box='${notebookId}'`,
    );
    const record = assertKernelRecord("/api/query/sql", rows[0]);
    const raw = record.total;
    const total = typeof raw === "number"
        ? raw
        : typeof raw === "string" && /^\d+$/.test(raw)
            ? Number(raw)
            : Number.NaN;
    if (!Number.isSafeInteger(total) || total < 0) {
        throw new KernelProtocolError("/api/query/sql", tError("blocks.docCountInvalid", "/api/query/sql 返回异常形状（文档总数非法）"));
    }
    return total;
}

/** 单块简要信息（content；ID 严格校验） */
export async function getBlockContent(blockId: string): Promise<string | undefined> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(blockId)) throw new Error(tError("blocks.invalidBlockId", "blockId 不是合法的思源 ID"));
    await kernelPost("/api/sqlite/flushTransaction", {});
    const rows = await querySql<unknown>(`SELECT content FROM blocks WHERE id = '${blockId}' LIMIT 1`);
    if (rows.length === 0) return undefined;
    const row = assertKernelRecord("/api/query/sql", rows[0]);
    if (typeof row.content !== "string") throw new KernelProtocolError("/api/query/sql", tError("blocks.blockContentShapeInvalid", "块内容查询返回异常形状"));
    return row.content;
}

/** 导出文档全文 markdown（含子文档？不含，仅本文档内容；ID 严格校验；可传 AbortSignal 取消本次等待） */
export async function fetchDocMarkdown(docId: string, options?: { signal?: AbortSignal }): Promise<{ hPath: string; content: string }> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(docId)) throw new Error(tError("client.invalidDocId", "docId 不是合法的思源 ID"));
    return kernelPost("/api/export/exportMdContent", { id: docId }, {
        ...(options?.signal ? { signal: options.signal } : {}),
        decode: (data) => decodeDocumentExport("/api/export/exportMdContent", data),
    });
}

/** 幂等写"带属性标记的单块"：有内容则更新/追加，无内容则删除。existingId 由调用方先查好（无查询则传 undefined）
 *  IAL 语法必须独占一行跟在块内容后（行尾式不会被解析为属性，spike/ial-probe 实证）
 *  attrValue 默认 "1"；B13 归档语义写 "archived"（扫描按值区分，见 DATA-CONTRACT §8） */
export async function upsertMarkedBlock(
    rootId: string,
    attrName: string,
    markdown: string,
    existingId?: string,
    attrValue: string = "1",
): Promise<void> {
    if (!/^[\w-]+$/.test(attrValue)) throw new Error(tError("blocks.invalidAttrValue", "attrValue 只允许字母数字下划线连字符"));
    const atomicBody = markdown.length > 0 ? wrapMultiBlockMarkdown(markdown) : "";
    const marked = atomicBody.length > 0 ? `${atomicBody}\n${formatIalLine({ [attrName]: attrValue })}` : "";
    if (!marked) {
        if (existingId) await deleteBlock(existingId);
        await verifyMarkedBlockWrite(rootId, attrName, "");
        return;
    }
    const id = existingId ?? (await findBlockIdByCustomAttr(rootId, attrName));
    if (id) {
        await updateBlockMd(id, marked);
    } else {
        await appendBlockMd(rootId, marked);
    }
    await verifyMarkedBlockWrite(rootId, attrName, markdown);
}

export { newNodeId };

/* ---------- B07：跟进任务块（原生待办双向同步，端点行为见 §3.1 与 spike 12/12 实证） ---------- */

/** 任务块关联键：IAL custom-lvct-followup="<跟进 id>" */
export const FOLLOW_UP_ATTR = "custom-lvct-followup";

/** 写/清块属性（官方 /api/attr/setBlockAttrs；清键统一传 null，空串与 null 内核结果等价但规范要求 null） */
export async function setBlockAttrs(blockId: string, attrs: Record<string, string | null>): Promise<void> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(blockId)) throw new Error(tError("blocks.invalidBlockId", "blockId 不是合法的思源 ID"));
    await kernelPost<unknown>("/api/attr/setBlockAttrs", { id: blockId, attrs });
}

/** 读回块全部属性（官方 /api/attr/getBlockAttrs），用于删改前权威归属校验 */
export async function getBlockAttrs(blockId: string): Promise<Record<string, string>> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(blockId)) throw new Error(tError("blocks.invalidBlockId", "blockId 不是合法的思源 ID"));
    const data = await kernelPost<Record<string, unknown>>("/api/attr/getBlockAttrs", { id: blockId });
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(data)) {
        if (typeof v === "string") out[k] = v;
    }
    return out;
}

/** 任务项勾选标记（官方端点只认列表项 ID；marker: "x" 勾选 / " " 取消） */
export async function updateTaskListItemMarker(blockId: string, marker: "x" | " "): Promise<void> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(blockId)) throw new Error(tError("blocks.invalidBlockId", "blockId 不是合法的思源 ID"));
    await kernelPost<unknown>("/api/block/updateTaskListItemMarker", { id: blockId, marker });
}

/** 人物文档内本插件的跟进任务块（关联键反查 + type='i' 过滤列表容器；markdown 含勾选态） */
export async function findFollowUpTaskBlocks(
    rootId: string,
): Promise<Array<{ blockId: string; followUpId: string; markdown: string }>> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(rootId)) throw new Error(tError("blocks.invalidRootId", "rootId 不是合法的思源 ID"));
    const result: Array<{ blockId: string; followUpId: string; markdown: string }> = [];
    const PAGE_SIZE = 64;
    const MAX_PAGES = 500;
    let afterId = "";
    for (let page = 0; page < MAX_PAGES; page++) {
        const afterClause = afterId ? ` AND id > '${afterId}'` : "";
        const rows = await querySql<unknown>(
            `SELECT id, ial, markdown FROM blocks WHERE root_id = '${rootId}' AND type = 'i' AND subtype = 't' AND ial LIKE '%${FOLLOW_UP_ATTR}="%'${afterClause} ORDER BY id LIMIT ${PAGE_SIZE}`,
        );
        if (rows.length === 0) break;
        let lastId = "";
        for (const raw of rows) {
            const row = assertKernelRecord("/api/query/sql", raw);
            if (typeof row.id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(row.id)
                || typeof row.markdown !== "string") {
                throw new KernelProtocolError("/api/query/sql", tError("blocks.followUpQueryShapeInvalid", "跟进任务查询返回异常形状"));
            }
            if (afterId && row.id <= afterId || lastId && row.id <= lastId) {
                throw new KernelProtocolError(BLOCKS_SQL_ROUTE, tError("blocks.followUpQueryShapeInvalid", "跟进任务查询分页游标未前进"));
            }
            lastId = row.id;
            let followUpId = "";
            if (typeof row.ial === "string") {
                const match = row.ial.match(new RegExp(`${FOLLOW_UP_ATTR}="([^"]+)"`));
                if (match?.[1]) followUpId = match[1];
            } else if (row.ial && typeof row.ial === "object") {
                followUpId = String((row.ial as Record<string, unknown>)[FOLLOW_UP_ATTR] || "");
            }
            if (followUpId) result.push({ blockId: row.id, followUpId, markdown: row.markdown });
        }
        if (rows.length < PAGE_SIZE || !lastId || lastId === afterId) break;
        afterId = lastId;
    }
    return result;
}

function hasTrailingSlashOrEmptySegment(rawPath: string): boolean {
    const trimmed = String(rawPath || "").trim().replace(/\\+/g, "/");
    if (!trimmed) return true;
    if (trimmed.endsWith("/")) return true;
    const collapsed = trimmed.replace(/\/+/g, "/");
    if (collapsed === "/" || collapsed.endsWith("/")) return true;
    const parts = collapsed.split("/").slice(collapsed.startsWith("/") ? 1 : 0);
    if (parts.length === 0) return true;
    const lastSeg = parts[parts.length - 1];
    return !lastSeg || !lastSeg.trim();
}

function renderGoDateLayout(layout: string, yyyy: string, mm: string, dd: string): string | null {
    if (!layout) return null;
    let out = "";
    let hasDateToken = false;
    let i = 0;
    while (i < layout.length) {
        if (layout.startsWith("2006", i)) {
            out += yyyy;
            hasDateToken = true;
            i += 4;
            continue;
        }
        if (layout.startsWith("06", i)) {
            out += yyyy.slice(-2);
            hasDateToken = true;
            i += 2;
            continue;
        }
        if (layout.startsWith("01", i)) {
            out += mm;
            hasDateToken = true;
            i += 2;
            continue;
        }
        if (layout.startsWith("02", i)) {
            out += dd;
            hasDateToken = true;
            i += 2;
            continue;
        }
        if (layout[i] === "_" && layout[i + 1] === "2") {
            return null;
        }
        if (layout[i] === "1" && !/\d/.test(layout[i + 1] || "")) {
            out += String(Number(mm));
            hasDateToken = true;
            i += 1;
            continue;
        }
        if (layout[i] === "2" && !/\d/.test(layout[i + 1] || "")) {
            out += String(Number(dd));
            hasDateToken = true;
            i += 1;
            continue;
        }
        const ch = layout[i]!;
        if (/[-_./ \u4e00-\u9fff]/.test(ch)) {
            out += ch;
            i += 1;
            continue;
        }
        return null;
    }
    return hasDateToken ? out : null;
}

/**
 * 查询指定笔记本中指定日期的日记文档。
 * SQL 负责候选筛选，最终必须核验精确 marker 或标准化路径；任何查询/解码异常都会
 * 直接向上抛出，让写入调用方 fail-closed，而不是退化为全库或普通文档命中。
 */
export async function findDailyNoteDocument(notebookId: string | undefined, dateStr: string): Promise<{ docId: string; hpath: string } | null> {
    if (!notebookId || !BLOCK_ID_REGEX.test(notebookId)) return null;
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!dateMatch) return null;
    const [, yyyy, mm, dd] = dateMatch;
    const compact = `${yyyy}${mm}${dd}`;
    const safeCompact = escapeSqlString(compact);
    const notConflict = "AND content NOT LIKE '%(冲突%' AND content NOT LIKE '%conflict%' AND content NOT LIKE '%(Conflicted%' AND hpath NOT LIKE '%(冲突%' AND hpath NOT LIKE '%conflict%' AND hpath NOT LIKE '%(Conflicted%'";
    const markerRows = await querySql<unknown>(
        `SELECT id, hpath, ial, box FROM blocks WHERE type='d' AND box='${notebookId}' AND (ial LIKE '%custom-dailynote-${safeCompact}%' OR ial LIKE '%custom-dailynote="${safeCompact}"%') ${notConflict} ORDER BY created ASC LIMIT 50`,
    );
    const markerKey = `custom-dailynote-${compact}`;
    const hasExactMarker = (ial: unknown): boolean => {
        if (ial && typeof ial === "object" && !Array.isArray(ial)) {
            const attrs = ial as Record<string, unknown>;
            return Object.prototype.hasOwnProperty.call(attrs, markerKey)
                || attrs["custom-dailynote"] === compact
                || attrs["custom-dailynote"] === `${yyyy}-${mm}-${dd}`;
        }
        if (typeof ial !== "string") return false;
        const text = ial.replace(/\s+/g, " ");
        return new RegExp(`(?:^|[\\s{])${markerKey}(?:=|\\s|})`).test(text)
            || new RegExp(`(?:^|[\\s{])custom-dailynote=["']?${compact}["']?(?:[\\s}]|$)`).test(text);
    };
    const pick = (rows: unknown[], exactPath?: string): { docId: string; hpath: string } | null => {
        for (const raw of rows) {
            const row = assertKernelRecord("/api/query/sql", raw);
            if (typeof row.id !== "string" || !BLOCK_ID_REGEX.test(row.id) || row.box !== notebookId || typeof row.hpath !== "string") {
                throw new KernelProtocolError("/api/query/sql", tError("blocks.diaryCandidateInvalid", "日记候选返回异常身份或路径"));
            }
            const normalizedPath = row.hpath.replace(/\\/g, "/").replace(/\/+$/, "");
            if (hasExactMarker(row.ial) || (exactPath && normalizedPath === exactPath)) {
                return { docId: row.id, hpath: row.hpath };
            }
        }
        return null;
    };
    const marked = pick(markerRows);
    if (marked) return marked;

    // 只用当前笔记本配置中的 dailyNoteSavePath 生成完整路径后做相等比较。
    // 未知/不支持的模板或尾斜杠模板不能退化为 LIKE、contains 或任意普通页。
    let confResponse: unknown;
    try {
        confResponse = await kernelPost<unknown>("/api/notebook/getNotebookConf", { notebook: notebookId });
    } catch (error) {
        if (error instanceof KernelProtocolError) return null;
        throw error;
    }
    if (!confResponse || typeof confResponse !== "object" || Array.isArray(confResponse)) return null;
    const conf = confResponse as Record<string, unknown>;
    const confValue = conf.conf && typeof conf.conf === "object" && !Array.isArray(conf.conf) ? conf.conf as Record<string, unknown> : conf;
    const template = typeof confValue.dailyNoteSavePath === "string" ? confValue.dailyNoteSavePath.trim() : "";
    if (!template) return null;
    if (hasTrailingSlashOrEmptySegment(template)) {
        throw new KernelProtocolError("/api/notebook/getNotebookConf", tError("blocks.diaryTemplateTrailingSlash", "日记保存路径模板存在尾斜杠或空段"));
    }

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const tryRenderSprig = async (tpl: string): Promise<string | null> => {
        let sprigData: unknown;
        try {
            sprigData = await kernelPost<unknown>("/api/template/renderSprig", { template: tpl });
        } catch {
            return null;
        }
        if (typeof sprigData !== "string") return null;
        const candidate = sprigData.trim();
        if (!candidate || /\{\{|\}\}/.test(candidate)) return null;
        if (hasTrailingSlashOrEmptySegment(candidate)) {
            throw new KernelProtocolError("/api/template/renderSprig", tError("blocks.diaryPathTrailingSlash", "日记保存路径存在尾斜杠或空段"));
        }
        return candidate;
    };

    let rendered = "";
    if (dateStr.trim() === todayStr) {
        const sprigToday = await tryRenderSprig(template);
        if (sprigToday) rendered = sprigToday;
    }
    if (!rendered) {
        let unsupported = false;
        const localRendered = template.replace(/\{\{([\s\S]*?)\}\}/g, (_all, expr: string) => {
            const parts = expr.trim().match(/^now\s*\|\s*date\s*(?:"([^"]*)"|'([^']*)')$/);
            const layout = parts?.[1] ?? parts?.[2] ?? "";
            const formatted = renderGoDateLayout(layout, yyyy, mm, dd);
            if (formatted === null) {
                unsupported = true;
                return "";
            }
            return formatted;
        });
        if (!unsupported && !/\{\{|\}\}/.test(localRendered)) {
            if (hasTrailingSlashOrEmptySegment(localRendered)) {
                throw new KernelProtocolError("/api/notebook/getNotebookConf", tError("blocks.diaryTemplateTrailingSlash", "日记保存路径模板存在尾斜杠或空段"));
            }
            rendered = localRendered;
        } else if (dateStr.trim() !== todayStr && /\bnow\b/.test(template)) {
            const datedTemplate = template.replace(/\{\{([\s\S]*?)\}\}/g, (_all, expr: string) => {
                const boundExpr = expr.replace(/\bnow\b/g, `(toDate "2006-01-02" "${yyyy}-${mm}-${dd}")`);
                return `{{${boundExpr}}}`;
            });
            const sprigDated = await tryRenderSprig(datedTemplate);
            if (sprigDated) {
                rendered = sprigDated;
            }
        }
    }
    if (!rendered || /\{\{|\}\}/.test(rendered)) {
        throw new KernelProtocolError("/api/notebook/getNotebookConf", tError("blocks.diaryTemplateUnsafe", "日记保存路径模板无法安全解析"));
    }
    if (hasTrailingSlashOrEmptySegment(rendered)) {
        throw new KernelProtocolError("/api/notebook/getNotebookConf", tError("blocks.diaryTemplateTrailingSlash", "日记保存路径模板存在尾斜杠或空段"));
    }
    const collapsed = rendered.trim().replace(/\\+/g, "/").replace(/\/+/g, "/");
    const exactPath = collapsed.startsWith("/") ? collapsed : `/${collapsed}`;
    if (exactPath === "/") throw new KernelProtocolError("/api/notebook/getNotebookConf", tError("blocks.diaryPathEmpty", "日记保存路径为空"));
    const pathRows = await querySql<unknown>(
        `SELECT id, hpath, ial, box FROM blocks WHERE type='d' AND box='${notebookId}' AND hpath='${escapeSqlString(exactPath)}' ${notConflict} ORDER BY created ASC LIMIT 2`,
    );
    const bySql = pick(pathRows, exactPath);
    if (bySql) return bySql;
    try {
        const idsData = await kernelPost<unknown>("/api/filetree/getIDsByHPath", { notebook: notebookId, path: exactPath });
        if (Array.isArray(idsData)) {
            const validIds = idsData
                .filter((id): id is string => typeof id === "string" && BLOCK_ID_REGEX.test(id))
                .sort();
            if (validIds.length > 0) {
                return { docId: validIds[0]!, hpath: exactPath };
            }
        }
    } catch { /* ignore filetree fallback errors */ }
    return null;
}

/** 划词转互动来源上下文判定：识别来源块是否位于已有日记文档或已有反链笔记块 */
export async function inspectSelectionSourceContext(
    sourceBlockId: string | undefined,
    personDocId: string,
    rootDocId?: string,
    personName?: string,
): Promise<{ isDailyNoteDoc: boolean; isBacklinkBlock: boolean }> {
    const validBlockId = sourceBlockId && BLOCK_ID_REGEX.test(sourceBlockId.trim()) ? sourceBlockId.trim() : "";
    const validRootId = rootDocId && BLOCK_ID_REGEX.test(rootDocId.trim()) ? rootDocId.trim() : "";
    const validPersonId = BLOCK_ID_REGEX.test(personDocId.trim()) ? personDocId.trim() : "";
    let isDailyNoteDoc = false;
    let isBacklinkBlock = false;

    const isDailyDocMeta = (ial: unknown, hpath: unknown): boolean => {
        const ialStr = typeof ial === "string" ? ial : "";
        const hpathStr = typeof hpath === "string" ? hpath.replace(/\\/g, "/") : "";
        if (/custom-dailynote(?:-|\s*=)/i.test(ialStr)) return true;
        if (/(?:^|\/)(?:daily\s*note|日记|journal)(?:\/|$)/i.test(hpathStr)) return true;
        if (/(?:^|\/)20\d{2}[-/年](?:0?[1-9]|1[0-2])[-/月](?:0?[1-9]|[12]\d|3[01])(?:日)?$/i.test(hpathStr)) return true;
        return false;
    };

    let effectiveRootId = validRootId;
    let docChecked = false;
    if (validBlockId) {
        const blockRows = await querySql<unknown>(
            `SELECT b.id, b.root_id, b.content, b.markdown, b.ial, d.hpath AS doc_hpath, d.ial AS doc_ial ` +
            `FROM blocks b LEFT JOIN blocks d ON d.id = b.root_id AND d.type = 'd' ` +
            `WHERE b.id = '${validBlockId}' LIMIT 1`,
        );
        if (blockRows.length === 1) {
            const row = assertKernelRecord("/api/query/sql", blockRows[0]);
            if (typeof row.root_id === "string" && BLOCK_ID_REGEX.test(row.root_id)) {
                effectiveRootId = row.root_id;
            }
            if (row.doc_ial || row.doc_hpath) {
                docChecked = true;
                if (isDailyDocMeta(row.doc_ial, row.doc_hpath)) {
                    isDailyNoteDoc = true;
                }
            } else if (isDailyDocMeta(row.ial, undefined)) {
                isDailyNoteDoc = true;
            }
            const contentText = typeof row.content === "string" ? row.content : "";
            const markdownText = typeof row.markdown === "string" ? row.markdown : "";
            if (validPersonId && (markdownText.includes(validPersonId) || contentText.includes(validPersonId))) {
                isBacklinkBlock = true;
            }
            const cleanName = personName?.trim();
            if (!isBacklinkBlock && cleanName && cleanName.length >= 2 && effectiveRootId !== validPersonId) {
                if (contentText.includes(cleanName) || markdownText.includes(cleanName)) {
                    isBacklinkBlock = true;
                }
            }
        }
    }

    if (!docChecked && !isDailyNoteDoc && effectiveRootId) {
        const docRows = await querySql<unknown>(
            `SELECT hpath, ial FROM blocks WHERE id = '${effectiveRootId}' AND type = 'd' LIMIT 1`,
        );
        if (docRows.length === 1) {
            const docRow = assertKernelRecord("/api/query/sql", docRows[0]);
            if (isDailyDocMeta(docRow.ial, docRow.hpath)) {
                isDailyNoteDoc = true;
            }
        }
    }

    if (!isBacklinkBlock && validPersonId && validBlockId) {
        const refRows = await querySql<unknown>(
            `SELECT block_id FROM refs WHERE block_id = '${validBlockId}' AND (def_block_root_id = '${validPersonId}' OR def_block_id = '${validPersonId}') LIMIT 1`,
        );
        if (refRows.length > 0) {
            isBacklinkBlock = true;
        }
    }

    return { isDailyNoteDoc, isBacklinkBlock };
}

/** 查询指定城市的专题文档（按 custom-lvct-city 属性反查） */
export async function findCityTopicDocument(notebookId: string, city: string): Promise<{ docId: string; hpath: string } | null> {
    assertSafeBlockId(notebookId, "notebookId");
    const safeCity = escapeSqlLike(city);
    const rows = await querySql<unknown>(
        `SELECT id, hpath FROM blocks WHERE type='d' AND box='${notebookId}' AND ial LIKE '%custom-lvct-city="${safeCity}"%' ESCAPE '\\' LIMIT 1`,
    );
    if (!rows.length) return null;
    const row = assertKernelRecord("/api/query/sql", rows[0]);
    return { docId: String(row.id), hpath: String(row.hpath) };
}
