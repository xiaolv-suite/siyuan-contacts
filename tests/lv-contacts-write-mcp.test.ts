/**
 * lv_contacts_write 受控写入 MCP：安全契约单测（零真实内核/零真实联系人库）。
 * 覆盖纯逻辑 + 运行时 dryRun/confirmToken/备份/回读/回滚/并发基线/写开关/隔离与脱敏/设置开关。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createKernelMcpRuntime, type McpToolEnvelope } from "../src/libs/lv-kernel-mcp.ts";
import { createLvContactsWriteDefinition, type WriteRpcLike, type WriteStorageLike } from "../src/kernel-contacts-write.ts";
import { KernelWriteError, type KernelWriteTransport } from "../src/api/kernel-write.ts";
import type { KernelReadonlyAttributeView, KernelReadonlyNotebook, KernelReadonlyTransport } from "../src/api/kernel-readonly.ts";
import {
    MCP_CONTACTS_CHANGED_EVENT,
    MCP_WRITE_AUDIT_FILE,
    MCP_WRITE_BACKUP_FILE,
    appendMcpAuditLog,
    appendMcpBackupRecord,
    buildMcpCellValue,
    buildMcpContactsChangedNotice,
    diffMcpWriteValues,
    extractMcpValuesFromCells,
    isMcpContactsChangedNotice,
    maskMcpValue,
    normalizeMcpAuditLog,
    normalizeMcpBackups,
    updateMcpBackupStatus,
    validateMcpWritePatch,
    type McpAuditEntry,
    type McpBackupRecord,
    type McpWriteField,
    type McpWriteValues,
} from "../src/domain/mcp-write.ts";
import { isMcpWritesEnabled, normalizeSettings, SETTINGS_STORAGE_KEY, type ContactsSettings } from "../src/domain/model.ts";
import { parseRepairSettings } from "../src/domain/settings-repair.ts";
import { saveMcpWriteGate } from "../src/services/external-bridge-settings.ts";

const DOC_LIN = "20261228093000-abcdefg";
const DOC_WANG = "20261228093001-hijklmn";
const ITEM_LIN = "20261228093002-qrstuvw";
const ITEM_WANG = "20261228093003-xyzabcd";
const NB_OPEN = "20261228093004-open123";
const NB_ENC = "20261228093005-enc1234";
const NB_CLOSED = "20261228093006-closed1";
const NB_LOCKED = "20261228093007-locked1";
const AV_ID = "20261228093008-av12345";
const DB_BLOCK = "20261228093009-dbblock";
const FIELD_MAP: Record<string, string> = {
    phone: "20261228093010-kphone1",
    email: "20261228093011-kemail1",
    wechat: "20261228093012-kwechat",
    group: "20261228093013-kgroup1",
    tags: "20261228093014-ktags01",
    related: "20261228093015-krelate",
};

const SETTINGS_BASE = {
    schemaVersion: 1,
    notebookId: NB_OPEN,
    notebookName: "人脉",
    hostDocId: "20261228093016-hostdoc",
    dbBlockId: DB_BLOCK,
    avId: AV_ID,
    fieldMap: FIELD_MAP,
    initializedAt: "2026-12-28T00:00:00.000Z",
    mcpWritesEnabled: true,
};

interface RowState {
    itemId: string;
    docId: string;
    name: string;
    values: McpWriteValues;
}

interface HarnessOptions {
    settings?: Record<string, unknown> | null;
    rowValues?: Partial<McpWriteValues>;
    notebooks?: KernelReadonlyNotebook[];
    writeBehavior?: (call: { avId: string; keyId: string; itemId: string; field: McpWriteField; value: string | string[] }, row: RowState) => Promise<void> | void;
    skipApply?: (call: { avId: string; keyId: string; itemId: string; field: McpWriteField; value: string | string[] }) => boolean;
    putBehavior?: (file: string, content: string) => void;
    sqlBehavior?: (docId: string) => Array<Record<string, unknown>>;
}

function makeHarness(options: HarnessOptions = {}) {
    let nowValue = new Date(2026, 11, 28, 12, 0, 0).getTime();
    const files = new Map<string, string>();
    const settings = options.settings === undefined ? { ...SETTINGS_BASE } : options.settings;
    if (settings !== null) files.set("contacts-settings.json", JSON.stringify(settings));
    const notebooks: KernelReadonlyNotebook[] = options.notebooks ?? [
        { id: NB_OPEN, name: "人脉", closed: false, encrypted: false, unlocked: false, state: "open" },
        { id: NB_ENC, name: "加密", closed: false, encrypted: true, unlocked: true, state: "unlocked" },
        { id: NB_CLOSED, name: "关闭", closed: true, encrypted: false, unlocked: false, state: "closed" },
        { id: NB_LOCKED, name: "锁定", closed: false, encrypted: false, unlocked: false, state: "locked" },
    ];
    const rows: RowState[] = [
        { itemId: ITEM_LIN, docId: DOC_LIN, name: "林晓", values: { phone: "13800138000", email: "lin@example.com", wechat: "wx_lin", group: "客户", tags: ["重点", "上海"], ...(options.rowValues ?? {}) } },
        { itemId: ITEM_WANG, docId: DOC_WANG, name: "王磊", values: { phone: "13600136000", email: "", wechat: "", group: "", tags: [] } },
    ];
    const writeCalls: Array<{ avId: string; keyId: string; itemId: string; field: McpWriteField; value: string | string[] }> = [];
    const broadcasts: Array<{ event: string; payload: unknown }> = [];
    const keyToField = new Map<string, McpWriteField>();
    for (const field of ["phone", "email", "wechat", "group", "tags"] as const) keyToField.set(FIELD_MAP[field], field);

    const cellValue = (keyId: string, field: McpWriteField, value: string | string[]) => {
        const payload = buildMcpCellValue(field, value);
        return { keyID: keyId, type: payload.type, ...payload.value };
    };

    const transport: KernelReadonlyTransport = {
        async storageJson(relativePath: string): Promise<unknown | null> {
            const text = files.get(relativePath);
            if (text === undefined || text === null || text === "") return null;
            return JSON.parse(text);
        },
        async sqlRows(statement: string): Promise<Record<string, unknown>[]> {
            const m = /id\s*=\s*'([^']+)'/i.exec(statement);
            const docId = m ? m[1] : "";
            if (options.sqlBehavior) return options.sqlBehavior(docId);
            if (docId === DOC_LIN || docId === DOC_WANG) return [{ id: docId, box: NB_OPEN }];
            return [];
        },
        async notebooks(): Promise<Map<string, KernelReadonlyNotebook>> {
            return new Map(notebooks.map((nb) => [nb.id, nb]));
        },
        async renderAttributeView(_avId: string, _blockId: string): Promise<KernelReadonlyAttributeView> {
            return {
                columns: [],
                rows: rows.map((row) => ({
                    id: row.itemId,
                    cells: [
                        { value: { keyID: "k-block", type: "block", block: { id: row.docId, content: row.name } } },
                        { value: cellValue(FIELD_MAP.phone, "phone", row.values.phone) },
                        { value: cellValue(FIELD_MAP.email, "email", row.values.email) },
                        { value: cellValue(FIELD_MAP.wechat, "wechat", row.values.wechat) },
                        { value: cellValue(FIELD_MAP.group, "group", row.values.group) },
                        { value: cellValue(FIELD_MAP.tags, "tags", row.values.tags) },
                    ],
                })),
            };
        },
        async attributeViewKeys(): Promise<Array<{ id: string; name: string; type: string }>> {
            return [];
        },
    };

    const writeTransport: KernelWriteTransport = {
        async setCellValue(avId, keyId, itemId, value) {
            const field = keyToField.get(keyId);
            const row = rows.find((entry) => entry.itemId === itemId);
            if (!field || !row) throw new KernelWriteError("WRITE_FAILED", "mock 写目标不存在");
            const cells = value as Record<string, unknown>;
            let next: string | string[] = "";
            if (field === "phone") next = String((cells.phone as any)?.content ?? "");
            else if (field === "email") next = String((cells.email as any)?.content ?? "");
            else if (field === "wechat") next = String((cells.text as any)?.content ?? "");
            else if (field === "group") next = String((Array.isArray(cells.mSelect) ? (cells.mSelect[0] as any)?.content : "") ?? "");
            else next = (Array.isArray(cells.mSelect) ? cells.mSelect : []).map((entry: any) => String(entry?.content ?? "")).filter(Boolean);
            const call = { avId, keyId, itemId, field, value: next };
            writeCalls.push(call);
            if (options.writeBehavior) await options.writeBehavior(call, row);
            if (options.skipApply?.(call) === true) return null;
            row.values[field] = field === "tags" ? [...(next as string[])] : String(next);
            return null;
        },
    };

    const storage: WriteStorageLike = {
        async get(p: string) { return { async text() { return files.get(p) ?? ""; } }; },
        async put(p: string, content: string) {
            if (options.putBehavior) options.putBehavior(p, content);
            files.set(p, content);
        },
    };
    const rpc: WriteRpcLike = { broadcast(event, payload) { broadcasts.push({ event, payload }); return Promise.resolve(); } };
    const definition = createLvContactsWriteDefinition(transport, writeTransport, { storage, rpc, now: () => nowValue });
    const runtime = createKernelMcpRuntime({ ...definition, storage });
    const call = async (input: Record<string, unknown>): Promise<McpToolEnvelope> => await runtime.handler(input);
    const flush = async () => { await new Promise((resolve) => setTimeout(resolve, 5)); };
    return {
        files, rows, writeCalls, broadcasts, runtime, call, flush,
        setNow(ms: number) { nowValue = ms; },
        advance(ms: number) { nowValue += ms; },
        setSettings(patch: Record<string, unknown> | null) {
            if (patch === null) files.delete("contacts-settings.json");
            else files.set("contacts-settings.json", JSON.stringify({ ...SETTINGS_BASE, ...patch }));
        },
        row(docId: string): RowState { return rows.find((r) => r.docId === docId)!; },
        addRow(row: RowState) { rows.push(row); },
        setNotebook(id: string, patch: Partial<KernelReadonlyNotebook>) {
            const nb = notebooks.find((n) => n.id === id)!;
            Object.assign(nb, patch);
        },
        fileJson<T = unknown>(file: string): T | null { const t = files.get(file); return t ? JSON.parse(t) as T : null; },
    };
}

async function previewOk(h: ReturnType<typeof makeHarness>, fields: Record<string, unknown>, docId = DOC_LIN) {
    const res = await h.call({ action: "update_person", docId, fields });
    assert.equal(res.ok, true, JSON.stringify(res));
    return res.data as { confirmToken: string; preview: { diff: Array<{ field: string; before: string; after: string }>; noChange: boolean }; expiresAt: number };
}

async function confirmOk(h: ReturnType<typeof makeHarness>, fields: Record<string, unknown>, token: string, docId = DOC_LIN) {
    return await h.call({ action: "update_person", docId, fields, dryRun: false, confirmToken: token });
}

/* ============================== 纯逻辑契约 ============================== */

