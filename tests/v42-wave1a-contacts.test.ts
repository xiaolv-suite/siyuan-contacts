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
                    `export function fetchPost(route,body,callback,t,failure){globalThis.__lvctWave1aTransport(route,body).then(callback,error=>{if(typeof failure==="function")failure(error);else callback({code:-1,msg:String(error),data:null});});}`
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

Reflect.set(globalThis, "__lvctWave1aTransport", (route: string, body: Record<string, unknown>) => transportHandler(route, body));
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
    if (prevGlobalKitChunks === undefined) delete (globalThis as any).__LV_KIT_CHUNKS__;
    else (globalThis as any).__LV_KIT_CHUNKS__ = prevGlobalKitChunks;
});

const { FIELD_SPECS } = await import("../src/domain/fields.ts");
const { buildDefaultMergePlan, resolveMergePlan } = await import("../src/domain/duplicate-merge.ts");
const { buildContactEventsForIcs, serializePersonAnniversariesToIcs } = await import("../src/domain/ical-export.ts");
const { birthdayToMs, emptyDraft, LUNAR_BIRTHDAY_ATTR, validateDraft } = await import("../src/domain/person.ts");
const { buildContactWritePlan } = await import("../src/domain/contact-write.ts");
const { createTrashEntry, MAX_TRASH_ENTRIES, normalizeTrashStore, resolveBatchTrashTargets, TrashCapacityError } = await import("../src/domain/trash.ts");
const { filterPeopleByHometownRegion } = await import("../src/domain/region.ts");
const { applyPeopleFilters, EMPTY_PEOPLE_FILTER } = await import("../src/domain/people-filters.ts");
const { TRASH_STORAGE_KEY, pruneExpiredTrashAndPersist } = await import("../src/data/trash.ts");
const { INTERACTION_STORAGE_KEY } = await import("../src/data/interactions.ts");
const { ORG_MEMBERSHIP_STORAGE_KEY } = await import("../src/data/org-membership.ts");
const { executeContactMerge } = await import("../src/services/duplicate-merge.ts");
const { removeContactToTrash, removeContactsToTrash, restoreContactFromTrash } = await import("../src/services/trash.ts");
const { loadCoolingRadarSummary } = await import("../src/services/cooling-radar.ts");
const { syncCityTopicDocument, createTripItineraryDoc } = await import("../src/services/city-topic.ts");
const {
    ManagedSectionUserEditError,
    PROFILE_SECTION_ATTR,
    syncFullPersonDocument,
    syncPersonProfileDocSection,
} = await import("../src/services/doc-section.ts");
const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
const { executeOneDocMigration } = await import("../src/services/one-doc-migration.ts");
const { MIGRATION_BACKUP_KEY, MIGRATION_MANIFEST_KEY } = await import("../src/domain/one-doc-migration.ts");
const { invalidateRoster, isKnownContactOrRelatedDoc, setKnownContactDocIds } = await import("../src/services/roster.ts");
const { serializeContactLocationsAttr } = await import("../src/domain/china-regions.ts");

function makeMemoryPlugin(store = new Map<string, unknown>()): Plugin {
    return {
        data: {},
        async loadData(key: string) {
            return store.has(key) ? structuredClone(store.get(key)) : null;
        },
        async saveData(key: string, val: unknown) {
            store.set(key, structuredClone(val));
        },
    } as unknown as Plugin;
}

function makeSettings() {
    return {
        schemaVersion: 1,
        notebookId: "20261202000000-nb00001",
        notebookName: "🐴 小驴生态",
        rootPath: "/03-小驴人脉",
        hostDocId: "20261202000000-host001",
        dbBlockId: "20261202000000-db00001",
        avId: "20261202000000-av00001",
        fieldMap: Object.fromEntries(FIELD_SPECS.map((f: any) => [f.key, f.key])),
        initializedAt: "2026-12-02",
    } as any;
}

