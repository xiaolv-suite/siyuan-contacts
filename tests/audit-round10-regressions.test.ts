import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Plugin } from "siyuan";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

let transportHandler: (route: string, body: Record<string, unknown>) => Promise<{ code: number; msg: string; data: unknown }> = async () => ({
    code: 0,
    msg: "",
    data: null,
});

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    `export function fetchPost(route,body,callback,t,failure){globalThis.__lvctR10TestTransport(route,body).then(callback,error=>{if(typeof failure==="function")failure(error);else callback({code:-1,msg:String(error),data:null});});}`
                    + `\nexport function fetchSyncPost(){return {code:0,data:null};}`
                    + `\nexport function getFrontend(){return "desktop";}`
                    + `\nexport class Plugin{constructor(){this.i18n={};this.name="siyuan-contacts";this.eventBus={on(){},off(){}};} addIcons(){} addCommand(){} addTab(){} addTopBar(){return {remove(){}};} async loadData(){return null;} async saveData(){}}`
                    + `\nexport class Dialog{constructor(){this.element={querySelector:()=>null,style:{setProperty(){}}};} destroy(){}}`
                    + `\nexport class Menu{addItem(){} open(){}}`
                    + `\nexport function getActiveEditor(){return null;}`
                    + `\nexport function openTab(){}`
                    + `\nexport function openMobileFileById(){}`,
                ),
            };
        }
        if (specifier.endsWith(".scss") || specifier.endsWith(".css")) {
            return { shortCircuit: true, url: "data:text/javascript,export%20default%20%22%22%3B" };
        }
        if (specifier.endsWith(".svelte")) {
            return { shortCircuit: true, url: "data:text/javascript,export%20default%20class%20MockSvelteComponent%20%7B%7D%3B" };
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

Reflect.set(globalThis, "__lvctR10TestTransport", (route: string, body: Record<string, unknown>) => transportHandler(route, body));
test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__lvctR10TestTransport");
});

const { emptyDraft, validateDraft } = await import("../src/domain/person.ts");
const { buildContactWritePlan } = await import("../src/domain/contact-write.ts");
const { FIELD_SPECS } = await import("../src/domain/fields.ts");
const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
const { adoptDocs } = await import("../src/services/contacts.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");
const { buildDefaultMergePlan } = await import("../src/domain/duplicate-merge.ts");
const { executeContactMerge } = await import("../src/services/duplicate-merge.ts");
const { ORG_MEMBERSHIP_STORAGE_KEY } = await import("../src/data/org-membership.ts");

function makeSettings() {
    const fieldMap: Record<string, string> = {};
    for (const spec of FIELD_SPECS) fieldMap[spec.key] = spec.key;
    return {
        schemaVersion: 1,
        notebookId: "20261127000000-nb00001",
        dbDocId: "20261127000000-db00001",
        dbBlockId: "20261127000000-bk00001",
        avId: "20261127000000-av00001",
        fieldMap: fieldMap as any,
    };
}

