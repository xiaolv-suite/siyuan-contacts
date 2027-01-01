/**
 * T-W3-13 四原语接入回归：
 * - 宿主只读判定：MCP / 领域校验 / API 写入口 / 服务与门面写入口 fail-closed；本地设置保存仍可用；
 * - 有界日志原语：审计日志过滤+按 ts 裁剪、active 备份永不裁剪、非 active 备份 50 条上限、
 *   回滚令牌回填/查找语义、confirmToken/预览基线的 TTL+容量裁剪与一次性消费语义。
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// 与既有服务层测试一致：把 TS 源码（含参数属性等语法）转译后再动态导入服务/门面模块。
registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export function fetchPost(){return Promise.resolve({code:0,data:null});}"
                    + "\nexport function fetchSyncPost(){return {code:0,data:null};}"
                    + "\nexport function getFrontend(){return 'desktop';}"
                    + "\nexport class Plugin{constructor(){this.i18n={};this.name='siyuan-contacts';this.eventBus={on(){},off(){}};} addIcons(){} addCommand(){} addTab(){} addTopBar(){return {remove(){}};} async loadData(){return null;} async saveData(){}}"
                    + "\nexport class Dialog{constructor(){this.element={querySelector:()=>null,style:{setProperty(){}}};} destroy(){}}"
                    + "\nexport class Menu{addItem(){} open(){}}"
                    + "\nexport function getActiveEditor(){return null;}"
                    + "\nexport function openTab(){}"
                    + "\nexport function openMobileFileById(){}",
                ),
            };
        }
        if (specifier.endsWith(".scss") || specifier.endsWith(".css")) {
            return { shortCircuit: true, url: "data:text/javascript,export%20default%20%22%22%3B" };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

import {
    attachMcpBackupRollbackToken,
    consumeMcpPersistedToken,
    deleteMcpPersistedBaseline,
    findMcpBackupByRollbackToken,
    MCP_WRITE_AUDIT_LIMIT,
    MCP_WRITE_BACKUP_LIMIT,
    MCP_WRITE_PENDING_LIMIT,
    normalizeMcpAuditLog,
    normalizeMcpBackups,
    normalizeMcpWriteState,
    updateMcpBackupStatus,
    upsertMcpPersistedBaseline,
    upsertMcpPersistedToken,
    validateMcpWritePatch,
    type McpBackupRecord,
    type McpPersistedBaseline,
    type McpPersistedConfirmToken,
    type McpWriteValues,
} from "../src/domain/mcp-write.ts";
import { assertHostWritable, hostWriteBlockedMessage, isHostWriteBlocked } from "../src/services/host-write-guard.ts";
import { saveMcpWriteGate } from "../src/services/external-bridge-settings.ts";
import { SETTINGS_STORAGE_KEY } from "../src/domain/model.ts";

const DOC = "20261228093000-abcdefg";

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

const EMPTY_VALUES: McpWriteValues = { phone: "", email: "", wechat: "", group: "", tags: [] };
const NEXT_VALUES: McpWriteValues = { phone: "13900139000", email: "", wechat: "", group: "", tags: [] };

function makeBackup(id: string, ts: number, status: McpBackupRecord["status"] = "active"): McpBackupRecord {
    return {
        backupId: id, ts, action: "update_person",
        notebookId: "20261228093004-open123", avId: "20261228093008-av12345", dbBlockId: "20261228093009-dbblock",
        docId: DOC, itemId: "20261228093002-qrstuvw", fields: [], status,
    };
}

function makeToken(index: number, expiresAt: number): McpPersistedConfirmToken {
    return { token: `cfm_${index}`, action: "update_person", argsHash: `hash_${index}`, expiresAt };
}

function makeBaseline(index: number, at: number): McpPersistedBaseline {
    return {
        argsHash: `hash_${index}`, docId: DOC, itemId: "20261228093002-qrstuvw",
        anchors: { notebookId: "20261228093004-open123", avId: "20261228093008-av12345", dbBlockId: "20261228093009-dbblock" },
        before: { ...EMPTY_VALUES }, after: { ...NEXT_VALUES }, changedFields: ["phone"], at,
    };
}

/* ============================== 有界日志：审计 ============================== */

