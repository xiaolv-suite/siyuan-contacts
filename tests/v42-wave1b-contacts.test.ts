import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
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
                    `export function fetchPost(route,body,callback,t,failure){globalThis.__lvctWave1bTransport(route,body).then(callback,error=>{if(typeof failure==="function")failure(error);else callback({code:-1,msg:String(error),data:null});});}`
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

Reflect.set(globalThis, "__lvctWave1bTransport", (route: string, body: Record<string, unknown>) => transportHandler(route, body));
const prevGlobalKitChunks = (globalThis as any).__LV_KIT_CHUNKS__;
{
    const compassSrc = fs.readFileSync(path.join(ROOT, "public", "lv-kit-compass.js"), "utf8");
    const compassCtx: any = {
        console, setTimeout, clearTimeout, setInterval, clearInterval,
        Promise, Error, TypeError, Object, Array, Map, Set, JSON, Math, Date, RegExp, Number, String, Boolean, Symbol, URL,
        CustomEvent: class { type: string; detail: any; constructor(type: string, init?: any) { this.type = type; this.detail = init?.detail; } },
        Event: class { type: string; constructor(type: string) { this.type = type; } },
    };
    compassCtx.globalThis = compassCtx;
    compassCtx.window = compassCtx;
    vm.createContext(compassCtx);
    vm.runInContext(compassSrc, compassCtx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, "public", "lv-kit-compass-daily.js"), "utf8"), compassCtx);
    (globalThis as any).__LV_KIT_CHUNKS__ = {
        ...(prevGlobalKitChunks || {}),
        "lv-kit-compass": compassCtx.__LV_KIT_CHUNKS__["lv-kit-compass"],
        "lv-kit-compass-daily": compassCtx.__LV_KIT_CHUNKS__["lv-kit-compass-daily"],
    };
}
test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__lvctWave1bTransport");
    if (prevGlobalKitChunks === undefined) delete (globalThis as any).__LV_KIT_CHUNKS__;
    else (globalThis as any).__LV_KIT_CHUNKS__ = prevGlobalKitChunks;
});

const { BirthDateCodec } = await import("../src/domain/birth-date-codec.ts");
const { buildContactEventsForIcs } = await import("../src/domain/ical-export.ts");
const {
    CADENCE_SECTION_ATTR,
    ITINERARIES_SECTION_ATTR,
    LIFECYCLE_STAGE_SECTION_ATTR,
    ALIASES_SECTION_ATTR,
    RELATIONSHIP_LABELS_SECTION_ATTR,
    REMINDER_DISMISSALS_SECTION_ATTR,
    REGISTRY_SECTION_ATTR,
    INTERACTIONS_SECTION_ATTR,
    PROFILE_SECTION_ATTR,
    cadenceSectionMarkdown,
    parseCadenceSectionMarkdown,
    itinerariesSectionMarkdown,
    parseItinerariesSectionMarkdown,
    lifecycleStageSectionMarkdown,
    parseLifecycleStageSectionMarkdown,
    aliasesSectionMarkdown,
    parseAliasesSectionMarkdown,
    relationshipLabelsSectionMarkdown,
    parseRelationshipLabelsSectionMarkdown,
    reminderDismissalsSectionMarkdown,
    parseReminderDismissalsSectionMarkdown,
    registrySectionMarkdown,
    parseRegistrySectionMarkdown,
    interactionSqlEmbedSectionMarkdown,
    profileSectionMarkdown,
} = await import("../src/domain/doc-section.ts");
const {
    parseInteractionsFromDocMarkdown,
    parseDailyNoteInteractionBlocks,
} = await import("../src/domain/interaction-doc-rebuild.ts");
const { formatPreMeetingRedlineSummary } = await import("../src/domain/pre-meeting-hub.ts");
const { generateTripPlanMarkdown } = await import("../src/domain/region.ts");
const { buildTripItineraryMarkdown } = await import("../src/domain/city-topic.ts");
const { computeNetworkHubsSummary } = await import("../src/domain/network-hubs.ts");
const { validateMergePlan } = await import("../src/domain/duplicate-merge.ts");
const {
    previewOneDocMigration,
    executeOneDocMigration,
    rollbackOneDocMigration,
} = await import("../src/services/one-doc-migration.ts");
const { MIGRATION_BACKUP_KEY, MIGRATION_MANIFEST_KEY } = await import("../src/domain/one-doc-migration.ts");
const {
    loadPersonCadenceDualRead,
    loadPersonItinerariesDualRead,
    loadPersonLifecycleStageDualRead,
    loadPersonAliasesDualRead,
    loadPersonRelationshipLabelsDualRead,
    loadPersonReminderDismissalsDualRead,
    loadPersonRegistryDualRead,
    syncPersonProfileDocSection,
} = await import("../src/services/doc-section.ts");
const { checkDataSovereigntyStatus, backfillKinshipNotes } = await import("../src/services/data-sovereignty-backfill.ts");
const { KinshipService } = await import("../src/services/kinship-service.ts");
const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
const { findTrashRestoreDuplicates } = await import("../src/services/trash.ts");
const { bindSelfIdentityStorage } = await import("../src/data/self-identity.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");
const { invalidateTodayDailyNoteCache } = await import("../src/libs/lv-notice-kit.ts");
const { FIELD_SPECS } = await import("../src/domain/fields.ts");

