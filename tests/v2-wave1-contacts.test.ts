import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as sass from "sass";
import ts from "typescript";

import {
    computeSnapshotDiffPreview,
    countSnapshotRecords,
    normalizeVaultSnapshotToBundleText,
    sanitizeSnapshotForVault,
    VAULT_MODULES,
} from "../src/domain/snapshot-vault.ts";
import {
    parseInteractionsFromDocMarkdown,
    planInteractionDocRebuild,
} from "../src/domain/interaction-doc-rebuild.ts";
import { emptyStore, type InteractionStore } from "../src/domain/interactions.ts";
import { FIELD_SPECS } from "../src/domain/fields.ts";
import type { ContactsSettings } from "../src/domain/model.ts";
import { buildAiPreflight } from "../src/domain/ai-preflight.ts";
import {
    assertLvAiChannelAllowed,
    LvAiPolicyBlockedError,
    LV_ECOSYSTEM_TOGGLES_KEY,
    resolveLvAiDestinationLabel,
    setLvEcosystemToggles,
} from "../src/libs/lv-ai-gate.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export class Plugin {}\n"
                    + "export class Dialog {}\n"
                    + "export function getFrontend(){ return 'desktop'; }\n"
                    + "export function fetchPost(route,body,callback){globalThis.__lvctWave1Kernel(route,body).then(callback,error=>callback({code:-1,msg:String(error),data:null}));}\n",
                ),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) {
                return nextResolve(candidate.href, context);
            }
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

const { createContactsVaultAdapter } = await import("../src/services/snapshot-vault.ts");
const { exportMigrationBundle, importMigrationBundle, previewMigrationImport } = await import("../src/services/migration-bundle.ts");
/* RM4：迁移实现已下沉到 contacts-lowfreq 分包；Node 侧用同一注册表模拟分包已加载。 */
(globalThis as { __lvChunks?: Record<string, unknown> }).__lvChunks = {
    "contacts-lowfreq": {
        mount: () => ({ destroy() {} }),
        services: { exportMigrationBundle, importMigrationBundle, previewMigrationImport },
    },
};
const { previewRebuildInteractionsFromDocs, executeRebuildInteractionsFromDocs } = await import("../src/services/interaction-doc-rebuild.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");
const { aiChat, describeContactsAiDestination } = await import("../src/api/ai.ts");
const { lvSnapshotVault } = await import("../src/libs/lv-notice-kit.ts");

test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__lvctWave1Kernel");
});