test("[P0-1] duplicate-merge: 透传 lunarLeap、前置校验回收站容量防半合并、清旧农历 IAL 并刷新受影响组织与主人物投影", async () => {
    const pri = { ...emptyDraft(), docId: "20261202000000-pri0001", itemId: "item-pri", name: "甲", birthday: "1990-05-01", isLunar: true, lunarLeap: true, relatedItemIds: [] };
    const sec = { ...emptyDraft(), docId: "20261202000000-sec0002", itemId: "item-sec", name: "甲2", birthday: "2001-04-05", isLunar: true, lunarLeap: true, relatedItemIds: [] };

    const plan1 = buildDefaultMergePlan(pri, sec);
    plan1.fields.birthday = { choice: "secondary" };
    const res1 = resolveMergePlan(plan1);
    assert.equal(res1.draft.lunarLeap, true);

    // 1. 回收站满 200 时前置拦截：零修改任何存储/AV
    const fullStore = new Map<string, unknown>();
    const fullEntries = Array.from({ length: MAX_TRASH_ENTRIES }, (_, i) => ({
        id: `t-${i}`,
        docId: `20261202000000-t${String(i).padStart(6, "0")}`,
        itemId: `it-${i}`,
        name: `人${i}`,
        snapshot: { tags: [] },
        removedAt: Date.now() - 1000,
        expiresAt: Date.now() + 20 * 86400_000,
    }));
    fullStore.set(TRASH_STORAGE_KEY, { schemaVersion: 1, entries: fullEntries });
    fullStore.set(INTERACTION_STORAGE_KEY, { schemaVersion: 1, events: [{ id: "ev1", personDocId: sec.docId, type: "call", occurredAt: 1000, localDate: "2026-12-01" }], tombstones: [] });
    let avWriteCalled = false;
    transportHandler = async (route) => {
        if (route === "/api/av/setAttributeViewBlockAttr") avWriteCalled = true;
        return { code: 0, msg: "", data: null };
    };
    await assert.rejects(() => executeContactMerge(makeMemoryPlugin(fullStore), makeSettings(), plan1), TrashCapacityError);
    assert.equal(avWriteCalled, false);
    assert.equal((fullStore.get(INTERACTION_STORAGE_KEY) as any).events[0].personDocId, sec.docId);

    // 2. 农历转公历：同步清空 LUNAR_BIRTHDAY_ATTR，且刷新受影响 orgDocId 与 primary.docId
    const priSolar = { ...pri, isLunar: true, lunarLeap: true, birthday: "1990-05-01" };
    const secSolar = { ...sec, isLunar: false, lunarLeap: false, birthday: "1992-06-06" };
    const plan2 = buildDefaultMergePlan(priSolar, secSolar);
    plan2.fields.birthday = { choice: "secondary" };

    const store2 = new Map<string, unknown>();
    const orgDocId = "20261202000000-org0001";
    store2.set(ORG_MEMBERSHIP_STORAGE_KEY, {
        schemaVersion: 1,
        memberships: [{ id: "20261202000000-mem0001", orgDocId, personDocId: secSolar.docId, status: "active", department: "", title: "", joinedOn: "", leftOn: "" }],
    });
    const setAttrCalls: Array<{ id: string; attrs: Record<string, string> }> = [];
    const blockUpsertRoots: string[] = [];
    let secRemoved = false;
    let currentPriBirthdayMs: number | null = birthdayToMs("1992-06-06");
    transportHandler = async (route, body) => {
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("type='d'") || stmt.includes("type = 'd'")) {
                if (stmt.includes(priSolar.docId)) return { code: 0, msg: "", data: [{ id: priSolar.docId, ial: `{: ${LUNAR_BIRTHDAY_ATTR}="1990-05-01L" }` }] };
                if (stmt.includes(orgDocId)) return { code: 0, msg: "", data: [{ id: orgDocId, ial: "" }] };
                if (stmt.includes(secSolar.docId)) return { code: 0, msg: "", data: [{ id: secSolar.docId, ial: "" }] };
            }
            if (stmt.includes("custom-lvct-")) return { code: 0, msg: "", data: [] };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f: any) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: [
                            {
                                id: priSolar.itemId,
                                cells: [
                                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: priSolar.docId, content: "甲" } } },
                                    { valueType: "date", value: { keyID: "birthday", type: "date", date: { content: currentPriBirthdayMs, isNotEmpty: true } } },
                                ],
                            },
                            ...(secRemoved ? [] : [{
                                id: secSolar.itemId,
                                cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: secSolar.docId, content: "甲2" } } }],
                            }]),
                        ],
                    },
                },
            };
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            return { code: 0, msg: "", data: { [priSolar.docId]: priSolar.itemId, ...(secRemoved ? {} : { [secSolar.docId]: secSolar.itemId }) } };
        }
        if (route === "/api/av/setAttributeViewBlockAttr") {
            if (body.keyID === "birthday") currentPriBirthdayMs = (body.value as any)?.date?.content ?? null;
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            secRemoved = true;
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/attr/setBlockAttrs") {
            setAttrCalls.push({ id: String(body.id), attrs: body.attrs as Record<string, string> });
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            if (body.parentID) blockUpsertRoots.push(String(body.parentID));
            return { code: 0, msg: "", data: [{ doOperations: [{ id: "20261202000000-blk0001" }] }] };
        }
        return { code: 0, msg: "", data: null };
    };
    invalidateRoster();
    await executeContactMerge(makeMemoryPlugin(store2), makeSettings(), plan2);
    assert.ok(setAttrCalls.some((c) => c.id === priSolar.docId && c.attrs[LUNAR_BIRTHDAY_ATTR] === ""));
    assert.ok(blockUpsertRoots.includes(orgDocId) || blockUpsertRoots.includes(priSolar.docId));
});

