import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as sass from "sass";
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
                    `export function fetchPost(route,body,callback){globalThis.__lvctFinalFixTransport(route,body).then(callback,error=>callback({code:-1,msg:String(error),data:null}));}`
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

Reflect.set(globalThis, "__lvctFinalFixTransport", (route: string, body: Record<string, unknown>) => transportHandler(route, body));
test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__lvctFinalFixTransport");
});

const { emptyDraft } = await import("../src/domain/person.ts");
const { FIELD_SPECS } = await import("../src/domain/fields.ts");
const { TRASH_STORAGE_KEY } = await import("../src/data/trash.ts");
const { createTrashEntry, MAX_TRASH_ENTRIES, TrashCapacityError, TrashRestoreLocationPersistError } = await import("../src/domain/trash.ts");
const { listTrash, removeContactToTrash, removeContactsToTrash, restoreContactFromTrash } = await import("../src/services/trash.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");
const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");

function makeMemoryPlugin(store = new Map<string, unknown>()): Plugin {
    return {
        async loadData(key: string) {
            return store.has(key) ? structuredClone(store.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            store.set(key, structuredClone(value));
        },
    } as unknown as Plugin;
}

const baseSettings = {
    schemaVersion: 1 as const,
    notebookId: "20261127000000-nb00001",
    hostDocId: "20261127000000-host001",
    dbBlockId: "20261127000000-db00001",
    avId: "20261127000000-av00001",
    fieldMap: {
        birthday: "birthday",
        lunarBirthday: "lunarBirthday",
        phone: "phone",
        email: "email",
        wechat: "wechat",
        website: "website",
        group: "group",
        tags: "tags",
        related: "related",
    },
};

test("C182 非归档移除解绑失败：撤回本次脏快照并按原样恢复旧快照", async () => {
    const docId = "20261127000000-roll001";
    const person = {
        ...emptyDraft(),
        docId,
        itemId: "row-roll",
        name: "回滚甲",
        phone: "13800138010",
        relatedItemIds: [],
    };
    const oldEntry = createTrashEntry(person, Date.now() - 60_000);
    const memory = new Map<string, unknown>();
    memory.set(TRASH_STORAGE_KEY, { schemaVersion: 1, entries: [oldEntry] });
    const plugin = makeMemoryPlugin(memory);
    transportHandler = async (route) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((field: any) => ({ id: field.key, name: field.nameZh, type: field.type })),
                        rows: [{
                            id: "row-roll",
                            cells: [
                                { valueType: "block", value: { keyID: "name", type: "block", block: { id: docId, content: "回滚甲" } } },
                            ],
                        }],
                    },
                },
            };
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            return { code: -1, msg: "injected unbind failure", data: null };
        }
        return { code: 0, msg: "", data: null };
    };
    await assert.rejects(
        () => removeContactToTrash(plugin, baseSettings as any, person),
        /移除结果未知/,
    );
    const entries = await listTrash(plugin);
    assert.equal(entries.length, 1, "解绑失败后仍需保留原快照保障");
    assert.equal(entries[0].removedAt, oldEntry.removedAt, "旧快照按原样恢复，不保留本次新增的脏快照");
    assert.equal(entries[0].id, oldEntry.id);
});