function makeMemoryPlugin(store = new Map<string, unknown>()): Plugin & Record<string, any> {
    return {
        i18n: {},
        name: "siyuan-contacts",
        settings: makeSettings(),
        lifecycleToken: { isAlive: () => true },
        async loadData(key: string) {
            return store.has(key) ? structuredClone(store.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            store.set(key, structuredClone(value));
        },
    } as unknown as Plugin & Record<string, any>;
}

test("P0: validateDraft(onlyFields) 与 buildContactWritePlan 支持局部字段校验，savePersonChannels 同步 AV 且不吞错", async () => {
    // 1. 局部字段校验跳过未选字段（如 name / birthday），但保留已选字段校验（如 email）
    assert.deepEqual(validateDraft({ name: "", phone: "13800138000" } as any, ["phone", "wechat"]), []);
    assert.ok(validateDraft({ name: "", email: "not-an-email" } as any, ["email"]).includes("邮箱格式不正确"));
    assert.equal(buildContactWritePlan({ name: "", phone: "13800138000" } as any, "edit", ["phone"]).writes[0].value, "13800138000");

    // 2. savePersonChannels 成功把主电话/微信/邮箱写回 AV，并在 AV 写入失败时明确抛出错误
    const personDocId = "20261127000000-per0001";
    const personItemId = "row-chan-1";
    const cellValues: Record<string, any> = {
        phone: "",
        wechat: "",
        email: "",
    };
    let rejectPhoneWrite = false;
    transportHandler = async (route, body) => {
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            return { code: 0, msg: "", data: { [personDocId]: personItemId } };
        }
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: [
                            {
                                id: personItemId,
                                cells: [
                                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: personDocId, content: "测试联系人" } } },
                                    { valueType: "phone", value: { keyID: "phone", type: "phone", phone: { content: cellValues.phone } } },
                                    { valueType: "text", value: { keyID: "wechat", type: "text", text: { content: cellValues.wechat } } },
                                    { valueType: "email", value: { keyID: "email", type: "email", email: { content: cellValues.email } } },
                                ],
                            },
                        ],
                    },
                },
            };
        }
        if (route === "/api/av/setAttributeViewBlockAttr") {
            const keyID = String(body.keyID ?? "");
            if (rejectPhoneWrite && keyID === "phone") {
                return { code: -1, msg: "内核拒写电话", data: null };
            }
            const val = body.value as Record<string, any>;
            if (keyID === "phone") cellValues.phone = val?.phone?.content ?? "";
            if (keyID === "wechat") cellValues.wechat = val?.text?.content ?? "";
            if (keyID === "email") cellValues.email = val?.email?.content ?? "";
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/query/sql") {
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: null };
    };

    const plugin = makeMemoryPlugin();
    invalidateRoster();
    await contactFacadeMethods.savePersonChannels.call(plugin, personDocId, [
        { id: "c1", type: "phone", label: "手机", value: "13800138000", isPrimary: true, createdAt: 1 },
        { id: "c2", type: "wechat", label: "微信", value: "wx_alice", isPrimary: true, createdAt: 2 },
        { id: "c3", type: "email", label: "邮箱", value: "alice@example.com", isPrimary: true, createdAt: 3 },
    ]);
    assert.equal(cellValues.phone, "13800138000");
    assert.equal(cellValues.wechat, "wx_alice");
    assert.equal(cellValues.email, "alice@example.com");

    rejectPhoneWrite = true;
    await assert.rejects(
        () => contactFacadeMethods.savePersonChannels.call(plugin, personDocId, [
            { id: "c1", type: "phone", label: "手机", value: "13900139000", isPrimary: true, createdAt: 1 },
        ]),
        /同步回写主联系方式到总表失败/,
    );
});

test("P1: adoptDocs 检查 batchUpdateContacts 的 complete 状态，未完成时明确上抛", async () => {
    const docId = "20261127000000-adp0001";
    const itemId = "row-adp-1";
    let bound = false;
    transportHandler = async (route, body) => {
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            return { code: 0, msg: "", data: bound ? { [docId]: itemId } : {} };
        }
        if (route === "/api/av/addAttributeViewBlocks") {
            bound = true;
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: [
                            { id: itemId, cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: docId, content: "收编甲" } } }] },
                        ],
                    },
                },
            };
        }
        if (route === "/api/av/setAttributeViewBlockAttr" && body.keyID === "group") {
            return { code: -1, msg: "分组写入被拒绝", data: null };
        }
        return { code: 0, msg: "", data: null };
    };
    invalidateRoster();
    await assert.rejects(
        () => adoptDocs(makeSettings(), [{ docId, name: "收编甲", hpath: "/收编甲" }], { group: "同事" }),
        /写入分组\/标签未完成/,
    );
});