test("[P1-3] .ics 农历生日与纪念日展开未来多年公历 VEVENT，不写 RRULE:FREQ=YEARLY", () => {
    const person = {
        ...emptyDraft(),
        docId: "20261202000000-lun0001",
        itemId: "item-lun",
        name: "农历测试",
        birthday: "1990-01-15",
        isLunar: true,
        lunarLeap: false,
        relatedItemIds: [],
    };
    const evs = buildContactEventsForIcs(person, [
        { id: "an-1", personDocId: person.docId, title: "结婚纪念", category: "wedding", date: "2020-07-07", isLunar: true, createdAt: 1, updatedAt: 1 },
    ], { baseYear: 2026, expandYears: 5 });

    assert.equal(evs.length, 10);
    assert.ok(evs.every((e: any) => e.isYearly === false));
    assert.equal(evs[0].startDateStr, "20260303"); // 2026 农历正月十五 = 2026-03-03
    const ics = serializePersonAnniversariesToIcs(person, [], { baseYear: 2026, expandYears: 5 });
    assert.equal(ics.includes("RRULE:FREQ=YEARLY"), false);
});

test("[P1-4] 0000-MM-DD 未知年份农历按基准年 2000 换算，不被抹空", () => {
    const ms = birthdayToMs("0000-05-05", true, false);
    assert.ok(typeof ms === "number" && Number.isFinite(ms));
    const draft = { ...emptyDraft(), name: "无年农历", birthday: "0000-05-05", isLunar: true };
    assert.deepEqual(validateDraft(draft), []);
    const plan = buildContactWritePlan(draft, "create");
    const bdayWrite = plan.writes.find((w: any) => w.field === "birthday");
    assert.equal(bdayWrite?.value, ms);
});

