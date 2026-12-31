import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { createRequire, registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import type { Plugin } from "siyuan";

if (typeof (globalThis as any).require !== "function") {
    (globalThis as any).require = createRequire(import.meta.url);
}

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

// Mock siyuan transport for service-layer tests in this file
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
                    `export function fetchPost(route,body,callback){globalThis.__lvctR8TestTransport(route,body).then(callback,error=>callback({code:-1,msg:String(error),data:null}));}`
                    + `\nexport function getFrontend(){return "desktop";}`
                    + `\nexport class Plugin{}`
                    + `\nexport class Dialog{constructor(){} destroy(){}}`
                    + `\nexport function getActiveEditor(){return null;}`
                    + `\nexport function openTab(){}`,
                ),
            };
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

Reflect.set(globalThis, "__lvctR8TestTransport", (route: string, body: Record<string, unknown>) => transportHandler(route, body));
test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__lvctR8TestTransport");
});

const {
    emptyPersonProjectsStore,
    addProjectToStore,
    removeProjectFromStore,
    isPersonProjectsDeletedAll,
    normalizePersonProjectsStore,
    normalizePersonProjectsStoreForWrite,
} = await import("../src/domain/projects.ts");
const { addPersonProject, loadPersonProjectsState, PERSON_PROJECTS_STORAGE_KEY } = await import("../src/data/projects.ts");
const { syncProjectsDocSection, PROJECTS_SECTION_ATTR } = await import("../src/services/doc-section.ts");
const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
const { createTrashEntry, normalizeTrashStore } = await import("../src/domain/trash.ts");
const { removeContactToTrash, restoreContactFromTrash } = await import("../src/services/trash.ts");
const { TRASH_STORAGE_KEY } = await import("../src/data/trash.ts");
const { executeContactMerge } = await import("../src/services/duplicate-merge.ts");
const { buildDefaultMergePlan } = await import("../src/domain/duplicate-merge.ts");
const { serializeContactLocationsAttr } = await import("../src/domain/china-regions.ts");
const { MAX_TOPICS_PER_PERSON, normalizeTopicStoreForWrite } = await import("../src/domain/topics.ts");
const { TOPICS_STORAGE_KEY } = await import("../src/data/topics.ts");
const { MAX_GIFT_IDEAS_PER_PERSON, normalizeGiftIdeaStore } = await import("../src/domain/gift-ideas.ts");
const { GIFT_IDEAS_STORAGE_KEY } = await import("../src/data/gift-ideas.ts");
const { MAX_ANNIVERSARIES_PER_PERSON, normalizeAnniversaryStore } = await import("../src/domain/anniversaries.ts");
const { ANNIVERSARIES_STORAGE_KEY } = await import("../src/data/anniversaries.ts");
const { createContactListProjection, listContactPage } = await import("../src/services/contacts.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");
const { bindPeopleProfileStorage } = await import("../src/services/people-profiles.ts");
const { bindContactAliasStorage } = await import("../src/services/contact-aliases.ts");
const { filterPeopleByRegion } = await import("../src/domain/region.ts");
const { alignChannelsWithContact } = await import("../src/domain/person-channels.ts");
const { prepareAiExtraction, extractFromDoc } = await import("../src/services/ai-extract.ts");
const { exportContactsToCsv, parseCsvContacts } = await import("../src/domain/csv-contacts.ts");
const { escapeVcf, parseVcf, serializeVcf } = await import("../src/domain/vcard.ts");
const { emptyDraft, validateDraft } = await import("../src/domain/person.ts");
const { normalizePersonNote } = await import("../src/domain/person-note.ts");
const { FIELD_SPECS } = await import("../src/domain/fields.ts");
const { appendInteractionToDailyNote } = await import("../src/services/diary.ts");