test("纯逻辑：白名单字段校验、未知字段拒绝、邮箱/长度/控制字符/标签限制", () => {
    const ok = validateMcpWritePatch({ phone: " 13900139000 ", email: " a@b.co ", wechat: " wx_1 ", group: " 客户 ", tags: [" 重点 ", "重点", "上海"] });
    assert.equal(ok.ok, true);
    if (ok.ok) {
        assert.deepEqual(ok.patch, { phone: "13900139000", email: "a@b.co", wechat: "wx_1", group: "客户", tags: ["重点", "上海"] });
    }
    for (const forbidden of ["name", "birthday", "lunarBirthday", "website", "related", "notes", "facts", "interactions", "docId", "__proto__", "constructor"]) {
        const res = validateMcpWritePatch({ [forbidden]: "x" });
        assert.equal(res.ok, false);
        if (!res.ok) assert.equal(res.code, "FIELD_NOT_WRITABLE", forbidden);
    }
    assert.equal(validateMcpWritePatch({}).ok, false);
    assert.equal(validateMcpWritePatch({ email: "not-an-email" }).ok, false);
    assert.equal(validateMcpWritePatch({ phone: "1".repeat(33) }).ok, false);
    assert.equal(validateMcpWritePatch({ wechat: "x".repeat(65) }).ok, false);
    assert.equal(validateMcpWritePatch({ group: "g".repeat(41) }).ok, false);
    assert.equal(validateMcpWritePatch({ phone: "138\u0000" }).ok, false);
    assert.equal(validateMcpWritePatch({ tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }).ok, false);
    assert.equal(validateMcpWritePatch({ tags: ["x".repeat(25)] }).ok, false);
    assert.equal(validateMcpWritePatch({ tags: [1 as any] }).ok, false);
    assert.equal(validateMcpWritePatch({ phone: "" }).ok, true);
    assert.deepEqual(validateMcpWritePatch({ tags: [] }), { ok: true, patch: { tags: [] } });
});