const DOC_1 = "20261202090000-doc0001";
const DOC_2 = "20261202090000-doc0002";
const SELF_DOC = "20261202090000-self001";

function createMemoryPlugin(initial: Record<string, unknown> = {}): Plugin {
    const store = new Map<string, unknown>(Object.entries(initial));
    return {
        name: "siyuan-contacts",
        i18n: {},
        async loadData(key: string) {
            return store.has(key) ? structuredClone(store.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            store.set(key, structuredClone(value));
        },
        _store: store,
    } as unknown as Plugin;
}

function makeSettings() {
    return {
        schemaVersion: 1,
        notebookId: "20261202090000-nb00001",
        notebookName: "人脉",
        hostDocId: "20261202090000-host001",
        dbBlockId: "20261202090000-db00001",
        avId: "20261202090000-av00001",
        fieldMap: Object.fromEntries(FIELD_SPECS.map((f) => [f.key, f.key])),
        initializedAt: "2026-12-02T00:00:00.000Z",
    } as any;
}

test("Wave1B-1: SSOT 互动单写日记（含历史日期无 doc 安全兜底）+ 人物页 SQL 嵌入 + createFollowUp 停写日记副本", async () => {
    invalidateTodayDailyNoteCache();
    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const todayCompact = todayStr.replace(/-/g, "");
    const todayDocId = `${todayCompact}080000-daily01`;

    const insertedBlocks: Array<{ rootId: string; markdown: string; attrs: Record<string, string>; id: string }> = [];
    const blockSeq = { val: 1 };

    transportHandler = async (route, body) => {
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: [{ id: "name", name: "姓名", type: "block" }],
                        rows: [
                            {
                                id: "item-1",
                                cells: [
                                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: DOC_1, content: "张三" } } },
                                ],
                            },
                        ],
                    },
                },
            };
        }
        if (route === "/api/notebook/lsNotebooks") {
            return {
                code: 0,
                msg: "",
                data: {
                    notebooks: [
                        { id: "20261202090000-nb00001", name: "小驴人脉", closed: false },
                        { id: "20261202090000-dlynb01", name: "日记", closed: false },
                    ],
                },
            };
        }
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/01/02"}}' } } };
        }
        if (route === "/api/template/renderSprig") {
            const tpl = String(body.template || "");
            if (tpl.includes("2025")) {
                return { code: 0, msg: "", data: "/daily/2025/01/01" };
            }
            return { code: 0, msg: "", data: `/daily/${todayStr.replace(/-/g, "/")}` };
        }
        if (route === "/api/sync/getSyncInfo") {
            return { code: 0, msg: "", data: { synced: Date.now() } };
        }
        if (route === "/api/filetree/getIDsByHPath") {
            const p = String(body.path || "");
            if (p.includes(todayStr.replace(/-/g, "/"))) return { code: 0, msg: "", data: [todayDocId] };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt || "");
            if (stmt.includes("count(1) as cnt")) {
                return { code: 0, msg: "", data: [{ cnt: 1 }] };
            }
            if (stmt.includes(`WHERE id = '${todayDocId}'`) || stmt.includes(`WHERE id IN ('${todayDocId}')`)) {
                return { code: 0, msg: "", data: [{ id: todayDocId, box: "20261202090000-dlynb01", hpath: `/daily/${todayStr}`, ial: `{: id="${todayDocId}" custom-dailynote-${todayCompact}="${todayCompact}"}` }] };
            }
            if (stmt.includes(`custom-dailynote-${todayCompact}`)) {
                return { code: 0, msg: "", data: [{ id: todayDocId, box: "20261202090000-dlynb01", hpath: `/daily/${todayStr}`, ial: `{: id="${todayDocId}" custom-dailynote-${todayCompact}="${todayCompact}"}` }] };
            }
            if (stmt.includes("custom-dailynote-20250101")) {
                return { code: 0, msg: "", data: [] }; // 历史日期无 doc
            }
            if (stmt.includes(`id = '${DOC_1}'`) && stmt.includes("type = 'd'")) {
                return { code: 0, msg: "", data: [{ id: DOC_1 }] };
            }
            if (stmt.includes("blocks WHERE")) {
                const matched = insertedBlocks.filter((b) => {
                    if (stmt.includes(`root_id = '${DOC_1}'`) && b.rootId !== DOC_1) return false;
                    if (stmt.includes(INTERACTIONS_SECTION_ATTR)) return Boolean(b.attrs[INTERACTIONS_SECTION_ATTR]);
                    if (stmt.includes("custom-lvct-followup")) return Boolean(b.attrs["custom-lvct-followup"]);
                    return false;
                });
                return {
                    code: 0,
                    msg: "",
                    data: matched.map((b) => ({
                        id: b.id,
                        root_id: b.rootId,
                        type: b.attrs["custom-lvct-followup"] ? "i" : "p",
                        subtype: b.attrs["custom-lvct-followup"] ? "t" : "",
                        markdown: b.markdown,
                        content: b.markdown,
                        ial: `{: ${Object.entries(b.attrs).map(([k, v]) => `${k}="${v}"`).join(" ")} }`,
                    })),
                };
            }
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/block/getChildBlocks") {
            const rootId = String(body.id || "");
            return { code: 0, msg: "", data: insertedBlocks.filter((b) => b.rootId === rootId) };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            const dataStr = String(body.data || "");
            const domItemId = dataStr.match(/data-node-id="([^"]+)"[^>]*data-type="NodeListItem"/i)?.[1];
            const id = domItemId || `2026120209000${blockSeq.val++}-blk0001`;
            const rootId = String(body.parentID || todayDocId);
            const attrs: Record<string, string> = {};
            for (const m of dataStr.matchAll(/(custom-[a-z0-9-]+)="([^"]*)"/g)) attrs[m[1]] = m[2];
            const ceText = dataStr.match(/contenteditable="true">([^<]+)</i)?.[1];
            const markdown = ceText ? `- [ ] ${ceText}` : dataStr;
            insertedBlocks.push({ id, rootId, markdown, attrs });
            return { code: 0, msg: "", data: [{ doOperations: [{ id, action: "insert" }] }] };
        }
        if (route === "/api/block/updateBlock") {
            const target = insertedBlocks.find((b) => b.id === body.id);
            if (target) target.markdown = String(body.data || "");
            return { code: 0, msg: "", data: [{ doOperations: [{ id: body.id, action: "update" }] }] };
        }
        if (route === "/api/attr/setBlockAttrs") {
            const target = insertedBlocks.find((b) => b.id === body.id);
            if (target && body.attrs && typeof body.attrs === "object") {
                Object.assign(target.attrs, body.attrs);
            }
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };

    invalidateRoster();
    const plugin = createMemoryPlugin({
        "contacts-settings.json": makeSettings(),
    });
    const facade: any = Object.assign(plugin, {
        settings: makeSettings(),
        lifecycleToken: { isAlive: () => true },
        isLifecycleActive: () => true,
        ...contactFacadeMethods,
    });

    // 1. 补记历史日期（2025-01-01 无日记文档）-> 应安全兜底写入今日日记并标 [补记 2025-01-01]，人物页仅写 {{SELECT ...}} 嵌入块
    const historicalTs = new Date("2025-01-01T14:30:00").getTime();
    const recRes = await facade.recordInteraction(DOC_1, "补记去年元旦电话沟通", "call", { occurredAt: historicalTs });
    assert.equal(recRes.recorded, true);

    const dailyEntries = insertedBlocks.filter((b) => b.rootId === todayDocId && b.markdown.includes("补记 2025-01-01"));
    assert.equal(dailyEntries.length, 1, "历史日期无 doc 时必须安全兜底落入今日日记并带 [补记 2025-01-01]");
    assert.equal(dailyEntries[0].attrs["custom-lv-biz-date"], "2025-01-01");

    const personEmbedBlocks = insertedBlocks.filter((b) => b.rootId === DOC_1 && b.attrs[INTERACTIONS_SECTION_ATTR]);
    assert.equal(personEmbedBlocks.length, 1, "人物文档仅写 1 个受控 SQL 嵌入块");
    assert.match(personEmbedBlocks[0].markdown, /\{\{SELECT \* FROM blocks WHERE root_id != '20261202090000-doc0001'.*ORDER BY created DESC/);
    assert.equal(personEmbedBlocks[0].markdown.includes("补记去年元旦电话沟通"), false, "人物文档严禁再次抄写互动正文副本");

    // 2. 验证 interaction-doc-rebuild 忽略 {{SELECT ...}} 且能解析历史静态块与日记 SQL 块
    const mixedPersonMd = [
        interactionSqlEmbedSectionMarkdown(DOC_1),
        "",
        "## 往来记录",
        "- 2024-06-01 🤝 见面：老版本静态块兼容",
    ].join("\n");
    const parsedLegacy = parseInteractionsFromDocMarkdown(DOC_1, mixedPersonMd, "张三");
    assert.equal(parsedLegacy.length, 1);
    assert.equal(parsedLegacy[0].localDate, "2024-06-01");

    const dailyRebuilt = parseDailyNoteInteractionBlocks([
        {
            id: dailyEntries[0].id,
            root_id: todayDocId,
            markdown: dailyEntries[0].markdown,
            ial: `{: custom-lv-target="${DOC_1}" custom-lv-biz-date="2025-01-01" custom-lv-module="interactions" }`,
        },
    ], new Map([[DOC_1, "张三"]]));
    assert.equal(dailyRebuilt.length, 1);
    assert.equal(dailyRebuilt[0].localDate, "2025-01-01");
    assert.match(dailyRebuilt[0].note ?? "", /补记去年元旦电话沟通/);

    // 3. 验证 createFollowUp 停止往到期日日记插入脱节副本
    const countBeforeFollowup = insertedBlocks.filter((b) => b.rootId === todayDocId).length;
    await facade.createFollowUp(DOC_1, "下周确认合同", todayStr);
    const countAfterFollowup = insertedBlocks.filter((b) => b.rootId === todayDocId).length;
    assert.equal(countAfterFollowup, countBeforeFollowup, "createFollowUp 严禁往日记插入脱节待办副本");
});