test("bounded-log：审计日志保留有效记录并按 ts 裁剪到 200 条（保持旧→新顺序）", () => {
    const raw: unknown[] = [];
    for (let i = 0; i < 260; i += 1) {
        raw.push({ id: `au_${i}`, ts: i, phase: "dryRun", action: "update_person", by: "mcp:lv_contacts_write", result: "ok" });
    }
    raw.push({ id: "no-ts", action: "update_person" });
    raw.push({ id: "bad-ts", ts: "abc", action: "update_person" });
    raw.push({ id: "bad-action", ts: 9999, action: 123 });
    raw.push("corrupt", null, []);
    const entries = normalizeMcpAuditLog(raw);
    assert.equal(entries.length, MCP_WRITE_AUDIT_LIMIT);
    assert.equal(entries[0].id, "au_60");
    assert.equal(entries[entries.length - 1].id, "au_259");
    assert.equal(entries.some((entry) => ["no-ts", "bad-ts", "bad-action"].includes(entry.id)), false);
    assert.deepEqual(normalizeMcpAuditLog("not-array"), []);
});

/* ============================== 有界日志：备份与回滚令牌 ============================== */

test("bounded-log：status=active 备份超 50 条永不裁剪，非 active 仅保留最新 50 条且保留原相对顺序", () => {
    const active: McpBackupRecord[] = Array.from({ length: MCP_WRITE_BACKUP_LIMIT + 10 }, (_, i) => makeBackup(`active_${i}`, 100 + i, "active"));
    assert.equal(normalizeMcpBackups(active).length, MCP_WRITE_BACKUP_LIMIT + 10);

    const mixed: McpBackupRecord[] = [
        ...Array.from({ length: 55 }, (_, i) => makeBackup(`active_${i}`, 100 + i, "active")),
        ...Array.from({ length: 60 }, (_, i) => makeBackup(`closed_${i}`, 500 + i, i % 2 === 0 ? "rolled_back" : "rollback_failed")),
    ];
    const normalized = normalizeMcpBackups(mixed);
    assert.equal(normalized.filter((record) => record.status === "active").length, 55);
    assert.equal(normalized.filter((record) => record.status !== "active").length, MCP_WRITE_BACKUP_LIMIT);
    assert.deepEqual(
        normalized.filter((record) => record.status !== "active").map((record) => record.backupId),
        Array.from({ length: MCP_WRITE_BACKUP_LIMIT }, (_, i) => `closed_${10 + i}`),
    );
    assert.equal(normalized.some((record) => record.backupId === "closed_9"), false);
    assert.equal(normalized.some((record) => record.backupId === "closed_10"), true);
    // 打乱输入顺序后裁剪结果（按 ts 判断最新）仍一致，仅保留原输入相对顺序
    const shuffledNormalized = normalizeMcpBackups([...mixed].reverse());
    assert.equal(shuffledNormalized.filter((record) => record.status === "active").length, 55);
    assert.deepEqual(
        shuffledNormalized.filter((record) => record.status !== "active").map((record) => record.backupId),
        Array.from({ length: MCP_WRITE_BACKUP_LIMIT }, (_, i) => `closed_${59 - i}`),
    );
    assert.equal(shuffledNormalized.some((record) => record.backupId === "closed_9"), false);
    // active 与损坏记录过滤互不影响
    const withCorrupt = normalizeMcpBackups([...active, { backupId: "broken" }, null, "x"]) as McpBackupRecord[];
    assert.equal(withCorrupt.length, active.length);
});

