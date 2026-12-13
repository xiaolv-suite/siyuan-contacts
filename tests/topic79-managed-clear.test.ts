import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import ts from "typescript";

let transport: (route: string, body: Record<string, unknown>) => Promise<{ code: number; msg: string; data: unknown }> = async () => ({ code: 0, msg: "", data: null });

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    `export function fetchPost(route,body,cb,timeout,fail){globalThis.__lvctT79Transport(route,body).then(cb,error=>{if(typeof fail==="function")fail(error);else cb({code:-1,msg:String(error),data:null});});}` +
                    `\nexport function fetchSyncPost(){return {code:0,data:null};}` +
                    `\nexport function getFrontend(){return "desktop";}` +
                    `\nexport class Plugin{}` +
                    `\nexport class Dialog{constructor(){this.element={};}destroy(){}}` +
                    `\nexport class Menu{addItem(){}open(){}}` +
                    `\nexport function getActiveEditor(){return null;}` +
                    `\nexport function openTab(){}` +
                    `\nexport function openMobileFileById(){}`,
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
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

Reflect.set(globalThis, "__lvctT79Transport", (route: string, body: Record<string, unknown>) => transport(route, body));
test.after(() => hooks.deregister());

const docId = "20261207000000-doc0001";
const otherId = "20261207000000-doc0002";
const { syncInteractionDocSection, computeManagedSectionHash, ManagedSectionUserEditError } = await import("../src/services/doc-section.ts");
const { SECTION_HASHES_STORAGE_KEY } = await import("../src/data/section-hashes.ts");

const settings = {
    schemaVersion: 1,
    notebookId: "20261006000000-book001",
    notebookName: "人脉",
    hostDocId: "20261006000000-host001",
    dbBlockId: "20261006000000-table01",
    avId: "20261006000000-av00001",
    initializedAt: "2026-10-06",
    fieldMap: {},
    interactionWriteTarget: "profile",
};

function memoryPlugin(memory: Map<string, unknown>) {
    return {
        loadData: async (key: string) => (memory.has(key) ? structuredClone(memory.get(key)) : null),
        saveData: async (key: string, value: unknown) => { memory.set(key, structuredClone(value)); },
    } as never;
}

function setup(initial: Array<{ id: string; markdown: string }>, hashes?: Record<string, string>) {
    let blocks = [...initial];
    const deleted: string[] = [];
    transport = async (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("type = 'd'")) return { code: 0, msg: "", data: [{ id: docId }] };
            if (stmt.includes("custom-lvct-interactions")) return { code: 0, msg: "", data: blocks };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/block/deleteBlock") {
            deleted.push(String(body.id));
            blocks = blocks.filter((block) => block.id !== body.id);
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };
    const memory = new Map<string, unknown>();
    memory.set("contacts-settings.json", settings);
    memory.set("interaction-events.json", { schemaVersion: 1, events: [], tombstones: [] });
    if (hashes) memory.set(SECTION_HASHES_STORAGE_KEY, { schemaVersion: 1, hashes });
    return { memory, plugin: memoryPlugin(memory), deleted, blocks: () => blocks };
}

test("空 store + profile：缺管理哈希的受控块 fail-closed 保留，不删除", async () => {
    const ctx = setup([{ id: otherId, markdown: "## 往来记录\n\n{{SELECT 1}}" }]);
    await assert.rejects(
        () => syncInteractionDocSection(ctx.plugin, docId, { strict: true }),
        (error: unknown) => error instanceof ManagedSectionUserEditError && error.reason === "unverifiable",
    );
    assert.deepEqual(ctx.deleted, []);
    assert.equal(ctx.blocks().length, 1);
});

test("空 store + profile：哈希匹配的受控块可清除", async () => {
    const markdown = "## 往来记录\n\n{{SELECT 1}}";
    const ctx = setup([{ id: otherId, markdown }], { [`${docId}::custom-lvct-interactions`]: computeManagedSectionHash(markdown) });
    await syncInteractionDocSection(ctx.plugin, docId, { strict: true });
    assert.deepEqual(ctx.deleted, [otherId]);
    assert.equal(ctx.blocks().length, 0);
});

test("空 store + profile：哈希不匹配（手改内容）保留并熔断", async () => {
    const markdown = "## 往来记录\n\n{{SELECT 1}}";
    const ctx = setup([{ id: otherId, markdown }], { [`${docId}::custom-lvct-interactions`]: "0".repeat(64) });
    await assert.rejects(
        () => syncInteractionDocSection(ctx.plugin, docId, { strict: true }),
        (error: unknown) => error instanceof ManagedSectionUserEditError && error.reason === "user-edit",
    );
    assert.deepEqual(ctx.deleted, []);
    assert.ok(ctx.blocks()[0].markdown.includes("SELECT 1"));
});

test("空 store + profile：重复受控块缺哈希时不先删后校验", async () => {
    const markdown = "## 往来记录\n\n{{SELECT 1}}";
    const ctx = setup([
        { id: otherId, markdown },
        { id: "20261207000000-doc0003", markdown: `${markdown}\n\n手写补充` },
    ]);
    await assert.rejects(
        () => syncInteractionDocSection(ctx.plugin, docId, { strict: true }),
        (error: unknown) => error instanceof ManagedSectionUserEditError && error.reason === "unverifiable",
    );
    assert.deepEqual(ctx.deleted, [], "任何重复块都不得在核验前被删除");
    assert.equal(ctx.blocks().length, 2);
});

test("跨端缺失 managed-section-hashes：非破坏写入内容不一致时 fail-closed，不覆写手改", async () => {
    const handEdited = "## 往来记录\n\n- 2026-01-01 📞 电话：用户手写保留我";
    const ctx = setup([{ id: otherId, markdown: handEdited }]);
    ctx.memory.set("interaction-events.json", {
        schemaVersion: 1,
        events: [{
            id: "ev-c0", personDocId: docId, occurredAt: 1767225600000, localDate: "2026-01-01",
            type: "call", note: "插件将要写入的新内容", source: "manual",
        }],
        tombstones: [],
    });
    await assert.rejects(
        () => syncInteractionDocSection(ctx.plugin, docId, { strict: true }),
        (error: unknown) => error instanceof ManagedSectionUserEditError && error.reason === "unverifiable",
    );
    assert.ok(ctx.blocks()[0].markdown.includes("用户手写保留我"), "缺哈希且内容不同绝不能静默覆写");
});