function makeMemoryPlugin(memory = new Map<string, unknown>()): Plugin {
    return {
        async loadData(key: string) {
            return memory.has(key) ? structuredClone(memory.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            memory.set(key, structuredClone(value));
        },
    } as unknown as Plugin;
}

const baseSettings = {
    schemaVersion: 1 as const,
    notebookId: "20261125000000-nb00001",
    hostDocId: "20261125000000-host001",
    dbBlockId: "20261125000000-db00001",
    avId: "20261125000000-av00001",
    fieldMap: Object.fromEntries(FIELD_SPECS.map((f) => [f.key, f.key])),
};

test("P1-1: ui-coordinator.ts openPersonCreatePrefilled 使用正确 prop onSaveExtended 并补齐 onCreated/onClose", () => {
    const uiCoordSrc = fs.readFileSync(path.join(SRC, "panels", "ui-coordinator.ts"), "utf8");
    const fnStart = uiCoordSrc.indexOf("openPersonCreatePrefilled(");
    const fnEnd = uiCoordSrc.indexOf("openQuickRecordDialog(", fnStart);
    const fnBody = uiCoordSrc.slice(fnStart, fnEnd);

    assert.equal(fnBody.includes("onSavedExtended"), false, "不得继续使用拼错的 onSavedExtended");
    assert.ok(fnBody.includes("onSaveExtended:"), "必须传入正确的 onSaveExtended 回调");
    assert.ok(fnBody.includes("onCreated:"), "必须传入必填的 onCreated 回调");
    assert.ok(fnBody.includes("onClose:"), "必须传入 onClose 回调以正常关闭弹窗");
});

test("P1-2: 删除最后一个协作项目写入 deletedAll 墓碑，正文删块失败后绝不从旧文档复活", async () => {
    const docId = "20261125000000-per0001";
    let store = emptyPersonProjectsStore();
    const item = {
        id: "proj-last-1",
        personDocId: docId,
        title: "待删除协作项目",
        status: "active" as const,
        createdAt: 1000,
        updatedAt: 1000,
    };
    store = addProjectToStore(store, item);
    assert.equal(isPersonProjectsDeletedAll(store, docId), false);

    store = removeProjectFromStore(store, docId, item.id);
    assert.equal(store.projects[docId], undefined);
    assert.equal(isPersonProjectsDeletedAll(store, docId), true);

    const roundTripped = normalizePersonProjectsStoreForWrite(normalizePersonProjectsStore(store));
    assert.equal(isPersonProjectsDeletedAll(roundTripped, docId), true);

    // 真实服务模拟：正文块中仍残存旧项目（删块失败），loadPersonProjects 绝不能复活已删项目
    const memory = new Map<string, unknown>();
    const staleDocBlockId = "20261125000000-blk0001";
    const staleMarkdown = `## 🧩 协作项目与主题\n\n- 🚀 **待删除协作项目** \`[进行中]\` <!-- id:proj-last-1 -->\n{: ${PROJECTS_SECTION_ATTR}="1"}`;
    let failBlockWrite = false;
    transportHandler = async (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes(`id = '${docId}'`)) return { code: 0, msg: "", data: [{ id: docId }] };
            if (stmt.includes(PROJECTS_SECTION_ATTR)) {
                return { code: 0, msg: "", data: [{ id: staleDocBlockId, markdown: staleMarkdown }] };
            }
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/updateBlock" || route === "/api/block/deleteBlock") {
            if (failBlockWrite) return { code: -1, msg: "模拟正文删块失败", data: null };
            return { code: 0, msg: "", data: [{ doOperations: [{ id: staleDocBlockId }] }] };
        }
        return { code: 0, msg: "", data: null };
    };

    const plugin = {
        ...makeMemoryPlugin(memory),
        lifecycleToken: { isAlive: () => true, invalidate() {}, onDispose() {} },
        ...contactFacadeMethods,
    } as any;

    await plugin.addPersonProject(item);
    failBlockWrite = true;
    const afterRemove = await plugin.removePersonProject(docId, item.id);
    assert.deepEqual(afterRemove, []);

    const state = await loadPersonProjectsState(plugin, docId);
    assert.equal(state.deletedAll, true);
    assert.equal(state.docSyncPending, true, "正文删块失败必须记录 docSyncPending 待对账状态");

    const reloaded = await plugin.loadPersonProjects(docId);
    assert.deepEqual(reloaded, [], "再次打开人物时绝不能从旧正文块复活已删项目");

    // 显式确认非严格 syncProjectsDocSection 返回明确告警与待对账状态
    const syncRes = await syncProjectsDocSection(plugin, docId, { items: [] });
    assert.equal(syncRes.synced, false);
    assert.equal(syncRes.docSyncPending, true);
    assert.match(syncRes.warning ?? "", /待对账/);
});