test("回滚令牌：attach/find/status 语义保持，active 备份及其 rollbackToken 不因非 active 裁剪丢失", () => {
    const active = makeBackup("wb_active", 100, "active");
    let list = attachMcpBackupRollbackToken([active], "wb_active", "rb_token_1");
    assert.equal(list.length, 1);
    assert.equal(list[0].rollbackToken, "rb_token_1");
    assert.equal(findMcpBackupByRollbackToken(list, "rb_token_1")?.backupId, "wb_active");
    assert.equal(findMcpBackupByRollbackToken(list, "rb_missing"), null);
    assert.equal(findMcpBackupByRollbackToken(list, "   "), null);

    list = updateMcpBackupStatus(list, "wb_active", "rolled_back", { rolledBackAt: 777 });
    assert.equal(list[0].status, "rolled_back");
    assert.equal(list[0].rolledBackAt, 777);
    assert.equal(list[0].rollbackToken, "rb_token_1");
    assert.equal(findMcpBackupByRollbackToken(list, "rb_token_1")?.status, "rolled_back");

    // 追加 60 条非 active 与 120 条 active，令牌仍可查、active 一条不少
    let extended: McpBackupRecord[] = upsertBackup([], makeBackup("wb_keep", 10, "active"));
    extended = attachMcpBackupRollbackToken(extended, "wb_keep", "rb_keep");
    for (let i = 0; i < 60; i += 1) extended = [...extended, makeBackup(`closed_${i}`, 1000 + i, "rolled_back")];
    for (let i = 0; i < 120; i += 1) extended = [...extended, makeBackup(`active_${i}`, 2000 + i, "active")];
    const normalized = normalizeMcpBackups(extended);
    assert.equal(normalized.filter((record) => record.status === "active").length, 121);
    assert.equal(normalized.filter((record) => record.status !== "active").length, MCP_WRITE_BACKUP_LIMIT);
    assert.equal(findMcpBackupByRollbackToken(normalized, "rb_keep")?.backupId, "wb_keep");
});

function upsertBackup(list: McpBackupRecord[], record: McpBackupRecord): McpBackupRecord[] {
    return [...list.filter((item) => item.backupId !== record.backupId), record];
}

/* ============================== 有界日志：pending 状态 ============================== */

test("bounded-log：pendingTokens 按 TTL 过滤并按 expiresAt 保留最新 50 条，token 一次性消费与过期摘除语义保持", () => {
    const now = 10_000;
    const raw = {
        schemaVersion: 1,
        pendingTokens: [
            ...Array.from({ length: 60 }, (_, i) => makeToken(i, now + 100 + i)),
            makeToken(999, now - 1), // 已过期
            { token: "", action: "update_person", argsHash: "x", expiresAt: now + 500 },
            { token: "cfm_bad", action: "", argsHash: "x", expiresAt: now + 500 },
        ],
        pendingBaselines: [],
    };
    const state = normalizeMcpWriteState(raw, now, 1_000);
    assert.equal(state.pendingTokens.length, MCP_WRITE_PENDING_LIMIT);
    assert.equal(state.pendingTokens[0].token, "cfm_10");
    assert.equal(state.pendingTokens[state.pendingTokens.length - 1].token, "cfm_59");
    assert.equal(state.pendingTokens.some((token) => token.token === "cfm_9" || token.token === "cfm_999" || token.token === "cfm_bad"), false);

    // upsert 同 token 去重并裁剪；更高 expiresAt 的新令牌保留，较旧令牌淘汰
    let next = upsertMcpPersistedToken(state, makeToken(59, now + 999), now, 1_000);
    assert.equal(next.pendingTokens.length, MCP_WRITE_PENDING_LIMIT);
    assert.equal(next.pendingTokens.find((token) => token.token === "cfm_59")?.expiresAt, now + 999);
    assert.equal(next.pendingTokens.filter((token) => token.token === "cfm_59").length, 1);
    next = upsertMcpPersistedToken(next, makeToken(1000, now + 2000), now, 1_000);
    assert.equal(next.pendingTokens.length, MCP_WRITE_PENDING_LIMIT);
    assert.equal(next.pendingTokens.some((token) => token.token === "cfm_10"), false);
    assert.equal(next.pendingTokens.some((token) => token.token === "cfm_1000"), true);

    // 消费有效令牌：匹配项一次性摘除，其余保留
    const consumed = consumeMcpPersistedToken(next, "cfm_1000", now, 1_000);
    assert.equal(consumed.entry?.token, "cfm_1000");
    assert.equal(consumed.state.pendingTokens.some((token) => token.token === "cfm_1000"), false);
    assert.equal(consumed.state.pendingTokens.length, MCP_WRITE_PENDING_LIMIT - 1);
    const replay = consumeMcpPersistedToken(consumed.state, "cfm_1000", now, 1_000);
    assert.equal(replay.entry, null);

    // 过期令牌仍会返回给调用方以给出准确过期错误，同时从持久化状态中摘除
    const expiredState = { schemaVersion: 1 as const, pendingTokens: [makeToken(1, now - 10)], pendingBaselines: [] };
    const expired = consumeMcpPersistedToken(expiredState, "cfm_1", now, 1_000);
    assert.equal(expired.entry?.token, "cfm_1");
    assert.equal(expired.state.pendingTokens.length, 0);
});

