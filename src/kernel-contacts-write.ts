/**
 * 小驴人脉 · 受控写入内核 capability `lv_contacts_write`（最小 PoC）。
 *
 * 复用共享 lv-kernel-mcp 运行时（默认关闭写开关、dryRun 预览、一次性 confirmToken、
 * backup → run → readback → rollbackToken、内存审计回调），本模块只负责：
 * - 只写 5 个白名单 AV 字段（phone / email / wechat / group / tags），单条联系人；不写 Markdown/IAL；
 * - 每次调用实时做设置/笔记本/目标行/字段/值校验（fail-closed）；
 * - 预览时记录内存基线；确认时重核基线（并发冲突 → CONFLICT_STALE 零写入）；
 * - 串行队列执行确认与回滚；备份（含旧值）与脱敏审计持久化到插件数据目录；
 * - 写失败/超时以回读裁定，尝试补偿恢复，绝不自动重发；
 * - 写/回滚成功后通过 siyuan.rpc.broadcast 通知前端刷新。
 */
import {
    McpToolError,
    createKernelMcpRuntime,
    hashMcpArgs,
    redactSensitiveText,
    type KernelMcpRegistration,
    type KernelMcpRuntime,
    type KernelMcpSiyuanLike,
    type McpActionContext,
    type McpCapabilityDefinition,
    type McpLoggerLike,
    type McpRollbackRecord,
    type McpSchema,
    type McpToolEnvelope,
} from "./libs/lv-kernel-mcp";
import type {
    KernelReadonlyNotebook,
    KernelReadonlyTransport,
} from "./api/kernel-readonly";
import { type KernelWriteTransport } from "./api/kernel-write";
import { isHostReadOnly, hostReadOnlyMessage } from "./libs/core/lv-host-readonly";
import {
    MCP_WRITE_ACTION,
    MCP_WRITE_AUDIT_FILE,
    MCP_WRITE_BACKUP_FILE,
    MCP_WRITE_CAPABILITY,
    MCP_WRITE_CHANNEL,
    MCP_WRITE_CONFIRM_TTL_MS,
    MCP_WRITE_FIELDS,
    MCP_WRITE_FIELD_LABELS,
    MCP_WRITE_LIMITS,
    MCP_WRITE_SETTINGS_KEY,
    MCP_WRITE_STATE_FILE,
    MCP_CONTACTS_CHANGED_EVENT,
    appendMcpAuditLog,
    appendMcpBackupRecord,
    attachMcpBackupRollbackToken,
    buildMcpCellValue,
    buildMcpContactsChangedNotice,
    consumeMcpPersistedToken,
    deleteMcpPersistedBaseline,
    diffMcpWriteValues,
    extractMcpValuesFromCells,
    findMcpBackupByRollbackToken,
    isMcpDocId,
    isRecord,
    maskMcpValue,
    mcpFieldValuesEqual,
    mergeMcpWriteValues,
    normalizeMcpBackups,
    normalizeMcpWriteState,
    updateMcpBackupStatus,
    upsertMcpPersistedBaseline,
    upsertMcpPersistedToken,
    validateMcpWritePatch,
    type McpAuditEntry,
    type McpAuditPhase,
    type McpBackupRecord,
    type McpPersistedConfirmToken,
    type McpPersistedWriteState,
    type McpWriteField,
    type McpWriteValues,
} from "./domain/mcp-write";

const SETTINGS_FILE = "contacts-settings.json";
const TRASH_FILE = "trash-bin.json";
const SAFE_ID_RE = /^\d{14}-[0-9a-z]{7}$/;
const BASELINE_TTL_MS = 10 * 60 * 1000;
const MAX_BASELINES = 50;

export interface WriteStorageLike {
    get(path: string): Promise<{ text(): Promise<string> }>;
    put?(path: string, content: string): Promise<void>;
}

export interface WriteRpcLike {
    broadcast?(event: string, payload?: unknown): unknown | Promise<unknown>;
}

export interface LvContactsWriteOptions {
    now?: () => number;
    random?: () => number;
    storage?: WriteStorageLike;
    rpc?: WriteRpcLike;
    logger?: McpLoggerLike;
}

interface WriteSettings {
    notebookId: string;
    avId: string;
    dbBlockId: string;
    fieldMap: Record<string, string>;
}

interface WriteWorkspace {
    settings: WriteSettings;
    access: Map<string, KernelReadonlyNotebook>;
}

interface TargetRow {
    itemId: string;
    current: McpWriteValues;
}

interface PendingBaseline {
    docId: string;
    itemId: string;
    anchors: { notebookId: string; avId: string; dbBlockId: string };
    before: McpWriteValues;
    after: McpWriteValues;
    changedFields: McpWriteField[];
    at: number;
    backupId: string;
}