test("纯逻辑：单元格值构造、行投影与脱敏 diff/掩码", () => {
    const phoneCell = buildMcpCellValue("phone", "13900139000");
    assert.deepEqual(phoneCell, { type: "phone", value: { phone: { content: "13900139000" } } });
    assert.deepEqual(buildMcpCellValue("email", "a@b.co").value, { email: { content: "a@b.co" } });
    assert.deepEqual(buildMcpCellValue("wechat", "wx").value, { text: { content: "wx" } });
    assert.deepEqual(buildMcpCellValue("group", "").value, { mSelect: [] });
    assert.deepEqual(buildMcpCellValue("tags", ["重点", "上海"]).value, { mSelect: [{ content: "重点", color: "1" }, { content: "上海", color: "2" }] });

    const extracted = extractMcpValuesFromCells([
        { value: { keyID: "k-block", type: "block", block: { id: DOC_LIN, content: "林晓" } } },
        { value: { keyID: "k-phone", type: "phone", phone: { content: "13800138000" } } },
        { value: { keyID: "k-email", type: "email", email: { content: "lin@example.com" } } },
        { value: { keyID: "k-wechat", type: "text", text: { content: "wx_lin" } } },
        { value: { keyID: "k-group", type: "select", mSelect: [{ content: "客户" }] } },
        { value: { keyID: "k-tags", type: "mSelect", mSelect: [{ content: "重点" }, { content: "上海" }] } },
    ], { phone: "k-phone", email: "k-email", wechat: "k-wechat", group: "k-group", tags: "k-tags" });
    assert.deepEqual(extracted, { phone: "13800138000", email: "lin@example.com", wechat: "wx_lin", group: "客户", tags: ["重点", "上海"] });

    const before: McpWriteValues = { phone: "13800138000", email: "lin@example.com", wechat: "wx_lin", group: "客户", tags: ["重点"] };
    const after: McpWriteValues = { phone: "13900139000", email: "lin2@example.com", wechat: "wx_new", group: "朋友", tags: ["重点", "新"] };
    const diff = diffMcpWriteValues(before, after, ["phone", "email", "group"]);
    assert.equal(diff.changedFields.join(","), "phone,email,group");
    assert.deepEqual(diff.diffs, [
        { field: "phone", before: "138****8000", after: "139****9000" },
        { field: "email", before: "l***@example.com", after: "l***@example.com" },
        { field: "group", before: "客户", after: "朋友" },
    ]);
    assert.equal(maskMcpValue("phone", ""), "(空)");
    assert.equal(maskMcpValue("wechat", "wx_lin"), "wx***");
    assert.equal(maskMcpValue("tags", []), "(空)");
    assert.equal(diffMcpWriteValues(before, before).noChange, true);
});

test("纯逻辑：审计 200 条有界、活动备份不裁剪/非活动备份 50 条有界、状态更新与通知契约", () => {
    let audit: McpAuditEntry[] = [];
    for (let i = 0; i < 210; i++) {
        audit = appendMcpAuditLog(audit, { id: `au_${i}`, ts: i, phase: "dryRun", action: "update_person", by: "mcp:lv_contacts_write", result: "ok" });
    }
    assert.equal(audit.length, 200);
    assert.equal(audit[0].id, "au_10");
    // 过滤保留有效审计记录，按 ts 时间戳裁剪
    const filtered = normalizeMcpAuditLog([
        ...audit,
        { id: "bad-ts", ts: "not-a-number", phase: "dryRun", action: "update_person", by: "mcp", result: "ok" },
        { id: "bad-action", ts: 300, phase: "dryRun", action: 42, by: "mcp", result: "ok" },
        null,
        "corrupt",
    ]);
    assert.equal(filtered.length, 200);
    assert.equal(filtered[0].id, "au_10");
    assert.equal(filtered[199].id, "au_209");
    assert.equal(filtered.some((entry) => entry.id === "bad-action"), false);

    let backups: McpBackupRecord[] = [];
    for (let i = 0; i < 55; i++) {
        backups = appendMcpBackupRecord(backups, { backupId: `wb_${i}`, ts: i, action: "update_person", notebookId: NB_OPEN, avId: AV_ID, dbBlockId: DB_BLOCK, docId: DOC_LIN, itemId: ITEM_LIN, fields: [], status: "active" });
    }
    // status=active 是未回滚写入的唯一恢复依据，永远不因条数上限被裁剪
    assert.equal(backups.length, 55);
    assert.equal(backups[0].backupId, "wb_0");

    // 混合：55 条 active 全保留，非 active 仅保留最新 50 条（按 ts），且不破坏 active 的相对顺序
    const mixed: McpBackupRecord[] = [];
    for (let i = 0; i < 55; i++) {
        mixed.push({ backupId: `act_${i}`, ts: 1000 + i, action: "update_person", notebookId: NB_OPEN, avId: AV_ID, dbBlockId: DB_BLOCK, docId: DOC_LIN, itemId: ITEM_LIN, fields: [], status: "active" });
    }
    for (let i = 0; i < 60; i++) {
        mixed.push({ backupId: `done_${i}`, ts: 2000 + i, action: "update_person", notebookId: NB_OPEN, avId: AV_ID, dbBlockId: DB_BLOCK, docId: DOC_LIN, itemId: ITEM_LIN, fields: [], status: i % 2 === 0 ? "rolled_back" : "rollback_failed" });
    }
    const trimmedMixed = normalizeMcpBackups(mixed);
    assert.equal(trimmedMixed.filter((r) => r.status === "active").length, 55);
    assert.equal(trimmedMixed.filter((r) => r.status !== "active").length, 50);
    assert.equal(trimmedMixed.some((r) => r.backupId === "done_9"), false);
    assert.equal(trimmedMixed.some((r) => r.backupId === "done_10"), true);
    assert.equal(trimmedMixed.some((r) => r.backupId === "done_59"), true);
    assert.deepEqual(
        trimmedMixed.filter((r) => r.status === "active").map((r) => r.backupId),
        Array.from({ length: 55 }, (_, i) => `act_${i}`),
    );

    const updated = updateMcpBackupStatus(backups, "wb_54", "rolled_back", { rolledBackAt: 999 });
    assert.equal(updated.find((r) => r.backupId === "wb_54")?.status, "rolled_back");
    assert.equal(updated.find((r) => r.backupId === "wb_54")?.rolledBackAt, 999);
    // 回滚状态更新后（非 active 仅 1 条）不影响其余 active 备份
    assert.equal(updated.filter((r) => r.status === "active").length, 54);
    assert.equal(normalizeMcpBackups("corrupt").length, 0);
    const notice = buildMcpContactsChangedNotice("update_person", DOC_LIN, ["phone", "tags"], 12345);
    assert.equal(isMcpContactsChangedNotice(notice), true);
    assert.equal(isMcpContactsChangedNotice({ ...notice, docId: "bad" }), false);
    assert.equal(isMcpContactsChangedNotice({ ...notice, fields: ["name"] }), false);
});

/* ============================== 运行时：默认关闭与预览 ============================== */