test("P1-A: removeContactsToTrash 批量移入 30 天回收站并支持一键恢复原资料与双向关联", async () => {
    const docA = "20261127000000-per000a";
    const docB = "20261127000000-per000b";
    const docC = "20261127000000-per000c";
    const itemA = "row-a-old";
    const itemANew = "row-a-restored";
    const itemB = "row-b-old";
    const itemC = "row-c-stay";

    let boundA = true;
    let boundB = true;
    let currentItemA = itemA;
    let phoneA = "13800138001";
    let groupA = "朋友";
    let tagsA = ["重点"];
    let relatedA: string[] = [itemC];
    let relatedB: string[] = [];
    let relatedC: string[] = [itemA];
    const unbindBatches: string[][] = [];
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);

    const buildRows = () => {
        const rows: any[] = [
            {
                id: itemC,
                cells: [
                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: docC, content: "丙（保留）" } } },
                    { valueType: "relation", value: { keyID: "related", type: "relation", relation: { blockIDs: relatedC } } },
                ],
            },
        ];
        if (boundA) {
            rows.push({
                id: currentItemA,
                cells: [
                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: docA, content: "张一号" } } },
                    { valueType: "phone", value: { keyID: "phone", type: "phone", phone: { content: phoneA } } },
                    { valueType: "mSelect", value: { keyID: "group", type: "mSelect", mSelect: groupA ? [{ content: groupA }] : [] } },
                    { valueType: "mSelect", value: { keyID: "tags", type: "mSelect", mSelect: tagsA.map((content) => ({ content })) } },
                    { valueType: "relation", value: { keyID: "related", type: "relation", relation: { blockIDs: relatedA } } },
                ],
            });
        }
        if (boundB) {
            rows.push({
                id: itemB,
                cells: [
                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: docB, content: "张二号" } } },
                    { valueType: "phone", value: { keyID: "phone", type: "phone", phone: { content: "13900139002" } } },
                    { valueType: "relation", value: { keyID: "related", type: "relation", relation: { blockIDs: relatedB } } },
                ],
            });
        }
        return rows;
    };

    transportHandler = async (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes(docA)) return { code: 0, msg: "", data: [{ id: docA }] };
            if (stmt.includes(docB)) return { code: 0, msg: "", data: [{ id: docB }] };
            if (stmt.includes(docC)) return { code: 0, msg: "", data: [{ id: docC }] };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: buildRows(),
                    },
                },
            };
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            const srcIDs = (body.srcIDs as string[]) ?? [];
            unbindBatches.push([...srcIDs]);
            if (srcIDs.includes(currentItemA)) boundA = false;
            if (srcIDs.includes(itemB)) boundB = false;
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            const ids = (body.blockIDs as string[]) ?? [];
            const out: Record<string, string> = {};
            if (ids.includes(docC)) out[docC] = itemC;
            if (ids.includes(docA) && boundA) out[docA] = currentItemA;
            if (ids.includes(docB) && boundB) out[docB] = itemB;
            return { code: 0, msg: "", data: out };
        }
        if (route === "/api/av/addAttributeViewBlocks") {
            const srcs = (body.srcs as Array<{ id: string }>) ?? [];
            if (srcs.some((s) => s.id === docA)) {
                boundA = true;
                currentItemA = itemANew;
                phoneA = "";
                groupA = "";
                tagsA = [];
                relatedA = [];
            }
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/setAttributeViewBlockAttr") {
            if (body.itemID === itemANew) {
                const val = body.value as Record<string, any>;
                if (body.keyID === "phone") phoneA = val?.phone?.content ?? "";
                if (body.keyID === "group") groupA = val?.mSelect?.[0]?.content ?? "";
                if (body.keyID === "tags") tagsA = (val?.mSelect ?? []).map((o: { content: string }) => o.content);
                if (body.keyID === "related") {
                    relatedA = [...(val?.relation?.blockIDs ?? [])];
                    if (relatedA.includes(itemC) && !relatedC.includes(itemANew)) relatedC.push(itemANew);
                }
            }
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };

    invalidateRoster();
    const personA = { ...emptyDraft(), docId: docA, itemId: itemA, name: "张一号", phone: "13800138001", group: "朋友", tags: ["重点"], relatedItemIds: [] };
    const personB = { ...emptyDraft(), docId: docB, itemId: itemB, name: "张二号", phone: "13900139002", relatedItemIds: [] };

    const removed = await removeContactsToTrash(plugin, baseSettings, [personA, personB, personA]);
    assert.equal(removed, 2, "重复选择应去重后批量移除 2 人");
    assert.deepEqual(unbindBatches, [[itemA, itemB]], "应批量解绑两个 AV 行");
    assert.equal(boundA, false);
    assert.equal(boundB, false);

    const trashEntries = await listTrash(plugin);
    assert.equal(trashEntries.length, 2, "回收站必须完整保留批量移除的 2 位联系人");
    const entryA = trashEntries.find((e) => e.docId === docA)!;
    const entryB = trashEntries.find((e) => e.docId === docB)!;
    assert.ok(entryA && entryB);
    assert.equal(entryA.snapshot.phone, "13800138001");
    assert.equal(entryA.snapshot.group, "朋友");
    assert.deepEqual(entryA.snapshot.tags, ["重点"]);
    assert.deepEqual(entryA.snapshot.relatedDocIds, [docC]);
    assert.ok(entryA.expiresAt > entryA.removedAt);
    assert.ok(memory.has(TRASH_STORAGE_KEY));

    // 一键恢复张一号，校验快照字段和与丙的双向关系恢复
    relatedC = [];
    const restored = await restoreContactFromTrash(plugin, baseSettings, entryA.id);
    assert.equal(restored.docId, docA);
    assert.equal(restored.itemId, itemANew);
    assert.deepEqual(relatedA, [itemC]);
    assert.ok(relatedC.includes(itemANew));

    const remainingTrash = await listTrash(plugin);
    assert.equal(remainingTrash.length, 1);
    assert.equal(remainingTrash[0].docId, docB);
});