function cleanText(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

function sqlQuote(value: string): string {
    return `'${String(value ?? "").replace(/\0/g, "").replace(/'/g, "''")}'`;
}

function isBlockedNotebook(notebook: KernelReadonlyNotebook | undefined): boolean {
    if (!notebook) return true;
    if (notebook.closed === true || notebook.encrypted === true || notebook.unlocked === true) return true;
    const state = notebook.state.trim().toLowerCase();
    return state === "locked" || state === "unlocked" || state === "locking" || state === "unlocking";
}

function parseWriteSettings(raw: unknown): WriteSettings | null {
    if (!isRecord(raw) || raw.schemaVersion !== 1) return null;
    const notebookId = cleanText(raw.notebookId);
    const avId = cleanText(raw.avId);
    const dbBlockId = cleanText(raw.dbBlockId);
    if (!SAFE_ID_RE.test(notebookId) || !SAFE_ID_RE.test(avId) || !SAFE_ID_RE.test(dbBlockId)) return null;
    const fieldMap: Record<string, string> = Object.create(null);
    if (isRecord(raw.fieldMap)) {
        for (const [key, value] of Object.entries(raw.fieldMap)) {
            const id = cleanText(value);
            if (SAFE_ID_RE.test(id)) fieldMap[key] = id;
        }
    }
    return { notebookId, avId, dbBlockId, fieldMap };
}

function cloneValues(values: McpWriteValues): McpWriteValues {
    return { ...values, tags: [...values.tags] };
}

function cloneFieldValue(value: string | string[]): string | string[] {
    return Array.isArray(value) ? [...value] : value;
}

function backupListStrict(raw: unknown): McpBackupRecord[] {
    if (raw === null || raw === undefined) return [];
    if (!Array.isArray(raw)) throw new McpToolError("BACKUP_FAILED", "备份文件格式异常，未执行写入");
    return normalizeMcpBackups(raw);
}

export function createLvContactsWriteDefinition(
    transport: KernelReadonlyTransport,
    writeTransport: KernelWriteTransport,
    options: LvContactsWriteOptions = {},
): McpCapabilityDefinition {
    const now = typeof options.now === "function" ? options.now : () => Date.now();
    const baselines = new Map<string, PendingBaseline>();
    const heldReleases = new Map<string, () => void>();
    let writeGate: Promise<void> = Promise.resolve();
    let auditSeq = 0;
    let backupSeq = 0;
    let auditQueue: Promise<void> = Promise.resolve();
    let stateQueue: Promise<void> = Promise.resolve();

    function assertHostWritable(): void {
        if (isHostReadOnly()) throw new McpToolError("HOST_READ_ONLY", hostReadOnlyMessage());
    }

    function logWarn(message: string): void {
        if (options.logger && typeof options.logger.warn === "function") {
            try {
                options.logger.warn(`[${MCP_WRITE_CAPABILITY}] ${message}`);
            } catch (_logErr) {
                return;
            }
        }
    }

    async function readPersistedWriteState(): Promise<McpPersistedWriteState> {
        try {
            const raw = await transport.storageJson(MCP_WRITE_STATE_FILE);
            return normalizeMcpWriteState(raw, now(), BASELINE_TTL_MS);
        } catch (_readErr) {
            return { schemaVersion: 1, pendingTokens: [], pendingBaselines: [] };
        }
    }

    function updatePersistedWriteState(
        ctxStorage: WriteStorageLike | undefined,
        mutator: (raw: unknown) => McpPersistedWriteState,
    ): Promise<boolean> {
        const storage = ctxStorage ?? options.storage;
        let wrote = false;
        stateQueue = stateQueue.then(async () => {
            if (!storage || typeof storage.put !== "function") return;
            try {
                const raw = await transport.storageJson(MCP_WRITE_STATE_FILE).catch(() => null);
                const next = mutator(raw);
                await storage.put(MCP_WRITE_STATE_FILE, JSON.stringify(next));
                wrote = true;
            } catch (err) {
                const detail = err instanceof Error ? err.message : String(err);
                logWarn(`state persist skipped: ${redactSensitiveText(detail, 120)}`);
            }
        });
        return stateQueue.then(() => wrote);
    }

    async function hydrateBaselineIfMissing(key: string, docId: string): Promise<PendingBaseline | undefined> {
        const inMem = baselines.get(key);
        if (inMem && inMem.docId === docId) return inMem;
        const persisted = await readPersistedWriteState();
        const found = persisted.pendingBaselines.find(
            (item) => item.argsHash === key && item.docId === docId && now() - item.at <= BASELINE_TTL_MS,
        );
        if (!found) return undefined;
        const hydrated: PendingBaseline = {
            docId: found.docId,
            itemId: found.itemId,
            anchors: { ...found.anchors },
            before: cloneValues(found.before),
            after: cloneValues(found.after),
            changedFields: [...found.changedFields],
            at: found.at,
            backupId: "",
        };
        baselines.set(key, hydrated);
        return hydrated;
    }

    function clearBaseline(key: string, ctxStorage?: WriteStorageLike): void {
        baselines.delete(key);
        void updatePersistedWriteState(ctxStorage, (raw) => deleteMcpPersistedBaseline(raw, key, now(), BASELINE_TTL_MS));
    }

    /** 串行化整次受控写入（备份→写→回读）与回滚；避免并发确认互踩备份文件与基线。 */
    async function acquireWriteGate(): Promise<() => void> {
        const previous = writeGate;
        let release!: () => void;
        writeGate = new Promise<void>((resolve) => {
            release = resolve;
        });
        await previous;
        return release;
    }

    function releaseHeld(key: string): void {
        const release = heldReleases.get(key);
        if (!release) return;
        heldReleases.delete(key);
        release();
    }

    async function withWriteGate<T>(task: () => Promise<T>): Promise<T> {
        const release = await acquireWriteGate();
        try {
            return await task();
        } finally {
            release();
        }
    }

    function pruneBaselines(): void {
        const current = now();
        for (const [key, entry] of Array.from(baselines.entries())) {
            if (current - entry.at > BASELINE_TTL_MS) baselines.delete(key);
        }
        while (baselines.size >= MAX_BASELINES) {
            const oldest = baselines.keys().next().value as string | undefined;
            if (!oldest) break;
            baselines.delete(oldest);
        }
    }

    function putStore(storage: WriteStorageLike | undefined, file: string, records: unknown): Promise<void> {
        if (!storage || typeof storage.put !== "function") {
            return Promise.reject(new McpToolError("BACKUP_FAILED", "内核存储不可写，未执行写入"));
        }
        return storage.put(file, JSON.stringify(records));
    }

    function persistAudit(entry: Omit<McpAuditEntry, "id" | "by" | "action" | "ts"> & Partial<Pick<McpAuditEntry, "action" | "ts">>, ctxStorage?: WriteStorageLike): Promise<void> {
        const full: McpAuditEntry = {
            id: `au_${now().toString(36)}${++auditSeq}`,
            ts: typeof entry.ts === "number" ? entry.ts : now(),
            phase: entry.phase,
            action: entry.action || MCP_WRITE_ACTION,
            by: MCP_WRITE_CHANNEL,
            ...(entry.docId ? { docId: entry.docId } : {}),
            ...(entry.itemId ? { itemId: entry.itemId } : {}),
            ...(entry.fields ? { fields: entry.fields } : {}),
            result: entry.result,
            ...(entry.readback ? { readback: entry.readback } : {}),
            ...(entry.backupId ? { backupId: entry.backupId } : {}),
            ...(typeof entry.durationMs === "number" ? { durationMs: entry.durationMs } : {}),
            ...(entry.code ? { code: entry.code } : {}),
        };
        const storage = ctxStorage ?? options.storage;
        auditQueue = auditQueue.then(async () => {
            if (!storage || typeof storage.put !== "function") return;
            try {
                const raw = await transport.storageJson(MCP_WRITE_AUDIT_FILE).catch(() => null);
                const list = appendMcpAuditLog(raw, full);
                await storage.put(MCP_WRITE_AUDIT_FILE, JSON.stringify(list));
            } catch {
                /* 审计落盘失败不影响工具结果；运行时内存审计仍保留元数据 */
            }
        });
        return auditQueue;
    }

    function broadcastChanged(action: "update_person" | "rollback_write", docId: string, fields: readonly McpWriteField[]): void {
        try {
            const rpc = options.rpc;
            if (!rpc || typeof rpc.broadcast !== "function") return;
            const notice = buildMcpContactsChangedNotice(action, docId, fields, now());
            const pending = rpc.broadcast(MCP_CONTACTS_CHANGED_EVENT, notice);
            if (pending && typeof (pending as Promise<unknown>).catch === "function") {
                void (pending as Promise<unknown>).catch(() => undefined);
            }
        } catch {
            /* 广播失败不影响写入结果 */
        }
    }

    async function loadWorkspace(): Promise<WriteWorkspace> {
        let raw: unknown = null;
        try {
            raw = await transport.storageJson(SETTINGS_FILE);
        } catch {
            throw new McpToolError("WORKSPACE_NOT_INITIALIZED", "人脉设置不可读，已拒绝写入");
        }
        if (raw === null || raw === undefined) {
            throw new McpToolError("WORKSPACE_NOT_INITIALIZED", "小驴人脉工作空间尚未初始化，设置文件不可读");
        }
        const settings = parseWriteSettings(raw);
        if (!settings) throw new McpToolError("SETTINGS_INVALID", "人脉设置缺失或锚点无效，已拒绝写入");
        let access: Map<string, KernelReadonlyNotebook>;
        try {
            access = await transport.notebooks();
        } catch {
            throw new McpToolError("KERNEL_UNAVAILABLE", "无法核实思源笔记本访问状态，已拒绝写入");
        }
        if (isBlockedNotebook(access.get(settings.notebookId))) {
            throw new McpToolError("NOTEBOOK_BLOCKED", "人脉笔记本当前不可访问（缺失/关闭/加密/锁定），已拒绝写入");
        }
        return { settings, access };
    }

    function assertSameAnchors(expected: { notebookId: string; avId: string; dbBlockId: string }, settings: WriteSettings): void {
        if (expected.notebookId !== settings.notebookId || expected.avId !== settings.avId || expected.dbBlockId !== settings.dbBlockId) {
            throw new McpToolError("CONFIGURATION_CHANGED", "人脉数据库锚点在预览后已变化，请重新预览");
        }
    }

    function requireFieldKeys(settings: WriteSettings, fields: readonly McpWriteField[]): void {
        for (const field of fields) {
            const keyId = cleanText(settings.fieldMap[field]);
            if (!SAFE_ID_RE.test(keyId)) {
                throw new McpToolError("FIELD_NOT_WRITABLE", `字段「${MCP_WRITE_FIELD_LABELS[field]}」未映射到人脉数据库列，已拒绝写入`);
            }
        }
    }

    async function loadTrash(): Promise<{ docIds: Set<string>; itemIds: Set<string> }> {
        let raw: unknown = null;
        try {
            raw = await transport.storageJson(TRASH_FILE);
        } catch {
            throw new McpToolError("DATA_UNAVAILABLE", "回收站数据不可读，已拒绝写入");
        }
        const docIds = new Set<string>();
        const itemIds = new Set<string>();
        if (raw === null || raw === undefined) return { docIds, itemIds };
        if (!isRecord(raw)) throw new McpToolError("DATA_UNAVAILABLE", "回收站数据格式异常，已拒绝写入");
        if (raw.entries !== undefined && !Array.isArray(raw.entries)) {
            throw new McpToolError("DATA_UNAVAILABLE", "回收站数据格式异常，已拒绝写入");
        }
        for (const entry of Array.isArray(raw.entries) ? raw.entries : []) {
            if (!isRecord(entry)) continue;
            const docId = cleanText(entry.docId);
            const itemId = cleanText(entry.itemId);
            if (docId) docIds.add(docId);
            if (itemId) itemIds.add(itemId);
        }
        return { docIds, itemIds };
    }

    async function loadTarget(workspace: WriteWorkspace, docId: string): Promise<TargetRow> {
        if (!isMcpDocId(docId)) throw new McpToolError("INVALID_ARGUMENT", "docId 不是合法的人物文档 ID");
        let view: Awaited<ReturnType<KernelReadonlyTransport["renderAttributeView"]>>;
        try {
            view = await transport.renderAttributeView(workspace.settings.avId, workspace.settings.dbBlockId);
        } catch {
            throw new McpToolError("DATA_UNAVAILABLE", "无法读取人脉数据库，已拒绝写入");
        }
        const matches = view.rows.filter((row) => row.cells.some((cell) => {
            const value = isRecord(cell.value) ? cell.value : null;
            const block = value && isRecord(value.block) ? value.block : null;
            return block && block.id === docId;
        }));
        if (matches.length === 0) throw new McpToolError("PERSON_NOT_FOUND", "未找到该联系人或其不在人脉数据库中");
        if (matches.length > 1) throw new McpToolError("PERSON_AMBIGUOUS", "同一人物文档绑定了多行数据库记录，已拒绝写入");
        const row = matches[0];
        let liveBox = "";
        try {
            const rows = await transport.sqlRows(`SELECT id, box FROM blocks WHERE id = ${sqlQuote(docId)} LIMIT 1`);
            const found = rows.find((item) => isRecord(item) && item.id === docId);
            liveBox = found && typeof found.box === "string" ? found.box : "";
        } catch {
            throw new McpToolError("DATA_UNAVAILABLE", "无法核实人物文档实时归属，已拒绝写入");
        }
        if (!liveBox) throw new McpToolError("PERSON_NOT_FOUND", "人物文档不存在或已删除");
        if (liveBox !== workspace.settings.notebookId || isBlockedNotebook(workspace.access.get(liveBox))) {
            throw new McpToolError("TARGET_OUT_OF_SCOPE", "目标人物文档不在人脉笔记本或位于受限笔记本，已拒绝写入");
        }
        const trash = await loadTrash();
        if (trash.docIds.has(docId) || trash.itemIds.has(row.id)) {
            throw new McpToolError("PERSON_NOT_FOUND", "该联系人已在回收站，已拒绝写入");
        }
        return {
            itemId: row.id,
            current: extractMcpValuesFromCells(row.cells, workspace.settings.fieldMap),
        };
    }

    async function requireWriteStorage(ctxStorage?: WriteStorageLike): Promise<WriteStorageLike> {
        const storage = ctxStorage ?? options.storage;
        if (!storage || typeof storage.put !== "function") {
            throw new McpToolError("BACKUP_FAILED", "内核存储不可写，未执行写入");
        }
        return storage;
    }

    async function setField(settings: WriteSettings, itemId: string, field: McpWriteField, value: string | string[]): Promise<void> {
        const keyId = cleanText(settings.fieldMap[field]);
        if (!SAFE_ID_RE.test(keyId)) {
            throw new McpToolError("FIELD_NOT_WRITABLE", `字段「${MCP_WRITE_FIELD_LABELS[field]}」未映射到人脉数据库列，已拒绝写入`);
        }
        await writeTransport.setCellValue(settings.avId, keyId, itemId, buildMcpCellValue(field, value).value);
    }

    async function settleFailedWrite(
        workspace: WriteWorkspace,
        docId: string,
        baseline: PendingBaseline,
    ): Promise<never> {
        let live: TargetRow | null = null;
        try {
            live = await loadTarget(workspace, docId);
        } catch {
            live = null;
        }
        const toRestore: McpWriteField[] = [];
        for (const field of baseline.changedFields) {
            const currentValue = live ? live.current[field] : null;
            if (currentValue === null || !mcpFieldValuesEqual(field, currentValue, baseline.before[field])) {
                toRestore.push(field);
            }
        }
        let restoreFailed = toRestore.length === 0 && live === null;
        for (const field of toRestore) {
            try {
                await setField(workspace.settings, baseline.itemId, field, baseline.before[field]);
            } catch {
                restoreFailed = true;
            }
        }
        let verified = false;
        try {
            const after = await loadTarget(workspace, docId);
            verified = baseline.changedFields.every((field) => mcpFieldValuesEqual(field, after.current[field], baseline.before[field]));
        } catch {
            verified = false;
        }
        if (verified && !restoreFailed) {
            throw new McpToolError("WRITE_FAILED", "写入失败，已核实并恢复为原值（零净改动）");
        }
        throw new McpToolError(
            "WRITE_UNKNOWN",
            `写入结果未知，部分字段可能已变化（备份 ${baseline.backupId || "未生成"}），请核对或使用回滚令牌`,
        );
    }

    const fieldsSchema: McpSchema = {
        type: "object",
        description: "要修改的白名单字段（至少一项）：phone / email / wechat / group / tags；空串清空单值字段，tags 为完整数组替换",
        properties: {
            phone: { type: "string", maxLength: MCP_WRITE_LIMITS.phoneMax, description: `电话，≤ ${MCP_WRITE_LIMITS.phoneMax} 字符；空串清空` },
            email: { type: "string", maxLength: MCP_WRITE_LIMITS.emailMax, description: "邮箱；空串清空" },
            wechat: { type: "string", maxLength: MCP_WRITE_LIMITS.wechatMax, description: `微信，≤ ${MCP_WRITE_LIMITS.wechatMax} 字符；空串清空` },
            group: { type: "string", maxLength: MCP_WRITE_LIMITS.groupMax, description: `分组，≤ ${MCP_WRITE_LIMITS.groupMax} 字符；空串清空` },
            tags: {
                type: "array",
                maxItems: MCP_WRITE_LIMITS.tagsMax,
                items: { type: "string", maxLength: MCP_WRITE_LIMITS.tagMax },
                description: `标签完整数组（≤ ${MCP_WRITE_LIMITS.tagsMax} 项、每项 ≤ ${MCP_WRITE_LIMITS.tagMax} 字）；空数组清空`,
            },
        },
    };

    return {
        name: MCP_WRITE_CAPABILITY,
        now,
        title: "小驴人脉 · 受控写入（lv_contacts_write）",
        description: [
            "[write] 小驴人脉受控写入最小能力：仅 update_person（单条联系人、只改 phone/email/wechat/group/tags 五个白名单 AV 单元格）",
            "与自动 rollback_write（一次性回滚令牌）。默认关闭（contacts-settings.json#mcpWritesEnabled=true 才启用）；",
            "dryRun 默认 true 只预览脱敏 diff 并签发一次性 confirmToken（TTL 120s）；确认时重核基线，被并发改动则 CONFLICT_STALE 零写入；",
            "写前备份、只打固定端点 /api/av/setAttributeViewBlockAttr、写后回读；失败/超时以回读裁定不自动重发。",
            "不写姓名/生日/备注/事实/关系/互动/机构，不新建/删除/批量，不改人物 Markdown 或 IAL。",
        ].join(" "),
        properties: {
            docId: { type: "string", minLength: 1, maxLength: 80, description: "联系人人物文档 ID（单条联系人）" },
            fields: fieldsSchema,
        },
        settingsPath: SETTINGS_FILE,
        writeEnabledKey: MCP_WRITE_SETTINGS_KEY,
        writeEnabledDefault: false,
        writeDisabledMessage: "外部 MCP 写入人脉默认关闭：请在 小驴人脉 → 设置 中开启「允许外部 AI 修改联系人资料」（contacts-settings.json 的 mcpWritesEnabled=true）后重试。",
        confirmTtlMs: MCP_WRITE_CONFIRM_TTL_MS,
        onAudit: (entry) => {
            if (entry.ok && entry.phase !== "reject") return;
            const phase: McpAuditPhase = entry.phase === "rollback" ? "rollback"
                : entry.phase === "dryRun" ? "dryRun"
                    : entry.phase === "confirm" ? "confirm" : "reject";
            void persistAudit({
                ts: entry.ts,
                phase,
                action: entry.action || MCP_WRITE_ACTION,
                result: entry.code || "error",
                ...(entry.code ? { code: entry.code } : {}),
                durationMs: entry.durationMs,
            });
        },
        actions: {
            [MCP_WRITE_ACTION]: {
                description: "[write] 受控更新单个联系人的 5 个白名单 AV 字段。dryRun 缺省 true 仅预览 diff + 脱敏掩码；确认需 dryRun:false + confirmToken；成功后返回 rollbackToken。",
                write: true,
                required: ["docId", "fields"],
                preview: async (args, ctx) => {
                    assertHostWritable();
                    const docId = cleanText(args.docId);
                    const validation = validateMcpWritePatch(args.fields);
                    if (!validation.ok) throw new McpToolError(validation.code, validation.message);
                    const patchFields = Object.keys(validation.patch) as McpWriteField[];
                    const workspace = await loadWorkspace();
                    requireFieldKeys(workspace.settings, patchFields);
                    const target = await loadTarget(workspace, docId);
                    const after = mergeMcpWriteValues(target.current, validation.patch);
                    const diff = diffMcpWriteValues(target.current, after, patchFields);
                    const key = hashMcpArgs(MCP_WRITE_ACTION, args);
                    pruneBaselines();
                    const baselineEntry: PendingBaseline = {
                        docId,
                        itemId: target.itemId,
                        anchors: {
                            notebookId: workspace.settings.notebookId,
                            avId: workspace.settings.avId,
                            dbBlockId: workspace.settings.dbBlockId,
                        },
                        before: cloneValues(target.current),
                        after: cloneValues(after),
                        changedFields: diff.changedFields,
                        at: now(),
                        backupId: "",
                    };
                    baselines.set(key, baselineEntry);
                    await updatePersistedWriteState(ctx.storage as WriteStorageLike | undefined, (raw) => upsertMcpPersistedBaseline(raw, {
                        argsHash: key,
                        docId: baselineEntry.docId,
                        itemId: baselineEntry.itemId,
                        anchors: baselineEntry.anchors,
                        before: baselineEntry.before,
                        after: baselineEntry.after,
                        changedFields: baselineEntry.changedFields,
                        at: baselineEntry.at,
                    }, now(), BASELINE_TTL_MS));
                    await persistAudit({
                        phase: "dryRun",
                        docId,
                        itemId: target.itemId,
                        fields: diff.diffs,
                        result: diff.noChange ? "noChange" : "ok",
                        readback: "skipped",
                    }, ctx.storage as WriteStorageLike | undefined);
                    return {
                        action: MCP_WRITE_ACTION,
                        docId,
                        itemId: target.itemId,
                        fields: patchFields,
                        diff: diff.diffs,
                        changedFields: diff.changedFields,
                        noChange: diff.noChange,
                        masked: true,
                    };
                },
                backup: async (args, ctx) => {
                    assertHostWritable();
                    const docId = cleanText(args.docId);
                    const validation = validateMcpWritePatch(args.fields);
                    if (!validation.ok) throw new McpToolError(validation.code, validation.message);
                    const key = hashMcpArgs(MCP_WRITE_ACTION, args);
                    const release = await acquireWriteGate();
                    heldReleases.set(key, release);
                    try {
                        const baseline = await hydrateBaselineIfMissing(key, docId);
                        if (!baseline || baseline.docId !== docId) {
                            throw new McpToolError("PREVIEW_REQUIRED", "缺少预览基线，请重新 dryRun 预览");
                        }
                        const workspace = await loadWorkspace();
                        assertSameAnchors(baseline.anchors, workspace.settings);
                        const target = await loadTarget(workspace, docId);
                        if (target.itemId !== baseline.itemId) {
                            clearBaseline(key, ctx.storage as WriteStorageLike | undefined);
                            throw new McpToolError("CONFLICT_STALE", "联系人数据库行已变化，未写入，请重新预览");
                        }
                        for (const field of baseline.changedFields) {
                            if (!mcpFieldValuesEqual(field, target.current[field], baseline.before[field])) {
                                clearBaseline(key, ctx.storage as WriteStorageLike | undefined);
                                throw new McpToolError("CONFLICT_STALE", "预览后字段已被改动，未写入，请重新预览");
                            }
                        }
                        if (baseline.changedFields.length === 0) {
                            clearBaseline(key, ctx.storage as WriteStorageLike | undefined);
                            throw new McpToolError("ALREADY_APPLIED", "当前值已等于目标值，无需写入");
                        }
                        requireFieldKeys(workspace.settings, baseline.changedFields);
                        const storage = await requireWriteStorage(ctx.storage as WriteStorageLike | undefined);
                        const backupId = `wb_${ctx.now().toString(36)}${++backupSeq}`;
                        const record: McpBackupRecord = {
                            backupId,
                            ts: ctx.now(),
                            action: MCP_WRITE_ACTION,
                            notebookId: workspace.settings.notebookId,
                            avId: workspace.settings.avId,
                            dbBlockId: workspace.settings.dbBlockId,
                            docId,
                            itemId: target.itemId,
                            fields: baseline.changedFields.map((field) => ({
                                field,
                                keyId: workspace.settings.fieldMap[field],
                                before: cloneFieldValue(baseline.before[field]),
                                after: cloneFieldValue(baseline.after[field]),
                            })),
                            status: "active",
                        };
                        const raw = await transport.storageJson(MCP_WRITE_BACKUP_FILE).catch(() => {
                            throw new McpToolError("BACKUP_FAILED", "备份文件不可读，未执行写入");
                        });
                        const existing = backupListStrict(raw);
                        const next = appendMcpBackupRecord(existing, record);
                        try {
                            await putStore(storage, MCP_WRITE_BACKUP_FILE, next);
                        } catch {
                            throw new McpToolError("BACKUP_FAILED", "备份写入失败，未执行写入");
                        }
                        const verified = await transport.storageJson(MCP_WRITE_BACKUP_FILE).catch(() => null);
                        if (!normalizeMcpBackups(verified).some((entry) => entry.backupId === backupId)) {
                            throw new McpToolError("BACKUP_FAILED", "备份回读未核实，未执行写入");
                        }
                        baseline.backupId = backupId;
                        return { backupId };
                    } catch (error) {
                        releaseHeld(key);
                        throw error;
                    }
                },
                run: async (args) => {
                    assertHostWritable();
                    const docId = cleanText(args.docId);
                    const validation = validateMcpWritePatch(args.fields);
                    if (!validation.ok) throw new McpToolError(validation.code, validation.message);
                    const key = hashMcpArgs(MCP_WRITE_ACTION, args);
                    try {
                        const baseline = baselines.get(key);
                        if (!baseline || baseline.docId !== docId) {
                            throw new McpToolError("PREVIEW_REQUIRED", "缺少预览基线，请重新 dryRun 预览");
                        }
                        if (!baseline.backupId) {
                            throw new McpToolError("BACKUP_FAILED", "缺少写前备份，未执行写入");
                        }
                        const workspace = await loadWorkspace();
                        assertSameAnchors(baseline.anchors, workspace.settings);
                        const target = await loadTarget(workspace, docId);
                        if (target.itemId !== baseline.itemId) {
                            clearBaseline(key);
                            throw new McpToolError("CONFLICT_STALE", "联系人数据库行已变化，未写入，请重新预览");
                        }
                        for (const field of baseline.changedFields) {
                            if (!mcpFieldValuesEqual(field, target.current[field], baseline.before[field])) {
                                clearBaseline(key);
                                throw new McpToolError("CONFLICT_STALE", "预览后字段已被改动，未写入，请重新预览");
                            }
                        }
                        requireFieldKeys(workspace.settings, baseline.changedFields);
                        try {
                            for (const field of baseline.changedFields) {
                                await setField(workspace.settings, target.itemId, field, baseline.after[field]);
                            }
                        } catch {
                            await settleFailedWrite(workspace, docId, baseline);
                        }
                        return {
                            docId,
                            itemId: target.itemId,
                            changedFields: baseline.changedFields,
                            fields: baseline.changedFields.map((field) => ({ field, label: MCP_WRITE_FIELD_LABELS[field] })),
                            wrote: true,
                            backupId: baseline.backupId,
                        };
                    } catch (error) {
                        releaseHeld(key);
                        throw error;
                    }
                },
                readback: async (args, _result, ctx) => {
                    const docId = cleanText(args.docId);
                    const validation = validateMcpWritePatch(args.fields);
                    if (!validation.ok) throw new McpToolError(validation.code, validation.message);
                    const patchFields = Object.keys(validation.patch) as McpWriteField[];
                    const key = hashMcpArgs(MCP_WRITE_ACTION, args);
                    const baseline = baselines.get(key);
                    try {
                        const workspace = await loadWorkspace();
                        if (baseline) assertSameAnchors(baseline.anchors, workspace.settings);
                        const target = await loadTarget(workspace, docId);
                        const expected = baseline ? baseline.after : mergeMcpWriteValues(target.current, validation.patch);
                        const mismatched: McpWriteField[] = [];
                        for (const field of (baseline ? baseline.changedFields : patchFields)) {
                            if (!mcpFieldValuesEqual(field, target.current[field], expected[field])) mismatched.push(field);
                        }
                        const diff = baseline ? diffMcpWriteValues(baseline.before, baseline.after, baseline.changedFields) : { diffs: [] };
                        const backupId = baseline && baseline.backupId ? baseline.backupId : undefined;
                        if (mismatched.length > 0) {
                            clearBaseline(key, ctx.storage as WriteStorageLike | undefined);
                            await persistAudit({
                                phase: "confirm",
                                docId,
                                itemId: target.itemId,
                                fields: diff.diffs,
                                result: "WRITE_UNVERIFIED",
                                code: "WRITE_UNVERIFIED",
                                readback: "unverified",
                                ...(backupId ? { backupId } : {}),
                            }, ctx.storage as WriteStorageLike | undefined);
                            return { ok: false, verified: false, error: "WRITE_UNVERIFIED", mismatchedFields: mismatched };
                        }
                        clearBaseline(key, ctx.storage as WriteStorageLike | undefined);
                        await persistAudit({
                            phase: "confirm",
                            docId,
                            itemId: target.itemId,
                            fields: diff.diffs,
                            result: "ok",
                            readback: "ok",
                            ...(backupId ? { backupId } : {}),
                        }, ctx.storage as WriteStorageLike | undefined);
                        broadcastChanged("update_person", docId, baseline ? baseline.changedFields : patchFields);
                        return { ok: true, verified: true, fields: baseline ? baseline.changedFields : patchFields };
                    } catch (_readbackErr) {
                        clearBaseline(key, ctx.storage as WriteStorageLike | undefined);
                        return { ok: false, verified: false, error: "READBACK_FAILED" };
                    } finally {
                        releaseHeld(key);
                    }
                },
                rollback: async (_args, ctx, record: McpRollbackRecord) => {
                    assertHostWritable();
                    const backup = isRecord(record.backup) ? record.backup : null;
                    const backupId = backup && typeof backup.backupId === "string" ? backup.backupId : "";
                    if (!backupId) throw new McpToolError("ROLLBACK_FAILED", "回滚令牌缺少备份凭据");
                    return await withWriteGate(async () => {
                        const storage = await requireWriteStorage(ctx.storage as WriteStorageLike | undefined).catch(() => {
                            throw new McpToolError("ROLLBACK_FAILED", "插件存储不可写，无法回滚");
                        });
                        const workspace = await loadWorkspace();
                        const rawBackups = await transport.storageJson(MCP_WRITE_BACKUP_FILE).catch(() => {
                            throw new McpToolError("ROLLBACK_FAILED", "备份文件不可读，无法回滚");
                        });
                        let list: McpBackupRecord[];
                        try {
                            list = backupListStrict(rawBackups);
                        } catch {
                            throw new McpToolError("ROLLBACK_FAILED", "备份文件格式异常，无法回滚");
                        }
                        const entry = list.find((item) => item.backupId === backupId);
                        if (!entry) throw new McpToolError("ROLLBACK_FAILED", "未找到对应备份记录，无法回滚");
                        if (entry.status !== "active") throw new McpToolError("ROLLBACK_FAILED", "该备份已回滚或已标记失败，不能重复回滚");
                        assertSameAnchors(entry, workspace.settings);
                        const target = await loadTarget(workspace, entry.docId);
                        if (target.itemId !== entry.itemId) throw new McpToolError("ROLLBACK_FAILED", "联系人数据库行已变化，无法安全回滚");
                        for (const item of entry.fields) {
                            if (!(MCP_WRITE_FIELDS as readonly string[]).includes(item.field)) {
                                throw new McpToolError("ROLLBACK_FAILED", "备份字段不在白名单内，拒绝回滚");
                            }
                            const keyId = cleanText(workspace.settings.fieldMap[item.field]);
                            if (keyId !== item.keyId) throw new McpToolError("CONFIGURATION_CHANGED", "字段映射已变化，无法安全回滚");
                        }
                        const markStatus = async (status: "rolled_back" | "rollback_failed", extra: { rolledBackAt?: number; failureCode?: string } = {}): Promise<void> => {
                            try {
                                const next = updateMcpBackupStatus(list, backupId, status, extra);
                                await putStore(storage, MCP_WRITE_BACKUP_FILE, next);
                            } catch {
                                /* 状态回写失败不掩盖已发生的回滚结果；审计/错误信息如实反馈 */
                            }
                        };
                        try {
                            for (const item of entry.fields) {
                                await setField(workspace.settings, entry.itemId, item.field, item.before);
                            }
                            const after = await loadTarget(workspace, entry.docId);
                            for (const item of entry.fields) {
                                if (!mcpFieldValuesEqual(item.field, after.current[item.field], item.before)) {
                                    throw new McpToolError("ROLLBACK_FAILED", "回滚后回读与原值不一致");
                                }
                            }
                        } catch {
                            await markStatus("rollback_failed", { failureCode: "ROLLBACK_FAILED" });
                            throw new McpToolError("ROLLBACK_FAILED", "回滚失败，已标记 rollback_failed，请按备份人工核对");
                        }
                        await markStatus("rolled_back", { rolledBackAt: ctx.now() });
                        const fields = entry.fields.map((item) => item.field);
                        const diffs = entry.fields.map((item) => ({
                            field: item.field,
                            before: maskMcpValue(item.field, item.after),
                            after: maskMcpValue(item.field, item.before),
                        }));
                        await persistAudit({
                            phase: "rollback",
                            docId: entry.docId,
                            itemId: entry.itemId,
                            fields: diffs,
                            result: "ok",
                            readback: "ok",
                            backupId,
                        }, ctx.storage as WriteStorageLike | undefined);
                        broadcastChanged("rollback_write", entry.docId, fields);
                        return { restored: true, docId: entry.docId, fields };
                    });
                },
            },
        },
    };
}

const CONTROL_KEYS = new Set(["action", "dryRun", "confirmToken", "rollbackToken"]);

function stripControlKeys(raw: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(raw)) {
        if (!CONTROL_KEYS.has(key)) out[key] = raw[key];
    }
    return out;
}