test("默认关闭：mcpWritesEnabled 缺省/为 false 时 dryRun 与确认都拒绝；externalBridgeWriteEnabled 不代替", async () => {
    for (const settings of [null, { ...SETTINGS_BASE, mcpWritesEnabled: false }, { ...SETTINGS_BASE, mcpWritesEnabled: "true" }, { ...SETTINGS_BASE, mcpWritesEnabled: undefined, externalBridgeWriteEnabled: true, externalBridgeProfileEnabled: true }]) {
        const h = makeHarness({ settings: settings as Record<string, unknown> | null });
        const res = await h.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } });
        assert.equal(res.ok, false);
        assert.equal(res.error?.code, "MCP_WRITES_DISABLED");
        assert.equal(h.writeCalls.length, 0);
        assert.equal(h.row(DOC_LIN).values.phone, "13800138000");
    }
    const badSettings = makeHarness({ settings: { ...SETTINGS_BASE, mcpWritesEnabled: true }, notebooks: [] });
    const res = await badSettings.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } });
    assert.equal(res.ok, false);
    assert.equal(res.error?.code, "NOTEBOOK_BLOCKED");
});

test("dryRun 默认只预览：返回一次性 confirmToken + 脱敏 diff，不写 AV/备份，审计落盘且无完整敏感值", async () => {
    const h = makeHarness();
    const res = await h.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000", email: "new@example.com" } });
    assert.equal(res.ok, true, JSON.stringify(res));
    const data = res.data as any;
    assert.equal(data.dryRun, true);
    assert.match(data.confirmToken, /^cfm_/);
    assert.equal(data.ttlMs, 120000);
    assert.deepEqual(data.preview.diff, [
        { field: "phone", before: "138****8000", after: "139****9000" },
        { field: "email", before: "l***@example.com", after: "n***@example.com" },
    ]);
    assert.equal(data.preview.noChange, false);
    assert.equal(h.writeCalls.length, 0);
    assert.equal(h.fileJson(MCP_WRITE_BACKUP_FILE), null);
    assert.equal(h.row(DOC_LIN).values.phone, "13800138000");
    await h.flush();
    const auditText = h.files.get(MCP_WRITE_AUDIT_FILE) || "";
    assert.ok(auditText.includes("\"phase\":\"dryRun\""));
    for (const secret of ["13800138000", "13900139000", "lin@example.com", "new@example.com", data.confirmToken]) {
        assert.equal(auditText.includes(secret), false, `审计泄露 ${secret}`);
    }
    assert.equal(JSON.stringify(res).includes("13800138000"), false, "预览响应泄露完整旧手机号");
    assert.equal(JSON.stringify(res).includes("lin@example.com"), false, "预览响应泄露完整旧邮箱");
});

test("confirm 成功：写 5 字段、回读 verified、返回 rollbackToken、备份含旧值、审计脱敏且无 token、广播通知", async () => {
    const h = makeHarness();
    const fields = { phone: "13900139000", email: "lin2@example.com", wechat: "wx_new", group: "朋友", tags: ["重点", "新客户"] };
    const pre = await previewOk(h, fields);
    const res = await confirmOk(h, fields, pre.confirmToken);
    assert.equal(res.ok, true, JSON.stringify(res));
    const data = res.data as any;
    assert.equal(data.result.wrote, true);
    assert.deepEqual(data.result.changedFields, ["phone", "email", "wechat", "group", "tags"]);
    assert.match(data.rollbackToken, /^rb_/);
    assert.equal(data.readback.ok, true);
    assert.equal(data.readback.verified, true);
    assert.equal(data.backup.backupId, data.result.backupId);
    assert.deepEqual(h.row(DOC_LIN).values, { phone: "13900139000", email: "lin2@example.com", wechat: "wx_new", group: "朋友", tags: ["重点", "新客户"] });
    assert.equal(h.writeCalls.length, 5);
    assert.ok(h.writeCalls.every((c) => c.avId === AV_ID && c.itemId === ITEM_LIN));
    await h.flush();
    const backups = h.fileJson<McpBackupRecord[]>(MCP_WRITE_BACKUP_FILE)!;
    assert.equal(backups.length, 1);
    assert.equal(backups[0].status, "active");
    assert.equal(backups[0].docId, DOC_LIN);
    assert.equal(backups[0].itemId, ITEM_LIN);
    assert.deepEqual(backups[0].fields.find((f) => f.field === "phone"), { field: "phone", keyId: FIELD_MAP.phone, before: "13800138000", after: "13900139000" });
    const auditText = h.files.get(MCP_WRITE_AUDIT_FILE) || "";
    assert.ok(auditText.includes("\"phase\":\"confirm\""));
    assert.ok(auditText.includes("138****8000") && auditText.includes("139****9000"));
    for (const secret of ["13800138000", "13900139000", "lin@example.com", "lin2@example.com", "wx_new", pre.confirmToken, data.rollbackToken]) {
        assert.equal(auditText.includes(secret), false, `审计泄露 ${secret}`);
    }
    assert.equal(h.broadcasts.length, 1);
    assert.equal(h.broadcasts[0].event, MCP_CONTACTS_CHANGED_EVENT);
    assert.equal(isMcpContactsChangedNotice(h.broadcasts[0].payload), true);
});

test("noChange：预览标 noChange，确认返回 ALREADY_APPLIED 零写入且不签回滚令牌", async () => {
    const h = makeHarness();
    const fields = { phone: "13800138000", group: "客户" };
    const res = await h.call({ action: "update_person", docId: DOC_LIN, fields });
    assert.equal(res.ok, true);
    assert.equal((res.data as any).preview.noChange, true);
    assert.deepEqual((res.data as any).preview.diff, []);
    const token = (res.data as any).confirmToken as string;
    const confirm = await confirmOk(h, fields, token);
    assert.equal(confirm.ok, false);
    assert.equal(confirm.error?.code, "ALREADY_APPLIED");
    assert.equal("rollbackToken" in (confirm.data ?? {}), false);
    assert.equal(h.writeCalls.length, 0);
    assert.equal(h.fileJson(MCP_WRITE_BACKUP_FILE), null);
});

/* ============================== 令牌：一次性 / 绑定 / TTL / 重放 ============================== */

