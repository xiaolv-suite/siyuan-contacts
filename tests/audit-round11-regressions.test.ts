import assert from "node:assert/strict";
import test from "node:test";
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
                    `export function fetchPost(route,body,callback,t,failure){globalThis.__lvctR11TestTransport(route,body).then(callback,error=>{if(typeof failure==="function")failure(error);else callback({code:-1,msg:String(error),data:null});});}`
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

Reflect.set(globalThis, "__lvctR11TestTransport", (route: string, body: Record<string, unknown>) => transportHandler(route, body));
test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__lvctR11TestTransport");
});

const { FIELD_SPECS } = await import("../src/domain/fields.ts");
const { translateText } = await import("../src/domain/translation.ts");
const { TRASH_STORAGE_KEY } = await import("../src/data/trash.ts");
const { restoreContactFromTrash } = await import("../src/services/trash.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");
const { LVCT_DATA_CHANGED } = await import("../src/libs/data-events.ts");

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

test("R11 P1: PersonScratchpad Ctrl+Enter 具备 defaultPrevented/IME/顶层面板/遮挡弹窗守卫", () => {
    const src = readFileSync(path.join(SRC, "components", "people", "PersonScratchpad.svelte"), "utf8");
    assert.match(src, /bind:this=\{rootEl\}/);
    assert.match(src, /event\.defaultPrevented\s*\|\|\s*event\.isComposing\s*\|\|\s*event\.keyCode\s*===\s*229/);
    assert.match(src, /rootEl\?\.closest\("\.lvct-dialog-panel"\)/);
    assert.match(src, /ownPanel\s*!==\s*topPanel/);
    assert.match(src, /\.b3-dialog,\s*\.lvct-confirm-dialog-root/);
});

test("R11 P2: commonSave 还原为保存/Save 并专设 lifecycleConfirm，PersonSocialPreferences 与 QuickRecordDialog 不误显确认变迁", () => {
    const zh = JSON.parse(readFileSync(path.join(ROOT, "public", "i18n", "zh-CN.json"), "utf8"));
    const en = JSON.parse(readFileSync(path.join(ROOT, "public", "i18n", "en.json"), "utf8"));

    assert.equal(zh.commonSave, "保存");
    assert.equal(en.commonSave, "Save");
    assert.equal(zh.lifecycleConfirm, "确认变迁");
    assert.equal(typeof en.lifecycleConfirm, "string");
    assert.ok(en.lifecycleConfirm.trim().length > 0);

    assert.equal(translateText(zh, "commonSave", "保存记录"), "保存");
    assert.equal(translateText(zh, "commonSave", "保存互动"), "保存");
    assert.equal(translateText(undefined, "commonSave", "保存互动"), "保存互动");

    const prefsSrc = readFileSync(path.join(SRC, "components", "people", "PersonSocialPreferences.svelte"), "utf8");
    const quickSrc = readFileSync(path.join(SRC, "components", "people", "QuickRecordDialog.svelte"), "utf8");
    assert.match(prefsSrc, /text\("commonSave",\s*"保存记录"\)/);
    assert.match(quickSrc, /text\("commonSave",\s*"保存互动"\)/);
});

