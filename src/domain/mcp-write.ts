/**
 * 人脉受控写入 MCP（lv_contacts_write）安全契约的纯逻辑层。
 *
 * 零 DOM / 零 Node / 零 siyuan 运行时依赖，可同时被内核 goja bundle、单测与前端复用：
 * - 5 个白名单 AV 字段（phone / email / wechat / group / tags）的校验、归一、单元格值构造与投影；
 * - 预览/审计用的脱敏掩码与 diff（绝不把完整电话/邮箱/微信写进审计）；
 * - 审计（脱敏，200 条）与回滚备份（含旧值，50 条，不对外）的有界存储记录规整；
 * - 内核广播 ↔ 前端刷新的通知契约。
 * 不处理姓名/生日/备注/事实/关系/互动/机构，也不触碰人物文档 Markdown 或 IAL。
 */

export const MCP_WRITE_FIELDS = ["phone", "email", "wechat", "group", "tags"] as const;
import { trimBoundedLogEntries } from "../libs/core/lv-bounded-log.ts";
import { isHostReadOnly, hostReadOnlyMessage } from "../libs/core/lv-host-readonly.ts";
export type McpWriteField = (typeof MCP_WRITE_FIELDS)[number];

export const MCP_WRITE_FIELD_LABELS: Readonly<Record<McpWriteField, string>> = {
    phone: "电话",
    email: "邮箱",
    wechat: "微信",
    group: "分组",
    tags: "标签",
};

export const MCP_WRITE_LIMITS = {
    phoneMax: 32,
    emailMax: 254,
    wechatMax: 64,
    groupMax: 40,
    tagsMax: 20,
    tagMax: 24,
} as const;

export const MCP_WRITE_ACTION = "update_person";
export const MCP_WRITE_CAPABILITY = "lv_contacts_write";
export const MCP_WRITE_SETTINGS_KEY = "mcpWritesEnabled";
export const MCP_WRITE_CONFIRM_TTL_MS = 120_000;
export const MCP_WRITE_AUDIT_FILE = "mcp-write-audit.json";
export const MCP_WRITE_BACKUP_FILE = "mcp-write-backups.json";
export const MCP_WRITE_STATE_FILE = "mcp-write-state.json";
export const MCP_WRITE_AUDIT_LIMIT = 200;
export const MCP_WRITE_BACKUP_LIMIT = 50;
export const MCP_WRITE_PENDING_LIMIT = 50;
export const MCP_CONTACTS_CHANGED_EVENT = "siyuan-contacts.mcp-contacts-changed";
export const MCP_WRITE_CHANNEL = "mcp:lv_contacts_write";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const DOC_ID_RE = /^\d{14}-[0-9a-z]{7}$/;

export interface McpWriteValues {
    phone: string;
    email: string;
    wechat: string;
    group: string;
    tags: string[];
}

export type McpWritePatch = Partial<Record<McpWriteField, string | string[]>>;

export interface McpFieldDiff {
    field: McpWriteField;
    before: string;
    after: string;
}

export type McpWriteValidation =
    | { ok: true; patch: McpWritePatch }
    | { ok: false; code: "FIELD_NOT_WRITABLE" | "INVALID_ARGUMENT" | "HOST_READ_ONLY"; message: string };

export type McpAuditPhase = "dryRun" | "confirm" | "rollback" | "reject";
export type McpAuditResult = "ok" | "noChange" | string;

export interface McpAuditEntry {
    id: string;
    ts: number;
    phase: McpAuditPhase;
    action: string;
    by: string;
    docId?: string;
    itemId?: string;
    fields?: McpFieldDiff[];
    result: McpAuditResult;
    readback?: "ok" | "unverified" | "skipped";
    backupId?: string;
    durationMs?: number;
    code?: string;
}

export type McpBackupStatus = "active" | "rolled_back" | "rollback_failed";

export interface McpBackupField {
    field: McpWriteField;
    keyId: string;
    before: string | string[];
    after: string | string[];
}