test("confirmToken：缺失/伪造/改参数/跨 action/重放/过期/TTL 全部拒绝；不匹配也作废", async () => {
    const h = makeHarness();
    const fields = { phone: "13900139000" };
    const missing = await h.call({ action: "update_person", docId: DOC_LIN, fields, dryRun: false });
    assert.equal(missing.error?.code, "CONFIRM_REQUIRED");
    const fake = await confirmOk(h, fields, "cfm_forged_token");
    assert.equal(fake.error?.code, "CONFIRM_TOKEN_INVALID");
    const cross = await h.call({ action: "rollback_write", rollbackToken: "cfm_x" });
    assert.equal(cross.error?.code, "ROLLBACK_TOKEN_INVALID");

    const pre = await previewOk(h, fields);
    const changedArgs = await confirmOk(h, { phone: "13900139001" }, pre.confirmToken);
    assert.equal(changedArgs.error?.code, "CONFIRM_TOKEN_INVALID");
    // 上一次参数不匹配已消耗令牌，即使再用原参数也无效
    const afterMismatch = await confirmOk(h, fields, pre.confirmToken);
    assert.equal(afterMismatch.error?.code, "CONFIRM_TOKEN_INVALID");

    const pre2 = await previewOk(h, fields);
    h.advance(121_000);
    const expired = await confirmOk(h, fields, pre2.confirmToken);
    assert.equal(expired.error?.code, "CONFIRM_TOKEN_INVALID");
    assert.equal(h.writeCalls.length, 0);

    const pre3 = await previewOk(h, fields);
    const ok = await confirmOk(h, fields, pre3.confirmToken);
    assert.equal(ok.ok, true);
    const replay = await confirmOk(h, fields, pre3.confirmToken);
    assert.equal(replay.error?.code, "CONFIRM_TOKEN_INVALID");
    assert.equal(h.writeCalls.length, 1);
});

/* ============================== 基线重核 / 并发 / 串行 ============================== */

test("确认时基线重核：预览后被改动 → CONFLICT_STALE 零写入，令牌消耗，审计/备份不宣称成功", async () => {
    const h = makeHarness();
    const fields = { phone: "13900139000" };
    const pre = await previewOk(h, fields);
    h.row(DOC_LIN).values.phone = "13700137000";
    const res = await confirmOk(h, fields, pre.confirmToken);
    assert.equal(res.ok, false);
    assert.equal(res.error?.code, "CONFLICT_STALE");
    assert.equal(h.row(DOC_LIN).values.phone, "13700137000");
    assert.equal(h.writeCalls.length, 0);
    // 备份在失败前已生成（audit 记录失败），但不会产生 rollbackToken
    assert.equal("rollbackToken" in (res.data ?? {}), false);
    await h.flush();
    const auditText = h.files.get(MCP_WRITE_AUDIT_FILE) || "";
    assert.ok(auditText.includes("CONFLICT_STALE"));
    const replay = await confirmOk(h, fields, pre.confirmToken);
    assert.equal(replay.error?.code, "CONFIRM_TOKEN_INVALID");
});

test("并发两令牌同时确认同一联系人：串行执行 → 1 成功 + 1 CONFLICT_STALE，终值为胜者", async () => {
    const h = makeHarness();
    const a = { phone: "13900000001" };
    const b = { phone: "13900000002" };
    const preA = await previewOk(h, a);
    const preB = await previewOk(h, b);
    const [ra, rb] = await Promise.all([confirmOk(h, a, preA.confirmToken), confirmOk(h, b, preB.confirmToken)]);
    const okCount = [ra, rb].filter((r) => r.ok).length;
    const staleCount = [ra, rb].filter((r) => !r.ok && r.error?.code === "CONFLICT_STALE").length;
    assert.equal(okCount, 1);
    assert.equal(staleCount, 1);
    const winner = ra.ok ? "13900000001" : "13900000002";
    assert.equal(h.row(DOC_LIN).values.phone, winner);
    assert.equal(h.writeCalls.length, 1);
});

/* ============================== 校验 / 越权 / 笔记本 fail-closed ============================== */

test("参数与越权：非法 docId/字段/值/额外属性/不存在/重复行/跨本/回收站均拒绝", async () => {
    const h = makeHarness();
    const cases: Array<[Record<string, unknown>, string]> = [
        [{ action: "update_person", docId: "bad-id", fields: { phone: "13900139000" } }, "INVALID_ARGUMENT"],
        [{ action: "update_person", docId: "x' OR 1=1--", fields: { phone: "13900139000" } }, "INVALID_ARGUMENT"],
        [{ action: "update_person", docId: DOC_LIN, fields: {} }, "INVALID_ARGUMENT"],
        [{ action: "update_person", docId: DOC_LIN, fields: { name: "新名字" } }, "FIELD_NOT_WRITABLE"],
        [{ action: "update_person", docId: DOC_LIN, fields: { birthday: "1990-01-01" } }, "FIELD_NOT_WRITABLE"],
        [{ action: "update_person", docId: DOC_LIN, fields: { email: "bad" } }, "INVALID_ARGUMENT"],
        [{ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" }, extra: 1 }, "INVALID_ARGUMENT"],
        [{ action: "update_person", docId: DOC_LIN }, "INVALID_ARGUMENT"],
        [{ action: "delete_person", docId: DOC_LIN }, "UNKNOWN_ACTION"],
        [{ action: "update_person", docId: "20261228093099-missing", fields: { phone: "13900139000" } }, "PERSON_NOT_FOUND"],
    ];
    for (const [input, code] of cases) {
        const res = await h.call(input);
        assert.equal(res.ok, false, JSON.stringify(input));
        assert.equal(res.error?.code, code, `${JSON.stringify(input)} → ${JSON.stringify(res)}`);
    }
    // 注入串不会执行任何写入或读取之外的 SQL 拼坏
    assert.equal(h.writeCalls.length, 0);

    // 未映射字段（fieldMap 缺 wechat）
    const missingMap = makeHarness({ settings: { ...SETTINGS_BASE, fieldMap: { ...FIELD_MAP, wechat: "" } } });
    const resMissing = await missingMap.call({ action: "update_person", docId: DOC_LIN, fields: { wechat: "x" } });
    assert.equal(resMissing.error?.code, "FIELD_NOT_WRITABLE");

    // 重复绑定行
    const dup = makeHarness();
    dup.addRow({ itemId: "20261228093017-dupitem", docId: DOC_LIN, name: "林晓", values: { phone: "13800138000", email: "", wechat: "", group: "", tags: [] } });
    const resDup = await dup.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } });
    assert.equal(resDup.error?.code, "PERSON_AMBIGUOUS");

    // 文档在别的笔记本
    const otherNb = makeHarness({ sqlBehavior: (docId) => docId === DOC_LIN ? [{ id: docId, box: "20261228093018-othernb" }] : [] });
    const resOther = await otherNb.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } });
    assert.equal(resOther.error?.code, "TARGET_OUT_OF_SCOPE");

    // 回收站
    const trashed = makeHarness();
    trashed.files.set("trash-bin.json", JSON.stringify({ entries: [{ docId: DOC_LIN }] }));
    const resTrash = await trashed.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } });
    assert.equal(resTrash.error?.code, "PERSON_NOT_FOUND");
});