function createMemoryPlugin(initial: Record<string, unknown> = {}) {
    const store = new Map<string, unknown>(Object.entries(initial));
    return {
        store,
        async loadData(key: string) {
            return store.has(key) ? structuredClone(store.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            store.set(key, structuredClone(value));
        },
    };
}

const DOC_A = "20261101120000-abcdef1";
const DOC_B = "20261101120000-abcdef2";
const ORG_A = "20261101120000-orgdoc1";
const SELF_A = "20261101120000-selfdoc";

const testSettings: ContactsSettings = {
    notebookId: "20261101120000-nb00001",
    notebookName: "人脉",
    hostDocId: "20261101120000-host001",
    dbBlockId: "20261101120000-db00001",
    avId: "20261101120000-av00001",
    fieldMap: Object.fromEntries(FIELD_SPECS.map((f) => [f.key, f.key])) as ContactsSettings["fieldMap"],
    initializedAt: "2026-11-01T00:00:00.000Z",
};

test("任务一(1)：lvSnapshotVault 26 模块完整覆盖、无损快照保留用户字段、空库返回 0、diff 预览与合并恢复", async () => {
    assert.equal(VAULT_MODULES.length, 26);

    // 1. 空库严格返回 0
    const emptyPlugin = createMemoryPlugin();
    const emptyAdapter = createContactsVaultAdapter(emptyPlugin as any);
    const emptySnap = await emptyAdapter.exportSnapshot();
    assert.equal(emptyAdapter.countRecords(emptySnap), 0);

    // 2. KIT-02：普通文本/普通字段（即使名字或值带 key/token/secret/credential/sk- 字样）必须无损保留
    const dirtyInput = {
        note: "Bearer eyJhbGciOiJIUzI1NiJ9 and sk-live1234567890 / task-list-template / risk-assessment-2025",
        apiKey: "user-api-key-field-value",
        token: "ghp_1234567890abcdef",
        credential: "user-credential-field",
        password: "user-password-hint",
        tokenCount: 42,
        nested: { webhookUrl: "https://example.com/hook", key: "user key value", label: "正常标签" },
    } as const;
    const dirtySanitized = sanitizeSnapshotForVault(dirtyInput) as Record<string, unknown>;
    assert.deepEqual(dirtySanitized, dirtyInput);
    assert.equal(JSON.stringify(dirtySanitized), JSON.stringify(dirtyInput));
    assert.equal("apiKey" in dirtySanitized, true);
    assert.equal("token" in dirtySanitized, true);
    assert.equal(dirtySanitized.tokenCount, 42);
    assert.ok(String(dirtySanitized.note).includes("sk-live1234567890"));
    assert.ok(String(dirtySanitized.note).includes("task-list-template"));
    assert.ok(String(dirtySanitized.note).includes("risk-assessment-2025"));
    assert.equal((dirtySanitized.nested as Record<string, unknown>).webhookUrl, "https://example.com/hook");
    assert.equal((dirtySanitized.nested as Record<string, unknown>).label, "正常标签");
    assert.ok(!JSON.stringify(dirtySanitized).includes("[REDACTED_SECRET]"));

    // 3. 构造完整 26 模块源库
    const sourcePlugin = createMemoryPlugin({
        "interaction-events.json": {
            schemaVersion: 1,
            events: [{ id: "ev1", personDocId: DOC_A, occurredAt: 1761984000000, localDate: "2026-11-01", source: "manual", type: "meeting", note: "初次拜访" }],
            tombstones: [],
        },
        "follow-ups.json": {
            schemaVersion: 1,
            items: [{ id: "20261101120000-fu00001", personDocId: DOC_A, title: "回访", dueDate: "2026-12-01", status: "open", createdAt: 1, updatedAt: 1 }],
        },
        "person-cadences.json": { schemaVersion: 1, cadences: { [DOC_A]: { days: 14, paused: false } } },
        "reminder-dismissals.json": { schemaVersion: 1, dismissals: [{ personDocId: DOC_A, kind: "birthday", until: "2026-12-31" }] },
        "person-registry.json": { schemaVersion: 1, registeredAt: { [DOC_A]: "2026-11-01" } },
        "interaction-templates.json": { schemaVersion: 1, templates: [{ id: "tpl1", name: "模板", content: "内容" }] },
        "exchange-records.json": {
            schemaVersion: 1,
            records: [{ id: "20261101120000-ex00001", personDocId: DOC_A, kind: "item", direction: "payable", description: "伴手礼", occurredOn: "2026-11-01", dueOn: "", status: "settled", settledOn: "2026-11-01", note: "", createdAt: 1, updatedAt: 1 }],
        },
        "person-aliases.json": { schemaVersion: 1, aliases: [{ id: "20261101120000-al00001", personDocId: DOC_A, alias: "老张同学", createdAt: 1, updatedAt: 1 }], tombstones: [] },
        "self-identity.json": { schemaVersion: 1, selfDocId: SELF_A, selfItemId: "20261101120000-rowself", createdAt: "2026-11-01" },
        "org-membership.json": {
            schemaVersion: 1,
            memberships: [{ id: "20261101120000-om00001", orgDocId: ORG_A, personDocId: DOC_A, department: "", title: "", joinedOn: "", leftOn: "", status: "active", createdAt: 1, updatedAt: 1 }],
            tombstones: [],
        },
        "organization-profiles.json": { schemaVersion: 1, profiles: { [ORG_A]: { name: "示例公司", shortName: "", qccUrl: "", logoUrl: "", logoDataUrl: "", description: "", departments: [], customFields: [] } } },
        "person-relationship-labels.json": {
            schemaVersion: 1,
            labels: [{ id: "20261101120000-rl00001", selfDocId: SELF_A, personDocId: DOC_A, labels: ["挚友"], createdAt: 1, updatedAt: 1 }],
        },
        "person-topics.json": { schemaVersion: 1, topics: { [DOC_A]: [{ id: "tp1", text: "喜欢乌龙茶", createdAt: 1 }] } },
        "gift-ideas.json": { schemaVersion: 1, ideas: { [DOC_A]: [{ id: "gf1", personDocId: DOC_A, type: "idea", status: "idea", title: "茶礼", createdAt: 1, updatedAt: 1 }] } },
        "occasions.json": {
            schemaVersion: 1,
            occasions: [{ id: "oc1", title: "茶叙", type: "meeting", date: "2026-11-01", attendees: [{ personDocId: DOC_A, name: "张三" }], createdAt: 1, updatedAt: 1 }],
        },
        "person-anniversaries.json": {
            schemaVersion: 1,
            anniversaries: { [DOC_A]: [{ id: "an1", personDocId: DOC_A, title: "相识周年", category: "acquaintance", date: "2020-11-01", isLunar: false, createdAt: 1, updatedAt: 1 }] },
        },
        "person-promises.json": {
            schemaVersion: 1,
            promises: { [DOC_A]: [{ id: "pr1", personDocId: DOC_A, direction: "mine", title: "寄书", promisedOn: "2026-11-01", status: "open", createdAt: 1, updatedAt: 1 }] },
        },
        "person-kinship.json": {
            schemaVersion: 1,
            kinships: { [DOC_A]: [{ id: "kn1", personDocId: DOC_A, role: "spouse", name: "李四", createdAt: 1 }] },
        },
        "person-projects.json": {
            schemaVersion: 1,
            projects: { [DOC_A]: [{ id: "pj1", personDocId: DOC_A, title: "联合方案", status: "active", createdAt: 1, updatedAt: 1 }] },
        },
        "person-itineraries.json": {
            schemaVersion: 1,
            itineraries: { [DOC_A]: [{ id: "it1", personDocId: DOC_A, title: "上海拜访", targetDate: "2026-12-10", checklists: [], status: "planned", createdAt: 1, updatedAt: 1 }] },
        },
        "person-scratchpads.json": {
            schemaVersion: 1,
            notes: { [DOC_A]: [{ id: "sc1", personDocId: DOC_A, content: "task-list-template / risk-assessment-2025 / sk-live1234567890 / apiKey: 用户数据", pinned: false, color: "default", createdAt: 1, updatedAt: 1 }] },
        },
        "person-social-preferences.json": {
            schemaVersion: 1,
            preferences: { [DOC_A]: [{ id: "sp1", personDocId: DOC_A, category: "dietary", content: "不吃香菜", isTaboo: true, createdAt: 1, updatedAt: 1 }] },
        },
        "person-lifecycle-stage.json": {
            schemaVersion: 1,
            records: { [DOC_A]: { personDocId: DOC_A, currentStage: "trust", history: [], updatedAt: 1 } },
        },
        "person-origins.json": {
            schemaVersion: 1,
            origins: { [DOC_A]: { personDocId: DOC_A, metAt: "2020 深圳峰会" } },
        },
        "relation-edge-meta.json": {
            schemaVersion: 1,
            edges: {
                [`${DOC_A}~${DOC_B}`]: {
                    sourceDocId: DOC_A,
                    targetDocId: DOC_B,
                    type: "friend",
                    closeness: "close",
                    note: "一起做尽调",
                    updatedAt: 1,
                },
            },
        },
        "managed-section-hashes.json": {
            schemaVersion: 1,
            hashes: { [`${DOC_A}::custom-lvct-profile`]: "a".repeat(64) },
        },
    });

    const srcAdapter = createContactsVaultAdapter(sourcePlugin as any);
    const fullSnapshot = await srcAdapter.exportSnapshot();
    const modules = fullSnapshot.modules as Record<string, unknown>;
    for (const desc of VAULT_MODULES) {
        assert.ok(desc.key in modules, `快照必须包含 26 模块中的 ${desc.key}`);
    }
    assert.equal(srcAdapter.countRecords(fullSnapshot), 26);
    assert.equal(countSnapshotRecords(fullSnapshot), 26);
    const fullSnapshotJson = JSON.stringify(fullSnapshot);
    assert.ok(fullSnapshotJson.includes("task-list-template"), "普通文本 task-list-template 必须原样进入快照");
    assert.ok(fullSnapshotJson.includes("risk-assessment-2025"), "普通文本 risk-assessment-2025 必须原样进入快照");
    assert.ok(fullSnapshotJson.includes("sk-live1234567890"), "用户文本中的 sk- 字样不得被脱敏");
    assert.ok(!fullSnapshotJson.includes("[REDACTED_SECRET]"), "快照不得出现有损脱敏占位");

    // 4. previewDiff 分组对比
    const diff = computeSnapshotDiffPreview(emptySnap, fullSnapshot);
    assert.equal(diff.currentCount, 0);
    assert.equal(diff.incomingCount, 26);
    assert.equal(diff.modules.length, 26);
    assert.ok(diff.summary.includes("当前 0 条 / 快照 26 条"));
    assert.ok(diff.summary.includes("联系人扩展"));
    assert.ok(diff.summary.includes("互动记录"));
    assert.ok(diff.summary.includes("关系网"));
    assert.ok(diff.summary.includes("跟进提醒"));
    assert.ok(diff.summary.includes("组织/事件"));

    const adapterDiff = await emptyAdapter.previewDiff(fullSnapshot);
    assert.equal(adapterDiff.currentCount, 0);
    assert.equal(adapterDiff.incomingCount, 26);

    // 5. importMerge 保留本地新增、安全合并与 onMerged 刷新
    let mergedNotified = 0;
    const targetPlugin = createMemoryPlugin({
        "interaction-events.json": {
            schemaVersion: 1,
            events: [{ id: "ev-local", personDocId: DOC_B, occurredAt: 1761985000000, localDate: "2026-11-02", source: "manual", type: "call", note: "本地新增通话" }],
            tombstones: [],
        },
    });
    const targetAdapter = createContactsVaultAdapter(targetPlugin as any, {
        onMerged: () => { mergedNotified += 1; },
    });

    // 提供隔离内核响应，供 org/roster/doc 存在校验通过
    Reflect.set(globalThis, "__lvctWave1Kernel", async (route: string) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        return { code: 0, msg: "", data: null };
    });

    // 验证 normalizeVaultSnapshotToBundleText 产生有效包
    assert.ok(normalizeVaultSnapshotToBundleText(fullSnapshot).includes("lvct-migration-bundle"));
    const mergedOk = await targetAdapter.importMerge({
        modules: {
            interactions: (fullSnapshot.modules as Record<string, unknown>).interactions,
            cadences: (fullSnapshot.modules as Record<string, unknown>).cadences,
            topics: (fullSnapshot.modules as Record<string, unknown>).topics,
            giftIdeas: (fullSnapshot.modules as Record<string, unknown>).giftIdeas,
            anniversaries: (fullSnapshot.modules as Record<string, unknown>).anniversaries,
            promises: (fullSnapshot.modules as Record<string, unknown>).promises,
            kinships: (fullSnapshot.modules as Record<string, unknown>).kinships,
            projects: (fullSnapshot.modules as Record<string, unknown>).projects,
            itineraries: (fullSnapshot.modules as Record<string, unknown>).itineraries,
            scratchpads: (fullSnapshot.modules as Record<string, unknown>).scratchpads,
            socialPreferences: (fullSnapshot.modules as Record<string, unknown>).socialPreferences,
            lifecycleStage: (fullSnapshot.modules as Record<string, unknown>).lifecycleStage,
            personOrigins: (fullSnapshot.modules as Record<string, unknown>).personOrigins,
            relationEdgeMeta: (fullSnapshot.modules as Record<string, unknown>).relationEdgeMeta,
            sectionHashes: (fullSnapshot.modules as Record<string, unknown>).sectionHashes,
        },
    });
    assert.equal(mergedOk, true);
    assert.equal(mergedNotified, 1);

    const mergedInteractions = targetPlugin.store.get("interaction-events.json") as InteractionStore;
    assert.equal(mergedInteractions.events.length, 2);
    assert.ok(mergedInteractions.events.some((e) => e.id === "ev-local"));
    assert.ok(mergedInteractions.events.some((e) => e.id === "ev1"));
    const mergedScratchpads = JSON.stringify(targetPlugin.store.get("person-scratchpads.json") ?? {});
    assert.ok(mergedScratchpads.includes("task-list-template"), "合并恢复后 task-list-template 必须原样保留");
    assert.ok(mergedScratchpads.includes("risk-assessment-2025"), "合并恢复后 risk-assessment-2025 必须原样保留");
    assert.ok(mergedScratchpads.includes("sk-live1234567890"), "合并恢复后 sk- 用户文本必须原样保留");
    assert.ok(!mergedScratchpads.includes("[REDACTED_SECRET]"));
    const mergedRelationMeta = targetPlugin.store.get("relation-edge-meta.json") as { edges: Record<string, unknown> };
    assert.ok(mergedRelationMeta.edges[`${DOC_A}~${DOC_B}`], "合并恢复必须带入关系边补充信息");
    const mergedSectionHashes = targetPlugin.store.get("managed-section-hashes.json") as { hashes: Record<string, string> };
    assert.equal(mergedSectionHashes.hashes[`${DOC_A}::custom-lvct-profile`], "a".repeat(64));

    // 6. 注册与注销契约
    const disposeReg = lvSnapshotVault.register(srcAdapter);
    assert.ok(lvSnapshotVault.getAdapters().some((a: any) => a.pluginId === "siyuan-contacts"));
    disposeReg();
    assert.equal(lvSnapshotVault.getAdapters().some((a: any) => a.pluginId === "siyuan-contacts"), false);

    const indexSrc = readFileSync(path.join(ROOT, "src", "index.ts"), "utf8");
    assert.match(indexSrc, /registerContactsSnapshotVault/);
    assert.match(indexSrc, /scheduleContactsAutoBackup\(60000\)/);
    assert.match(indexSrc, /lvSnapshotVault\.unregister\("siyuan-contacts"\)/);
});

