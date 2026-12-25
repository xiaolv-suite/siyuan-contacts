/**
 * topic#182 Wave C 线 C1 回归：
 * - 数据健康与维护中心：26 项存储全覆盖 + relation-edge-meta.json 严格校验 + 26→5 模块兼容；
 * - SettingsView 三卡结构、历史升级折叠、提醒纪念日暂缓恢复接口与旧功能保留；
 * - vCard 往返补全（ORG 部门 / NOTE / 支持属性 / 批量导出 enrich / 导入扩展属性与失败隔离）；
 * - SQL 批合并器列裁剪、LRU 缓存与单条收紧超时；interaction-doc-rebuild 不吞 SQL 错误；
 * - MCP 无头传输层可注入 HTTP + Token，默认思源 SDK 行为不变。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export function fetchPost(route,body,callback,_headers,failure){Promise.resolve().then(()=>globalThis.__lvctC1Request(route,body)).then(callback,failure);}\n"
                    + "export function fetchSyncPost(route,body){return Promise.resolve().then(()=>globalThis.__lvctC1Request(route,body));}\n"
                    + "export function getFrontend(){return 'desktop';}\n"
                    + "export class Plugin {}\n",
                ),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            if (specifier.endsWith(".ts")) return nextResolve(specifier, context);
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
            const svelte = new URL(specifier, context.parentURL);
            if (svelte.pathname.endsWith(".svelte")) return { shortCircuit: true, url: svelte.href };
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".svelte")) {
            return { shortCircuit: true, format: "module", source: "export default null;" };
        }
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
test.after(() => {
    hooks.deregister();
    delete (globalThis as any).__lvctC1Request;
});

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

type KernelHandler = (route: string, body: Record<string, any>) => Promise<unknown>;
function installKernel(handler: KernelHandler): void {
    (globalThis as any).__lvctC1Request = async (route: string, body: Record<string, any>) => ({
        code: 0,
        msg: "",
        data: await handler(route, body),
    });
}
function installEnvelopeKernel(handler: KernelHandler): void {
    (globalThis as any).__lvctC1Request = handler;
}

const { FIELD_SPECS } = await import("../src/domain/fields.ts");
const { MIGRATION_COVERAGE } = await import("../src/domain/migration-bundle-meta.ts");
const {
    HEALTH_AUDIT_STORAGE_MODULES,
    auditWorkspaceDataReport,
} = await import("../src/services/health-audit.ts");
const { parseVcf, serializeVcf, buildVCardContactFromSummary } = await import("../src/domain/vcard.ts");
const { createHttpKernelTransport, setKernelTransport, kernelPost } = await import("../src/api/client.ts");
const { configureVcardKernel } = await import("../scripts/e2e/ui/vcard-regression.js");
const { buildVcfImportPlan, importVcfContacts } = await import("../src/services/vcard.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");
const { previewRebuildInteractionsFromDocs } = await import("../src/services/interaction-doc-rebuild.ts");

const settings = {
    schemaVersion: 1,
    notebookName: "虚构人脉",
    notebookId: "20261004000000-book001",
    hostDocId: "20261004000000-host001",
    avId: "20261004000000-av00001",
    dbBlockId: "20261004000000-table01",
    initializedAt: "2026-10-04T00:00:00Z",
    fieldMap: Object.fromEntries(FIELD_SPECS.map((field) => [field.key, field.key])),
} as any;

const columns = FIELD_SPECS.map((field) => ({ id: field.key, name: field.nameZh, type: field.type }));

test("C1 体检：覆盖全部 26 项迁移存储，relation-edge-meta.json 损坏不伪装为空", async () => {
    const includedFiles = MIGRATION_COVERAGE.filter((item) => item.status === "included").map((item) => item.key);
    assert.equal(includedFiles.length, 26);
    assert.equal(HEALTH_AUDIT_STORAGE_MODULES.length, 26);
    assert.ok(HEALTH_AUDIT_STORAGE_MODULES.includes("relationEdgeMeta"));
    assert.ok(HEALTH_AUDIT_STORAGE_MODULES.includes("sectionHashes"));
    assert.deepEqual(
        [...HEALTH_AUDIT_STORAGE_MODULES],
        MIGRATION_COVERAGE.filter((item) => item.status === "included").map((item) => item.module),
    );

    const files = new Map<string, unknown>([
        ["person-topics.json", { schemaVersion: 1, topics: { "20260101000000-aaaaaaa": [{ id: "topic-1", text: "聊项目", createdAt: 1 }] } }],
        ["relation-edge-meta.json", "{broken"],
    ]);
    const reads: string[] = [];
    const plugin = {
        loadData: async (key: string) => {
            reads.push(key);
            return files.has(key) ? structuredClone(files.get(key)) : "";
        },
        saveData: async () => {
            throw new Error("只读体检不允许写入");
        },
    };
    installKernel(async (route) => {
        if (route === "/api/av/renderAttributeView") {
            return { view: { columns, rows: [] } };
        }
        if (route === "/api/query/sql") return [];
        return null;
    });
    const report = await auditWorkspaceDataReport(plugin as any, settings, { timeoutMs: 1000 });
    assert.equal(report.storageChecks.length, 26);
    for (const file of includedFiles) assert.ok(reads.includes(file), `未读取存储 ${file}`);
    const topics = report.storageChecks.find((item) => item.key === "topics")!;
    assert.equal(topics.state, "success");
    assert.equal(topics.count, 1);
    const relationMeta = report.storageChecks.find((item) => item.key === "relationEdgeMeta")!;
    assert.equal(relationMeta.state, "failed");
    assert.equal(relationMeta.readStatus, "bad_json");
    assert.equal(relationMeta.message?.includes("relation-edge-meta"), false, "用户可见错误不应暴露内部文件名");
    assert.deepEqual(report.systemChecks.map((item) => item.key), ["anchors", "fields", "city", "organizationProjections", "managedSections"]);
    assert.equal(report.writes, 0);
});

test("C1 SettingsView：数据维护中心三卡、历史升级折叠、旧功能保留与纪念日暂缓接口", () => {
    const settingsSrc = read("src/components/SettingsView.svelte");
    assert.match(settingsSrc, /data-testid="data-health-card"/);
    assert.match(settingsSrc, /data-testid="data-backup-card"/);
    assert.match(settingsSrc, /data-testid="data-cleanup-card"/);
    assert.match(settingsSrc, /wc1_healthCardTitle/);
    assert.match(settingsSrc, /wc1_backupCardTitle/);
    assert.match(settingsSrc, /wc1_cleanupCardTitle/);
    assert.match(settingsSrc, /data-testid="history-upgrade-tools"/);
    assert.match(settingsSrc, /data-testid="one-doc-migration-panel"[\s\S]*?历史升级工具|history-upgrade-tools[\s\S]*?one-doc-migration-panel/);
    assert.match(settingsSrc, /auditCoverage\.storageChecks/);
    assert.match(settingsSrc, /auditCoverage\.systemChecks/);
    assert.match(settingsSrc, /data-testid="data-cleanup-tidy"/);
    assert.match(settingsSrc, /data-testid="data-cleanup-duplicates"/);
    assert.match(settingsSrc, /data-testid="data-cleanup-trash"/);
    assert.match(settingsSrc, /isUnorganizedPerson/);
    assert.match(settingsSrc, /findDuplicatePairs/);
    assert.match(settingsSrc, /data-testid="data-trash-section"/);
    // B2 预留接口：可查看并恢复独立纪念日提醒暂缓
    assert.match(settingsSrc, /loadAllReminderDismissals/);
    assert.match(settingsSrc, /resumeAnniversaryReminder/);
    assert.match(settingsSrc, /entry\.anniversaryId/);
    assert.match(settingsSrc, /wc1_anniversaryReminder/);
    // 旧功能与既有断言保留
    assert.match(settingsSrc, /import ReviewReportDialog from "\.\/dashboard\/ReviewReportDialog\.svelte"/);
    assert.match(settingsSrc, /运行资料体检/);
    assert.match(settingsSrc, /data-testid="managed-section-review-panel"/);
    assert.match(settingsSrc, /data-testid="managed-section-review-feedback"/);
    assert.match(settingsSrc, /保留我的原文为基线/);
    assert.match(settingsSrc, /采用最新模板/);
    assert.match(settingsSrc, /明确勾选「移动到已删除人脉」才会移动/);
    assert.match(settingsSrc, /restored\.pathWarnings\?\.length/);
    assert.match(settingsSrc, /bundleResult\.missingAssets/);
    assert.match(settingsSrc, /缺失资源文件/);
    assert.match(settingsSrc, /26 个扩展数据模块/);
    assert.match(settingsSrc, /wc1_exportSemantics/);
    // 三卡容器计数
    assert.equal((settingsSrc.match(/data-testid="data-(?:health|backup|cleanup)-card"/g) ?? []).length, 3);
});

test("C1 i18n 与源守卫：wc1_* 仅追加且 zh/en parity，vCard/重建关键接线存在", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json"));
    const en = JSON.parse(read("public/i18n/en.json"));
    const zhKeys = Object.keys(zh);
    const enKeys = Object.keys(en);
    assert.equal(zhKeys.length, enKeys.length);
    for (const key of zhKeys) assert.ok(key in en, `en 缺少 ${key}`);
    const wc1 = zhKeys.filter((key) => key.startsWith("wc1_"));
    assert.equal(wc1.length, 33);
    for (const key of wc1) assert.ok(!/[\u4e00-\u9fff]/.test(en[key]), `en.${key} 不应含中文`);

    const healthSrc = read("src/services/health-audit.ts");
    assert.match(healthSrc, /export const HEALTH_AUDIT_STORAGE_MODULES/);
    assert.match(healthSrc, /storageChecks/);
    assert.match(healthSrc, /systemChecks/);
    assert.match(healthSrc, /previewOrganizationProjections/);
    assert.match(healthSrc, /listPendingManagedSections/);
    assert.match(healthSrc, /scanCityRepairCandidates/);

    const vcardService = read("src/services/vcard.ts");
    assert.match(vcardService, /enrichContactProfiles\(exportPeople\)/);
    assert.match(vcardService, /custom-lvct-channels/);
    assert.match(vcardService, /LOCATIONS_ATTR\]/);
    assert.match(vcardService, /LIGHTWEIGHT_ORGS_ATTR/);
    assert.match(vcardService, /单项扩展写入失败都不把已成功建档/);

    const rebuild = read("src/services/interaction-doc-rebuild.ts");
    assert.match(rebuild, /读取思源日记中的互动记录失败/);
    assert.doesNotMatch(rebuild, /\} catch \{\s*return \[\];\s*\}/);
});

test("C1 vCard 往返：部门/备注/微信号/支持属性不误报，摘要导出补齐组织与部门", () => {
    const contact = {
        name: "赵六",
        phone: "13900000002",
        email: "zhaoliu@example.test",
        website: "https://example.test",
        wechat: "zhaoliu_vip",
        org: "示例公司",
        department: "研发部",
        title: "技术总监",
        city: "深圳",
        note: "第一行备注\n第二行备注",
        birthday: "1990-05-20",
        isLunar: false,
        tags: ["客户"],
    };
    const text = serializeVcf([contact]);
    assert.match(text, /ORG:示例公司;研发部/);
    assert.match(text, /TITLE:技术总监/);
    assert.match(text, /X-WECHAT:zhaoliu_vip/);
    assert.match(text, /NOTE:第一行备注\\n第二行备注/);
    assert.match(text, /ADR;TYPE=HOME:;;;;深圳;;/);
    const [parsed] = parseVcf(text);
    assert.equal(parsed.org, "示例公司");
    assert.equal(parsed.department, "研发部");
    assert.equal(parsed.title, "技术总监");
    assert.equal(parsed.note, "第一行备注\n第二行备注");
    assert.equal(parsed.wechat, "zhaoliu_vip");
    assert.equal(parsed.unsupportedProperties, undefined);

    const summary = {
        docId: "20261004000000-person1",
        itemId: "row-1",
        name: "林知夏",
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds: [],
        profile: {
            readAt: 1,
            affiliations: {
                state: "known",
                value: {
                    work: [{ orgName: "青禾科技", department: "产品部", title: "产品总监", status: "active" }],
                },
            },
        },
    } as any;
    const exported = buildVCardContactFromSummary(summary);
    assert.equal(exported.org, "青禾科技");
    assert.equal(exported.department, "产品部");
    assert.equal(exported.title, "产品总监");
    const vcf = exportSinglePersonVcfForTest(summary);
    assert.match(vcf, /ORG:青禾科技;产品部/);
    assert.match(vcf, /TITLE:产品总监/);
});

function exportSinglePersonVcfForTest(person: any): string {
    return serializeVcf([buildVCardContactFromSummary(person)]);
}

test("C1 vCard 导入：多渠道/地区/轻量单位写 attrs，扩展写失败不把整人标 unknown", async () => {
    const kernel = { handler: async (_route: string, _body: Record<string, unknown>): Promise<unknown> => undefined };
    const state = configureVcardKernel(kernel, settings);
    const attrsById = new Map<string, Record<string, string>>();
    let failAttrs = false;
    const baseHandler = kernel.handler;
    kernel.handler = async (route: string, body: Record<string, any>) => {
        if (route === "/api/attr/setBlockAttrs") {
            if (failAttrs) throw new Error("attr write failed");
            attrsById.set(body.id, { ...(attrsById.get(body.id) ?? {}), ...(body.attrs ?? {}) });
            return null;
        }
        return baseHandler(route, body);
    };
    installKernel((route, body) => kernel.handler(route, body));

    const card = [
        "BEGIN:VCARD",
        "VERSION:3.0",
        "FN:扩展导入样例",
        "TEL;TYPE=CELL:13800000001",
        "TEL;TYPE=WORK:010-88888888",
        "EMAIL:first@example.test",
        "EMAIL:second@example.test",
        "URL:https://one.example.test",
        "X-WECHAT:sample_wx",
        "ORG:示例公司;研发部",
        "TITLE:工程师",
        "ADR;TYPE=HOME:;;南山区科技园;深圳市;;518000;中国",
        "END:VCARD",
    ].join("\r\n");
    const [plan] = await buildVcfImportPlan(settings, card);
    const report = await importVcfContacts(settings, [{ plan, planIndex: 0 }]);
    assert.equal(report.imported, 1);
    assert.equal(report.failed.length + report.unknown.length, 0);
    assert.equal(state.creates.length, 1);
    assert.equal(attrsById.size, 1);
    const attrs = [...attrsById.values()][0];
    assert.ok(attrs["custom-lvct-channels"]);
    const channels = JSON.parse(decodeURIComponent(attrs["custom-lvct-channels"]));
    assert.ok(channels.some((item: any) => item.type === "phone" && item.value === "13800000001"));
    assert.ok(channels.some((item: any) => item.type === "phone" && item.value === "010-88888888"));
    assert.ok(channels.some((item: any) => item.type === "email" && item.value === "first@example.test"));
    assert.ok(channels.some((item: any) => item.type === "wechat" && item.value === "sample_wx"));
    assert.ok(channels.some((item: any) => item.type === "social" && item.value === "https://one.example.test"));
    const locations = decodeURIComponent(attrs["custom-lv-locations"] ?? "");
    assert.ok(locations.includes("深圳"), `地区属性应包含深圳：${locations}`);
    const lightweight = decodeURIComponent(attrs["custom-lvct-lightweight-orgs"] ?? "");
    assert.ok(lightweight.includes("示例公司") && lightweight.includes("研发部") && lightweight.includes("工程师"));

    // 扩展资料写入失败：核心字段已写入，整人仍应为 imported 而不是 unknown
    const kernel2 = { handler: async (_route: string, _body: Record<string, unknown>): Promise<unknown> => undefined };
    configureVcardKernel(kernel2, settings);
    const base2 = kernel2.handler;
    failAttrs = true;
    kernel2.handler = async (route: string, body: Record<string, any>) => {
        if (route === "/api/attr/setBlockAttrs") throw new Error("attr write failed");
        return base2(route, body);
    };
    installKernel((route, body) => kernel2.handler(route, body));
    const card2 = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:扩展失败隔离\r\nTEL:13800000009\r\nX-WECHAT:wx_fail\r\nEND:VCARD\r\n";
    const [plan2] = await buildVcfImportPlan(settings, card2);
    const report2 = await importVcfContacts(settings, [{ plan: plan2, planIndex: 0 }]);
    assert.equal(report2.imported, 1, "扩展写失败不应把已成功写入核心字段的人标成 unknown");
    assert.equal(report2.unknown.length, 0);
    assert.equal(report2.failed.length, 0);
});

test("C1 传输层：HTTP + Token 可注入，默认思源 SDK 实现零行为变化", async () => {
    let captured: { url: string; init: RequestInit } | null = null;
    const transport = createHttpKernelTransport({
        baseUrl: "http://127.0.0.1:6806/",
        token: "test-token",
        fetchImpl: async (url, init) => {
            captured = { url: String(url), init: init ?? {} };
            return new Response(JSON.stringify({ code: 0, msg: "", data: [{ id: "row-1" }] }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        },
    });
    setKernelTransport(transport);
    try {
        const rows = await kernelPost<any[]>("/api/query/sql", { stmt: "SELECT id FROM blocks" });
        assert.deepEqual(rows, [{ id: "row-1" }]);
        assert.equal(captured?.url, "http://127.0.0.1:6806/api/query/sql");
        assert.equal(captured?.init.method, "POST");
        const headers = captured?.init.headers as Record<string, string>;
        assert.equal(headers.Authorization, "Token test-token");
        assert.equal(headers["Content-Type"], "application/json");
        assert.deepEqual(JSON.parse(String(captured?.init.body)), { stmt: "SELECT id FROM blocks" });
    } finally {
        setKernelTransport(null);
    }
    assert.throws(() => createHttpKernelTransport({ baseUrl: "", token: "x" }), /baseUrl/);
    assert.throws(() => createHttpKernelTransport({ baseUrl: "http://127.0.0.1:6806", token: "" }), /Token/);

    // 默认传输仍走思源 SDK fetchPost，且信封解码结果与之前一致
    let defaultRoute = "";
    installEnvelopeKernel(async (route) => {
        defaultRoute = route;
        return { code: 0, msg: "", data: "sdk-ok" };
    });
    assert.equal(await kernelPost<string>("/api/notebook/lsNotebooks"), "sdk-ok");
    assert.equal(defaultRoute, "/api/notebook/lsNotebooks");
});

test("C1 互动重建：日记 SQL 读取失败必须上抛，不得伪装成 0 条记录", async () => {
    invalidateRoster();
    const personDocId = "20261004000000-person1";
    installKernel(async (route, body) => {
        if (route === "/api/av/renderAttributeView") {
            return {
                view: {
                    columns,
                    rows: [{
                        id: "row-1",
                        cells: [{ valueType: "block", value: { type: "block", keyID: "name", block: { id: personDocId, content: "张三" } } }],
                    }],
                },
            };
        }
        if (route === "/api/export/exportMdContent") return { hPath: "/人脉/张三", content: "" };
        if (route === "/api/query/sql") {
            if (body.stmt.includes("custom-lv-module") || body.stmt.includes("custom-lvct-event-id")) {
                throw new Error("SQLITE_BUSY: database is locked");
            }
            return [];
        }
        return null;
    });
    const plugin = {
        loadData: async () => "",
        saveData: async () => {
            throw new Error("只读预览不得写入");
        },
    };
    await assert.rejects(
        previewRebuildInteractionsFromDocs(plugin as any, settings),
        /读取思源日记中的互动记录失败[\s\S]*SQLITE_BUSY/,
    );
});