test("Wave1B-2: 7 项纯 JSON 业务模块迁入人物 .sy 受控区（30天 .bak + 双读 + 手改保护 + 对账摘要）", async () => {
    // 1) 7 个新区块纯函数双向编解码闭环
    const cadMd = cadenceSectionMarkdown({ days: 21, paused: true });
    assert.deepEqual(parseCadenceSectionMarkdown(cadMd), { days: 21, paused: true });

    const itinMd = itinerariesSectionMarkdown([{
        id: "it-1", personDocId: DOC_1, title: "上海拜访", targetDate: "2026-12-10", targetTime: "15:00",
        location: "陆家嘴", attendees: "李四", note: "带样品",
        checklists: [{ id: "c1", text: "准备PPT", done: true }],
        status: "planned", createdAt: 1, updatedAt: 1,
    }]);
    const parsedItin = parseItinerariesSectionMarkdown(itinMd, DOC_1);
    assert.equal(parsedItin.length, 1);
    assert.equal(parsedItin[0].title, "上海拜访");
    assert.equal(parsedItin[0].checklists[0].done, true);

    const lcMd = lifecycleStageSectionMarkdown({
        personDocId: DOC_1,
        currentStage: "collaboration",
        history: [{ stage: "acquaintance", changedAt: "2026-01-01", timestamp: 1000 }],
        updatedAt: 2000,
    });
    const parsedLc = parseLifecycleStageSectionMarkdown(lcMd, DOC_1);
    assert.equal(parsedLc?.currentStage, "collaboration");
    assert.equal(parsedLc?.history.length, 1);

    const aliasMd = aliasesSectionMarkdown([{ id: "20261202090000-al00001", personDocId: DOC_1, alias: "老张同学", createdAt: 1, updatedAt: 1 }]);
    assert.equal(parseAliasesSectionMarkdown(aliasMd, DOC_1)[0]?.alias, "老张同学");

    const relMd = relationshipLabelsSectionMarkdown({ id: "20261202090000-rl00001", selfDocId: SELF_DOC, personDocId: DOC_1, labels: ["挚友", "师兄"], createdAt: 1, updatedAt: 1 });
    assert.deepEqual(parseRelationshipLabelsSectionMarkdown(relMd, DOC_1)?.labels, ["挚友", "师兄"]);

    const disMd = reminderDismissalsSectionMarkdown([{ personDocId: DOC_1, kind: "birthday", until: "2026-12-31" }]);
    assert.equal(parseReminderDismissalsSectionMarkdown(disMd, DOC_1)[0]?.until, "2026-12-31");

    const regMd = registrySectionMarkdown("2026-11-01");
    assert.equal(parseRegistrySectionMarkdown(regMd), "2026-11-01");

    // 2) 端到端迁移 + 30天 .bak + 对账摘要 + 幂等重跑 + 双读恢复 + 回滚
    const docBlocks = new Map<string, { id: string; rootId: string; attr: string; markdown: string }>();
    let seq = 1;
    transportHandler = async (route, body) => {
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: [{ id: "name", name: "姓名", type: "block" }],
                        rows: [{ id: "item-1", cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: DOC_1, content: "张三" } } }] }],
                    },
                },
            };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt || "");
            if (stmt.includes(`id = '${DOC_1}'`) && stmt.includes("type = 'd'")) {
                return { code: 0, msg: "", data: [{ id: DOC_1 }] };
            }
            if ((stmt.includes("WHERE id =") || stmt.includes("WHERE id IN")) && stmt.includes(DOC_1)) {
                return { code: 0, msg: "", data: [{ id: DOC_1, root_id: DOC_1, ial: `{: id="${DOC_1}"}` }] };
            }
            const matched: any[] = [];
            for (const blk of docBlocks.values()) {
                if (stmt.includes(blk.attr) && (!stmt.includes("root_id") || stmt.includes(blk.rootId))) {
                    matched.push({ id: blk.id, root_id: blk.rootId, markdown: blk.markdown, ial: `{: ${blk.attr}="1"}` });
                }
            }
            return { code: 0, msg: "", data: matched };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            const raw = String(body.data || "");
            const attrMatch = raw.match(/(custom-[a-z0-9-]+)="1"/);
            const attr = attrMatch?.[1] || "";
            const id = `2026120209010${seq++}-blk0001`;
            const rootId = String(body.parentID || DOC_1);
            docBlocks.set(`${rootId}:${attr}`, { id, rootId, attr, markdown: raw });
            return { code: 0, msg: "", data: [{ doOperations: [{ id, action: "insert" }] }] };
        }
        if (route === "/api/block/updateBlock") {
            for (const blk of docBlocks.values()) {
                if (blk.id === body.id) blk.markdown = String(body.data || "");
            }
            return { code: 0, msg: "", data: [{ doOperations: [{ id: body.id, action: "update" }] }] };
        }
        if (route === "/api/block/deleteBlock") {
            for (const [k, blk] of docBlocks.entries()) {
                if (blk.id === body.id) docBlocks.delete(k);
            }
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };

    invalidateRoster();
    const plugin = createMemoryPlugin({
        "person-cadences.json": { schemaVersion: 1, cadences: { [DOC_1]: { days: 14, paused: false } } },
        "person-itineraries.json": {
            schemaVersion: 1,
            itineraries: { [DOC_1]: [{ id: "it-1", personDocId: DOC_1, title: "北京拜访", targetDate: "2026-12-20", checklists: [], status: "planned", createdAt: 1, updatedAt: 1 }] },
        },
        "person-lifecycle-stage.json": {
            schemaVersion: 1,
            records: { [DOC_1]: { personDocId: DOC_1, currentStage: "close_ally", history: [{ stage: "close_ally", changedAt: "2026-12-01", timestamp: 1000 }], updatedAt: 1000 } },
        },
        "person-aliases.json": {
            schemaVersion: 1,
            aliases: [{ id: "20261202090000-al00001", personDocId: DOC_1, alias: "三哥", createdAt: 1, updatedAt: 1 }],
            tombstones: [],
        },
        "self-identity.json": { schemaVersion: 1, selfDocId: SELF_DOC, selfItemId: "item-self", createdAt: "2026-12-01" },
        "person-relationship-labels.json": {
            schemaVersion: 1,
            labels: [{ id: "20261202090000-rl00001", selfDocId: SELF_DOC, personDocId: DOC_1, labels: ["导师"], createdAt: 1, updatedAt: 1 }],
        },
        "reminder-dismissals.json": {
            schemaVersion: 1,
            dismissals: [{ personDocId: DOC_1, kind: "stale", until: "2026-12-31" }],
        },
        "person-registry.json": { schemaVersion: 1, registeredAt: { [DOC_1]: "2026-11-15" } },
    }) as any;

    const settings = makeSettings();
    const dryRun = await previewOneDocMigration(plugin, settings);
    assert.equal(dryRun.pendingCount, 1);
    assert.ok((dryRun.reconciliationSummary?.totalJsonRecords ?? 0) >= 7);
    assert.equal(dryRun.reconciliationSummary?.totalPendingToDoc, 7);

    const migRes = await executeOneDocMigration(plugin, settings);
    assert.equal(migRes.migrated, 1);
    assert.equal(migRes.failed, 0);
    assert.equal(migRes.state, "COMMITTED_SCHEMA_V2");
    assert.ok(plugin._store.has(MIGRATION_BACKUP_KEY));
    assert.equal(migRes.reconciliationSummary?.totalMigratedNow, 7);

    // 验证 7 个受控区块均已落入人物 .sy
    for (const attr of [
        CADENCE_SECTION_ATTR,
        ITINERARIES_SECTION_ATTR,
        LIFECYCLE_STAGE_SECTION_ATTR,
        ALIASES_SECTION_ATTR,
        RELATIONSHIP_LABELS_SECTION_ATTR,
        REMINDER_DISMISSALS_SECTION_ATTR,
        REGISTRY_SECTION_ATTR,
    ]) {
        assert.equal(docBlocks.has(`${DOC_1}:${attr}`), true, `应已落盘区块 ${attr}`);
    }

    // 幂等重跑
    const rerun = await executeOneDocMigration(plugin, settings);
    assert.equal(rerun.migrated, 0);
    assert.equal(rerun.skipped, 1);

    // 清空 7 个 JSON 验证双读兼容从 .sy 自动兜底回读！
    for (const k of [
        "person-cadences.json",
        "person-itineraries.json",
        "person-lifecycle-stage.json",
        "person-aliases.json",
        "person-relationship-labels.json",
        "reminder-dismissals.json",
        "person-registry.json",
    ]) {
        plugin._store.delete(k);
    }
    assert.equal((await loadPersonCadenceDualRead(plugin, DOC_1))?.days, 14);
    assert.equal((await loadPersonItinerariesDualRead(plugin, DOC_1))[0]?.title, "北京拜访");
    assert.equal((await loadPersonLifecycleStageDualRead(plugin, DOC_1))?.currentStage, "close_ally");
    assert.equal((await loadPersonAliasesDualRead(plugin, DOC_1))[0]?.alias, "三哥");
    assert.deepEqual((await loadPersonRelationshipLabelsDualRead(plugin, DOC_1, SELF_DOC))?.labels, ["导师"]);
    assert.equal((await loadPersonReminderDismissalsDualRead(plugin, DOC_1))[0]?.kind, "stale");
    assert.equal(await loadPersonRegistryDualRead(plugin, DOC_1), "2026-11-15");

    // 30天回滚校验（模拟手工修改 cadence 块则保留正文仅剥离属性）
    const cadBlk = docBlocks.get(`${DOC_1}:${CADENCE_SECTION_ATTR}`)!;
    cadBlk.markdown += "\n- 手工备注：重要客户";
    const rbRes = await rollbackOneDocMigration(plugin, settings);
    assert.equal(rbRes.state, "ROLLBACK_RESTORED");
    assert.ok(rbRes.userModifiedPreserved.some((c) => c.attr === CADENCE_SECTION_ATTR));
    assert.equal(docBlocks.has(`${DOC_1}:${ITINERARIES_SECTION_ATTR}`), false);
});