test("P2: executeContactMerge 合并时去重同组织活跃身份并迁移次人物双向 AV 关联", async () => {
    const priDoc = "20261127000000-mrgp001";
    const secDoc = "20261127000000-mrgs002";
    const othDoc = "20261127000000-mrgo003";
    const orgDoc = "20261127000000-mrgorg1";
    const orgDoc2 = "20261127000000-mrgorg2";
    const priItem = "row-mrg-pri";
    const secItem = "row-mrg-sec";
    const othItem = "row-mrg-oth";

    const relatedByItem: Record<string, string[]> = {
        [priItem]: [],
        [secItem]: [othItem],
        [othItem]: [secItem],
    };

    const activeRowIds = new Set([priItem, secItem, othItem]);
    transportHandler = async (route, body) => {
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            return { code: 0, msg: "", data: { [priDoc]: priItem, [secDoc]: secItem, [othDoc]: othItem } };
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            const sources = Array.isArray(body.srcIDs) ? body.srcIDs : [];
            for (const id of sources) activeRowIds.delete(String(id));
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/renderAttributeView") {
            const allRows = [
                {
                    id: priItem,
                    cells: [
                        { valueType: "block", value: { keyID: "name", type: "block", block: { id: priDoc, content: "主甲" } } },
                        { valueType: "relation", value: { keyID: "related", type: "relation", relation: { blockIDs: relatedByItem[priItem] } } },
                    ],
                },
                {
                    id: secItem,
                    cells: [
                        { valueType: "block", value: { keyID: "name", type: "block", block: { id: secDoc, content: "次甲" } } },
                        { valueType: "relation", value: { keyID: "related", type: "relation", relation: { blockIDs: relatedByItem[secItem] } } },
                    ],
                },
                {
                    id: othItem,
                    cells: [
                        { valueType: "block", value: { keyID: "name", type: "block", block: { id: othDoc, content: "关联丙" } } },
                        { valueType: "relation", value: { keyID: "related", type: "relation", relation: { blockIDs: relatedByItem[othItem] } } },
                    ],
                },
            ];
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: allRows.filter((row) => activeRowIds.has(row.id)),
                    },
                },
            };
        }
        if (route === "/api/av/setAttributeViewBlockAttr") {
            const keyID = String(body.keyID ?? "");
            const itemID = String(body.itemID ?? "");
            if (keyID === "related" && itemID) {
                const blockIDs = (body.value as any)?.relation?.blockIDs ?? [];
                relatedByItem[itemID] = [...blockIDs];
                for (const targetId of blockIDs) {
                    if (relatedByItem[targetId] && !relatedByItem[targetId].includes(itemID)) {
                        relatedByItem[targetId].push(itemID);
                    }
                }
            }
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body?.stmt ?? "");
            const rootId = stmt.match(/WHERE id = '(\d{14}-[0-9a-z]{7})' AND type = 'd'/)?.[1];
            if (rootId) return { code: 0, msg: "", data: [{ id: rootId }] };
            const ials = [...stmt.matchAll(/'(\d{14}-[0-9a-z]{7})'/g)].map((m) => m[1]);
            if (stmt.includes("FROM blocks WHERE id IN (")) {
                return { code: 0, msg: "", data: ials.map((id) => ({ id, ial: `{: id="${id}"}`, content: "人物" })) };
            }
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: null };
    };

    const store = new Map<string, unknown>();
    store.set(ORG_MEMBERSHIP_STORAGE_KEY, {
        schemaVersion: 1,
        memberships: [
            { id: "20261127000001-mem0001", orgDocId: orgDoc, personDocId: priDoc, department: "", title: "", joinedOn: "", leftOn: "", status: "active" },
            { id: "20261127000002-mem0002", orgDocId: orgDoc, personDocId: secDoc, department: "", title: "", joinedOn: "", leftOn: "", status: "active" },
            { id: "20261127000003-mem0003", orgDocId: orgDoc2, personDocId: priDoc, department: "市场部", title: "总监", joinedOn: "", leftOn: "", status: "active" },
            { id: "20261127000004-mem0004", orgDocId: orgDoc2, personDocId: secDoc, department: "研发部", title: "顾问", joinedOn: "", leftOn: "", status: "active" },
        ],
    });
    const plugin = makeMemoryPlugin(store);
    const primary = { ...emptyDraft(), docId: priDoc, itemId: priItem, name: "主甲", relatedItemIds: [] };
    const secondary = { ...emptyDraft(), docId: secDoc, itemId: secItem, name: "次甲", relatedItemIds: [othItem] };

    invalidateRoster();
    await executeContactMerge(plugin, makeSettings(), buildDefaultMergePlan(primary, secondary));

    assert.ok(relatedByItem[priItem].includes(othItem), "次人物的 AV 关联必须迁移到主人物");
    const memStore = store.get(ORG_MEMBERSHIP_STORAGE_KEY) as { memberships: Array<{ id: string; orgDocId: string; personDocId: string; status: string }> };
    const priActiveOrg1 = memStore.memberships.filter((m) => m.personDocId === priDoc && m.orgDocId === orgDoc && m.status === "active");
    const priActiveOrg2 = memStore.memberships.filter((m) => m.personDocId === priDoc && m.orgDocId === orgDoc2 && m.status === "active");
    assert.equal(priActiveOrg1.length, 1, "同组织完全相同活跃身份合并后只保留 1 条 active");
    assert.equal(priActiveOrg2.length, 1, "同组织不同职位活跃身份合并后最多保留 1 条 active");
    const migratedDistinct = memStore.memberships.find((m) => m.id === "20261127000004-mem0004");
    assert.equal(migratedDistinct?.status, "former", "不同职位/部门的重复活跃经历转为 former 保留历史");
});