test("bounded-log：pendingBaselines 按 TTL+容量裁剪，upsert 覆盖同 argsHash，delete 仅删目标", () => {
    const now = 50_000;
    const ttl = 1_000;
    const raw = {
        schemaVersion: 1,
        pendingTokens: [],
        pendingBaselines: [
            ...Array.from({ length: 60 }, (_, i) => makeBaseline(i, now - 500 + i)),
            makeBaseline(999, now - ttl - 1),
            { argsHash: "", docId: DOC },
        ],
    };
    const state = normalizeMcpWriteState(raw, now, ttl);
    assert.equal(state.pendingBaselines.length, MCP_WRITE_PENDING_LIMIT);
    assert.equal(state.pendingBaselines[0].argsHash, "hash_10");
    assert.equal(state.pendingBaselines[state.pendingBaselines.length - 1].argsHash, "hash_59");
    assert.equal(state.pendingBaselines.some((item) => item.argsHash === "hash_9" || item.argsHash === "hash_999"), false);

    // 新基线 at 越新越保留；同 argsHash 覆盖为最新
    const updated = upsertMcpPersistedBaseline(state, makeBaseline(59, now - 10), now, ttl);
    assert.equal(updated.pendingBaselines.length, MCP_WRITE_PENDING_LIMIT);
    assert.equal(updated.pendingBaselines.filter((item) => item.argsHash === "hash_59").length, 1);
    const added = upsertMcpPersistedBaseline(updated, makeBaseline(2000, now - 1), now, ttl);
    assert.equal(added.pendingBaselines.length, MCP_WRITE_PENDING_LIMIT);
    assert.equal(added.pendingBaselines.some((item) => item.argsHash === "hash_10"), false);
    assert.equal(added.pendingBaselines.some((item) => item.argsHash === "hash_2000"), true);

    const deleted = deleteMcpPersistedBaseline(added, "hash_2000", now, ttl);
    assert.equal(deleted.pendingBaselines.some((item) => item.argsHash === "hash_2000"), false);
    assert.equal(deleted.pendingBaselines.length, MCP_WRITE_PENDING_LIMIT - 1);
});

/* ============================== 宿主只读：领域 / API / 服务 / 门面 ============================== */