test("笔记本 fail-closed：加密/已解锁/关闭/锁定/缺失笔记本在预览与确认都拒绝", async () => {
    for (const patch of [{ encrypted: true, unlocked: true }, { encrypted: true }, { closed: true }, { state: "locked" }, { state: "unlocking" }]) {
        const h = makeHarness();
        h.setNotebook(NB_OPEN, patch as any);
        const pre = await h.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } });
        assert.equal(pre.error?.code, "NOTEBOOK_BLOCKED", JSON.stringify(patch));
    }
    const ok = makeHarness();
    const pre = await previewOk(ok, { phone: "13900139000" });
    ok.setNotebook(NB_OPEN, { encrypted: true, unlocked: true });
    const confirm = await confirmOk(ok, { phone: "13900139000" }, pre.confirmToken);
    assert.equal(confirm.error?.code, "NOTEBOOK_BLOCKED");
    assert.equal(ok.writeCalls.length, 0);

    const defensive = makeHarness({ settings: null });
    const r = await defensive.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } });
    assert.equal(r.error?.code, "MCP_WRITES_DISABLED");
    const invalid = makeHarness({ settings: { mcpWritesEnabled: true } });
    const r2 = await invalid.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } });
    assert.equal(r2.error?.code, "SETTINGS_INVALID");
});

/* ============================== 回滚 ============================== */

test("回滚：成功恢复旧值+状态 rolled_back+脱敏审计+广播；重放/关开关/改锚点/加密本均拒绝", async () => {
    const h = makeHarness();
    const fields = { phone: "13900139000", tags: ["新"] };
    const pre = await previewOk(h, fields);
    const res = await confirmOk(h, fields, pre.confirmToken);
    assert.equal(res.ok, true);
    const rbToken = (res.data as any).rollbackToken as string;
    const rb = await h.call({ action: "rollback_write", rollbackToken: rbToken });
    assert.equal(rb.ok, true, JSON.stringify(rb));
    assert.equal((rb.data as any).rolledBack, true);
    assert.equal((rb.data as any).result.restored, true);
    assert.deepEqual(h.row(DOC_LIN).values.tags, ["重点", "上海"]);
    assert.equal(h.row(DOC_LIN).values.phone, "13800138000");
    await h.flush();
    const backups = h.fileJson<McpBackupRecord[]>(MCP_WRITE_BACKUP_FILE)!;
    assert.equal(backups[0].status, "rolled_back");
    assert.equal(typeof backups[0].rolledBackAt, "number");
    const auditText = h.files.get(MCP_WRITE_AUDIT_FILE) || "";
    assert.ok(auditText.includes("\"phase\":\"rollback\""));
    assert.ok(auditText.includes("138****8000"));
    assert.equal(auditText.includes("wx_lin"), false);
    assert.equal(h.broadcasts.length, 2);
    assert.equal((h.broadcasts[1].payload as any).action, "rollback_write");

    const replay = await h.call({ action: "rollback_write", rollbackToken: rbToken });
    assert.equal(replay.error?.code, "ROLLBACK_TOKEN_INVALID");

    // 关闭写开关 → 回滚也拒绝（令牌仍在内存也不执行）
    const h2 = makeHarness();
    const pre2 = await previewOk(h2, { phone: "13900139000" });
    const res2 = await confirmOk(h2, { phone: "13900139000" }, pre2.confirmToken);
    h2.setSettings({ mcpWritesEnabled: false });
    const rbOff = await h2.call({ action: "rollback_write", rollbackToken: (res2.data as any).rollbackToken });
    assert.equal(rbOff.error?.code, "MCP_WRITES_DISABLED");
    assert.equal(h2.row(DOC_LIN).values.phone, "13900139000");

    // 加密本 → 回滚拒绝
    const h3 = makeHarness();
    const pre3 = await previewOk(h3, { phone: "13900139000" });
    const res3 = await confirmOk(h3, { phone: "13900139000" }, pre3.confirmToken);
    h3.setNotebook(NB_OPEN, { encrypted: true });
    const rbEnc = await h3.call({ action: "rollback_write", rollbackToken: (res3.data as any).rollbackToken });
    assert.equal(rbEnc.error?.code, "NOTEBOOK_BLOCKED");

    // 字段映射变化 → 回滚拒绝
    const h4 = makeHarness();
    const pre4 = await previewOk(h4, { phone: "13900139000" });
    const res4 = await confirmOk(h4, { phone: "13900139000" }, pre4.confirmToken);
    h4.setSettings({ fieldMap: { ...FIELD_MAP, phone: "20261228093019-kphone2" } });
    const rbMap = await h4.call({ action: "rollback_write", rollbackToken: (res4.data as any).rollbackToken });
    assert.equal(rbMap.error?.code, "CONFIGURATION_CHANGED");
});

test("回滚失败：写端点抛错 → ROLLBACK_FAILED，状态 rollback_failed，字段不静默成功", async () => {
    const fail = makeHarness({ writeBehavior: (call) => { if (call.field === "phone" && call.value === "13800138000") throw new KernelWriteError("WRITE_FAILED", "mock rollback fail"); } });
    const preF = await previewOk(fail, { phone: "13900139000" });
    const resF = await confirmOk(fail, { phone: "13900139000" }, preF.confirmToken);
    assert.equal(resF.ok, true);
    const rb = await fail.call({ action: "rollback_write", rollbackToken: (resF.data as any).rollbackToken });
    assert.equal(rb.ok, false);
    assert.equal(rb.error?.code, "ROLLBACK_FAILED");
    await fail.flush();
    assert.equal(fail.fileJson<McpBackupRecord[]>(MCP_WRITE_BACKUP_FILE)![0].status, "rollback_failed");
    assert.equal(fail.row(DOC_LIN).values.phone, "13900139000");
    const replay = await fail.call({ action: "rollback_write", rollbackToken: (resF.data as any).rollbackToken });
    assert.equal(replay.error?.code, "ROLLBACK_TOKEN_INVALID");
});

/* ============================== 备份 / 写入失败 / 回读不一致 ============================== */

test("备份失败：storage.put 抛错或回读没落盘 → BACKUP_FAILED 零写入", async () => {
    const throwing = makeHarness({ putBehavior: (file) => { if (file === MCP_WRITE_BACKUP_FILE) throw new Error("disk full"); } });
    const t1 = await throwing.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } });
    assert.equal(t1.ok, true);
    const c1 = await confirmOk(throwing, { phone: "13900139000" }, (t1.data as any).confirmToken);
    assert.equal(c1.error?.code, "BACKUP_FAILED");
    assert.equal(throwing.writeCalls.length, 0);
    assert.equal(throwing.row(DOC_LIN).values.phone, "13800138000");

    // 写入成功但回读不到备份记录（模拟 put 静默丢弃）
    const drop = makeHarness();
    let dropped = false;
    (drop as any).files.set = ((orig) => function (k: string, v: string) { if (k === MCP_WRITE_BACKUP_FILE && !dropped) { dropped = true; return this; } return orig.call(this, k, v); })(drop.files.set.bind(drop.files));
    const t2 = await drop.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } });
    const c2 = await confirmOk(drop, { phone: "13900139000" }, (t2.data as any).confirmToken);
    assert.equal(c2.error?.code, "BACKUP_FAILED");
});