test("R11 P2: RegionExplorerDialog 补齐 try/catch 与错误反馈，ImportDialog Ctrl+Enter 补齐顶层面板/确认框与 !queue 守卫", () => {
    const regionSrc = readFileSync(path.join(SRC, "components", "people", "RegionExplorerDialog.svelte"), "utf8");
    assert.match(regionSrc, /import \{ requestErrorMessage \} from "\.\.\/\.\.\/shared\/error-presenter"/);
    assert.match(regionSrc, /async function handleCreateTripDoc[\s\S]*?catch \(err\)[\s\S]*?actionError\s*=/);
    assert.match(regionSrc, /async function handleSyncCityDoc[\s\S]*?catch \(err\)[\s\S]*?actionError\s*=/);
    assert.match(regionSrc, /\{#if actionError\}[\s\S]*?role="alert"/);
    assert.match(regionSrc, /event\.defaultPrevented\s*\|\|\s*event\.isComposing\s*\|\|\s*event\.keyCode\s*===\s*229/);

    const importSrc = readFileSync(path.join(SRC, "components", "people", "ImportDialog.svelte"), "utf8");
    assert.match(importSrc, /bind:this=\{rootEl\}/);
    assert.match(importSrc, /event\.defaultPrevented\s*\|\|\s*event\.isComposing\s*\|\|\s*event\.keyCode\s*===\s*229/);
    assert.match(importSrc, /rootEl\?\.closest\("\.lvct-dialog-panel"\)/);
    assert.match(importSrc, /ownPanel\s*!==\s*topPanel/);
    assert.match(importSrc, /\.b3-dialog,\s*\.lvct-confirm-dialog-root/);
    assert.match(importSrc, /if\s*\(queue\s*\|\|\s*importedCount\s*!==\s*null\)\s*return/);
});

test("R11 P2: OrgsView 窄视口工具栏允许换行防溢出，SCSS 保持 0 :has( 与 0 blur>=15px", () => {
    const scss = readFileSync(path.join(SRC, "index.scss"), "utf8");
    const toolbarBlock = scss.match(/\.lvct-orgs-view\s*>\s*\.lvct-people__toolbar\s*\{[\s\S]*?\.lvct-orgs-view__filter:not\(\[type="search"\]\),[\s\S]*?\}/);
    assert.ok(toolbarBlock, "应存在 .lvct-orgs-view > .lvct-people__toolbar 窄视口规则");
    assert.match(toolbarBlock[0], /flex:\s*1\s+1\s+auto;/);
    assert.match(toolbarBlock[0], /min-width:\s*0;/);
    assert.equal(/flex:\s*1\s+1\s+0;/.test(toolbarBlock[0]), false, "不得继续使用导致不换行溢出的 flex: 1 1 0");

    const compiled = sass.compile(path.join(SRC, "index.scss"), { style: "compressed" });
    assert.equal((compiled.css.match(/:has\(/g) ?? []).length, 0);
    const blurs = [...compiled.css.matchAll(/blur\(\s*(\d+(?:\.\d+)?)px\s*\)/g)].map((m) => Number(m[1]));
    assert.equal(blurs.some((px) => px >= 15), false, `不得包含 >=15px 的 blur，实际: ${blurs.join(",")}`);
});

test("R11 P2: restoreContactFromTrash 与 SettingsView.restoreTrashEntry 恢复后广播 emitDataChanged(people)", async () => {
    const docId = "20261127000000-trsh001";
    const itemId = "row-trsh-1";
    const entryId = "trash-entry-1";
    let bound = false;
    let writtenPhone = "";

    transportHandler = async (route, body) => {
        if (route === "/api/query/sql") {
            return { code: 0, msg: "", data: [{ id: docId }] };
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            return { code: 0, msg: "", data: bound ? { [docId]: itemId } : {} };
        }
        if (route === "/api/av/addAttributeViewBlocks") {
            bound = true;
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/setAttributeViewBlockAttr") {
            if (body.keyID === "phone") {
                writtenPhone = (body.value as any)?.phone?.content ?? "";
            }
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: bound
                            ? [{
                                id: itemId,
                                cells: [
                                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: docId, content: "恢复甲" } } },
                                    { valueType: "phone", value: { keyID: "phone", type: "phone", phone: { content: writtenPhone } } },
                                ],
                            }]
                            : [],
                    },
                },
            };
        }
        return { code: 0, msg: "", data: null };
    };

    const store = new Map<string, unknown>();
    store.set(TRASH_STORAGE_KEY, {
        schemaVersion: 1,
        entries: [
            {
                id: entryId,
                docId,
                itemId: "old-item-1",
                name: "恢复甲",
                removedAt: Date.now() - 1000,
                expiresAt: Date.now() + 29 * 86400_000,
                snapshot: {
                    phone: "13800138000",
                    email: "",
                    wechat: "",
                    website: "",
                    birthday: "",
                    isLunar: false,
                    group: "",
                    tags: [],
                    relatedItemIds: [],
                    relatedDocIds: [],
                },
            },
        ],
    });

    const dispatched: Array<{ type: string; detail: unknown }> = [];
    const prevWindow = (globalThis as any).window;
    const prevCustomEvent = (globalThis as any).CustomEvent;
    (globalThis as any).CustomEvent = class MockCustomEvent<T> {
        type: string;
        detail: T;
        constructor(type: string, init?: { detail?: T }) {
            this.type = type;
            this.detail = init?.detail as T;
        }
    };
    (globalThis as any).window = {
        dispatchEvent(ev: { type: string; detail: unknown }) {
            dispatched.push(ev);
            return true;
        },
    };

    try {
        invalidateRoster();
        const plugin = makeMemoryPlugin(store);
        const restored = await restoreContactFromTrash(plugin, makeSettings(), entryId);
        assert.equal(restored.docId, docId);

        const dataEvent = dispatched.find((ev) => ev.type === LVCT_DATA_CHANGED);
        assert.ok(dataEvent, "restoreContactFromTrash 必须派发 lvct-data-changed 事件");
        assert.deepEqual((dataEvent.detail as any).topics, ["people"]);
        assert.deepEqual((dataEvent.detail as any).docIds, [docId]);
    } finally {
        (globalThis as any).window = prevWindow;
        (globalThis as any).CustomEvent = prevCustomEvent;
    }

    const settingsSrc = readFileSync(path.join(SRC, "components", "SettingsView.svelte"), "utf8");
    assert.match(settingsSrc, /import \{ emitDataChanged, subscribeDataChanged \} from "\.\.\/libs\/data-events"/);
    assert.match(settingsSrc, /restoreTrashEntry[\s\S]*?emitDataChanged\(\{\s*topics:\s*\["people"\]/);
});