test("只读宿主：判定与统一提示、领域校验与 API 写入口 fail-closed", async () => {
    assert.equal(isHostWriteBlocked(), false);
    assert.doesNotThrow(() => assertHostWritable()); // 非只读不抛错
    await withHostReadOnly(async () => {
        assert.equal(isHostWriteBlocked(), true);
        assert.equal(hostWriteBlockedMessage(), "当前宿主处于只读模式，写入操作已拦截");
        assert.throws(() => assertHostWritable(), /只读模式/);
        const validation = validateMcpWritePatch({ phone: "13900139000" });
        assert.equal(validation.ok, false);
        if (!validation.ok) {
            assert.equal(validation.code, "HOST_READ_ONLY");
            assert.equal(validation.message, "当前宿主处于只读模式，写入操作已拦截");
        }
        const client = await import("../src/api/client.ts");
        await assert.rejects(
            () => client.createDocWithMd("20261228093004-open123", "/x", "# x"),
            /只读模式/,
        );
    });
});

test("只读宿主：服务层写入口（字段/笔记/事实/跟进/迁移/组织/采集/同步）全部 fail-closed", async () => {
    const personFields = await import("../src/services/person-fields.ts");
    const personNote = await import("../src/services/person-note.ts");
    const docSection = await import("../src/services/doc-section.ts");
    const followups = await import("../src/services/followups.ts");
    const followupSync = await import("../src/services/followup-sync.ts");
    const migration = await import("../src/services/migration-bundle.ts");
    const organization = await import("../src/services/organization-writes.ts");
    const capture = await import("../src/services/capture.ts");

    await withHostReadOnly(async () => {
        const plugin = {} as never;
        const settings = { notebookId: "20261228093004-open123", avId: "20261228093008-av12345", dbBlockId: "20261228093009-dbblock" } as never;
        const calls: Array<[string, () => Promise<unknown>]> = [
            ["savePersonFields", () => personFields.savePersonFields(DOC, {} as never, {} as never)],
            ["savePersonNote", () => personNote.savePersonNote(DOC, "note")],
            ["savePersonFactsToDoc", () => docSection.savePersonFactsToDoc(DOC, [])],
            ["appendPersonFact", () => docSection.appendPersonFact(plugin, DOC, { text: "x" } as never)],
            ["updatePersonFacts", () => docSection.updatePersonFacts(plugin, DOC, () => [])],
            ["createFollowUp", () => followups.createFollowUp(plugin, { requestId: "r1", personDocId: DOC, title: "t", dueDate: "2027-01-01" })],
            ["importFollowUpsJson", () => followups.importFollowUpsJson(plugin, "{}")],
            ["syncFollowUpTasksToDoc", () => followupSync.syncFollowUpTasksToDoc(plugin, DOC)],
            ["importMigrationBundle", () => migration.importMigrationBundle(plugin, "{}")],
            ["startOrganizationCreate", () => organization.startOrganizationCreate(plugin, settings, "新组织")],
            ["startOrganizationRename", () => organization.startOrganizationRename(plugin, DOC, "新名字")],
            ["resumeOrganizationOperation", () => organization.resumeOrganizationOperation(plugin, settings, "req")],
            ["confirmOrganizationOperationManually", () => organization.confirmOrganizationOperationManually(plugin, "req")],
            ["abandonOrganizationOperation", () => organization.abandonOrganizationOperation(plugin, "req")],
            ["captureFromDoc", () => capture.captureFromDoc(plugin, settings, DOC, { date: "2027-01-01" } as never)],
        ];
        for (const [label, invoke] of calls) {
            await assert.rejects(invoke, /只读模式/, label);
        }
    });
});