test("写失败/超时回读裁定：第一字段拒绝 → WRITE_FAILED 零改；第二字段未知且已落盘 → 补偿恢复原值；不自动重发", async () => {
    const h1 = makeHarness({ writeBehavior: () => { throw new KernelWriteError("WRITE_FAILED", "kernel rejected"); } });
    const p1 = await previewOk(h1, { phone: "13900139000" });
    const c1 = await confirmOk(h1, { phone: "13900139000" }, p1.confirmToken);
    assert.equal(c1.error?.code, "WRITE_FAILED");
    assert.equal(h1.row(DOC_LIN).values.phone, "13800138000");
    assert.equal(h1.writeCalls.length, 1, "不自动重发");

    // 多字段：第一个成功，第二个抛 WRITE_UNKNOWN 但已落盘 → settle 补偿恢复全部字段
    let emailFailedOnce = false;
    const h2 = makeHarness({
        writeBehavior: (call, row) => {
            if (call.field === "email" && !emailFailedOnce) {
                emailFailedOnce = true;
                row.values.email = String(call.value); // 模拟已写入
                throw new KernelWriteError("WRITE_UNKNOWN", "timeout after apply");
            }
        },
    });
    const fields = { phone: "13900139000", email: "lin2@example.com" };
    const p2 = await previewOk(h2, fields);
    const c2 = await confirmOk(h2, fields, p2.confirmToken);
    assert.equal(c2.ok, false);
    assert.equal(c2.error?.code, "WRITE_FAILED");
    assert.equal(h2.row(DOC_LIN).values.phone, "13800138000");
    assert.equal(h2.row(DOC_LIN).values.email, "lin@example.com");
    // 写入调用：phone、email(失败)、补偿 email、补偿 phone（顺序按 changedFields 逆序/顺序回读裁定）
    assert.ok(h2.writeCalls.length <= 5);

    // 写失败且无法恢复（补偿也失败）→ WRITE_UNKNOWN（带备份提示）
    const h3 = makeHarness({
        writeBehavior: (call) => {
            if (call.field === "email") throw new KernelWriteError("WRITE_UNKNOWN", "timeout after apply");
            if (call.value === "13800138000") throw new KernelWriteError("WRITE_FAILED", "restore rejected");
        },
    });
    const p3 = await previewOk(h3, fields);
    const c3 = await confirmOk(h3, fields, p3.confirmToken);
    assert.equal(c3.ok, false);
    assert.equal(c3.error?.code, "WRITE_UNKNOWN");
    assert.ok(c3.error?.message.includes("备份"));
});

test("写已接受但回读不一致：成功信封内 readback.ok=false/WRITE_UNVERIFIED，仍返回 rollbackToken，审计记 WRITE_UNVERIFIED", async () => {
    const h = makeHarness({ skipApply: (call) => call.field === "phone" });
    const pre = await previewOk(h, { phone: "13900139000" });
    const res = await confirmOk(h, { phone: "13900139000" }, pre.confirmToken);
    assert.equal(res.ok, true, JSON.stringify(res));
    const data = res.data as any;
    assert.match(data.rollbackToken, /^rb_/);
    assert.equal(data.readback.ok, false);
    assert.equal(data.readback.verified, false);
    assert.equal(data.readback.error, "WRITE_UNVERIFIED");
    assert.deepEqual(data.readback.mismatchedFields, ["phone"]);
    assert.equal(h.row(DOC_LIN).values.phone, "13800138000");
    assert.equal(h.broadcasts.length, 0, "未核实成功不广播已更新");
    await h.flush();
    const auditText = h.files.get(MCP_WRITE_AUDIT_FILE) || "";
    assert.ok(auditText.includes("WRITE_UNVERIFIED"));
    assert.ok(auditText.includes("\"readback\":\"unverified\""));
});

/* ============================== 设置开关与前端契约 ============================== */

test("设置模型：normalizeSettings / parseRepairSettings 保留 mcpWritesEnabled，仅字面 true 生效", () => {
    const enabled = normalizeSettings({ ...SETTINGS_BASE });
    assert.equal(enabled?.mcpWritesEnabled, true);
    assert.equal(isMcpWritesEnabled(enabled), true);
    const off = normalizeSettings({ ...SETTINGS_BASE, mcpWritesEnabled: false });
    assert.equal("mcpWritesEnabled" in (off as object), false);
    const stringOn = normalizeSettings({ ...SETTINGS_BASE, mcpWritesEnabled: "true" });
    assert.equal("mcpWritesEnabled" in (stringOn as object), false);
    assert.equal(parseRepairSettings({ ...SETTINGS_BASE }).mcpWritesEnabled, true);
    const repairOff = parseRepairSettings({ ...SETTINGS_BASE, mcpWritesEnabled: false });
    assert.equal("mcpWritesEnabled" in (repairOff as object), false);
});

test("saveMcpWriteGate：独立开关默认关闭、只改该键、不触碰 externalBridge 两开关", async () => {
    const memory = new Map<string, unknown>();
    const plugin = {
        async loadData(key: string) { return memory.has(key) ? structuredClone(memory.get(key)) : null; },
        async saveData(key: string, value: unknown) { memory.set(key, structuredClone(value)); },
    } as never;
    const baseSettings: ContactsSettings = {
        schemaVersion: 1, notebookId: NB_OPEN, notebookName: "人脉", hostDocId: "20261228093016-hostdoc", dbBlockId: DB_BLOCK, avId: AV_ID,
        fieldMap: { phone: FIELD_MAP.phone, email: FIELD_MAP.email, wechat: FIELD_MAP.wechat, website: "20261228093020-kweb001", group: FIELD_MAP.group, tags: FIELD_MAP.tags, birthday: "20261228093021-kbirth1", lunarBirthday: "20261228093022-klunar1", related: FIELD_MAP.related },
        initializedAt: "2026-12-28T00:00:00.000Z",
    };
    memory.set(SETTINGS_STORAGE_KEY, baseSettings);
    const on = await saveMcpWriteGate(plugin, true);
    assert.equal(on.mcpWritesEnabled, true);
    assert.equal(isMcpWritesEnabled(on), true);
    assert.equal(on.externalBridgeProfileEnabled, undefined);
    assert.equal(on.externalBridgeWriteEnabled, undefined);
    assert.equal(parseRepairSettings(memory.get(SETTINGS_STORAGE_KEY)).mcpWritesEnabled, true);
    const persisted = memory.get(SETTINGS_STORAGE_KEY) as Record<string, unknown>;
    assert.equal(persisted.mcpWritesEnabled, true);
    const off = await saveMcpWriteGate(plugin, false);
    assert.equal("mcpWritesEnabled" in (off as object), false);
    assert.equal((memory.get(SETTINGS_STORAGE_KEY) as Record<string, unknown>).mcpWritesEnabled, undefined);
    const missing = { async loadData() { return null; }, async saveData() {} } as never;
    await assert.rejects(() => saveMcpWriteGate(missing, true), /设置缺失/);
});