function installArchiveTransport(options: { moveResponseLost?: boolean; rejectPostMoveRead?: boolean; archiveIntoNested?: boolean }) {
    const settings = { ...baseSettings, notebookName: "小驴人脉", rootPath: "/03-小驴人脉" };
    const docId = "20261127000000-arc0001";
    const itemId = "row-arc";
    const dupDocId = "20261127000000-dup0001";
    const dupItemId = "row-dup";
    const parentId = "20261127000000-parent1";
    const folderId = "20261127000000-folder1";
    const name = "归档甲";
    const originalPath = `/${parentId}/${docId}.sy`;
    let parentPath = `/${parentId}.sy`;
    let parentHPath = "/03-小驴人脉/人物档案";
    const folderPath = `/${folderId}.sy`;
    const folderHPath = "/03-小驴人脉/已删除人脉";
    const docHPathHome = () => `${parentHPath}/${name}`;
    let docPath = originalPath;
    let docHPath = docHPathHome();
    let bound = true;
    let readRejectCount = 0;
    let unbindCalls = 0;
    let moveCalls = 0;
    const flags = { restoreToWrongParent: false, restoreRenameOnParentCollision: false, parentMissing: false, failRelation: false, failBoundMapOnce: false, failFolderMoveOnce: false };
    const relations = new Map<string, string[]>([[dupItemId, []], [itemId, []]]);

    const rowFor = (id: string) => {
        if (id === docId) return { id: docId, box: settings.notebookId, path: docPath, hpath: docHPath };
        if (id === dupDocId) return { id: dupDocId, box: settings.notebookId, path: `/${dupDocId}.sy`, hpath: `/03-小驴人脉/${name}` };
        if (id === parentId) return flags.parentMissing ? null : { id: parentId, box: settings.notebookId, path: parentPath, hpath: parentHPath };
        if (id === folderId) return { id: folderId, box: settings.notebookId, path: folderPath, hpath: folderHPath };
        return null;
    };
    const applyMove = (toPath: string) => {
        if (toPath === folderPath) {
            if (options.archiveIntoNested) {
                docPath = `/${folderId}/20261127000000-sub0001/${docId}.sy`;
                docHPath = `${folderHPath}/子层/${name}`;
            } else {
                docPath = `/${folderId}/${docId}.sy`;
                docHPath = `${folderHPath}/${name}`;
            }
            return true;
        }
        if (toPath === parentPath) {
            if (flags.restoreToWrongParent) {
                docPath = `/${docId}.sy`;
                docHPath = `/${name}`;
            } else {
                docPath = `${parentPath.replace(/\.sy$/, "")}/${docId}.sy`;
                docHPath = flags.restoreRenameOnParentCollision ? `${docHPathHome()} (1)` : docHPathHome();
            }
            return true;
        }
        if (toPath === "/") {
            docPath = `/${docId}.sy`;
            docHPath = `/${name}`;
            return true;
        }
        return false;
    };

    transportHandler = async (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            if (readRejectCount > 0) {
                readRejectCount -= 1;
                return { code: -1, msg: "injected post-move read rejection", data: null };
            }
            const stmt = String(body.stmt ?? "");
            // 合并迁移会读取人物文档内受控区块（事实/补充资料/备注）：无标记块时严格返回空行
            if (/FROM blocks WHERE root_id\s*=/i.test(stmt)) {
                return { code: 0, msg: "", data: [] };
            }
            const hpathMatch = /hpath='([^']+)'/.exec(stmt);
            if (hpathMatch) {
                const row = [parentHPath, folderHPath, docHPathHome()].includes(hpathMatch[1]) ? rowFor(hpathMatch[1] === parentHPath ? parentId : hpathMatch[1] === folderHPath ? folderId : docId) : null;
                return { code: 0, msg: "", data: row ? [row] : [] };
            }
            const idMatch = /id\s*=\s*'([^']+)'/.exec(stmt);
            const row = idMatch ? rowFor(idMatch[1]) : null;
            return { code: 0, msg: "", data: row ? [row] : [] };
        }
        if (route === "/api/filetree/moveDocs") {
            moveCalls += 1;
            const toPath = String(body.toPath ?? "");
            if (flags.failFolderMoveOnce && toPath === folderPath) {
                flags.failFolderMoveOnce = false;
                return { code: -1, msg: "injected folder move failure", data: null };
            }
            if (!applyMove(toPath)) return { code: -1, msg: "invalid target", data: null };
            if (toPath === folderPath && options.rejectPostMoveRead) readRejectCount = 1;
            if (toPath === folderPath && options.moveResponseLost) return { code: -1, msg: "response lost after move", data: null };
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/renderAttributeView") {
            const rows: any[] = [{
                id: dupItemId,
                cells: [
                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: dupDocId, content: name } } },
                    { valueType: "phone", value: { keyID: "phone", type: "phone", phone: { content: "13800138009" } } },
                    { valueType: "relation", value: { keyID: "related", type: "relation", relation: { blockIDs: relations.get(dupItemId) ?? [] } } },
                ],
            }];
            if (bound) rows.push({
                id: itemId,
                cells: [
                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: docId, content: name } } },
                    { valueType: "phone", value: { keyID: "phone", type: "phone", phone: { content: "13800138009" } } },
                    { valueType: "relation", value: { keyID: "related", type: "relation", relation: { blockIDs: relations.get(itemId) ?? [] } } },
                ],
            });
            return { code: 0, msg: "", data: { view: { columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })), rows } } };
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            unbindCalls += 1;
            bound = false;
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            if (flags.failBoundMapOnce) {
                flags.failBoundMapOnce = false;
                return { code: -1, msg: "injected bind map failure", data: null };
            }
            const ids = (body.blockIDs as string[]) ?? [];
            const out: Record<string, string> = {};
            if (ids.includes(dupDocId)) out[dupDocId] = dupItemId;
            if (bound && ids.includes(docId)) out[docId] = itemId;
            return { code: 0, msg: "", data: out };
        }
        if (route === "/api/av/addAttributeViewBlocks") {
            const srcs = (body.srcs as Array<{ id: string }>) ?? [];
            if (srcs.some((src) => src.id === docId)) bound = true;
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/setAttributeViewBlockAttr") {
            if (body.keyID === "related") {
                if (flags.failRelation) return { code: -1, msg: "injected relation failure", data: null };
                const val = body.value as Record<string, any>;
                relations.set(String(body.itemID), [...(val?.relation?.blockIDs ?? [])]);
            }
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };

    return {
        settings,
        person: { ...emptyDraft(), docId, itemId, name, phone: "13800138009", group: "", tags: [], relatedItemIds: [] },
        flags,
        state: () => ({ docPath, docHPath, bound, unbindCalls, moveCalls }),
        originalPath,
        folderPath,
        renameParent() {
            parentHPath = "/03-小驴人脉/改名的人物档案";
        },
        moveParent() {
            parentPath = "/20261127000000-grand01/20261127000000-parent1.sy";
            parentHPath = "/03-小驴人脉/归档区/人物档案";
        },
        removeParent() {
            flags.parentMissing = true;
        },
    };
}