/**
 * 带跨重启持久化恢复的受控写入运行时：
 * - 不改动共享 lv-kernel-mcp.ts 底座；
 * - 持久化 confirmToken 与预览基线至 mcp-write-state.json（有界 50 条 + TTL 裁剪 + 一次性消费）；
 * - 持久化 rollbackToken 至 mcp-write-backups.json 对应备份记录（与 status=active 绑定，杜绝重启后重复回滚）。
 */
export function createLvContactsWriteRuntime(
    transport: KernelReadonlyTransport,
    writeTransport: KernelWriteTransport,
    options: LvContactsWriteOptions = {},
    existingDefinition?: McpCapabilityDefinition,
): KernelMcpRuntime {
    const now = typeof options.now === "function" ? options.now : () => Date.now();
    const random = typeof options.random === "function" ? options.random : () => Math.random();
    const storage = options.storage;
    const logger = options.logger;
    const definition = existingDefinition ?? createLvContactsWriteDefinition(transport, writeTransport, options);
    const runtime = createKernelMcpRuntime({
        ...definition,
        storage: definition.storage ?? storage,
        logger: definition.logger ?? logger,
        random,
    });
    const rollbackActionName = definition.rollbackActionName || "rollback_write";
    const writeDisabledMessage = definition.writeDisabledMessage || "外部 MCP 写入人脉默认关闭。";
    let fallbackTokenSeq = 0;
    let persistenceQueue: Promise<void> = Promise.resolve();

    function nextFallbackToken(prefix: string): string {
        fallbackTokenSeq += 1;
        const randA = Math.floor(random() * 0x100000000).toString(36);
        const randB = Math.floor(random() * 0x100000000).toString(36);
        return `${prefix}_${now().toString(36)}_${fallbackTokenSeq.toString(36)}_${randA}${randB}`;
    }

    function warnPersist(detail: string): void {
        if (logger && typeof logger.warn === "function") {
            try {
                logger.warn(`[${MCP_WRITE_CAPABILITY}] ${redactSensitiveText(detail, 140)}`);
            } catch (_logErr) {
                return;
            }
        }
    }

    async function persistConfirmToken(entry: McpPersistedConfirmToken): Promise<void> {
        const putFn = storage?.put;
        if (!storage || typeof putFn !== "function") return;
        persistenceQueue = persistenceQueue.then(async () => {
            try {
                const raw = await transport.storageJson(MCP_WRITE_STATE_FILE).catch(() => null);
                const next = upsertMcpPersistedToken(raw, entry, now(), BASELINE_TTL_MS);
                await putFn.call(storage, MCP_WRITE_STATE_FILE, JSON.stringify(next));
            } catch (err) {
                warnPersist(`confirmToken persist failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        });
        await persistenceQueue;
    }

    async function consumePersistedConfirmToken(token: string): Promise<McpPersistedConfirmToken | null> {
        const putFn = storage?.put;
        if (!storage || typeof putFn !== "function") return null;
        let matched: McpPersistedConfirmToken | null = null;
        persistenceQueue = persistenceQueue.then(async () => {
            try {
                const raw = await transport.storageJson(MCP_WRITE_STATE_FILE).catch(() => null);
                const consumed = consumeMcpPersistedToken(raw, token, now(), BASELINE_TTL_MS);
                matched = consumed.entry;
                if (consumed.entry) {
                    await putFn.call(storage, MCP_WRITE_STATE_FILE, JSON.stringify(consumed.state));
                }
            } catch (err) {
                warnPersist(`confirmToken consume failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        });
        await persistenceQueue;
        return matched;
    }

    async function persistBackupRollbackToken(backupId: string, rollbackToken: string): Promise<void> {
        const putFn = storage?.put;
        if (!storage || typeof putFn !== "function" || !backupId || !rollbackToken) return;
        persistenceQueue = persistenceQueue.then(async () => {
            try {
                const raw = await transport.storageJson(MCP_WRITE_BACKUP_FILE).catch(() => null);
                const next = attachMcpBackupRollbackToken(raw, backupId, rollbackToken);
                await putFn.call(storage, MCP_WRITE_BACKUP_FILE, JSON.stringify(next));
            } catch (err) {
                warnPersist(`rollbackToken persist failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        });
        await persistenceQueue;
    }

    function createActionCtx(action: string, phase: "confirm" | "rollback"): McpActionContext {
        return {
            capability: definition.name,
            action,
            phase,
            dryRun: false,
            now,
            storage,
            logger,
        };
    }

    function envelopeError(action: string, error: unknown): McpToolEnvelope {
        const known = error instanceof McpToolError;
        const code = known ? error.code : "INTERNAL_ERROR";
        const message = known ? error.message.slice(0, 300) : "工具执行失败，请查看思源内核日志";
        return { ok: false, action, error: { code, message } };
    }

    async function handlePersistedConfirmFallback(
        raw: Record<string, unknown>,
        originalRes: McpToolEnvelope,
    ): Promise<McpToolEnvelope> {
        if (isHostReadOnly()) {
            return { ok: false, action: MCP_WRITE_ACTION, error: { code: "HOST_READ_ONLY", message: hostReadOnlyMessage() } };
        }
        if (!(await runtime.isWriteEnabled())) {
            return { ok: false, action: MCP_WRITE_ACTION, error: { code: "MCP_WRITES_DISABLED", message: writeDisabledMessage } };
        }
        const token = typeof raw.confirmToken === "string" ? raw.confirmToken.trim() : "";
        if (!token) return originalRes;
        const persisted = await consumePersistedConfirmToken(token);
        if (!persisted) return originalRes;
        if (persisted.expiresAt < now()) {
            return { ok: false, action: MCP_WRITE_ACTION, error: { code: "CONFIRM_TOKEN_INVALID", message: "确认令牌已过期，请重新 dryRun 预览" } };
        }
        const args = stripControlKeys(raw);
        if (persisted.action !== MCP_WRITE_ACTION || persisted.argsHash !== hashMcpArgs(MCP_WRITE_ACTION, args)) {
            return { ok: false, action: MCP_WRITE_ACTION, error: { code: "CONFIRM_TOKEN_INVALID", message: "确认令牌与当前 action/参数不匹配，请重新 dryRun 预览" } };
        }
        const actionDef = definition.actions[MCP_WRITE_ACTION];
        if (!actionDef) return originalRes;
        const ctx = createActionCtx(MCP_WRITE_ACTION, "confirm");
        let backup: unknown = { skipped: true };
        if (typeof actionDef.backup === "function") {
            try {
                backup = await actionDef.backup(args, ctx);
            } catch (err) {
                return envelopeError(MCP_WRITE_ACTION, err);
            }
        }
        let result: unknown;
        try {
            result = await actionDef.run(args, ctx);
        } catch (err) {
            return envelopeError(MCP_WRITE_ACTION, err);
        }
        let readback: unknown = { skipped: true };
        if (typeof actionDef.readback === "function") {
            try {
                readback = await actionDef.readback(args, result, ctx);
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                readback = { ok: false, error: "READBACK_FAILED", message: redactSensitiveText(msg, 200) };
            }
        }
        const rollbackToken = nextFallbackToken("rb");
        const backupId = isRecord(backup) && typeof backup.backupId === "string" ? backup.backupId : "";
        if (backupId) {
            await persistBackupRollbackToken(backupId, rollbackToken);
        }
        return {
            ok: true,
            action: MCP_WRITE_ACTION,
            data: {
                result,
                backup,
                readback,
                rollbackToken,
            },
        };
    }

    async function handlePersistedRollbackFallback(
        raw: Record<string, unknown>,
        originalRes: McpToolEnvelope,
    ): Promise<McpToolEnvelope> {
        if (isHostReadOnly()) {
            return { ok: false, action: rollbackActionName, error: { code: "HOST_READ_ONLY", message: hostReadOnlyMessage() } };
        }
        if (!(await runtime.isWriteEnabled())) {
            return { ok: false, action: rollbackActionName, error: { code: "MCP_WRITES_DISABLED", message: writeDisabledMessage } };
        }
        const token = typeof raw.rollbackToken === "string" ? raw.rollbackToken.trim() : "";
        if (!token) return originalRes;
        let rawBackups: unknown = null;
        try {
            rawBackups = await transport.storageJson(MCP_WRITE_BACKUP_FILE);
        } catch (_readErr) {
            return originalRes;
        }
        const entry = findMcpBackupByRollbackToken(rawBackups, token);
        if (!entry || entry.status !== "active") return originalRes;
        const targetAction = entry.action || MCP_WRITE_ACTION;
        const actionDef = definition.actions[targetAction];
        if (!actionDef || typeof actionDef.rollback !== "function") return originalRes;
        const ctx = createActionCtx(rollbackActionName, "rollback");
        const publicRecord: McpRollbackRecord = {
            action: targetAction,
            rollbackToken: token,
            backup: { backupId: entry.backupId },
            result: undefined,
            createdAt: entry.ts,
            used: true,
            rolledBack: false,
        };
        try {
            const rollbackResult = await actionDef.rollback({}, ctx, publicRecord);
            return {
                ok: true,
                action: rollbackActionName,
                data: {
                    rolledBack: true,
                    action: targetAction,
                    result: rollbackResult,
                },
            };
        } catch (err) {
            return envelopeError(rollbackActionName, err);
        }
    }

    async function handler(rawInput: Record<string, unknown>): Promise<McpToolEnvelope> {
        const raw = isRecord(rawInput) ? rawInput : {};
        const action = typeof raw.action === "string" ? raw.action.trim() : "";
        if (isHostReadOnly()) {
            return { ok: false, action: action || MCP_WRITE_ACTION, error: { code: "HOST_READ_ONLY", message: hostReadOnlyMessage() } };
        }
        const res = await runtime.handler(rawInput);

        if (action === MCP_WRITE_ACTION) {
            const dryRun = raw.dryRun === undefined ? true : raw.dryRun === true;
            if (dryRun && res.ok && isRecord(res.data)) {
                const confirmToken = typeof res.data.confirmToken === "string" ? res.data.confirmToken.trim() : "";
                const expiresAt = typeof res.data.expiresAt === "number" ? res.data.expiresAt : 0;
                if (confirmToken && expiresAt > 0) {
                    await persistConfirmToken({
                        token: confirmToken,
                        action: MCP_WRITE_ACTION,
                        argsHash: hashMcpArgs(MCP_WRITE_ACTION, stripControlKeys(raw)),
                        expiresAt,
                    });
                }
                return res;
            }
            if (!dryRun && res.ok && isRecord(res.data)) {
                const usedToken = typeof raw.confirmToken === "string" ? raw.confirmToken.trim() : "";
                if (usedToken) await consumePersistedConfirmToken(usedToken);
                const backupObj = isRecord(res.data.backup) ? res.data.backup : null;
                const backupId = backupObj && typeof backupObj.backupId === "string" ? backupObj.backupId : "";
                const rollbackToken = typeof res.data.rollbackToken === "string" ? res.data.rollbackToken.trim() : "";
                if (backupId && rollbackToken) {
                    await persistBackupRollbackToken(backupId, rollbackToken);
                }
                return res;
            }
            if (!dryRun && !res.ok && res.error?.code === "CONFIRM_TOKEN_INVALID") {
                return await handlePersistedConfirmFallback(raw, res);
            }
        }

        if (action === rollbackActionName && !res.ok && res.error?.code === "ROLLBACK_TOKEN_INVALID") {
            return await handlePersistedRollbackFallback(raw, res);
        }

        return res;
    }

    return {
        name: runtime.name,
        config: runtime.config,
        handler,
        getAuditLog: runtime.getAuditLog,
        getActionNames: runtime.getActionNames,
        isWriteEnabled: runtime.isWriteEnabled,
    };
}

/** 注册带跨重启令牌/备份恢复能力的 lv_contacts_write capability 到思源内核。 */
export async function registerLvContactsWriteCapability(
    siyuan: KernelMcpSiyuanLike,
    writeDefinition: McpCapabilityDefinition,
    transport: KernelReadonlyTransport,
    writeTransport: KernelWriteTransport,
    options: LvContactsWriteOptions = {},
): Promise<KernelMcpRegistration> {
    if (!siyuan || typeof siyuan !== "object" || !siyuan.agent) {
        throw new Error("registerLvContactsWriteCapability requires siyuan.agent");
    }
    const runtime = createLvContactsWriteRuntime(transport, writeTransport, {
        ...options,
        storage: options.storage ?? (siyuan.storage as WriteStorageLike | undefined),
        logger: options.logger ?? siyuan.logger,
    }, writeDefinition);
    const reg = await siyuan.agent.registerCapability(runtime.name, runtime.config, (input) => runtime.handler(input));
    const registeredName = typeof reg?.name === "string" && reg.name ? reg.name : runtime.name;
    const registeredId = typeof reg?.id === "string" && reg.id ? reg.id : undefined;
    return { runtime, registered: { name: registeredName, id: registeredId } };
}