test("R10 UI/安全回归静态门禁：弹窗守卫/快捷键/转义/对比度/AI思考卡/罗盘顶栏元素", () => {
    const qfSrc = readFileSync(path.join(SRC, "components", "people", "QuickFillDialog.svelte"), "utf8");
    assert.ok(qfSrc.includes("${index}:${line}"));
    assert.ok(qfSrc.includes("event.stopImmediatePropagation()"));
    assert.ok(qfSrc.includes("beforeClose={() => checkCloseGuardItem(qfGuardItem)}"));

    const addSrc = readFileSync(path.join(SRC, "components", "people", "AddPersonDialog.svelte"), "utf8");
    assert.ok(addSrc.includes("event.defaultPrevented"));
    assert.ok(addSrc.includes("quickFillOpen"));
    assert.ok(addSrc.includes("ownPanel !== topPanel"));

    const editSrc = readFileSync(path.join(SRC, "components", "people", "PersonEditDialog.svelte"), "utf8");
    assert.ok(editSrc.includes("event.defaultPrevented"));
    assert.ok(editSrc.includes("quickFillOpen"));
    assert.ok(editSrc.includes("ownPanel !== topPanel"));

    const peopleSrc = readFileSync(path.join(SRC, "components", "people", "PeopleView.svelte"), "utf8");
    assert.equal(peopleSrc.includes("handleGlobalSlashKey"), false);
    assert.ok(peopleSrc.includes("const VIRTUAL_ROW_GAP = 12;"));
    assert.ok(peopleSrc.includes("/ (270 + VIRTUAL_ROW_GAP)"));
    assert.ok(peopleSrc.includes("letterFiltered.findIndex"));

    const tidySrc = readFileSync(path.join(SRC, "components", "people", "TidyDrawer.svelte"), "utf8");
    assert.ok(tidySrc.includes("function adoptGroup(item: TidyPlanItem"));
    assert.ok(tidySrc.includes("function toggleTag(item: TidyPlanItem"));

    const dialogSrc = readFileSync(path.join(SRC, "components", "LvctDialog.svelte"), "utf8");
    assert.ok(dialogSrc.includes("hasHigherBlockingOverlay"));
    assert.ok(dialogSrc.includes(".lvct-card-viewer-modal"));

    const qrSrc = readFileSync(path.join(SRC, "components", "people", "QuickRecordComposer.svelte"), "utf8");
    assert.ok(qrSrc.includes("event.isComposing || event.keyCode === 229"));

    const selSrc = readFileSync(path.join(SRC, "components", "capture", "SelectionToInteractionModal.svelte"), "utf8");
    assert.ok(selSrc.includes("e.isComposing || e.keyCode === 229"));

    const confirmSrc = readFileSync(path.join(SRC, "libs", "confirm-dialog.ts"), "utf8");
    assert.ok(confirmSrc.includes("escapeHtml(options.message)"));

    const blocksSrc = readFileSync(path.join(SRC, "api", "blocks.ts"), "utf8");
    assert.ok(blocksSrc.includes("escapeSqlLike"));
    assert.ok(blocksSrc.includes("ESCAPE '\\\\'"));

    const capSrc = readFileSync(path.join(SRC, "components", "capture", "CaptureDialog.svelte"), "utf8");
    assert.ok(capSrc.includes("mountLvAiThinkingCard"));

    const uiCoordSrc = readFileSync(path.join(SRC, "panels", "ui-coordinator.ts"), "utf8");
    assert.ok(uiCoordSrc.includes("topBarElement: this.topBarElement"));

    const exchSrc = readFileSync(path.join(SRC, "components", "dashboard", "ExchangesHubDialog.svelte"), "utf8");
    assert.ok(exchSrc.includes('record.status !== "open" && record.status !== "settled"'));
});