test("Wave1B-3: 亲属备忘完整闭环（旧 PROFILE_SECTION_ATTR 安全回填 + 不覆写手写区 + KinshipService 投影 + UI 编辑入口）", async () => {
    const docBlocks = new Map<string, { id: string; rootId: string; attr: string; markdown: string }>();
    const person1 = {
        docId: DOC_1, itemId: "item-1", name: "张三", phone: "13800138000", email: "", wechat: "", website: "",
        birthday: "", isLunar: false, group: "朋友", tags: [], relatedItemIds: [],
    };
    const person2 = {
        docId: DOC_2, itemId: "item-2", name: "李四", phone: "13900139000", email: "", wechat: "", website: "",
        birthday: "", isLunar: false, group: "同事", tags: [], relatedItemIds: [],
    };
    const kin1 = { id: "kin-1", personDocId: DOC_1, role: "spouse" as const, name: "王小红", note: "不吃香菜" };
    const kin2 = { id: "kin-2", personDocId: DOC_2, role: "child" as const, name: "小明", note: "海鲜过敏" };

    // DOC_1 模拟旧版无 note 的 PROFILE_SECTION_ATTR（无记录哈希）
    const legacyMd1 = profileSectionMarkdown(person1, { kinships: [{ ...kin1, note: undefined }] });
    docBlocks.set(`${DOC_1}:${PROFILE_SECTION_ATTR}`, { id: "20261202090001-blkp001", rootId: DOC_1, attr: PROFILE_SECTION_ATTR, markdown: legacyMd1 });

    // DOC_2 模拟用户手写修改过的 PROFILE_SECTION_ATTR（无记录哈希且带手写行）
    const handEditedMd2 = profileSectionMarkdown(person2, { kinships: [{ ...kin2, note: undefined }] }) + "\n- 手写隐私备注：勿覆盖";
    docBlocks.set(`${DOC_2}:${PROFILE_SECTION_ATTR}`, { id: "20261202090002-blkp002", rootId: DOC_2, attr: PROFILE_SECTION_ATTR, markdown: handEditedMd2 });

    let seq = 1;
    transportHandler = async (route, body) => {
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: [
                            { id: "name", name: "姓名", type: "block" },
                            { id: "phone", name: "电话", type: "phone" },
                            { id: "group", name: "分组", type: "select" },
                        ],
                        rows: [
                            { id: "item-1", cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: DOC_1, content: "张三" } } }, { valueType: "phone", value: { keyID: "phone", type: "phone", phone: { content: "13800138000" } } }, { valueType: "select", value: { keyID: "group", type: "select", mSelect: [{ content: "朋友" }] } }] },
                            { id: "item-2", cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: DOC_2, content: "李四" } } }, { valueType: "phone", value: { keyID: "phone", type: "phone", phone: { content: "13900139000" } } }, { valueType: "select", value: { keyID: "group", type: "select", mSelect: [{ content: "同事" }] } }] },
                        ],
                    },
                },
            };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt || "");
            if (stmt.includes(`id = '${DOC_1}'`) && stmt.includes("type = 'd'")) {
                return { code: 0, msg: "", data: [{ id: DOC_1 }] };
            }
            if (stmt.includes(`id = '${DOC_2}'`) && stmt.includes("type = 'd'")) {
                return { code: 0, msg: "", data: [{ id: DOC_2 }] };
            }
            const matched: any[] = [];
            for (const blk of docBlocks.values()) {
                if (stmt.includes(blk.attr) && (!stmt.includes("root_id") || stmt.includes(blk.rootId))) {
                    matched.push({ id: blk.id, root_id: blk.rootId, markdown: blk.markdown, ial: `{: ${blk.attr}="1"}` });
                }
            }
            return { code: 0, msg: "", data: matched };
        }
        if (route === "/api/block/updateBlock") {
            for (const blk of docBlocks.values()) {
                if (blk.id === body.id) blk.markdown = String(body.data || "");
            }
            return { code: 0, msg: "", data: [{ doOperations: [{ id: body.id }] }] };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            const id = `2026120209020${seq++}-blkn001`;
            const raw = String(body.data || "");
            docBlocks.set(`${body.parentID}:${PROFILE_SECTION_ATTR}`, { id, rootId: String(body.parentID), attr: PROFILE_SECTION_ATTR, markdown: raw });
            return { code: 0, msg: "", data: [{ doOperations: [{ id, action: "insert" }] }] };
        }
        return { code: 0, msg: "", data: null };
    };

    invalidateRoster();
    const plugin = createMemoryPlugin({
        "person-kinship.json": {
            schemaVersion: 1,
            kinships: {
                [DOC_1]: [{ ...kin1, createdAt: 1 }],
                [DOC_2]: [{ ...kin2, createdAt: 1 }],
            },
        },
    });
    const settings = makeSettings();

    const status = await checkDataSovereigntyStatus(plugin, settings);
    assert.equal(status.pendingKinshipNotesCount, 2);

    const bf = await backfillKinshipNotes(plugin, settings);
    assert.equal(bf.updated, 1, "DOC_1 旧档应安全回填 kinship.note");
    assert.equal(bf.skippedProtected, 1, "DOC_2 手写修改块绝不覆写");
    assert.ok(docBlocks.get(`${DOC_1}:${PROFILE_SECTION_ATTR}`)?.markdown.includes("不吃香菜"));
    assert.ok(docBlocks.get(`${DOC_2}:${PROFILE_SECTION_ATTR}`)?.markdown.includes("手写隐私备注：勿覆盖"));

    // KinshipService 更新 note 即时触发安全投影
    const ks = new KinshipService({
        plugin,
        settings,
        lifecycleToken: { isAlive: () => true } as any,
        isLifecycleActive: () => true,
        emitDataChanged: () => {},
        syncPersonProfile: async (docId) => {
            if (docId === DOC_1) await syncPersonProfileDocSection(person1, { plugin });
        },
    });
    await ks.addPersonKinship({ ...kin1, note: "不吃香菜且忌辛辣", createdAt: 1 });
    assert.ok(docBlocks.get(`${DOC_1}:${PROFILE_SECTION_ATTR}`)?.markdown.includes("不吃香菜且忌辛辣"));

    // UI 源码含编辑亲属 note 入口
    const treeSrc = fs.readFileSync(path.join(SRC, "components", "people", "FamilyKinshipTree.svelte"), "utf8");
    assert.match(treeSrc, /startEditNote/);
    assert.match(treeSrc, /saveEditNote/);
});