test("P1-3: 重名合并超容量上限时无损保留主次双方去重谈资与礼物点子，不丢失唯一记录", async () => {
    const primaryDocId = "20261125000000-pri0001";
    const secondaryDocId = "20261125000000-sec0001";
    const primaryItemId = "row-pri";
    const secondaryItemId = "row-sec";

    const memory = new Map<string, unknown>();
    memory.set(TOPICS_STORAGE_KEY, {
        schemaVersion: 1,
        topics: {
            [primaryDocId]: Array.from({ length: MAX_TOPICS_PER_PERSON }, (_, i) => ({
                id: `pri-top-${i}`,
                text: `主谈资 ${i}`,
                createdAt: 1000 + i,
            })),
            [secondaryDocId]: [
                { id: "sec-top-unique", text: "次人物唯一核心谈资", createdAt: 2000 },
                { id: "sec-top-dup", text: "主谈资 0", createdAt: 2001 },
            ],
        },
    });
    memory.set(GIFT_IDEAS_STORAGE_KEY, {
        schemaVersion: 1,
        ideas: {
            [primaryDocId]: Array.from({ length: MAX_GIFT_IDEAS_PER_PERSON }, (_, i) => ({
                id: `pri-gift-${i}`,
                personDocId: primaryDocId,
                type: "idea",
                status: "idea",
                title: `主礼物 ${i}`,
                createdAt: 1000 + i,
                updatedAt: 1000 + i,
            })),
            [secondaryDocId]: [
                {
                    id: "sec-gift-unique",
                    personDocId: secondaryDocId,
                    type: "preference",
                    status: "idea",
                    title: "次人物唯一礼物偏好-抹茶",
                    createdAt: 2000,
                    updatedAt: 2000,
                },
            ],
        },
    });
    memory.set(ANNIVERSARIES_STORAGE_KEY, {
        schemaVersion: 1,
        anniversaries: {
            [primaryDocId]: Array.from({ length: MAX_ANNIVERSARIES_PER_PERSON }, (_, i) => ({
                id: `pri-anniv-${i}`,
                personDocId: primaryDocId,
                title: `纪念日 ${i}`,
                category: "other",
                date: "2020-01-01",
                isLunar: false,
                remindDaysBefore: 7,
                remindDisabled: false,
                createdAt: 1000 + i,
                updatedAt: 1000 + i,
            })),
            [secondaryDocId]: [
                {
                    id: "sec-anniv-unique",
                    personDocId: secondaryDocId,
                    title: "次人物唯一周年纪念",
                    category: "work",
                    date: "2021-06-18",
                    isLunar: false,
                    remindDaysBefore: 7,
                    remindDisabled: false,
                    createdAt: 2000,
                    updatedAt: 2000,
                },
            ],
        },
    });

    let rows = [
        {
            id: primaryItemId,
            cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: primaryDocId, content: "张三" } } }],
        },
        {
            id: secondaryItemId,
            cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: secondaryDocId, content: "张三" } } }],
        },
    ];
    transportHandler = async (route, body) => {
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows,
                    },
                },
            };
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            const out: Record<string, string> = {};
            if (rows.some((r) => r.id === primaryItemId)) out[primaryDocId] = primaryItemId;
            if (rows.some((r) => r.id === secondaryItemId)) out[secondaryDocId] = secondaryItemId;
            return { code: 0, msg: "", data: out };
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            const ids = (body.srcIDs as string[]) ?? [];
            rows = rows.filter((r) => !ids.includes(r.id));
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/setAttributeViewBlockAttr" || route === "/api/sqlite/flushTransaction") {
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            const rootId = stmt.match(/WHERE id = '(\d{14}-[0-9a-z]{7})' AND type = 'd'/)?.[1];
            if (rootId) return { code: 0, msg: "", data: [{ id: rootId }] };
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: null };
    };

    const plugin = makeMemoryPlugin(memory);
    const primary = { ...emptyDraft(), docId: primaryDocId, itemId: primaryItemId, name: "张三", relatedItemIds: [] };
    const secondary = { ...emptyDraft(), docId: secondaryDocId, itemId: secondaryItemId, name: "张三", relatedItemIds: [] };
    const result = await executeContactMerge(plugin, baseSettings, buildDefaultMergePlan(primary, secondary));

    assert.equal(result.migrated.topics, 1);
    assert.equal(result.migrated.giftIdeas, 1);
    assert.equal(result.migrated.anniversaries, 1);

    const topicsAfter = normalizeTopicStoreForWrite(memory.get(TOPICS_STORAGE_KEY));
    assert.equal(topicsAfter.topics[primaryDocId].length, MAX_TOPICS_PER_PERSON + 1);
    assert.ok(topicsAfter.topics[primaryDocId].some((t) => t.id === "sec-top-unique"));
    assert.equal(topicsAfter.topics[secondaryDocId], undefined);

    const giftsAfter = normalizeGiftIdeaStore(memory.get(GIFT_IDEAS_STORAGE_KEY));
    assert.equal(giftsAfter.ideas[primaryDocId].length, MAX_GIFT_IDEAS_PER_PERSON + 1);
    assert.ok(giftsAfter.ideas[primaryDocId].some((g) => g.id === "sec-gift-unique"));
    assert.equal(giftsAfter.ideas[secondaryDocId], undefined);

    const annivAfter = normalizeAnniversaryStore(memory.get(ANNIVERSARIES_STORAGE_KEY));
    assert.equal(annivAfter.anniversaries[primaryDocId].length, MAX_ANNIVERSARIES_PER_PERSON + 1);
    assert.ok(annivAfter.anniversaries[primaryDocId].some((a) => a.id === "sec-anniv-unique"));
});