test("前端/文档契约：设置页有 mcp-write-gate 开关与独立 facade 方法；内核注册 lv_contacts_write", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
    const view = read("src/components/SettingsView.svelte");
    assert.match(view, /data-testid="mcp-write-gate"/);
    assert.match(view, /facade\.setMcpWriteGate/);
    assert.match(view, /c3_mcpWriteTitle/);
    const facade = read("src/services/contact-facade-methods.ts");
    assert.match(facade, /async setMcpWriteGate\(this: any, enabled: boolean\)/);
    const service = read("src/services/external-bridge-settings.ts");
    assert.match(service, /export async function saveMcpWriteGate/);
    const kernel = read("src/kernel.ts");
    assert.match(kernel, /createLvContactsWriteDefinition/);
    assert.match(kernel, /MCP_WRITE_CAPABILITY/);
    const writeModule = read("src/kernel-contacts-write.ts");
    assert.match(writeModule, /\/api\/av\/setAttributeViewBlockAttr/);
    assert.doesNotMatch(writeModule, /updateBlock|setBlockAttrs|renameDoc/);
    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    for (const key of ["c3_mcpWriteTitle", "c3_mcpWriteDesc", "c3_mcpWriteState", "c3_mcpWriteStateOn", "c3_mcpWriteStateOff", "c3_mcpWriteDialogTitleOn", "c3_mcpWriteDialogTitleOff", "c3_mcpWriteDialogMsgOn", "c3_mcpWriteDialogMsgOff", "c3_mcpWriteToastOn", "c3_mcpWriteToastOff", "c3_mcpWriteUnsupported"]) {
        assert.equal(typeof zh[key], "string", `zh 缺 ${key}`);
        assert.equal(typeof en[key], "string", `en 缺 ${key}`);
    }
});

/* ============================== 宿主只读 fail-closed ============================== */

async function withHostReadOnly<T>(fn: () => Promise<T> | T): Promise<T> {
    const originalWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { siyuan: { isReadOnly: true } };
    try {
        return await fn();
    } finally {
        if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
        else (globalThis as { window?: unknown }).window = originalWindow;
    }
}

test("只读宿主：validateMcpWritePatch 返回 HOST_READ_ONLY，MCP 预览/确认/回滚全部拦截且零写入零状态变更", async () => {
    await withHostReadOnly(async () => {
        const validation = validateMcpWritePatch({ phone: "13900139000" });
        assert.equal(validation.ok, false);
        if (!validation.ok) assert.equal(validation.code, "HOST_READ_ONLY");
    });

    const h = makeHarness();
    const pre = await previewOk(h, { phone: "13900139000" });
    const confirmed = await confirmOk(h, { phone: "13900139000" }, pre.confirmToken);
    assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
    const rollbackToken = (confirmed.data as any).rollbackToken as string;
    const pendingPre = await previewOk(h, { phone: "13700137000" });
    const writeCountBefore = h.writeCalls.length;
    const rowBefore = { ...h.row(DOC_LIN).values };
    const backupsBefore = h.files.get(MCP_WRITE_BACKUP_FILE);
    const stateBefore = h.files.get("mcp-write-state.json");

    await withHostReadOnly(async () => {
        const preview = await h.call({ action: "update_person", docId: DOC_LIN, fields: { phone: "13700137000" } });
        assert.equal(preview.ok, false);
        assert.equal(preview.error?.code, "HOST_READ_ONLY");
        assert.equal(preview.error?.message, "当前宿主处于只读模式，写入操作已拦截");

        const confirm = await h.call({
            action: "update_person", docId: DOC_LIN, fields: { phone: "13700137000" },
            dryRun: false, confirmToken: pendingPre.confirmToken,
        });
        assert.equal(confirm.ok, false);
        assert.equal(confirm.error?.code, "HOST_READ_ONLY");

        const rollback = await h.call({ action: "rollback_write", rollbackToken });
        assert.equal(rollback.ok, false);
        assert.equal(rollback.error?.code, "HOST_READ_ONLY");
    });

    assert.equal(h.writeCalls.length, writeCountBefore);
    assert.deepEqual(h.row(DOC_LIN).values, rowBefore);
    assert.equal(h.files.get(MCP_WRITE_BACKUP_FILE), backupsBefore);
    assert.equal(h.files.get("mcp-write-state.json"), stateBefore);
    await h.flush();
    const audit = h.fileJson<McpAuditEntry[]>(MCP_WRITE_AUDIT_FILE) ?? [];
    const rejected = audit.filter((entry) => entry.result === "HOST_READ_ONLY");
    assert.ok(rejected.length >= 3, "被拦截的预览/确认/回滚应记录 HOST_READ_ONLY 审计");
    assert.equal(rejected.some((entry) => "fields" in entry), false, "拦截审计不得包含字段/敏感值");
});

test("只读宿主：createLvContactsWriteRuntime 在读取/写入存储前统一返回 HOST_READ_ONLY", async () => {
    const { createLvContactsWriteRuntime } = await import("../src/kernel-contacts-write.ts");
    let touched = 0;
    const readonlyTransport: KernelReadonlyTransport = {
        async storageJson() { touched += 1; return null; },
        async sqlRows() { touched += 1; return []; },
        async notebooks() { touched += 1; return new Map(); },
        async renderAttributeView() { touched += 1; return { columns: [], rows: [] }; },
        async attributeViewKeys() { touched += 1; return []; },
    };
    const writeTransport: KernelWriteTransport = {
        async setCellValue() { touched += 1; return null; },
    };
    const storage: WriteStorageLike = {
        async get() { touched += 1; return { async text() { return ""; } }; },
        async put() { touched += 1; },
    };
    const runtime = createLvContactsWriteRuntime(readonlyTransport, writeTransport, { storage });
    await withHostReadOnly(async () => {
        for (const input of [
            { action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" } },
            { action: "update_person", docId: DOC_LIN, fields: { phone: "13900139000" }, dryRun: false, confirmToken: "cfm_x" },
            { action: "rollback_write", rollbackToken: "rb_x" },
        ]) {
            const res = await runtime.handler(input);
            assert.equal(res.ok, false);
            assert.equal(res.error?.code, "HOST_READ_ONLY");
            assert.equal(res.error?.message, "当前宿主处于只读模式，写入操作已拦截");
        }
    });
    assert.equal(touched, 0, "只读拦截必须发生在任何存储/内核访问之前");
});