test("任务一(2)：#### 🐴 小驴记录 与 ## 往来记录 反向解析、多格式兼容与边界空文档", () => {
    // 1. 边界空文档 & 无相关标题文档
    assert.deepEqual(parseInteractionsFromDocMarkdown(DOC_A, ""), []);
    assert.deepEqual(parseInteractionsFromDocMarkdown(DOC_A, "# 张三\n\n- 只是一些普通笔记\n"), []);

    // 2. 多格式兼容：#### 🐴 小驴记录 + ### 小驴记录 + ## 往来记录（含超级块与块引）
    const mixedMd = [
        "# 张三",
        "",
        "#### 🐴 小驴记录",
        "",
        "- 2026-10-20 14:30 🤝 与 (( 20261101120000-abcdef1 '张三' )) 见面：聊新年度战略",
        "  补充细节：约定下周发方案",
        "- 2026/10/22 📞 电话：核对合同金额 [🔗 原文](siyuan://blocks/20261022090000-blk0001)",
        "",
        "##### 2026-10-25",
        "- 19:00 🍽️ 聚餐：深圳湾晚餐",
        "",
        "### 小驴记录",
        "- 2026年10月26日 💬 消息：确认收到资料",
        "",
        "{{{row",
        "## 往来记录",
        "",
        "- 2026-10-28 ✉️ 邮件：发送报价单",
        "- 2026-10-29 📝 互动（源自笔记 [《周会纪要》](siyuan://blocks/20261029100000-blk0002)）：同步进展",
        "}}}",
        '{: custom-lvct-interactions="1"}',
    ].join("\n");

    const parsed = parseInteractionsFromDocMarkdown(DOC_A, mixedMd, "张三");
    assert.equal(parsed.length, 6);

    assert.equal(parsed[0].localDate, "2026-10-20");
    assert.equal(parsed[0].type, "meeting");
    assert.equal(parsed[0].source, "diary");
    assert.match(parsed[0].note ?? "", /聊新年度战略/);
    assert.match(parsed[0].note ?? "", /约定下周发方案/);

    assert.equal(parsed[1].localDate, "2026-10-22");
    assert.equal(parsed[1].type, "call");
    assert.equal(parsed[1].linkedBlockId, "20261022090000-blk0001");
    assert.equal(parsed[1].externalRef, "block:20261022090000-blk0001");

    assert.equal(parsed[2].localDate, "2026-10-25");
    assert.equal(parsed[2].type, "meal");
    assert.equal(parsed[2].summary, "深圳湾晚餐");

    assert.equal(parsed[3].localDate, "2026-10-26");
    assert.equal(parsed[3].type, "message");
    assert.equal(parsed[3].summary, "确认收到资料");

    assert.equal(parsed[4].localDate, "2026-10-28");
    assert.equal(parsed[4].type, "email");
    assert.equal(parsed[4].source, "manual");

    assert.equal(parsed[5].localDate, "2026-10-29");
    assert.equal(parsed[5].linkedBlockId, "20261029100000-blk0002");

    // 3. 幂等去重：已有手工事件和已有 block 引用不得重复，且只增不删
    const currentStore: InteractionStore = {
        schemaVersion: 1,
        events: [
            {
                id: "manual-existing-1",
                personDocId: DOC_A,
                occurredAt: 1761638400000,
                localDate: "2026-10-28",
                source: "manual",
                type: "email",
                note: "发送报价单",
            },
            {
                id: "manual-keep-unrelated",
                personDocId: DOC_B,
                occurredAt: 1761724800000,
                localDate: "2026-10-29",
                source: "manual",
                type: "call",
                note: "不要被删除的记录",
            },
        ],
        tombstones: [],
    };
    const plan = planInteractionDocRebuild(currentStore, parsed);
    assert.equal(plan.candidatesTotal, 6);
    assert.equal(plan.skippedDuplicateCount, 1);
    assert.equal(plan.willRestore.length, 5);

    const afterStore: InteractionStore = {
        schemaVersion: 1,
        events: [...currentStore.events, ...plan.eventsToAppend],
        tombstones: currentStore.tombstones,
    };
    const planSecond = planInteractionDocRebuild(afterStore, parsed);
    assert.equal(planSecond.willRestore.length, 0);
    assert.equal(planSecond.skippedDuplicateCount, 6);
});