test("P1-1 注入：move 响应丢失但已落盘时仍写快照并解绑，不把成功误判为失败", async () => {
    const ctx = installArchiveTransport({ moveResponseLost: true });
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    const state = ctx.state();
    assert.equal(state.docPath.startsWith(ctx.folderPath.replace(/\.sy$/, "") + "/"), true, "move 已落盘，文档应在归档夹");
    assert.equal(state.bound, false, "响应丢失但落盘核实成功后必须解绑");
    assert.equal(state.unbindCalls, 1);
    const entries = await listTrash(plugin);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].archive?.originalDocPath, ctx.originalPath, "必须保留原路径快照");
});

test("P1-1 注入：move 后回读失败时回滚原位置，零快照零解绑", async () => {
    const ctx = installArchiveTransport({ rejectPostMoveRead: true });
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await assert.rejects(
        () => removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" }),
        /未核实|回滚|已取消/,
    );
    const state = ctx.state();
    assert.equal(state.docPath, ctx.originalPath, "回读失败必须把文档移回原位置");
    assert.equal(state.bound, true, "未核实不得解绑");
    assert.equal(state.unbindCalls, 0);
    assert.deepEqual(await listTrash(plugin), [], "未完成归档不得写快照");
});

test("P1-2 注入：恢复查重选择取消必须零移动副作用，文档仍在归档夹、快照保留", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    const afterArchive = ctx.state();
    assert.equal(afterArchive.moveCalls, 1, "归档只移动一次");
    assert.equal(afterArchive.docPath.startsWith(ctx.folderPath.replace(/\.sy$/, "") + "/"), true);
    const entries = await listTrash(plugin);
    assert.equal(entries.length, 1);

    const result = await restoreContactFromTrash(plugin, ctx.settings, entries[0].id, { duplicateResolution: "cancel" });
    assert.equal(result.cancelled, true);
    const afterCancel = ctx.state();
    assert.equal(afterCancel.moveCalls, afterArchive.moveCalls, "取消不得移动文档");
    assert.equal(afterCancel.docPath, afterArchive.docPath, "取消后文档仍在归档夹");
    assert.equal(afterCancel.bound, false, "取消不得重新绑行");
    assert.equal((await listTrash(plugin)).length, 1, "取消不得删除快照");
});

test("P2-5 注入：归档落到嵌套子级时判定失败并回滚原位置，不解绑", async () => {
    const ctx = installArchiveTransport({ archiveIntoNested: true });
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await assert.rejects(
        () => removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" }),
        /未核实|已取消/,
    );
    const state = ctx.state();
    assert.equal(state.docPath, ctx.originalPath);
    assert.equal(state.bound, true);
    assert.deepEqual(await listTrash(plugin), []);
});

test("P2-6 注入：恢复被移到非原父级时移回归档夹、中止并保留快照", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    const entries = await listTrash(plugin);
    assert.equal(entries.length, 1);
    ctx.flags.restoreToWrongParent = true;
    await assert.rejects(
        () => restoreContactFromTrash(plugin, ctx.settings, entries[0].id),
        /恢复落点未核实|已中止恢复/,
    );
    const state = ctx.state();
    assert.equal(state.bound, false, "落点异常不得绑行");
    assert.equal(state.docPath.startsWith(ctx.folderPath.replace(/\.sy$/, "") + "/"), true, "文档必须移回归档夹");
    assert.equal((await listTrash(plugin)).length, 1, "恢复失败必须保留快照");
});

test("P2-6 父文档改名后恢复：按解析后的当前父路径落回，不回滚", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    const entries = await listTrash(plugin);
    ctx.renameParent();
    const restored = await restoreContactFromTrash(plugin, ctx.settings, entries[0].id);
    assert.equal(restored.warnings, undefined);
    const state = ctx.state();
    assert.equal(state.docPath, ctx.originalPath, "改名不改变物理父路径");
    assert.equal(state.docHPath.startsWith("/03-小驴人脉/改名的人物档案/"), true);
    assert.equal(state.bound, true);
    assert.equal((await listTrash(plugin)).length, 0, "成功恢复应消费快照");
});

test("P2-6 父文档移位后恢复：移回父的当前路径，不回滚", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    const entries = await listTrash(plugin);
    ctx.moveParent();
    const restored = await restoreContactFromTrash(plugin, ctx.settings, entries[0].id);
    assert.equal(restored.warnings, undefined);
    const state = ctx.state();
    assert.equal(state.docPath, "/20261127000000-grand01/20261127000000-parent1/20261127000000-arc0001.sy");
    assert.equal(state.docHPath, "/03-小驴人脉/归档区/人物档案/归档甲");
    assert.equal(state.bound, true);
    assert.equal((await listTrash(plugin)).length, 0);
});