export interface McpBackupRecord {
    backupId: string;
    ts: number;
    action: string;
    notebookId: string;
    avId: string;
    dbBlockId: string;
    docId: string;
    itemId: string;
    fields: McpBackupField[];
    status: McpBackupStatus;
    rollbackToken?: string;
    rolledBackAt?: number;
    failureCode?: string;
}

export interface McpPersistedConfirmToken {
    token: string;
    action: string;
    argsHash: string;
    expiresAt: number;
}

export interface McpPersistedBaseline {
    argsHash: string;
    docId: string;
    itemId: string;
    anchors: { notebookId: string; avId: string; dbBlockId: string };
    before: McpWriteValues;
    after: McpWriteValues;
    changedFields: McpWriteField[];
    at: number;
}

export interface McpPersistedWriteState {
    schemaVersion: 1;
    pendingTokens: McpPersistedConfirmToken[];
    pendingBaselines: McpPersistedBaseline[];
}

export interface McpContactsChangedNotice {
    schema: 1;
    source: "mcp";
    action: "update_person" | "rollback_write";
    docId: string;
    fields: McpWriteField[];
    changedAt: number;
}

export function isMcpWriteField(value: unknown): value is McpWriteField {
    return typeof value === "string" && (MCP_WRITE_FIELDS as readonly string[]).includes(value);
}