test("[P1-5/19 & R5] 回收站保留 lunarLeap、阻断删除 isSelf、prune 落盘、恢复查重三选一", async () => {
    const selfPerson = { ...emptyDraft(), docId: "20261202000000-slf0001", itemId: "item-self", name: "本人", isSelf: true, relatedItemIds: [] };
    assert.equal(resolveBatchTrashTargets(["item-self"], () => selfPerson).ok, false);
    await assert.rejects(() => removeContactToTrash(makeMemoryPlugin(), makeSettings(), selfPerson), /本人档案/);
    await assert.rejects(() => removeContactsToTrash(makeMemoryPlugin(), makeSettings(), [selfPerson]), /本人档案/);

    const lunarEntry = createTrashEntry({
        ...emptyDraft(),
        docId: "20261202000000-tr00001",
        itemId: "item-tr1",
        name: "闰月好友",
        birthday: "1990-05-10",
        isLunar: true,
        lunarLeap: true,
        relatedItemIds: [],
    });
    assert.equal(lunarEntry.snapshot.lunarLeap, true);
    const norm = normalizeTrashStore({ schemaVersion: 1, entries: [lunarEntry] });
    assert.equal(norm.entries[0].snapshot.lunarLeap, true);

    // pruneExpiredTrashAndPersist 清理过期并写回
    const pruneStore = new Map<string, unknown>();
    pruneStore.set(TRASH_STORAGE_KEY, {
        schemaVersion: 1,
        entries: [
            { ...lunarEntry, id: "expired-1", expiresAt: Date.now() - 1000 },
            { ...lunarEntry, id: "valid-1", expiresAt: Date.now() + 86400_000 },
        ],
    });
    const prunedCount = await pruneExpiredTrashAndPersist(makeMemoryPlugin(pruneStore));
    assert.equal(prunedCount, 1);
    assert.equal((pruneStore.get(TRASH_STORAGE_KEY) as any).entries.length, 1);

    // 恢复前查重三选一：cancel 不解绑不删回收站
    transportHandler = async (route) => {
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [{ id: lunarEntry.docId }] };
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f: any) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: [{
                            id: "existing-dup",
                            cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: "20261202000000-dup0001", content: "闰月好友" } } }],
                        }],
                    },
                },
            };
        }
        return { code: 0, msg: "", data: null };
    };
    invalidateRoster();
    const cancelPlugin = makeMemoryPlugin(pruneStore);
    const cancelRes = await restoreContactFromTrash(cancelPlugin, makeSettings(), "valid-1", {
        onDuplicateChoice: async ({ duplicates }) => {
            assert.equal(duplicates.length, 1);
            return { choice: "cancel" };
        },
    });
    assert.equal(cancelRes.cancelled, true);
    assert.equal((pruneStore.get(TRASH_STORAGE_KEY) as any).entries.length, 1);
});

test("[P1-7] 籍贯与老家视角筛选隔离常住地", () => {
    const alice = {
        ...emptyDraft(),
        docId: "20261202000000-p000001",
        itemId: "i1",
        name: "Alice",
        relatedItemIds: [],
        locations: {
            resident: { kind: "resident" as const, provinceName: "北京市", cityName: "北京", cityCode: "110100" },
            hometown: { kind: "hometown" as const, provinceName: "四川省", cityName: "成都市", cityCode: "510100" },
        },
    };
    const bob = {
        ...emptyDraft(),
        docId: "20261202000000-p000002",
        itemId: "i2",
        name: "Bob",
        relatedItemIds: [],
        locations: {
            resident: { kind: "resident" as const, provinceName: "四川省", cityName: "成都市", cityCode: "510100" },
            hometown: { kind: "hometown" as const, provinceName: "广东省", cityName: "广州市", cityCode: "440100" },
        },
    };
    assert.deepEqual(filterPeopleByHometownRegion([alice, bob], "成都").map((p: any) => p.name), ["Alice"]);
    const filtered = applyPeopleFilters([alice, bob], {}, { ...EMPTY_PEOPLE_FILTER, region: "成都", regionMode: "hometown" });
    assert.deepEqual(filtered.map((p: any) => p.name), ["Alice"]);
});

test("[P1-11] one-doc-migration 首人崩溃续做（state !== IDLE 且 processedDocIds 为空）复用已有冷备", async () => {
    const store = new Map<string, unknown>();
    const docId = "20261202000000-mig0001";
    const { buildMigrationBackupEnvelope, ONE_DOC_MIGRATION_SCHEMA_VERSION } = await import("../src/domain/one-doc-migration.ts");
    const validBak = buildMigrationBackupEnvelope({
        people: { [docId]: { docId, name: "迁前原名", previousLocationsAttr: "", existingSectionAttrs: [] } },
        projectsStore: { schemaVersion: 1, projects: {} },
        topicsStore: { schemaVersion: 1, topics: {} },
        giftIdeasStore: { schemaVersion: 1, ideas: {} },
        scratchpadStore: { schemaVersion: 1, notes: {} },
    });
    store.set(MIGRATION_BACKUP_KEY, validBak);
    store.set(MIGRATION_MANIFEST_KEY, {
        schemaVersion: ONE_DOC_MIGRATION_SCHEMA_VERSION,
        state: "MIGRATING_CHUNK",
        lastBackupKey: MIGRATION_BACKUP_KEY,
        pendingCursor: { totalPeople: 1, processedDocIds: [] },
        updatedAt: 1000,
    });
    transportHandler = async (route) => {
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f: any) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: [{ id: "row-m1", cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: docId, content: "首人已改名" } } }] }],
                    },
                },
            };
        }
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [{ id: docId, ial: "" }] };
        return { code: 0, msg: "", data: null };
    };
    invalidateRoster();
    await executeOneDocMigration(makeMemoryPlugin(store), makeSettings(), { shouldAbort: () => true });
    const afterBak = store.get(MIGRATION_BACKUP_KEY) as any;
    assert.equal(afterBak.payload.people[docId].name, "迁前原名", "首人崩溃续做时不得覆盖已有冷备");
});