test("P1-4: 回收站恢复校验 documentExists 拒绝物理已删文档，且恢复时同步重建双向 related 关系", async () => {
    const docA = "20261125000000-per000a";
    const docB = "20261125000000-per000b";
    const itemA = "row-a-old";
    const itemB = "row-b";
    const itemANew = "row-a-new";

    const snapPerson = { ...emptyDraft(), docId: docA, itemId: itemA, name: "甲", relatedItemIds: [itemB], avatar: "assets/a.png" };
    const entry = createTrashEntry(snapPerson, 1000, [docB]);
    assert.deepEqual(entry.snapshot.relatedDocIds, [docB]);
    assert.deepEqual(entry.snapshot.relatedItemIds, [itemB]);
    assert.equal(entry.snapshot.avatar, "assets/a.png");

    const normalized = normalizeTrashStore({ schemaVersion: 1, entries: [entry] });
    assert.deepEqual(normalized.entries[0].snapshot.relatedDocIds, [docB]);
    assert.deepEqual(normalized.entries[0].snapshot.relatedItemIds, [itemB]);
    assert.equal(normalized.entries[0].snapshot.avatar, "assets/a.png");

    // 1. 物理已删文档拒绝恢复绑定 AV
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    let docAExists = false;
    let bindCalls = 0;
    let boundA = false;
    let relatedA: string[] = [];
    let relatedB: string[] = [];

    const buildRows = () => {
        const rows = [
            {
                id: itemB,
                cells: [
                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: docB, content: "乙" } } },
                    { valueType: "relation", value: { keyID: "related", type: "relation", relation: { blockIDs: relatedB } } },
                ],
            },
        ];
        if (boundA) {
            rows.push({
                id: itemANew,
                cells: [
                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: docA, content: "甲" } } },
                    { valueType: "relation", value: { keyID: "related", type: "relation", relation: { blockIDs: relatedA } } },
                ],
            });
        }
        return rows;
    };

    transportHandler = async (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes(`id = '${docA}'`)) return { code: 0, msg: "", data: docAExists ? [{ id: docA }] : [] };
            if (stmt.includes(`id = '${docB}'`)) return { code: 0, msg: "", data: [{ id: docB }] };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: { view: { columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })), rows: buildRows() } },
            };
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            const ids = (body.blockIDs as string[]) ?? [];
            const out: Record<string, string> = {};
            if (ids.includes(docB)) out[docB] = itemB;
            if (ids.includes(docA) && boundA) out[docA] = itemANew;
            return { code: 0, msg: "", data: out };
        }
        if (route === "/api/av/addAttributeViewBlocks") {
            bindCalls += 1;
            boundA = true;
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            boundA = false;
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/setAttributeViewBlockAttr") {
            if (body.keyID === "related" && body.itemID === itemANew) {
                relatedA = [...(body.value as any).relation.blockIDs];
                // 模拟思源内核自动双向回链
                if (relatedA.includes(itemB) && !relatedB.includes(itemANew)) relatedB.push(itemANew);
            }
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };

    // 模拟 B->A 单向记录时移入回收站，也能捕获 docB
    boundA = true;
    relatedB = [itemA];
    invalidateRoster();
    await removeContactToTrash(plugin, baseSettings, { ...emptyDraft(), docId: docA, itemId: itemA, name: "甲", relatedItemIds: [] });
    const storedTrash = memory.get(TRASH_STORAGE_KEY) as { entries: Array<{ id: string; snapshot: { relatedDocIds?: string[] } }> };
    assert.deepEqual(storedTrash.entries[0].snapshot.relatedDocIds, [docB]);

    // 物理删档时拒绝恢复绑定
    docAExists = false;
    relatedB = [];
    await assert.rejects(() => restoreContactFromTrash(plugin, baseSettings, storedTrash.entries[0].id), /已不存在|物理删除/);
    assert.equal(bindCalls, 0, "文档不存在时不得调用 bindDocsAsRows 绑定空文档 ID");

    // 恢复文档后，重绑新 itemId 并同步恢复双向关联
    docAExists = true;
    const restored = await restoreContactFromTrash(plugin, baseSettings, storedTrash.entries[0].id);
    assert.equal(restored.itemId, itemANew);
    assert.deepEqual(relatedA, [itemB]);
    assert.ok(relatedB.includes(itemANew));
});