export function isMcpDocId(value: unknown): value is string {
    return typeof value === "string" && DOC_ID_RE.test(value);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

/** 校验并归一 fields 补丁：只允许 5 个白名单字段，逐字段校验，未知字段一律 FIELD_NOT_WRITABLE。 */
export function validateMcpWritePatch(raw: unknown): McpWriteValidation {
    if (isHostReadOnly()) return { ok: false, code: "HOST_READ_ONLY", message: hostReadOnlyMessage() };
    if (!isRecord(raw)) return { ok: false, code: "INVALID_ARGUMENT", message: "fields 必须是对象" };
    const keys = Object.keys(raw);
    if (keys.length === 0) return { ok: false, code: "INVALID_ARGUMENT", message: "fields 至少包含一个可写字段" };
    for (const key of keys) {
        if (!isMcpWriteField(key)) {
            return { ok: false, code: "FIELD_NOT_WRITABLE", message: `字段 ${key.slice(0, 40)} 不在受控写入白名单内` };
        }
    }
    const patch: McpWritePatch = {};
    for (const key of keys) {
        const field = key as McpWriteField;
        const value = raw[field];
        if (field === "tags") {
            if (!Array.isArray(value)) return { ok: false, code: "INVALID_ARGUMENT", message: "tags 必须是字符串数组" };
            if (value.length > MCP_WRITE_LIMITS.tagsMax) {
                return { ok: false, code: "INVALID_ARGUMENT", message: `tags 最多 ${MCP_WRITE_LIMITS.tagsMax} 项` };
            }
            const tags: string[] = [];
            for (const item of value) {
                if (typeof item !== "string") return { ok: false, code: "INVALID_ARGUMENT", message: "tags 只能包含字符串" };
                const tag = item.trim();
                if (!tag) continue;
                if (CONTROL_RE.test(tag)) return { ok: false, code: "INVALID_ARGUMENT", message: "tags 不能包含控制字符" };
                if (tag.length > MCP_WRITE_LIMITS.tagMax) {
                    return { ok: false, code: "INVALID_ARGUMENT", message: `单个标签不能超过 ${MCP_WRITE_LIMITS.tagMax} 字` };
                }
                if (!tags.includes(tag)) tags.push(tag);
            }
            if (tags.length > MCP_WRITE_LIMITS.tagsMax) {
                return { ok: false, code: "INVALID_ARGUMENT", message: `tags 最多 ${MCP_WRITE_LIMITS.tagsMax} 项` };
            }
            patch.tags = tags;
            continue;
        }
        if (typeof value !== "string") return { ok: false, code: "INVALID_ARGUMENT", message: `${field} 必须是字符串` };
        const text = value.trim();
        if (CONTROL_RE.test(text)) return { ok: false, code: "INVALID_ARGUMENT", message: `${field} 不能包含控制字符` };
        if (field === "phone" && text.length > MCP_WRITE_LIMITS.phoneMax) {
            return { ok: false, code: "INVALID_ARGUMENT", message: `phone 不能超过 ${MCP_WRITE_LIMITS.phoneMax} 字符` };
        }
        if (field === "email") {
            if (text.length > MCP_WRITE_LIMITS.emailMax) {
                return { ok: false, code: "INVALID_ARGUMENT", message: `email 不能超过 ${MCP_WRITE_LIMITS.emailMax} 字符` };
            }
            if (text && !EMAIL_RE.test(text)) return { ok: false, code: "INVALID_ARGUMENT", message: "邮箱格式不正确" };
        }
        if (field === "wechat" && text.length > MCP_WRITE_LIMITS.wechatMax) {
            return { ok: false, code: "INVALID_ARGUMENT", message: `wechat 不能超过 ${MCP_WRITE_LIMITS.wechatMax} 字符` };
        }
        if (field === "group" && text.length > MCP_WRITE_LIMITS.groupMax) {
            return { ok: false, code: "INVALID_ARGUMENT", message: `group 不能超过 ${MCP_WRITE_LIMITS.groupMax} 字符` };
        }
        patch[field] = text;
    }
    return { ok: true, patch };
}

export function emptyMcpWriteValues(): McpWriteValues {
    return { phone: "", email: "", wechat: "", group: "", tags: [] };
}

/** 合并补丁到现有值（不修改入参）。 */
export function mergeMcpWriteValues(current: McpWriteValues, patch: McpWritePatch): McpWriteValues {
    return {
        phone: patch.phone !== undefined ? String(patch.phone) : current.phone,
        email: patch.email !== undefined ? String(patch.email) : current.email,
        wechat: patch.wechat !== undefined ? String(patch.wechat) : current.wechat,
        group: patch.group !== undefined ? String(patch.group) : current.group,
        tags: patch.tags !== undefined ? (Array.isArray(patch.tags) ? [...patch.tags] : []) : [...current.tags],
    };
}

export function mcpFieldValuesEqual(field: McpWriteField, a: string | string[], b: string | string[]): boolean {
    if (field === "tags") {
        const left = Array.isArray(a) ? a : [];
        const right = Array.isArray(b) ? b : [];
        return left.length === right.length && left.every((item, index) => item === right[index]);
    }
    return String(a ?? "") === String(b ?? "");
}

/** 预览/审计脱敏：电话/邮箱/微信掩码；分组/标签按文本截断。 */
export function maskMcpValue(field: McpWriteField, value: string | string[]): string {
    if (field === "tags") {
        const tags = Array.isArray(value) ? value : [];
        return tags.length ? tags.join("、").slice(0, 80) : "(空)";
    }
    const text = String(value ?? "");
    if (!text) return "(空)";
    if (field === "phone") {
        if (text.length <= 4) return "****";
        if (text.length <= 7) return `${text.slice(0, 1)}****${text.slice(-1)}`;
        return `${text.slice(0, 3)}****${text.slice(-4)}`;
    }
    if (field === "email") {
        const at = text.indexOf("@");
        if (at <= 0) return `${text.slice(0, 1)}***`;
        return `${text.slice(0, 1)}***${text.slice(at)}`;
    }
    if (field === "wechat") return text.length <= 2 ? "***" : `${text.slice(0, 2)}***`;
    return text.slice(0, 40);
}

/** 前后值 diff：仅列出变化的字段（按固定字段顺序），全部为脱敏值。 */
export function diffMcpWriteValues(before: McpWriteValues, after: McpWriteValues, onlyFields?: readonly McpWriteField[]): { diffs: McpFieldDiff[]; changedFields: McpWriteField[]; noChange: boolean } {
    const scope = onlyFields ?? MCP_WRITE_FIELDS;
    const diffs: McpFieldDiff[] = [];
    const changedFields: McpWriteField[] = [];
    for (const field of MCP_WRITE_FIELDS) {
        if (!scope.includes(field)) continue;
        const a = before[field];
        const b = after[field];
        if (mcpFieldValuesEqual(field, a, b)) continue;
        changedFields.push(field);
        diffs.push({ field, before: maskMcpValue(field, a), after: maskMcpValue(field, b) });
    }
    return { diffs, changedFields, noChange: changedFields.length === 0 };
}

export interface McpWriteCellPayload {
    type: string;
    value: Record<string, unknown>;
}

/** 与前端 `cellForContactWrite` 对齐的 5 字段单元格写入体（写端点 value 字段）。 */
export function buildMcpCellValue(field: McpWriteField, value: string | string[]): McpWriteCellPayload {
    switch (field) {
        case "phone":
            return { type: "phone", value: { phone: { content: String(value ?? "") } } };
        case "email":
            return { type: "email", value: { email: { content: String(value ?? "") } } };
        case "wechat":
            return { type: "text", value: { text: { content: String(value ?? "") } } };
        case "group": {
            const text = String(value ?? "").trim();
            return { type: "select", value: { mSelect: text ? [{ content: text, color: "1" }] : [] } };
        }
        case "tags": {
            const list = Array.isArray(value) ? value : [];
            return {
                type: "mSelect",
                value: { mSelect: list.map((tag, index) => ({ content: String(tag), color: String((index % 9) + 1) })) },
            };
        }
    }
}

/** 从 renderAttributeView 行单元格与 fieldMap 提取 5 字段当前值。 */
export function extractMcpValuesFromCells(
    cells: readonly { value?: Record<string, unknown> }[] | undefined,
    fieldMap: Record<string, string>,
): McpWriteValues {
    const out = emptyMcpWriteValues();
    const keyToField = new Map<string, McpWriteField>();
    for (const field of MCP_WRITE_FIELDS) {
        const keyId = cleanText(fieldMap[field]);
        if (keyId) keyToField.set(keyId, field);
    }
    for (const cell of cells ?? []) {
        const value = isRecord(cell?.value) ? cell.value : null;
        if (!value) continue;
        const field = keyToField.get(typeof value.keyID === "string" ? value.keyID : "");
        if (!field) continue;
        if (field === "phone") {
            out.phone = isRecord(value.phone) && typeof value.phone.content === "string" ? value.phone.content : "";
        } else if (field === "email") {
            out.email = isRecord(value.email) && typeof value.email.content === "string" ? value.email.content : "";
        } else if (field === "wechat") {
            out.wechat = isRecord(value.text) && typeof value.text.content === "string" ? value.text.content : "";
        } else if (field === "group") {
            const first = Array.isArray(value.mSelect) && isRecord(value.mSelect[0]) ? value.mSelect[0] : null;
            out.group = first && typeof first.content === "string" ? first.content.trim() : "";
        } else if (field === "tags") {
            out.tags = Array.isArray(value.mSelect)
                ? value.mSelect.map((entry) => (isRecord(entry) && typeof entry.content === "string" ? entry.content : "")).filter(Boolean)
                : [];
        }
    }
    return out;
}

/* ------------------------------ 审计 / 备份存储规整 ------------------------------ */

export function normalizeMcpAuditLog(raw: unknown): McpAuditEntry[] {
    if (!Array.isArray(raw)) return [];
    const filtered = raw.filter((entry): entry is McpAuditEntry => isRecord(entry) && typeof entry.ts === "number" && typeof entry.action === "string");
    return trimBoundedLogEntries(filtered, {
        maxEntries: MCP_WRITE_AUDIT_LIMIT,
        order: "oldest-first",
        timestampKeys: ["ts"],
        missingTimestampPolicy: "oldest",
    });
}

export function appendMcpAuditLog(raw: unknown, entry: McpAuditEntry): McpAuditEntry[] {
    return normalizeMcpAuditLog([...normalizeMcpAuditLog(raw), entry]);
}

function trimMcpBackups(records: McpBackupRecord[]): McpBackupRecord[] {
    // status=active 的备份是未回滚写入的唯一恢复依据：永不因条数或时间被裁剪。
    if (records.length <= MCP_WRITE_BACKUP_LIMIT) return records;
    const nonActiveIndexes: number[] = [];
    for (let index = 0; index < records.length; index += 1) {
        if (records[index].status !== "active") nonActiveIndexes.push(index);
    }
    if (nonActiveIndexes.length <= MCP_WRITE_BACKUP_LIMIT) return records;
    const keptNonActive = new Set<number>();
    const trimmedNonActive = trimBoundedLogEntries(nonActiveIndexes.map((index) => ({ index, ts: records[index].ts })), {
        maxEntries: MCP_WRITE_BACKUP_LIMIT,
        order: "oldest-first",
        timestampKeys: ["ts"],
        missingTimestampPolicy: "oldest",
    });
    for (const item of trimmedNonActive) keptNonActive.add(item.index);
    return records.filter((record, index) => record.status === "active" || keptNonActive.has(index));
}

export function normalizeMcpBackups(raw: unknown): McpBackupRecord[] {
    if (!Array.isArray(raw)) return [];
    const filtered = raw.filter((record): record is McpBackupRecord => isRecord(record) && typeof record.backupId === "string" && Array.isArray(record.fields));
    return trimMcpBackups(filtered);
}

export function appendMcpBackupRecord(raw: unknown, record: McpBackupRecord): McpBackupRecord[] {
    return normalizeMcpBackups([...normalizeMcpBackups(raw), record]);
}

export function updateMcpBackupStatus(
    raw: unknown,
    backupId: string,
    status: McpBackupStatus,
    extra: { rolledBackAt?: number; failureCode?: string } = {},
): McpBackupRecord[] {
    return normalizeMcpBackups(raw).map((record) => record.backupId === backupId
        ? { ...record, status, ...(extra.rolledBackAt !== undefined ? { rolledBackAt: extra.rolledBackAt } : {}), ...(extra.failureCode ? { failureCode: extra.failureCode } : {}) }
        : record);
}

/** 将签发的 rollbackToken 持久化回填到对应备份记录，支持内核重启后凭原令牌一次性回滚。 */
export function attachMcpBackupRollbackToken(
    raw: unknown,
    backupId: string,
    rollbackToken: string,
): McpBackupRecord[] {
    const cleanToken = cleanText(rollbackToken);
    if (!cleanToken) return normalizeMcpBackups(raw);
    return normalizeMcpBackups(raw).map((record) => record.backupId === backupId
        ? { ...record, rollbackToken: cleanToken }
        : record);
}

/** 按 rollbackToken 查找备份记录（仅精确匹配非空字符串）。 */
export function findMcpBackupByRollbackToken(
    raw: unknown,
    rollbackToken: string,
): McpBackupRecord | null {
    const cleanToken = cleanText(rollbackToken);
    if (!cleanToken) return null;
    const list = normalizeMcpBackups(raw);
    for (let i = list.length - 1; i >= 0; i -= 1) {
        if (list[i].rollbackToken === cleanToken) return list[i];
    }
    return null;
}

function normalizePersistedValues(raw: unknown): McpWriteValues | null {
    if (!isRecord(raw)) return null;
    const tags = Array.isArray(raw.tags)
        ? raw.tags.filter((item): item is string => typeof item === "string")
        : [];
    return {
        phone: typeof raw.phone === "string" ? raw.phone : "",
        email: typeof raw.email === "string" ? raw.email : "",
        wechat: typeof raw.wechat === "string" ? raw.wechat : "",
        group: typeof raw.group === "string" ? raw.group : "",
        tags: [...tags],
    };
}

function normalizePersistedToken(raw: unknown): McpPersistedConfirmToken | null {
    if (!isRecord(raw)) return null;
    const token = cleanText(raw.token);
    const action = cleanText(raw.action);
    const argsHash = cleanText(raw.argsHash);
    const expiresAt = typeof raw.expiresAt === "number" && Number.isFinite(raw.expiresAt) ? raw.expiresAt : 0;
    if (!token || !action || !argsHash || expiresAt <= 0) return null;
    return { token, action, argsHash, expiresAt };
}

function normalizePersistedBaseline(raw: unknown): McpPersistedBaseline | null {
    if (!isRecord(raw)) return null;
    const argsHash = cleanText(raw.argsHash);
    const docId = cleanText(raw.docId);
    const itemId = cleanText(raw.itemId);
    const anchorsRaw = isRecord(raw.anchors) ? raw.anchors : null;
    const notebookId = anchorsRaw ? cleanText(anchorsRaw.notebookId) : "";
    const avId = anchorsRaw ? cleanText(anchorsRaw.avId) : "";
    const dbBlockId = anchorsRaw ? cleanText(anchorsRaw.dbBlockId) : "";
    const before = normalizePersistedValues(raw.before);
    const after = normalizePersistedValues(raw.after);
    const at = typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : 0;
    if (!argsHash || !docId || !itemId || !notebookId || !avId || !dbBlockId || !before || !after || at <= 0) {
        return null;
    }
    const changedFields = Array.isArray(raw.changedFields)
        ? raw.changedFields.filter(isMcpWriteField)
        : [];
    return {
        argsHash,
        docId,
        itemId,
        anchors: { notebookId, avId, dbBlockId },
        before,
        after,
        changedFields,
        at,
    };
}

/** 规范化并按 TTL/容量裁剪持久化确认令牌与预览基线状态。 */
export function normalizeMcpWriteState(
    raw: unknown,
    nowMs: number,
    baselineTtlMs: number,
): McpPersistedWriteState {
    const obj = isRecord(raw) ? raw : {};
    const rawTokens = Array.isArray(obj.pendingTokens) ? obj.pendingTokens : [];
    const rawBaselines = Array.isArray(obj.pendingBaselines) ? obj.pendingBaselines : [];

    const tokens: McpPersistedConfirmToken[] = [];
    for (const item of rawTokens) {
        const parsed = normalizePersistedToken(item);
        if (!parsed) continue;
        if (parsed.expiresAt < nowMs) continue;
        tokens.push(parsed);
    }

    const baselines: McpPersistedBaseline[] = [];
    for (const item of rawBaselines) {
        const parsed = normalizePersistedBaseline(item);
        if (!parsed) continue;
        if (nowMs - parsed.at > baselineTtlMs) continue;
        baselines.push(parsed);
    }

    return {
        schemaVersion: 1,
        pendingTokens: trimBoundedLogEntries(tokens, {
            maxEntries: MCP_WRITE_PENDING_LIMIT,
            order: "oldest-first",
            timestampKeys: ["expiresAt"],
            missingTimestampPolicy: "oldest",
        }),
        pendingBaselines: trimBoundedLogEntries(baselines, {
            maxEntries: MCP_WRITE_PENDING_LIMIT,
            order: "oldest-first",
            timestampKeys: ["at"],
            missingTimestampPolicy: "oldest",
        }),
    };
}

export function upsertMcpPersistedToken(
    raw: unknown,
    entry: McpPersistedConfirmToken,
    nowMs: number,
    baselineTtlMs: number,
): McpPersistedWriteState {
    const state = normalizeMcpWriteState(raw, nowMs, baselineTtlMs);
    const filtered = state.pendingTokens.filter((item) => item.token !== entry.token);
    filtered.push({ ...entry });
    return {
        schemaVersion: 1,
        pendingTokens: trimBoundedLogEntries(filtered, {
            maxEntries: MCP_WRITE_PENDING_LIMIT,
            order: "oldest-first",
            timestampKeys: ["expiresAt"],
            missingTimestampPolicy: "oldest",
        }),
        pendingBaselines: state.pendingBaselines,
    };
}

/** 一次性查找并消费持久化 confirmToken（过期令牌也一并摘除，由调用方给出准确过期错误）。 */
export function consumeMcpPersistedToken(
    raw: unknown,
    token: string,
    nowMs: number,
    baselineTtlMs: number,
): { state: McpPersistedWriteState; entry: McpPersistedConfirmToken | null } {
    const clean = cleanText(token);
    const obj = isRecord(raw) ? raw : {};
    const rawTokens = Array.isArray(obj.pendingTokens) ? obj.pendingTokens : [];
    let matched: McpPersistedConfirmToken | null = null;
    const remaining: McpPersistedConfirmToken[] = [];
    for (const item of rawTokens) {
        const parsed = normalizePersistedToken(item);
        if (!parsed) continue;
        if (clean && parsed.token === clean && !matched) {
            matched = parsed;
            continue;
        }
        if (parsed.expiresAt >= nowMs) remaining.push(parsed);
    }
    const baseState = normalizeMcpWriteState(raw, nowMs, baselineTtlMs);
    return {
        state: {
            schemaVersion: 1,
            pendingTokens: trimBoundedLogEntries(remaining, {
                maxEntries: MCP_WRITE_PENDING_LIMIT,
                order: "oldest-first",
                timestampKeys: ["expiresAt"],
                missingTimestampPolicy: "oldest",
            }),
            pendingBaselines: baseState.pendingBaselines,
        },
        entry: matched,
    };
}

export function upsertMcpPersistedBaseline(
    raw: unknown,
    entry: McpPersistedBaseline,
    nowMs: number,
    baselineTtlMs: number,
): McpPersistedWriteState {
    const state = normalizeMcpWriteState(raw, nowMs, baselineTtlMs);
    const filtered = state.pendingBaselines.filter((item) => item.argsHash !== entry.argsHash);
    filtered.push({
        ...entry,
        anchors: { ...entry.anchors },
        before: { ...entry.before, tags: [...entry.before.tags] },
        after: { ...entry.after, tags: [...entry.after.tags] },
        changedFields: [...entry.changedFields],
    });
    return {
        schemaVersion: 1,
        pendingTokens: state.pendingTokens,
        pendingBaselines: trimBoundedLogEntries(filtered, {
            maxEntries: MCP_WRITE_PENDING_LIMIT,
            order: "oldest-first",
            timestampKeys: ["at"],
            missingTimestampPolicy: "oldest",
        }),
    };
}

export function deleteMcpPersistedBaseline(
    raw: unknown,
    argsHash: string,
    nowMs: number,
    baselineTtlMs: number,
): McpPersistedWriteState {
    const state = normalizeMcpWriteState(raw, nowMs, baselineTtlMs);
    return {
        schemaVersion: 1,
        pendingTokens: state.pendingTokens,
        pendingBaselines: state.pendingBaselines.filter((item) => item.argsHash !== argsHash),
    };
}

/* ------------------------------ 广播通知契约 ------------------------------ */

export function buildMcpContactsChangedNotice(action: "update_person" | "rollback_write", docId: string, fields: readonly McpWriteField[], changedAt: number): McpContactsChangedNotice {
    return {
        schema: 1,
        source: "mcp",
        action,
        docId: isMcpDocId(docId) ? docId : "",
        fields: fields.filter(isMcpWriteField).slice(0, MCP_WRITE_FIELDS.length),
        changedAt: Number.isFinite(changedAt) && changedAt > 0 ? Math.floor(changedAt) : Date.now(),
    };
}

export function isMcpContactsChangedNotice(value: unknown): value is McpContactsChangedNotice {
    if (!isRecord(value)) return false;
    return value.schema === 1
        && value.source === "mcp"
        && (value.action === "update_person" || value.action === "rollback_write")
        && isMcpDocId(value.docId)
        && Array.isArray(value.fields)
        && value.fields.every(isMcpWriteField)
        && typeof value.changedAt === "number"
        && Number.isFinite(value.changedAt)
        && value.changedAt > 0;
}