test("只读宿主：门面写入口拒绝，同步返回失败态且不触发外部写入", async () => {
    const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
    await withHostReadOnly(async () => {
        const fakeThis = {
            settings: { notebookId: "20261228093004-open123" },
            viewPreferences: { syncOccasionsToCheckin: true },
            isLifecycleActive: () => true,
        };
        const rejected: Array<[string, () => Promise<unknown>]> = [
            ["savePersonFields", () => contactFacadeMethods.savePersonFields.call(fakeThis, DOC, {} as never, {} as never)],
            ["savePersonNote", () => contactFacadeMethods.savePersonNote.call(fakeThis, DOC, "note")],
            ["savePersonFacts", () => contactFacadeMethods.savePersonFacts.call(fakeThis, DOC, [])],
            ["appendPersonFact", () => contactFacadeMethods.appendPersonFact.call(fakeThis, DOC, { text: "x" } as never)],
            ["updatePersonFacts", () => contactFacadeMethods.updatePersonFacts.call(fakeThis, DOC, () => [])],
            ["createFollowUp", () => contactFacadeMethods.createFollowUp.call(fakeThis, DOC, "t", "2027-01-01", "r1")],
            ["retryCreateFollowUp", () => contactFacadeMethods.retryCreateFollowUp.call(fakeThis, "r1", DOC, "t", "2027-01-01")],
            ["importMigrationBundle", () => contactFacadeMethods.importMigrationBundle.call(fakeThis, "{}")],
            ["restoreContactFromTrash", () => contactFacadeMethods.restoreContactFromTrash.call(fakeThis, "trash1")],
            ["undoContactMerge", () => contactFacadeMethods.undoContactMerge.call(fakeThis, "snap1")],
        ];
        for (const [name, invoke] of rejected) {
            await assert.rejects(invoke, /只读模式/, name);
        }
        // 同步类入口 fail-closed 返回 skipped/false，而不是继续调用小驴打卡 / 小驴管家
        const checkin = await contactFacadeMethods.syncOccasionsToCheckin.call(fakeThis, { force: true });
        assert.deepEqual(checkin, { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, skipped: "host_read_only" });
        const home = await contactFacadeMethods.syncAnniversariesToHome.call(fakeThis, "纪念日", "2027-01-01", "k1");
        assert.equal(home, false);
        const upcoming = await contactFacadeMethods.syncUpcomingAnniversariesToHome.call(fakeThis, 90);
        assert.deepEqual(upcoming, { synced: 0, failed: 0, skipped: "host_read_only" });
    });
});

test("只读宿主：插件本地设置保存（plugin.saveData）保持可用", async () => {
    const memory = new Map<string, unknown>();
    const plugin = {
        async loadData(key: string) { return memory.has(key) ? structuredClone(memory.get(key)) : null; },
        async saveData(key: string, value: unknown) { memory.set(key, structuredClone(value)); },
    } as never;
    const baseSettings = {
        schemaVersion: 1,
        notebookId: "20261228093004-open123",
        notebookName: "人脉",
        hostDocId: "20261228093016-hostdoc",
        dbBlockId: "20261228093009-dbblock",
        avId: "20261228093008-av12345",
        fieldMap: { phone: "20261228093010-kphone1", email: "20261228093011-kemail1", wechat: "20261228093012-kwechat" },
        initializedAt: "2026-12-28T00:00:00.000Z",
    };
    memory.set(SETTINGS_STORAGE_KEY, baseSettings);
    await withHostReadOnly(async () => {
        const updated = await saveMcpWriteGate(plugin, true);
        assert.equal(updated.mcpWritesEnabled, true);
    });
    const persisted = memory.get(SETTINGS_STORAGE_KEY) as Record<string, unknown>;
    assert.equal(persisted.mcpWritesEnabled, true);
});

test("i18n：hostReadOnlyBlocked 中英文键齐备且与统一提示一致", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = path.resolve(import.meta.dirname, "..");
    const zh = JSON.parse(fs.readFileSync(path.join(root, "public/i18n/zh-CN.json"), "utf8")) as Record<string, string>;
    const en = JSON.parse(fs.readFileSync(path.join(root, "public/i18n/en.json"), "utf8")) as Record<string, string>;
    assert.equal(zh.hostReadOnlyBlocked, "当前宿主处于只读模式，写入操作已拦截");
    assert.equal(typeof en.hostReadOnlyBlocked, "string");
    assert.ok(en.hostReadOnlyBlocked.length > 0);
});