test("P1-2 merge 恢复：返回 mergedIntoDocId、快照保留并标记去向、源文档仍留在归档夹且不可再次成壳恢复", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    memory.set("interaction-events.json", {
        schemaVersion: 1,
        events: [{
            id: "ev-c182",
            personDocId: ctx.person.docId,
            occurredAt: 1790000000000,
            localDate: "2026-11-01",
            source: "manual",
            type: "call",
            note: "合并前互动",
        }],
        tombstones: [],
    });
    memory.set("follow-ups.json", {
        schemaVersion: 1,
        items: [{
            id: "20261127000000-fu00001",
            personDocId: ctx.person.docId,
            title: "合并跟进",
            dueDate: "2026-12-01",
            status: "open",
            createdAt: 1,
            updatedAt: 1,
            docBlockId: "20261127000000-blkold1",
            docSyncPending: false,
            docMissing: true,
        }],
    });
    memory.set("reminder-dismissals.json", {
        schemaVersion: 1,
        dismissals: [{ personDocId: ctx.person.docId, kind: "birthday", until: "2026-12-31" }],
    });
    memory.set("person-registry.json", {
        schemaVersion: 1,
        registeredAt: { [ctx.person.docId]: "2026-11-01" },
    });
    memory.set("relation-edge-meta.json", {
        schemaVersion: 1,
        edges: {
            [`${ctx.person.docId}~20261127000000-oth0001`]: {
                sourceDocId: ctx.person.docId,
                targetDocId: "20261127000000-oth0001",
                type: "friend",
                note: "合并前关系边",
            },
        },
    });
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    const entries = await listTrash(plugin);
    assert.equal(entries.length, 1);
    const before = ctx.state();
    const merged = await restoreContactFromTrash(plugin, ctx.settings, entries[0].id, {
        duplicateResolution: "merge",
        mergeTargetDocId: "20261127000000-dup0001",
    });
    assert.equal(merged.mergedIntoDocId, "20261127000000-dup0001");
    assert.equal(merged.name, "归档甲");
    // 全量合并引擎：各漏迁存储必须一并迁至主人物
    const mergedEvents = memory.get("interaction-events.json") as any;
    assert.equal(mergedEvents.events[0].personDocId, "20261127000000-dup0001", "互动迁至主人物");
    const mergedFollowUps = memory.get("follow-ups.json") as any;
    assert.equal(mergedFollowUps.items[0].personDocId, "20261127000000-dup0001", "跟进迁至主人物");
    assert.equal(mergedFollowUps.items[0].docBlockId, undefined, "旧人物文档任务块指针必须清理");
    assert.equal(mergedFollowUps.items[0].docSyncPending, true, "迁移后标记待对账重同步");
    assert.equal(mergedFollowUps.items[0].docMissing, undefined);
    const mergedDismissals = memory.get("reminder-dismissals.json") as any;
    assert.equal(mergedDismissals.dismissals[0].personDocId, "20261127000000-dup0001", "提醒暂缓迁至主人物");
    const mergedRegistry = memory.get("person-registry.json") as any;
    assert.equal(mergedRegistry.registeredAt["20261127000000-dup0001"], "2026-11-01", "收编时间索引迁至主人物");
    assert.equal(mergedRegistry.registeredAt[ctx.person.docId], undefined);
    const mergedRelationMeta = memory.get("relation-edge-meta.json") as any;
    assert.ok(mergedRelationMeta.edges["20261127000000-dup0001~20261127000000-oth0001"], "关系边端点必须改写至主人物");
    assert.equal(mergedRelationMeta.edges[`${ctx.person.docId}~20261127000000-oth0001`], undefined);
    const after = ctx.state();
    assert.equal(after.moveCalls, before.moveCalls, "merge 不得移动源文档");
    assert.equal(after.docPath.startsWith(ctx.folderPath.replace(/\.sy$/, "") + "/"), true, "归档源文档仍在已删除人脉");
    assert.equal(after.bound, false, "merge 不得重新绑回源文档");
    const kept = await listTrash(plugin);
    assert.equal(kept.length, 1, "merge 后保留快照供追溯");
    assert.equal(kept[0].mergedIntoDocId, "20261127000000-dup0001", "快照必须记录合并去向");

    // 再次恢复同一实体的已合并条目必须拒绝成空壳
    const again = await restoreContactFromTrash(plugin, ctx.settings, kept[0].id);
    assert.equal(again.cancelled, true);
    assert.equal(again.mergedIntoDocId, "20261127000000-dup0001");
    assert.equal(ctx.state().bound, false);
    assert.equal((await listTrash(plugin)).length, 1);
});

function markSnapshotRelations(memory: Map<string, unknown>, relatedDocId: string, relatedItemId: string): void {
    const raw = memory.get(TRASH_STORAGE_KEY) as any;
    if (!raw?.entries?.[0]?.snapshot) throw new Error("测试快照缺失");
    raw.entries[0].snapshot.relatedDocIds = [relatedDocId];
    raw.entries[0].snapshot.relatedItemIds = [relatedItemId];
    memory.set(TRASH_STORAGE_KEY, raw);
}

test("P2-6 关系告警保留快照时持久化 restoredHPath/restoredAt，重试成功后消费", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    let entries = await listTrash(plugin);
    markSnapshotRelations(memory, "20261127000000-dup0001", "row-dup");
    ctx.flags.failRelation = true;
    const first = await restoreContactFromTrash(plugin, ctx.settings, entries[0].id);
    assert.ok(first.warnings?.length, "关系写入失败必须保留关系告警");
    entries = await listTrash(plugin);
    assert.equal(entries.length, 1, "关系告警必须保留快照");
    assert.equal(entries[0].archive?.restoredHPath, ctx.state().docHPath, "必须持久化实际移回位置");
    assert.equal(typeof entries[0].archive?.restoredAt, "number", "必须持久化移回时间");
    assert.equal(ctx.state().docPath, ctx.originalPath, "文档已移回原父");

    ctx.flags.failRelation = false;
    const second = await restoreContactFromTrash(plugin, ctx.settings, entries[0].id);
    assert.equal(second.warnings, undefined);
    assert.deepEqual(await listTrash(plugin), [], "关系成功重试后快照应消费");
    assert.equal(ctx.state().docPath, ctx.originalPath, "重试不得再把文档移走");
});