test("P1-5: listContactPage 与 createContactListProjection 投影 custom-lv-locations 与 custom-lvct-channels 供地区筛选命中", async () => {
    invalidateRoster();
    const docId = "20261125000000-loc0001";
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    const disposeProfiles = bindPeopleProfileStorage(plugin);
    const disposeAliases = bindContactAliasStorage(plugin);
    try {
        const locAttr = serializeContactLocationsAttr({
            resident: { kind: "resident", provinceCode: "510000", provinceName: "四川省", cityCode: "510100", cityName: "成都市", districtCode: "510107", districtName: "武侯区" },
        });
        const chanAttr = encodeURIComponent(JSON.stringify([
            { id: "ch-1", type: "address", label: "办公地址", value: "四川省成都市高新区天府大道" },
        ]));
        transportHandler = async (route, body) => {
            if (route === "/api/av/renderAttributeView") {
                return {
                    code: 0,
                    msg: "",
                    data: {
                        view: {
                            columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                            rows: [
                                {
                                    id: "row-loc-1",
                                    cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: docId, content: "蓉城联系人" } } }],
                                },
                            ],
                            rowCount: 1,
                        },
                    },
                };
            }
            if (route === "/api/query/sql") {
                const stmt = String(body.stmt ?? "");
                if (stmt.includes("custom-lv-locations")) {
                    return {
                        code: 0,
                        msg: "",
                        data: [{ id: docId, ial: `{: id="${docId}" custom-lv-locations="${locAttr}" custom-lvct-channels="${chanAttr}"}` }],
                    };
                }
                return { code: 0, msg: "", data: [] };
            }
            return { code: 0, msg: "", data: null };
        };

        const project = createContactListProjection();
        const page = await listContactPage(baseSettings, 1, 50, "", { project });
        assert.equal(page.people.length, 1);
        assert.equal(page.people[0].locations?.resident?.cityName, "成都市");
        assert.equal(page.people[0].channels?.[0]?.value, "四川省成都市高新区天府大道");
        const filtered = filterPeopleByRegion(page.people, "成都");
        assert.equal(filtered.length, 1, "RegionPicker 录入的省市区必须可被名册地区筛选命中");
    } finally {
        disposeProfiles();
        disposeAliases();
    }
});

test("P1-6: alignChannelsWithContact 更新已变更的主电话/邮箱，且 PersonDetail 强制刷新通讯条目", () => {
    const initial = alignChannelsWithContact({ phone: "13800001111", email: "old@example.com" }, []);
    assert.equal(initial[0].value, "13800001111");

    const updated = alignChannelsWithContact({ phone: "13900002222", email: "new@example.com" }, initial);
    assert.equal(updated.find((c) => c.type === "phone" && c.isPrimary)?.value, "13900002222");
    assert.equal(updated.find((c) => c.type === "email" && c.isPrimary)?.value, "new@example.com");

    const detailSrc = fs.readFileSync(path.join(SRC, "components", "people", "PersonDetail.svelte"), "utf8");
    assert.equal(detailSrc.includes("if (raw.length > 0 || channels.length === 0)"), false, "loadChannels 不得跳过更新");
    const refreshMatch = detailSrc.match(/async function refreshAfterEdit\(\)\s*\{[\s\S]*?\n    \}/);
    assert.ok(refreshMatch?.[0].includes("await loadChannels()"), "refreshAfterEdit 必须刷新通讯条目");
});

