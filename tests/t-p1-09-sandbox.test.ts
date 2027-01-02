/** T-P1-09：30 秒可逆体验沙盒（小驴人脉）——默认关闭、一键进入、一键清空零残留、不触碰真实数据。 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export function fetchPost(){}; export function fetchSyncPost(){}; export function getFrontend(){return 'desktop';}; export class Plugin {}; export const Dialog=class{}; export class Menu{}; export class Notice{}; export default {};\n",
                ),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            if (specifier.endsWith(".ts")) return nextResolve(specifier, context);
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsFile(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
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
import { existsSync as existsFile } from "node:fs";
test.after(() => hooks.deregister());

const {
    DEMO_PEOPLE,
    DEMO_PEOPLE_ATTR,
    SANDBOX_ATTR,
    clearSandbox,
    enterSandbox,
    isSandboxActive,
} = await import("../src/services/demo-people.ts");

const ROOT = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(ROOT, rel), "utf8");

function memoryPlugin() {
    const store = new Map<string, unknown>();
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

const settings = { notebookId: "box-1", avId: "av-1", dbBlockId: "db-1", fieldMap: { related: "related" } } as never;

function fixture() {
    const created: any[] = [];
    const relations: any[] = [];
    const removedRelations: Array<[string, string]> = [];
    const removedEdgeMeta: Array<[string, string]> = [];
    const marks = new Map<string, Record<string, string>>();
    const deleted: string[] = [];
    const removed: string[][] = [];
    const summaries: any[] = [];
    summaries.push({ docId: "20261229210000-real001", itemId: "item-real", name: "真实联系人", tags: [], relatedItemIds: [] });
    const deps = {
        createContact: async (_settings: unknown, draft: any) => {
            created.push(draft);
            const index = created.length.toString(36).padStart(7, "0");
            const summary = {
                docId: `20261229210000-${index}`,
                itemId: `item-${index}`,
                name: draft.name,
                tags: draft.tags,
                relatedItemIds: [],
            };
            summaries.push(summary);
            return summary;
        },
        addRelation: async (_settings: unknown, first: any, second: any) => {
            relations.push([first.docId, second.docId]);
            if (!first.relatedItemIds.includes(second.itemId)) first.relatedItemIds.push(second.itemId);
            if (!second.relatedItemIds.includes(first.itemId)) second.relatedItemIds.push(first.itemId);
            return { ok: true };
        },
        removeRelation: async (_settings: unknown, first: any, second: any) => {
            removedRelations.push([first.docId, second.docId]);
            first.relatedItemIds = first.relatedItemIds.filter((id: string) => id !== second.itemId);
            second.relatedItemIds = second.relatedItemIds.filter((id: string) => id !== first.itemId);
            return { ok: true };
        },
        removeRelationEdgeMeta: async (_plugin: unknown, firstDocId: string, secondDocId: string) => {
            removedEdgeMeta.push([firstDocId, secondDocId]);
            return true;
        },
        setBlockAttrs: async (docId: string, attrs: Record<string, string | null>) => {
            marks.set(docId, Object.fromEntries(Object.entries(attrs).map(([key, value]) => [key, value ?? ""])));
        },
        getBlockAttrs: async (docId: string) => ({ ...(marks.get(docId) ?? {}) }),
        deleteBlock: async (docId: string) => {
            deleted.push(docId);
        },
        removeContacts: async (_settings: unknown, itemIds: string[]) => {
            removed.push([...itemIds]);
            return itemIds.length;
        },
        getRoster: async () => summaries,
    };
    return { deps, created, relations, removedRelations, removedEdgeMeta, marks, deleted, removed, summaries };
}

test("默认关闭：未进入沙盒时零示例数据，isSandboxActive 为 false", async () => {
    const plugin = memoryPlugin();
    assert.equal(await isSandboxActive(plugin as never), false);
});

test("一键进入：生成 3 位同时带 demo/沙盒标记的虚拟人脉与两两关系，重复进入幂等", async () => {
    const plugin = memoryPlugin();
    const f = fixture();
    const first = await enterSandbox(plugin as never, settings, f.deps as never);
    assert.equal(first.created, true);
    assert.equal(first.docIds.length, 3);
    assert.deepEqual(f.created.map((draft) => draft.name), DEMO_PEOPLE.map((item) => item.name));
    for (const docId of first.docIds) {
        assert.equal(f.marks.get(docId)?.[DEMO_PEOPLE_ATTR], "true");
        assert.equal(f.marks.get(docId)?.[SANDBOX_ATTR], "true");
    }
    assert.equal(f.relations.length, 3);
    assert.equal(await isSandboxActive(plugin as never), true);

    const second = await enterSandbox(plugin as never, settings, f.deps as never);
    assert.equal(second.created, false);
    assert.deepEqual(second.docIds, first.docIds);
    assert.equal(f.created.length, 3, "重复进入不得重复创建示例联系人");
});

test("一键清空零残留：解除沙盒关系、清关系边元数据、解绑行、删文档，真实联系人毫发无损", async () => {
    const plugin = memoryPlugin();
    const f = fixture();
    const seeded = await enterSandbox(plugin as never, settings, f.deps as never);
    const cleared = await clearSandbox(plugin as never, settings, f.deps as never);

    assert.equal(cleared.removedRows, 3);
    assert.equal(cleared.removedDocs, 3);
    assert.deepEqual(cleared.warnings, []);
    assert.equal(f.removedRelations.length, 3, "两两关系应全部解除");
    assert.equal(f.removedEdgeMeta.length, 3, "关系边元数据应全部清理");
    assert.deepEqual([...new Set(f.removed.flat())].sort(), [...seeded.people.map((person) => person.itemId)].sort());
    assert.deepEqual(f.deleted.sort(), [...seeded.docIds].sort());
    assert.equal(await isSandboxActive(plugin as never), false);
    assert.deepEqual((plugin.store.get("demo-people.json") as { people: unknown[] }).people, []);
    const real = f.summaries.find((item) => item.docId === "20261229210000-real001");
    assert.ok(real && !f.deleted.includes(real.docId) && real.relatedItemIds.length === 0, "真实联系人及其关系不得被触碰");
});

test("安全边界：标记被改动的文档不删除，真实数据不被误删", async () => {
    const plugin = memoryPlugin();
    const f = fixture();
    const seeded = await enterSandbox(plugin as never, settings, f.deps as never);
    f.marks.set(seeded.docIds[0], { [DEMO_PEOPLE_ATTR]: "true", [SANDBOX_ATTR]: "false" });
    const cleared = await clearSandbox(plugin as never, settings, f.deps as never);
    assert.equal(cleared.removedDocs, 2);
    assert.equal(f.deleted.includes(seeded.docIds[0]), false);
    assert.ok(cleared.warnings.some((warning) => warning.includes("非示例标记")));
});

test("空库安全 no-op：无沙盒记录时清空不调用任何删除", async () => {
    const plugin = memoryPlugin();
    const f = fixture();
    const cleared = await clearSandbox(plugin as never, settings, f.deps as never);
    assert.deepEqual(cleared, { removedRows: 0, removedDocs: 0, warnings: [] });
    assert.equal(f.deleted.length, 0);
    assert.equal(f.removed.length, 0);
});

test("UI 与门面接线：空态入口、常驻顶栏清空、宿主顶栏图标、双语词条且未新增样式块", () => {
    const people = read("src/components/people/PeopleView.svelte");
    assert.match(people, /data-testid="sandbox-enter-people"/);
    assert.match(people, /data-testid="sandbox-clear-people"/);
    const workbench = read("src/components/Workbench.svelte");
    assert.match(workbench, /data-testid="sandbox-clear-workbench"/);
    assert.match(workbench, /facade\.clearSandbox/);
    const index = read("src/index.ts");
    assert.match(index, /syncSandboxTopbar/);
    assert.match(index, /clearSandboxFromTopbar/);
    assert.match(index, /data-lvct-sandbox-clear/);
    const facade = read("src/services/contact-facade-methods.ts");
    assert.match(facade, /async enterSandbox/);
    assert.match(facade, /async clearSandbox/);
    assert.match(facade, /async isSandboxActive/);

    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
    for (const key of ["sandboxClear", "sandboxClearing", "sandboxCleared", "sandboxClearFailed", "sandboxTopbarClear"]) {
        assert.ok(zh[key] && en[key], `缺少双语沙盒词条 ${key}`);
    }
    assert.ok(!Object.values(en).some((value) => /[\u3400-\u9fff]/.test(value)), "英文词表不得残留中文");
    assert.equal(/<style[\s>]/.test(workbench), false, "Workbench 不应新增 style 块");
});