test("P2-6 移回后绑定失败：仍先写入 restoredHPath/restoredAt，重试后消费快照", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    let entries = await listTrash(plugin);
    const originalDocPath = entries[0].archive?.originalDocPath;
    ctx.flags.failBoundMapOnce = true;
    await assert.rejects(() => restoreContactFromTrash(plugin, ctx.settings, entries[0].id));
    entries = await listTrash(plugin);
    assert.equal(entries.length, 1, "绑定失败必须保留快照");
    assert.equal(entries[0].archive?.restoredHPath, ctx.state().docHPath, "移回后应立即持久化实际位置");
    assert.equal(typeof entries[0].archive?.restoredAt, "number");
    assert.equal(entries[0].archive?.originalDocPath, originalDocPath, "原路径记录不得丢失");
    assert.equal(ctx.state().bound, false);
    assert.equal(ctx.state().docPath, ctx.originalPath, "文档已移回原父");

    const retried = await restoreContactFromTrash(plugin, ctx.settings, entries[0].id);
    assert.equal(retried.warnings, undefined);
    assert.deepEqual(await listTrash(plugin), [], "重试绑定成功后快照消费");
    assert.equal(ctx.state().bound, true);
    assert.equal(ctx.state().docPath, ctx.originalPath);
});

test("P2-6 位置状态持久化失败：中止在绑定前，重试成功后消费快照", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    const base = makeMemoryPlugin(memory);
    let failTrashSave = false;
    const plugin = {
        loadData: (key: string) => base.loadData(key),
        saveData: async (key: string, value: unknown) => {
            if (failTrashSave && key === TRASH_STORAGE_KEY) {
                failTrashSave = false;
                throw new Error("injected trash save failure");
            }
            return base.saveData(key, value);
        },
    } as unknown as Plugin;
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    const entries = await listTrash(plugin);
    failTrashSave = true;
    await assert.rejects(
        () => restoreContactFromTrash(plugin, ctx.settings, entries[0].id),
        /位置状态未能持久化[\s\S]*已取消恢复/,
    );
    assert.equal(ctx.state().bound, false, "持久化失败必须在绑定前中止");
    assert.equal(
        ctx.state().docPath.startsWith(ctx.folderPath.replace(/\.sy$/, "") + "/"),
        true,
        "无 restoredAt 时文档必须回滚到归档夹，不能留在原位置虚报已移回",
    );
    const kept = await listTrash(plugin);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].archive?.restoredAt, undefined);
    assert.equal(kept[0].archive?.restoredHPath, undefined);

    const retried = await restoreContactFromTrash(plugin, ctx.settings, kept[0].id);
    assert.equal(retried.warnings, undefined);
    assert.equal(ctx.state().bound, true);
    assert.equal(ctx.state().docPath, ctx.originalPath);
    assert.deepEqual(await listTrash(plugin), []);
});

test("P2-6 mark 失败且回滚失败：抛带实际位置的中性错误，重试成功", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    const base = makeMemoryPlugin(memory);
    let failTrashSaveCount = 0;
    const plugin = {
        loadData: (key: string) => base.loadData(key),
        saveData: async (key: string, value: unknown) => {
            if (failTrashSaveCount > 0 && key === TRASH_STORAGE_KEY) {
                failTrashSaveCount -= 1;
                throw new Error("injected trash save failure");
            }
            return base.saveData(key, value);
        },
    } as unknown as Plugin;
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    const entries = await listTrash(plugin);
    failTrashSaveCount = 2; // 首次 mark + 回滚失败后的补写都失败
    ctx.flags.failFolderMoveOnce = true;
    let failure: unknown;
    try {
        await restoreContactFromTrash(plugin, ctx.settings, entries[0].id);
    } catch (error) {
        failure = error;
    }
    assert.ok(failure instanceof TrashRestoreLocationPersistError, "回滚失败必须抛可识别的位置状态错误");
    assert.equal(failure.hpath, ctx.state().docHPath, "错误必须携带实际 hpath");
    assert.equal(ctx.state().bound, false);
    assert.equal(ctx.state().docPath, ctx.originalPath, "回滚也失败时文档仍在原位置");
    const kept = await listTrash(plugin);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].archive?.restoredAt, undefined);

    const retried = await restoreContactFromTrash(plugin, ctx.settings, kept[0].id);
    assert.equal(retried.warnings, undefined);
    assert.equal(ctx.state().bound, true);
    assert.deepEqual(await listTrash(plugin), []);
});

test("P2-6 父缺失 + 关系告警：restoredHPath 记录根级位置，快照保留", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    const entries = await listTrash(plugin);
    markSnapshotRelations(memory, "20261127000000-dup0001", "row-dup");
    ctx.removeParent();
    ctx.flags.failRelation = true;
    const result = await restoreContactFromTrash(plugin, ctx.settings, entries[0].id);
    assert.ok(result.pathWarnings?.length);
    assert.ok(result.warnings?.length);
    const after = await listTrash(plugin);
    assert.equal(after.length, 1);
    assert.equal(after[0].archive?.restoredHPath, "/归档甲");
    assert.equal(typeof after[0].archive?.restoredAt, "number");
    assert.equal(ctx.state().docPath, "/20261127000000-arc0001.sy");
});