test("P1-7: 设置与 LvctDialog 弹窗限高 min(86vh, 760px) 且统一默认主色为陶土橙", () => {
    const tokensSrc = fs.readFileSync(path.join(SRC, "style", "_tokens.scss"), "utf8");
    const indexScss = fs.readFileSync(path.join(SRC, "index.scss"), "utf8");

    assert.equal(tokensSrc.includes("#4F46E5"), false, "默认主色不得残留紫靛 #4F46E5");
    assert.equal(tokensSrc.includes("#8B5CF6"), false, "默认渐变不得残留紫色 #8B5CF6");
    assert.match(tokensSrc, /--lv-brand:\s*#C2410C/);
    assert.match(indexScss, /\.lvct-dialog-panel\s*\{[\s\S]*?max-height:\s*min\(86vh,\s*760px\)/);
    assert.match(indexScss, /\.b3-dialog__container:not\(\.lvct-fullscreen\):not\(\.lvct-mobile-dialog\)\s*\{[\s\S]*?max-height:\s*min\(86vh,\s*760px\)\s*!important/);
});

test("P1-8: AI 外发严格直连预检展示的 /api/ai/chat，不暗中改道 lv_ai_shared_config", async () => {
    const docId = "20261125000000-aidoc01";
    const calls: string[] = [];
    transportHandler = async (route) => {
        calls.push(route);
        if (route === "/api/export/exportMdContent") {
            return { code: 0, msg: "", data: { hPath: "/测试", content: "张三今天来访。" } };
        }
        if (route === "/api/ai/chat") {
            return { code: 0, msg: "", data: '{"version":2,"people":[{"name":"张三","evidence":"张三"}]}' };
        }
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: [{ id: "row-ai-1", cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: "20261125000000-per0001", content: "张三" } } }] }],
                    },
                },
            };
        }
        return { code: 0, msg: "", data: null };
    };
    const preflight = await prepareAiExtraction(baseSettings, docId);
    assert.equal(preflight.endpoint, "/api/ai/chat");
    await extractFromDoc(baseSettings, docId, { preflight, confirmed: true });
    assert.ok(calls.includes("/api/ai/chat"));
    const aiExtractSrc = fs.readFileSync(path.join(SRC, "services", "ai-extract.ts"), "utf8");
    assert.equal(aiExtractSrc.includes("lvAi.chat"), false, "不得暗中绕道 lvAi 外部网关");
});