test("[P2-15] CoolingRadar 读互动失败显式上抛，不降级成全员从未联系", async () => {
    const plugin = {
        async loadData(key: string) {
            if (key === INTERACTION_STORAGE_KEY) throw new Error("disk read error");
            return null;
        },
        async saveData() {},
    } as unknown as Plugin;
    transportHandler = async (route) => {
        if (route === "/api/av/renderAttributeView") {
            return { code: 0, msg: "", data: { view: { columns: FIELD_SPECS.map((f: any) => ({ id: f.key, name: f.nameZh, type: f.type })), rows: [] } } };
        }
        return { code: 0, msg: "", data: [] };
    };
    invalidateRoster();
    await assert.rejects(() => loadCoolingRadarSummary(plugin, makeSettings()), /存储读取失败/);
});

test("[R5] 托管段手改哈希熔断 + 外层单锁防死锁 + 跨日互动迁移 + /03-小驴人脉收口 + registerRelatedDocId", async () => {
    // 1. 托管段手改哈希保护 + syncFullPersonDocument 外层单锁不死锁
    const store = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(store);
    const docId = "20261202000000-doc0001";
    let blockMd = "";
    const blockId = "20261202000000-sec0001";
    let blockWrites = 0;
    transportHandler = async (route, body) => {
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("type = 'd'")) return { code: 0, msg: "", data: [{ id: docId }] };
            if (stmt.includes(PROFILE_SECTION_ATTR)) {
                return { code: 0, msg: "", data: blockMd ? [{ id: blockId, markdown: blockMd }] : [] };
            }
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            blockWrites += 1;
            blockMd = String(body.data);
            return { code: 0, msg: "", data: [{ doOperations: [{ id: blockId, action: "insert" }] }] };
        }
        if (route === "/api/block/updateBlock") {
            blockWrites += 1;
            blockMd = String(body.data);
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };

    const person = { ...emptyDraft(), docId, itemId: "item-doc1", name: "档案甲", phone: "13800000001", relatedItemIds: [] };
    await syncPersonProfileDocSection(person, { strict: true, plugin });
    assert.equal(blockWrites, 1);

    // 用户手改正文
    blockMd = blockMd.replace("13800000001", "13800000001（用户手工补充备注）");
    await assert.rejects(
        () => syncPersonProfileDocSection({ ...person, phone: "13900000009" }, { strict: true, plugin }),
        ManagedSectionUserEditError,
    );
    assert.equal(blockWrites, 1, "检测到用户手改后必须熔断，零静默覆写");
    assert.ok(blockMd.includes("用户手工补充备注"));

    // syncFullPersonDocument 在手改熔断下不死锁且不影响其他段
    await syncFullPersonDocument(plugin, { ...person, phone: "13900000009" });
    assert.ok(blockMd.includes("用户手工补充备注"));

    // 2. 互动改期跨日迁移：删旧日行 + 新日幂等追加
    const todayDate = new Date();
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const todayStr = `${todayDate.getFullYear()}-${pad2(todayDate.getMonth() + 1)}-${pad2(todayDate.getDate())}`;
    const todayCompact = todayStr.replace(/-/g, "");
    const yestDate = new Date(todayDate.getTime() - 86400_000);
    const yestStr = `${yestDate.getFullYear()}-${pad2(yestDate.getMonth() + 1)}-${pad2(yestDate.getDate())}`;

    const amendStore = new Map<string, unknown>();
    amendStore.set(INTERACTION_STORAGE_KEY, {
        schemaVersion: 1,
        events: [{ id: "ev-cross-1", personDocId: docId, type: "call", note: "沟通方案", occurredAt: yestDate.getTime(), localDate: yestStr, source: "manual" }],
        tombstones: [],
    });
    const deletedBlockIds: string[] = [];
    const appendedDailyDocs: string[] = [];
    transportHandler = async (route, body) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: "20261202000000-dailyNb", name: "日常笔记", closed: false }] } };
        }
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: `/daily/${todayStr}` } } };
        }
        if (route === "/api/template/renderSprig") {
            return { code: 0, msg: "", data: `/daily/${todayStr}` };
        }
        if (route === "/api/sync/getSyncInfo") {
            return { code: 0, msg: "", data: { synced: Date.now() } };
        }
        if (route === "/api/filetree/getIDsByHPath") {
            return { code: 0, msg: "", data: ["20261202000000-day0002"] };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("count(1) as cnt")) {
                return { code: 0, msg: "", data: [{ cnt: 1 }] };
            }
            if (stmt.includes("ev-cross-1") && stmt.includes("custom-lv-life-source")) {
                return { code: 0, msg: "", data: [{ id: "20261201000000-oldrow1", ial: "" }] };
            }
            if (stmt.includes("custom-lv-event-id")) return { code: 0, msg: "", data: [] };
            if (stmt.includes(`custom-dailynote-${todayCompact}`) || (stmt.includes("type='d'") && stmt.includes("box='20261202000000-dailyNb'"))) {
                return { code: 0, msg: "", data: [{ id: "20261202000000-day0002", hpath: `/daily/${todayStr}`, ial: `{: custom-dailynote-${todayCompact}="${todayCompact}"}`, box: "20261202000000-dailyNb" }] };
            }
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/attr/getBlockAttrs") {
            return { code: 0, msg: "", data: { "custom-lv-source": "siyuan-contacts", "custom-lv-event-id": "ev-cross-1" } };
        }
        if (route === "/api/block/deleteBlock") {
            deletedBlockIds.push(String(body.id));
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/block/getChildBlocks") {
            return { code: 0, msg: "", data: [{ id: "20261202000000-zone001", type: "h", subtype: "h4", subType: "h4", content: "🐴 小驴记录", ial: '{: custom-lv-diary-zone="1" fold="1"}' }] };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            if (body.parentID) appendedDailyDocs.push(String(body.parentID));
            return { code: 0, msg: "", data: [{ doOperations: [{ id: "20261202000000-newrow2", action: "insert" }] }] };
        }
        return { code: 0, msg: "", data: null };
    };
    const fakeFacade: any = {
        ...makeMemoryPlugin(amendStore),
        settings: makeSettings(),
        lifecycleToken: { isAlive: () => true },
        listContacts: async () => [person],
    };
    await contactFacadeMethods.amendInteraction.call(fakeFacade, docId, "ev-cross-1", {
        localDate: todayStr,
        note: "改期至次日",
    });
    assert.deepEqual(deletedBlockIds, ["20261201000000-oldrow1"]);
    assert.ok(appendedDailyDocs.includes("20261202000000-day0002"));

    // 3. city-topic /03-小驴人脉 收口 + registerRelatedDocId
    const createdHpaths: string[] = [];
    let cityBlockMd = "";
    transportHandler = async (route, body) => {
        if (route === "/api/filetree/createDocWithMd") {
            createdHpaths.push(String(body.path));
            return { code: 0, msg: "", data: createdHpaths.length === 1 ? "20261202000000-city001" : "20261202000000-trip001" };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            cityBlockMd = String(body.data);
            return { code: 0, msg: "", data: [{ doOperations: [{ id: "20261202000000-csec001", action: "insert" }] }] };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("type = 'd'") || stmt.includes("type='d'")) {
                if (stmt.includes("custom-lvct-city=")) return { code: 0, msg: "", data: [] };
                return { code: 0, msg: "", data: [{ id: "20261202000000-city001" }] };
            }
            if (stmt.includes("custom-lvct-city-contacts")) {
                return { code: 0, msg: "", data: cityBlockMd ? [{ id: "20261202000000-csec001", markdown: cityBlockMd }] : [] };
            }
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: null };
    };
    setKnownContactDocIds([]);
    const cityRes = await syncCityTopicDocument({
        notebookId: "20261202000000-nb00001",
        city: "上海",
        contacts: [person],
        settings: { notebookName: "🐴 小驴生态", rootPath: "/03-小驴人脉" },
    });
    assert.ok(cityRes?.docId);
    assert.equal(createdHpaths[0], "/03-小驴人脉/城市/上海");
    assert.equal(isKnownContactOrRelatedDoc(cityRes!.docId), true);

    const tripRes = await createTripItineraryDoc("20261202000000-nb00001", {
        city: "上海",
        context: "business",
        contacts: [person],
        date: "2026-12-02",
    }, { notebookName: "🐴 小驴生态", rootPath: "/03-小驴人脉" });
    assert.ok(tripRes?.hpath.startsWith("/03-小驴人脉/出差行程/"));
    assert.equal(isKnownContactOrRelatedDoc(tripRes!.docId), true);
});