test("任务一(2) 服务集成：只读扫描联系人文档并幂等补回，100% 零篡改原文档 Markdown", async () => {
    invalidateRoster();
    const calledRoutes: string[] = [];
    Reflect.set(globalThis, "__lvctWave1Kernel", async (route: string, body: Record<string, unknown>) => {
        calledRoutes.push(route);
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: [
                            {
                                id: "row-a",
                                cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: DOC_A, content: "张三" } } }],
                            },
                        ],
                    },
                },
            };
        }
        if (route === "/api/export/exportMdContent") {
            assert.equal(body.id, DOC_A);
            return {
                code: 0,
                msg: "",
                data: {
                    hPath: "/人脉/张三",
                    content: "# 张三\n\n#### 🐴 小驴记录\n- 2026-11-10 🤝 见面：老友叙旧\n",
                },
            };
        }
        if (route === "/api/query/sql" || route === "/api/sqlite/flushTransaction") {
            return { code: 0, msg: "", data: [] };
        }
        throw new Error(`禁止在只读文档重建中调用写接口: ${route}`);
    });

    const plugin = createMemoryPlugin({
        "interaction-events.json": emptyStore(),
    });

    const preview = await previewRebuildInteractionsFromDocs(plugin as any, testSettings);
    assert.equal(preview.scannedDocsCount, 1);
    assert.equal(preview.restoreCount, 1);
    assert.equal(preview.items[0].summary, "老友叙旧");

    const exec1 = await executeRebuildInteractionsFromDocs(plugin as any, testSettings, preview.scannedCandidates);
    assert.equal(exec1.restoredCount, 1);

    // 二次重跑严格幂等 = 0 新增
    const exec2 = await executeRebuildInteractionsFromDocs(plugin as any, testSettings);
    assert.equal(exec2.restoredCount, 0);
    assert.equal(exec2.skippedDuplicateCount, 1);

    // 确认全程未调用任何文档写接口
    for (const r of calledRoutes) {
        assert.ok(!r.includes("/api/block/") && !r.includes("/api/attr/") && !r.includes("createDoc"), `不得写入思源文档: ${r}`);
    }
});