test("P2-9: 全部 P2 细节修复回归验证", async () => {
    // 1. 人物独立备注空白/CRLF 标准化
    assert.equal(normalizePersonNote("  第一行\r\n第二行  "), "第一行\n第二行");
    const detailSrc = fs.readFileSync(path.join(SRC, "components", "people", "PersonDetail.svelte"), "utf8");
    assert.ok(detailSrc.includes("personNoteDirty"));

    // 2. CSV 往返保留网站列
    const csv = exportContactsToCsv([
        { ...emptyDraft(), docId: "20261125000000-csv0001", itemId: "item-1", name: "测试", website: "https://xiaolv.dev", relatedItemIds: [] },
    ]);
    const parsedCsv = parseCsvContacts(csv);
    assert.equal(parsedCsv[0].website, "https://xiaolv.dev");

    // 3. vCard 单 CR 换行统一转义防截断
    assert.equal(escapeVcf("行1\r行2\r\n行3\n行4"), "行1\\n行2\\n行3\\n行4");
    const vcf = serializeVcf([{ ...emptyDraft(), name: "CR测试", note: "第一段\r第二段" }]);
    const parsedVcf = parseVcf(vcf);
    assert.equal(parsedVcf[0].note, "第一段\n第二段");

    // 4. validateDraft 支持斜杠姓名 & addPersonProject 兜底生成非空 id
    assert.deepEqual(validateDraft({ ...emptyDraft(), name: "张三 / CTO" }), []);
    const projPlugin = makeMemoryPlugin();
    const addedProj = await addPersonProject(projPlugin, {
        id: "",
        personDocId: "20261125000000-per0001",
        title: "无ID兜底项目",
        status: "active",
        createdAt: 1000,
        updatedAt: 1000,
    });
    assert.equal(addedProj.length, 1);
    assert.ok(addedProj[0].id.startsWith("proj-"));

    // 5. SettingsView 去 IDEA-06 & revision 空值保护
    const settingsSrc = fs.readFileSync(path.join(SRC, "components", "SettingsView.svelte"), "utf8");
    assert.equal(settingsSrc.includes("IDEA-06"), false);
    assert.ok(settingsSrc.includes("latest?.revision"));
    const wbSrc = fs.readFileSync(path.join(SRC, "components", "Workbench.svelte"), "utf8");
    assert.ok(wbSrc.includes("updated?.revision"));

    // 6. 390x844 移动顶栏搜索框换行单列化 & onunload 清理 closeguard
    const indexScss = fs.readFileSync(path.join(SRC, "index.scss"), "utf8");
    assert.match(indexScss, /\.lvct-workbench__header-actions\s*\{[\s\S]*?flex:\s*1 0 100%/);
    const uiCoordSrc = fs.readFileSync(path.join(SRC, "panels", "ui-coordinator.ts"), "utf8");
    assert.ok(uiCoordSrc.includes("disposeActiveCloseGuards()"));

    // 7. diary.ts 绝不无参调用 createDailyNote({})
    const prevChunks = (globalThis as any).__LV_KIT_CHUNKS__;
    const compassSrc = fs.readFileSync(path.join(ROOT, "public", "lv-kit-compass.js"), "utf8");
    const compassCtx: any = {
        console,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        Promise,
        Error,
        TypeError,
        Object,
        Array,
        Map,
        Set,
        JSON,
        Math,
        Date,
        RegExp,
        Number,
        String,
        Boolean,
        Symbol,
        URL,
        CustomEvent: class { type: string; detail: any; constructor(type: string, init?: any) { this.type = type; this.detail = init?.detail; } },
        Event: class { type: string; constructor(type: string) { this.type = type; } },
    };
    compassCtx.globalThis = compassCtx;
    compassCtx.window = compassCtx;
    vm.createContext(compassCtx);
    vm.runInContext(compassSrc, compassCtx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, "public", "lv-kit-compass-daily.js"), "utf8"), compassCtx);
    (globalThis as any).__LV_KIT_CHUNKS__ = {
        ...(prevChunks || {}),
        "lv-kit-compass": compassCtx.__LV_KIT_CHUNKS__["lv-kit-compass"],
        "lv-kit-compass-daily": compassCtx.__LV_KIT_CHUNKS__["lv-kit-compass-daily"],
    };

    const today = new Date();
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const todayCompact = todayKey.replace(/-/g, "");
    const dailyCalls: unknown[] = [];
    transportHandler = async (route, body) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: "20261125000000-open001", name: "工作本", closed: false }] } };
        }
        if (route === "/api/notebook/getNotebookConf") {
            return { code: 0, msg: "", data: { conf: { dailyNoteSavePath: '/daily/{{now | date "2006/01/02"}}' } } };
        }
        if (route === "/api/filetree/getIDsByHPath") {
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/filetree/createDailyNote") {
            dailyCalls.push(body);
            if (!body.notebook) return { code: -1, msg: "Field [notebook] is required", data: null };
            return { code: 0, msg: "", data: `${todayCompact}000000-daily01` };
        }
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        if (route === "/api/block/appendBlock" || route === "/api/block/insertBlock") {
            return { code: 0, msg: "", data: [{ doOperations: [{ id: "20261125000000-blk0009", action: "insert" }] }] };
        }
        return { code: 0, msg: "", data: null };
    };
    try {
        const diaryRes = await appendInteractionToDailyNote("20261125000000-nb00001", {
            personDocId: "20261125000000-per0001",
            personName: "张三",
            localDate: todayKey,
            note: "测试日记对齐",
        });
        assert.ok(diaryRes?.dailyDocId);
        assert.ok(dailyCalls.every((c: any) => typeof c.notebook === "string" && c.notebook.length > 0), "绝不能发出无 notebook 的 createDailyNote 请求");
    } finally {
        if (prevChunks === undefined) delete (globalThis as any).__LV_KIT_CHUNKS__;
        else (globalThis as any).__LV_KIT_CHUNKS__ = prevChunks;
    }
});