test("[UI 回归守卫] DashboardView await 跳转 / QuickRecord / MobileQuickRecord / TrashDrawer / 390px / index.scss / ContactMergeWizard / index.ts", () => {
    const dashSrc = readFileSync(path.join(SRC, "components", "dashboard", "DashboardView.svelte"), "utf8");
    const awaitMatches = dashSrc.match(/await onOpenPeople\(/g) ?? [];
    assert.equal(awaitMatches.length, 6, "DashboardView 6 处跳转必须全部 await onOpenPeople");

    const uiCoordSrc = readFileSync(path.join(SRC, "panels", "ui-coordinator.ts"), "utf8");
    assert.match(uiCoordSrc, /openQuickRecordDialog[\s\S]*?plugin:\s*this,\s*\n\s*person:\s*options\.currentPerson/);

    const mobileQuickSrc = readFileSync(path.join(SRC, "components", "dashboard", "MobileQuickRecordModal.svelte"), "utf8");
    assert.ok(mobileQuickSrc.includes("interactionRecorded"));

    const regionDlgSrc = readFileSync(path.join(SRC, "components", "people", "RegionExplorerDialog.svelte"), "utf8");
    assert.match(regionDlgSrc, /function selectCity[\s\S]*?lastSyncedDocId = ""[\s\S]*?lastTripDocId = ""/);

    const mapSrc = readFileSync(path.join(SRC, "components", "people", "OfflineContactsMap.svelte"), "utf8");
    assert.match(mapSrc, /handlePointerUp[\s\S]*?dragMoved = false/);
    assert.ok(mapSrc.includes('perspective === "hometown"'));

    const trashDrawerSrc = readFileSync(path.join(SRC, "components", "people", "TrashDrawer.svelte"), "utf8");
    assert.ok(trashDrawerSrc.includes("enabled: isMobile"));
    assert.ok(trashDrawerSrc.includes("flex: 1;\n            min-height: 0;\n            max-height: none;"));

    const mergeWizardSrc = readFileSync(path.join(SRC, "components", "people", "ContactMergeWizard.svelte"), "utf8");
    assert.ok(mergeWizardSrc.includes('field !== "birthday"'));
    assert.ok(mergeWizardSrc.includes("heading.offsetParent !== null"));

    const scssSrc = readFileSync(path.join(SRC, "index.scss"), "utf8");
    assert.match(scssSrc, /html\[data-theme-mode="dark"\] \.lvct-workbench__nav-item--active,[\s\S]*?background:\s*transparent;/);

    const indexSrc = readFileSync(path.join(SRC, "index.ts"), "utf8");
    assert.match(indexSrc, /onDataChanged\(reason\?: "sync" \| "overwrite"\)[\s\S]*?reason !== "overwrite"[\s\S]*?triggerCityTopicsAutoRebase/);
});