test("任务二：移动端 2×2 四高频快捷卡结构、44px 触控底线与 0 :has( CSS 守卫", () => {
    const dash = readFileSync(path.join(ROOT, "src", "components", "dashboard", "DashboardView.svelte"), "utf8");
    assert.match(dash, /lvct-dash__mobile-quick-grid/);
    assert.match(dash, /dashQuickCardRecord/);
    assert.match(dash, /dashQuickCardReach/);
    assert.match(dash, /dashQuickCardPreMeeting/);
    assert.match(dash, /dashQuickCardSearch/);
    assert.match(dash, /MobileQuickRecordModal/);
    assert.match(dash, /MobileGlobalSearchModal/);

    const wb = readFileSync(path.join(ROOT, "src", "components", "Workbench.svelte"), "utf8");
    assert.match(wb, /lvct-workbench__nav/);

    const compiledCss = sass.compile(path.join(ROOT, "src", "index.scss"), { style: "compressed" }).css;
    assert.equal((compiledCss.match(/:has\(/g) ?? []).length, 0);
    assert.equal((compiledCss.match(/(?:^|[,}\s]):root\b/g) ?? []).length, 0);
    assert.match(compiledCss, /\.lvct-dash__mobile-quick-grid/);
    assert.match(compiledCss, /repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    assert.match(compiledCss, /min-height:\s*54px/);
});

test("任务三：AI 隐私统一闸门、去向标签与弹窗焦点陷阱/IME 守卫", async () => {
    const mem = new Map<string, string>();
    const storage = {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => { mem.set(k, v); },
    };

    // 1. resolveLvAiDestinationLabel 对内置端点返回「思源内置 AI」
    const dest = describeContactsAiDestination("/api/ai/chat");
    assert.equal(dest.kind, "siyuan");
    assert.equal(dest.label, "思源内置 AI");

    // 2. 开启 aiSiyuanOnly 后，硬拦截外部通道，放行思源内置 AI
    setLvEcosystemToggles({ aiSiyuanOnly: true }, storage);
    assert.throws(
        () => assertLvAiChannelAllowed({ source: "siyuan-contacts", channel: "user_custom", endpoint: "https://api.example.com/v1/chat", storage }),
        (err: unknown) => err instanceof LvAiPolicyBlockedError && err.code === "ai_siyuan_only",
    );
    const allowed = assertLvAiChannelAllowed({ source: "siyuan-contacts", channel: "siyuan", endpoint: "/api/ai/chat", storage });
    assert.equal(allowed.kind, "siyuan");
    assert.equal(allowed.pluginId, "siyuan-contacts");

    // 3. aiChat 接入闸门且若全局 localStorage 开启 aiSiyuanOnly 仍放行合法思源内置端点
    Reflect.set(globalThis, "__lvctWave1Kernel", async (route: string) => {
        if (route === "/api/ai/chat") return { code: 0, msg: "", data: '{"people":[]}' };
        return { code: 0, msg: "", data: null };
    });
    const prevLs = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
        getItem: (k: string) => (k === LV_ECOSYSTEM_TOGGLES_KEY ? JSON.stringify({ aiSiyuanOnly: true }) : null),
        setItem: () => {},
    };
    try {
        const preflight = buildAiPreflight("p1", DOC_A, "测试正文");
        const reply = await aiChat(preflight, true);
        assert.equal(reply, '{"people":[]}');
        assert.equal(resolveLvAiDestinationLabel({ channel: "siyuan", endpoint: preflight.endpoint }).label, "思源内置 AI");
    } finally {
        (globalThis as any).localStorage = prevLs;
    }

    // 4. 焦点陷阱 & IME 守卫源码契约检查
    const lvctDialogSrc = readFileSync(path.join(ROOT, "src", "components", "LvctDialog.svelte"), "utf8");
    assert.match(lvctDialogSrc, /function handleKeydown\(event: KeyboardEvent\) \{\s*\/\/[^\n]*\n\s*if \(event\.isComposing \|\| event\.keyCode === 229\) return;/);
    assert.match(lvctDialogSrc, /\.b3-menu, #commonMenu, \.protyle-hint/);

    const dialogTsSrc = readFileSync(path.join(ROOT, "src", "libs", "dialog.ts"), "utf8");
    assert.match(dialogTsSrc, /createFocusTrap/);
    assert.match(dialogTsSrc, /isComposing \|\| kb\.keyCode === 229/);

    const closeGuardSrc = readFileSync(path.join(ROOT, "src", "components", "close-guard.ts"), "utf8");
    assert.match(closeGuardSrc, /if \(event\.isComposing \|\| event\.keyCode === 229\) return;/);

    const readmeSrc = readFileSync(path.join(ROOT, "README.md"), "utf8");
    assert.match(readmeSrc, /\/data\/storage\/petal\/xiaolv-suite\/vault\/devices\//);
    assert.match(readmeSrc, /仅允许思源本体 AI/);
});