test("Wave1B-4: BirthDateCodec + 出差红线 + 枢纽筛选/bridgedCities/文本视图统一 + Workbench/P2 清零", async () => {
    // 1. BirthDateCodec 单一口径
    assert.equal(BirthDateCodec.encodeAttr({ birthday: "1992-04-05", isLunar: true, lunarLeap: true }), "1992-04-05L");
    assert.deepEqual(BirthDateCodec.decodeAttr("0000-05-10"), { birthday: "0000-05-10", lunarLeap: false });
    assert.equal(BirthDateCodec.validate({ birthday: "0000-05-10", isLunar: true, lunarLeap: false }), null);
    assert.ok(BirthDateCodec.toAvTimestampMs({ birthday: "0000-05-10", isLunar: true }) !== null);
    assert.equal(BirthDateCodec.convertLunarToSolar({ birthday: "0000-05-10", isLunar: true }, true)?.startsWith("0000-"), true);

    const icsEvents = buildContactEventsForIcs({
        docId: DOC_1, itemId: "item-1", name: "闰月测试", phone: "", email: "", wechat: "", website: "",
        birthday: "0000-05-10", isLunar: true, lunarLeap: false, group: "", tags: [], relatedItemIds: [],
    }, [], { baseYear: 2026, expandYears: 3 });
    assert.equal(icsEvents.length, 3);
    assert.equal(icsEvents.every((e) => !e.isYearly && /^\d{8}$/.test(e.startDateStr)), true);

    // 2. 会前红线提炼 + 出差清单与行程文档
    const redline = formatPreMeetingRedlineSummary({
        taboos: [{ id: "t1", personDocId: DOC_1, category: "taboos", content: "不喝白酒", isTaboo: true, createdAt: 1, updatedAt: 1 }],
        pendingPromises: [{ id: "p1", personDocId: DOC_1, direction: "i_promised", title: "寄测试样机", promisedOn: "2026-12-01", status: "pending", createdAt: 1, updatedAt: 1 }],
    });
    assert.match(redline, /不喝白酒/);
    assert.match(redline, /寄测试样机/);

    const tripMd = generateTripPlanMarkdown({
        city: "上海",
        people: [{
            docId: DOC_1, name: "张三", phone: "13800138000", wechat: "zs",
            profile: {
                readAt: 1,
                affiliations: {
                    state: "known",
                    value: {
                        work: [{ id: "a1", orgDocId: "org1", orgName: "测试科技", affiliationKind: "work", status: "active", title: "CTO" }],
                        education: [],
                        family: [],
                        unspecified: [],
                    },
                },
                relationship: { state: "known", labels: ["伙伴"] },
            },
        }],
        redlinesByDocId: { [DOC_1]: redline },
        lastDaysAgoByDocId: new Map([[DOC_1, 3]]),
    });
    assert.match(tripMd, /测试科技/);
    assert.match(tripMd, /3 天前/);
    assert.match(tripMd, /不喝白酒/);

    const itinDocMd = buildTripItineraryMarkdown({
        city: "上海",
        context: "business",
        contacts: [{ docId: DOC_1, itemId: "item-1", name: "张三", phone: "", email: "", wechat: "", website: "", birthday: "", isLunar: false, group: "", tags: [], relatedItemIds: [] }],
        redlinesByDocId: { [DOC_1]: redline },
    });
    assert.match(itinDocMd, /寄测试样机/);

    // 3. computeNetworkHubsSummary 对齐筛选后 graph 节点与边
    const p1 = { docId: DOC_1, itemId: "i1", name: "甲", phone: "", email: "", wechat: "", website: "", birthday: "", isLunar: false, group: "A", tags: [], relatedItemIds: ["i2", "i3"] };
    const p2 = { docId: DOC_2, itemId: "i2", name: "乙", phone: "", email: "", wechat: "", website: "", birthday: "", isLunar: false, group: "B", tags: [], relatedItemIds: ["i1"] };
    const p3 = { docId: SELF_DOC, itemId: "i3", name: "丙", phone: "", email: "", wechat: "", website: "", birthday: "", isLunar: false, group: "C", tags: [], relatedItemIds: ["i1"] };
    const filteredHubs = computeNetworkHubsSummary([p1, p2, p3], {
        nodes: [{ id: DOC_1, label: "甲", group: "A", degree: 1 }, { id: DOC_2, label: "乙", group: "B", degree: 1 }],
        edges: [{ source: DOC_1, target: DOC_2, kind: "related" }],
    });
    assert.equal(filteredHubs.totalNodes, 2, "枢纽分析必须严格对齐当前筛选后图节点数");
    assert.equal(filteredHubs.totalEdges, 1, "严禁绕过筛选把被过滤掉的 relatedItemIds 边灌入");

    // 4. validateMergePlan 拦截非法自定义生日
    assert.ok(validateMergePlan({
        primary: p1,
        secondary: p2,
        fields: {
            name: { choice: "primary" },
            phone: { choice: "primary" },
            email: { choice: "primary" },
            wechat: { choice: "primary" },
            website: { choice: "primary" },
            birthday: { choice: "custom", customValue: "1990-01-01、1992-02-02" },
            group: { choice: "primary" },
        },
        tagsMode: "union",
    }).length > 0);

    // 5. findTrashRestoreDuplicates 排除 isSelf
    transportHandler = async (route) => {
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: [{ id: "name", name: "姓名", type: "block" }],
                        rows: [
                            { id: "item-self", cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: SELF_DOC, content: "张三" } } }] },
                        ],
                    },
                },
            };
        }
        return { code: 0, msg: "", data: null };
    };
    const selfPlugin = createMemoryPlugin({
        "self-identity.json": { schemaVersion: 1, selfDocId: SELF_DOC, selfItemId: "item-self", createdAt: "2026-12-01" },
    });
    bindSelfIdentityStorage(selfPlugin);
    invalidateRoster();
    const dups = await findTrashRestoreDuplicates(makeSettings(), {
        id: "t-1",
        docId: DOC_1,
        itemId: "item-1",
        name: "张三",
        snapshot: { group: "", tags: [], relatedItemIds: [] },
        removedAt: 1,
        expiresAt: 9999999999999,
    });
    assert.equal(dups.length, 0, "回收站恢复查重不得匹配本人档案");

    // 6. 关键 UI/样式修复静态源码守门
    const selSrc = fs.readFileSync(path.join(SRC, "components", "capture", "SelectionToInteractionModal.svelte"), "utf8");
    assert.match(selSrc, /closeOnScroll:\s*false/);
    const coolingSrc = fs.readFileSync(path.join(SRC, "components", "dashboard", "CoolingRadarDialog.svelte"), "utf8");
    assert.match(coolingSrc, /loadError/);
    assert.match(coolingSrc, /<ViewState[\s\S]*error[\s\S]*reloadCoolingRadar/);
    const wbSrc = fs.readFileSync(path.join(SRC, "components", "Workbench.svelte"), "utf8");
    assert.match(wbSrc, /openDetailPerson/);
    const graphSrc = fs.readFileSync(path.join(SRC, "components", "graph", "RelationGraph.svelte"), "utf8");
    assert.match(graphSrc, /displayGraph\.nodes\.length/);
    assert.match(graphSrc, /displayHubPeople/);
    const hubsModalSrc = fs.readFileSync(path.join(SRC, "components", "graph", "NetworkHubsModal.svelte"), "utf8");
    assert.match(hubsModalSrc, /bridgedCities/);
    assert.match(hubsModalSrc, /onExploreCity/);
    const scssSrc = fs.readFileSync(path.join(SRC, "index.scss"), "utf8");
    assert.match(scssSrc, /background:\s*transparent\s*!important;\s*box-shadow:\s*none\s*!important;/);
});