test("P2-6 原父文档不存在：回退根目录并告警，快照正常消费", async () => {
    const ctx = installArchiveTransport({});
    const memory = new Map<string, unknown>();
    const plugin = makeMemoryPlugin(memory);
    invalidateRoster();
    await removeContactToTrash(plugin, ctx.settings, ctx.person, { mode: "archive-document" });
    const entries = await listTrash(plugin);
    ctx.removeParent();
    const restored = await restoreContactFromTrash(plugin, ctx.settings, entries[0].id);
    assert.ok(restored.pathWarnings?.some((warning) => warning.includes("原父文档已不存在")), "父缺失提示必须走 pathWarnings");
    assert.equal(restored.warnings, undefined, "路径提示不得混入关系告警");
    const state = ctx.state();
    assert.equal(state.docPath, "/20261127000000-arc0001.sy");
    assert.equal(state.docHPath, "/归档甲");
    assert.equal(state.bound, true);
    assert.equal((await listTrash(plugin)).length, 0, "父缺失回退根目录属于完成恢复，快照应消费");
});

test("P1-A 接线守卫：PeopleView.removeSelected、Workbench 与 contactFacadeMethods 全链路接入回收站", () => {
    assert.equal(typeof contactFacadeMethods.removeContactsToTrash, "function");

    const workbench = fs.readFileSync(path.join(SRC, "components", "Workbench.svelte"), "utf8");
    assert.match(workbench, /onRemoveContactsToTrash=\{facade\.removeContactsToTrash\s*\?/);
    assert.match(workbench, /onRemoveContactToTrash=\{facade\.removeContactToTrash\s*\?/);

    const peopleView = fs.readFileSync(path.join(SRC, "components", "people", "PeopleView.svelte"), "utf8");
    const removeFnStart = peopleView.indexOf("function removeSelected()");
    const removeFnEnd = peopleView.indexOf("function handleGlobalKeydown", removeFnStart);
    assert.ok(removeFnStart > 0 && removeFnEnd > removeFnStart);
    const removeFnBody = peopleView.slice(removeFnStart, removeFnEnd);
    assert.match(removeFnBody, /onRemoveContactsToTrash/);
    assert.match(removeFnBody, /onRemoveContactToTrash/);
    assert.match(removeFnBody, /回收站/);
});

test("ui-checker 石墨清雾家族像素对齐与 P0/P1 修复守卫", () => {
    const tokens = fs.readFileSync(path.join(SRC, "style", "_tokens.scss"), "utf8");
    assert.ok(tokens.includes("--lvct-sidebar-w: 204px;"), "侧栏宽必须对齐家族 204px");
    assert.ok(tokens.includes("--lvct-fs-page-title: calc(var(--lvf) * 1.25);"), "主标题字号必须对齐家族 20px（16px 基准 × 1.25）");
    assert.ok(tokens.includes("--lvct-fs-body: calc(var(--lvf) * 0.8125);"), "正文必须对齐家族 13px（16px 基准 × 0.8125）");
    assert.ok(tokens.includes("--lvct-fs-caption: calc(var(--lvf) * 0.75);"), "辅文必须对齐家族 12px（16px 基准 × 0.75）");
    assert.ok(tokens.includes("--lvct-r-card: 10px;"), "卡片圆角必须收敛至 10px");
    assert.ok(tokens.includes("--lvct-control-h: 36px;"), "主控件高度必须统一为 36px");

    const controls = fs.readFileSync(path.join(SRC, "style", "_controls.scss"), "utf8");
    assert.match(controls, /\.b3-button\s*\{[^}]*border-radius:\s*var\(--lvct-r-control,\s*8px\)/);

    const addDialog = fs.readFileSync(path.join(SRC, "components", "people", "AddPersonDialog.svelte"), "utf8");
    assert.equal(addDialog.includes('style="border-radius: var(--lv-r-pill, 9999px);"'), false, "AddPersonDialog 禁止内联 9999px 圆角覆盖");

    const peopleView = fs.readFileSync(path.join(SRC, "components", "people", "PeopleView.svelte"), "utf8");
    assert.match(peopleView, /peopleMobileSearchPlaceholder",\s*""/);

    const zh = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "i18n", "zh-CN.json"), "utf8"));
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "i18n", "en.json"), "utf8"));
    assert.equal(zh.peopleMobileSearchPlaceholder, "搜姓名/单位/地区");
    assert.ok(typeof en.peopleMobileSearchPlaceholder === "string" && en.peopleMobileSearchPlaceholder.length > 0);

    const indexScss = fs.readFileSync(path.join(SRC, "index.scss"), "utf8");
    assert.match(indexScss, /\.lvct-form\s*\{[^}]*min-width:\s*0;[^}]*box-sizing:\s*border-box;/);
    assert.match(indexScss, /\.lvct-form__grid\s*\{[^}]*repeat\(2,\s*minmax\(0,\s*1fr\)\)[^}]*min-width:\s*0;[^}]*box-sizing:\s*border-box;/);
    assert.match(indexScss, /\.lvct-person-card__open-doc[\s\S]*min-width:\s*40px;\s*min-height:\s*40px;/);
    assert.match(indexScss, /:is\(\.lvct-tab-root,\s*\.lvct-dialog-root,\s*\.lvct-workbench,\s*\.lvct-sheet\)\s*\{\s*font-variant-numeric:\s*tabular-nums;/);

    const compiled = sass.compile(path.join(SRC, "index.scss"), { style: "compressed" }).css;
    assert.equal((compiled.match(/:has\(/g) ?? []).length, 0);
    assert.equal((compiled.match(/(?:^|[,}\s]):root\b/g) ?? []).length, 0);
    const blurs = [...compiled.matchAll(/blur\(\s*(\d+(?:\.\d+)?)px\s*\)/gi)];
    for (const m of blurs) {
        assert.ok(Number(m[1]) < 15, `禁止出现 blur(${m[1]}px) >= 15px`);
    }
});

