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
const { listTrash, removeContactsToTrash, restoreContactFromTrash } = await import("../src/services/trash.ts");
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

test("P1-A 接线守卫：PeopleView.removeSelected、Workbench 与 contactFacadeMethods 全链路接入回收站", () => {
    assert.equal(typeof contactFacadeMethods.removeContactsToTrash, "function");

    const workbench = fs.readFileSync(path.join(SRC, "components", "Workbench.svelte"), "utf8");
    assert.match(workbench, /onRemoveContactsToTrash=\{facade\.removeContactsToTrash\s*\?/);
    assert.match(workbench, /onRemoveContactToTrash=\{facade\.removeContactToTrash\s*\?/);

    const peopleView = fs.readFileSync(path.join(SRC, "components", "people", "PeopleView.svelte"), "utf8");
    const removeFnStart = peopleView.indexOf("async function removeSelected()");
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
    assert.ok(tokens.includes("--lvct-fs-page-title: 20px;"), "主标题字号必须对齐家族 20px");
    assert.ok(tokens.includes("--lvct-fs-body: 13px;"), "正文必须对齐家族 13px");
    assert.ok(tokens.includes("--lvct-fs-caption: 12px;"), "辅文必须对齐家族 12px");
    assert.ok(tokens.includes("--lvct-r-card: 10px;"), "卡片圆角必须收敛至 10px");
    assert.ok(tokens.includes("--lvct-control-h: 36px;"), "主控件高度必须统一为 36px");

    const controls = fs.readFileSync(path.join(SRC, "style", "_controls.scss"), "utf8");
    assert.match(controls, /\.b3-button\s*\{[^}]*border-radius:\s*var\(--lvct-r-control,\s*8px\)/);

    const addDialog = fs.readFileSync(path.join(SRC, "components", "people", "AddPersonDialog.svelte"), "utf8");
    assert.equal(addDialog.includes('style="border-radius: var(--lv-r-pill, 9999px);"'), false, "AddPersonDialog 禁止内联 9999px 圆角覆盖");

    const peopleView = fs.readFileSync(path.join(SRC, "components", "people", "PeopleView.svelte"), "utf8");
    assert.match(peopleView, /peopleMobileSearchPlaceholder",\s*"搜索姓名或电话"/);

    const zh = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "i18n", "zh-CN.json"), "utf8"));
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "i18n", "en.json"), "utf8"));
    assert.equal(zh.peopleMobileSearchPlaceholder, "搜索姓名或电话");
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