test("Wave1B-5: doc#59 通知去双弹清理与 registerHostApi 补传 openMobileFileById", () => {
    const dashSrc = fs.readFileSync(path.join(SRC, "components", "dashboard", "DashboardView.svelte"), "utf8");
    const celebrateBlock = dashSrc.slice(dashSrc.indexOf("function remindLaterCelebration"), dashSrc.indexOf("// C06："));
    assert.match(celebrateBlock, /lvNotify\.card/);
    assert.doesNotMatch(celebrateBlock, /lvNotify\.capsule/);
    assert.match(celebrateBlock, /allowMute:\s*true/);

    const relLabelsSrc = fs.readFileSync(path.join(SRC, "components", "people", "RelationshipLabels.svelte"), "utf8");
    assert.match(relLabelsSrc, /lvNotify\.inline/);
    assert.doesNotMatch(relLabelsSrc, /lvNotify\.capsule/);

    const facadeSrc = fs.readFileSync(path.join(SRC, "services", "contact-facade-methods.ts"), "utf8");
    const followupCardSlice = facadeSrc.slice(facadeSrc.indexOf("category: \"contacts-followup\""), facadeSrc.indexOf("return { delivered: true, count: totalCount, cardId };"));
    assert.match(followupCardSlice, /allowMute:\s*true/);
    assert.doesNotMatch(followupCardSlice, /查看工作台/);

    const uiCoordSrc = fs.readFileSync(path.join(SRC, "panels", "ui-coordinator.ts"), "utf8");
    assert.match(uiCoordSrc, /registerHostApi\(\{\s*openTab,\s*openMobileFileById,\s*app:\s*this\.app\s*\}\)/);
});