test("HOLDFIX: removeContactsToTrash 在 201 人批量与 195+10 近满场景原子拒绝且 0 解绑 AV、0 驱逐未到期快照", async () => {
    const makeDocId = (n: number) => `20261127000000-${String(n).padStart(7, "0")}`;
    const makePerson = (n: number, prefix = "联系人") => ({
        ...emptyDraft(),
        docId: makeDocId(n),
        itemId: `row-${n}`,
        name: `${prefix}${n}`,
        phone: `1380000${String(n).padStart(4, "0")}`,
        relatedItemIds: [],
    });

    const unbindBatches: string[][] = [];
    transportHandler = async (route, body) => {
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: [],
                    },
                },
            };
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            unbindBatches.push([...((body.srcIDs as string[]) ?? [])]);
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };

    // 场景 A：空回收站一次性批量移除 201 位独立联系人 -> 原子拒绝，0 解绑 AV 行
    invalidateRoster();
    const memoryA = new Map<string, unknown>();
    const pluginA = makeMemoryPlugin(memoryA);
    const people201 = Array.from({ length: MAX_TRASH_ENTRIES + 1 }, (_, i) => makePerson(i + 1));
    await assert.rejects(
        () => removeContactsToTrash(pluginA, baseSettings, people201),
        (err: unknown) => err instanceof TrashCapacityError,
    );
    assert.equal(unbindBatches.length, 0, "201 人超限拒绝时必须 0 解绑 AV 行");
    assert.equal((await listTrash(pluginA)).length, 0, "失败时不得残留部分快照");

    // 场景 B：回收站已有 195 条未到期快照，再批量移除 10 位新联系人 -> 原子拒绝，0 解绑、195 条旧快照 0 驱逐
    invalidateRoster();
    const now = Date.now();
    const day = 86400 * 1000;
    const existing195 = Array.from({ length: 195 }, (_, i) => createTrashEntry(makePerson(i + 1, "旧人"), now - 3 * day));
    const memoryB = new Map<string, unknown>([
        [TRASH_STORAGE_KEY, { schemaVersion: 1, entries: existing195 }],
    ]);
    const pluginB = makeMemoryPlugin(memoryB);
    const incoming10 = Array.from({ length: 10 }, (_, i) => makePerson(1001 + i, "新人"));
    await assert.rejects(
        () => removeContactsToTrash(pluginB, baseSettings, incoming10),
        (err: unknown) => err instanceof TrashCapacityError,
    );
    assert.equal(unbindBatches.length, 0, "近满拒绝时必须 0 解绑 AV 行");
    const keptB = await listTrash(pluginB);
    assert.equal(keptB.length, 195, "195 条已有未到期快照必须 100% 保留不被驱逐");
    assert.deepEqual(
        keptB.map((e) => e.docId).sort(),
        existing195.map((e) => e.docId).sort(),
    );

    // 场景 C：回收站有 195 条未到期 + 5 条已过期（超过 30 天），再批量移除 5 位新联系人 -> 先清过期后成功写入且仅解绑新 5 行
    invalidateRoster();
    const expired5 = Array.from({ length: 5 }, (_, i) => createTrashEntry(makePerson(901 + i, "过期"), now - 35 * day));
    const memoryC = new Map<string, unknown>([
        [TRASH_STORAGE_KEY, { schemaVersion: 1, entries: [...existing195, ...expired5] }],
    ]);
    const pluginC = makeMemoryPlugin(memoryC);
    const incoming5 = Array.from({ length: 5 }, (_, i) => makePerson(2001 + i, "新人"));
    let activeRows = new Set(incoming5.map((p) => p.itemId));
    transportHandler = async (route, body) => {
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: incoming5
                            .filter((p) => activeRows.has(p.itemId))
                            .map((p) => ({
                                id: p.itemId,
                                cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: p.docId, content: p.name } } }],
                            })),
                    },
                },
            };
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            const srcIDs = (body.srcIDs as string[]) ?? [];
            unbindBatches.push([...srcIDs]);
            for (const id of srcIDs) activeRows.delete(id);
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };
    const removedC = await removeContactsToTrash(pluginC, baseSettings, incoming5);
    assert.equal(removedC, 5);
    assert.deepEqual(unbindBatches, [incoming5.map((p) => p.itemId)]);
    const keptC = await listTrash(pluginC);
    assert.equal(keptC.length, MAX_TRASH_ENTRIES);
    assert.equal(keptC.filter((e) => e.name.startsWith("过期")).length, 0);
    assert.equal(keptC.filter((e) => e.name.startsWith("旧人")).length, 195);
    assert.equal(keptC.filter((e) => e.name.startsWith("新人")).length, 5);
});
