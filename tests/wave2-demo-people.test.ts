/** Wave 2：一键体验 3 位虚拟人脉 + 可一键清除；并核对 CI/元数据切片。 */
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
    DEMO_PEOPLE_STATE_KEY,
    clearDemoContacts,
    hasDemoContacts,
    seedDemoContacts,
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
    const marks = new Map<string, Record<string, string>>();
    const deleted: string[] = [];
    const removed: string[][] = [];
    const summaries: any[] = [];
    const deps = {
        createContact: async (_settings: unknown, draft: any) => {
            created.push(draft);
            const index = created.length.toString(36).padStart(7, "0");
            const summary = {
                docId: `20261229210000-${index}`,
                itemId: `item-${index}`,
                name: draft.name,
                phone: draft.phone,
                email: draft.email,
                wechat: draft.wechat,
                website: draft.website,
                birthday: draft.birthday,
                isLunar: draft.isLunar,
                group: draft.group,
                tags: draft.tags,
                relatedItemIds: [],
            };
            summaries.push(summary);
            return summary;
        },
        addRelation: async (_settings: unknown, first: any, second: any) => {
            relations.push([first.docId, second.docId]);
            return { ok: true };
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
    return { deps, created, relations, marks, deleted, removed, summaries };
}

test("一键体验：创建 3 位带 demo 标记的虚拟人脉并建立两两关系，重复触发不重复建人", async () => {
    const plugin = memoryPlugin();
    const f = fixture();
    const first = await seedDemoContacts(plugin as never, settings, f.deps as never);
    assert.equal(first.created, true);
    assert.equal(first.docIds.length, 3);
    assert.equal(first.firstDocId, first.docIds[0]);
    assert.equal(f.created.length, 3);
    assert.deepEqual(f.created.map((draft) => draft.name), DEMO_PEOPLE.map((item) => item.name));
    assert.equal(f.relations.length, 3);
    for (const docId of first.docIds) assert.equal(f.marks.get(docId)?.[DEMO_PEOPLE_ATTR], "true");
    assert.equal(await hasDemoContacts(plugin as never), true);

    const second = await seedDemoContacts(plugin as never, settings, f.deps as never);
    assert.equal(second.created, false);
    assert.deepEqual(second.docIds, first.docIds);
    assert.equal(f.created.length, 3, "重复点击不得重复创建虚拟人脉");
    assert.equal((plugin.store.get(DEMO_PEOPLE_STATE_KEY) as { people: unknown[] }).people.length, 3);
});

test("一键清除：只解绑并删除仍带 demo 标记的虚拟人脉，清除后空态恢复", async () => {
    const plugin = memoryPlugin();
    const f = fixture();
    const seeded = await seedDemoContacts(plugin as never, settings, f.deps as never);
    const result = await clearDemoContacts(plugin as never, settings, f.deps as never);
    assert.equal(result.removedRows, 3);
    assert.equal(result.removedDocs, 3);
    assert.deepEqual(result.warnings, []);
    assert.deepEqual([...new Set(f.removed.flat())].sort(), [...seeded.people.map((person) => person.itemId)].sort());
    assert.deepEqual(f.deleted.sort(), [...seeded.docIds].sort());
    assert.equal(await hasDemoContacts(plugin as never), false);
    assert.deepEqual((plugin.store.get(DEMO_PEOPLE_STATE_KEY) as { people: unknown[] }).people, []);
});

test("安全边界：标记被改动/读取失败的虚拟人不被删除，失败记录保留供重试", async () => {
    const plugin = memoryPlugin();
    const f = fixture();
    const seeded = await seedDemoContacts(plugin as never, settings, f.deps as never);
    f.marks.set(seeded.docIds[0], { [DEMO_PEOPLE_ATTR]: "false" });
    const depsWithReadFailure = {
        ...f.deps,
        getBlockAttrs: async (docId: string) => {
            if (docId === seeded.docIds[1]) throw new Error("read failed");
            return { ...(f.marks.get(docId) ?? {}) };
        },
    };
    const result = await clearDemoContacts(plugin as never, settings, depsWithReadFailure as never);
    assert.equal(result.removedRows, 1);
    assert.equal(result.removedDocs, 1);
    assert.deepEqual(f.deleted, [seeded.docIds[2]]);
    assert.equal(result.warnings.length, 2);
    const state = plugin.store.get(DEMO_PEOPLE_STATE_KEY) as { people: Array<{ docId: string }> };
    assert.deepEqual(state.people.map((item) => item.docId), [seeded.docIds[1]]);
    assert.equal(f.marks.get(seeded.docIds[0])?.[DEMO_PEOPLE_ATTR], "false");
});

test("空态与入口：PeopleView/Workbench/门面接线 + 中英词条 + 元数据与 CI 切片", () => {
    const people = read("src/components/people/PeopleView.svelte");
    assert.match(people, /一键体验 3 位虚拟人脉/);
    assert.match(people, /一键清除虚拟人脉/);
    assert.match(people, /onSeedDemoContacts/);
    assert.match(people, /onClearDemoContacts/);
    const workbench = read("src/components/Workbench.svelte");
    assert.match(workbench, /facade\.seedDemoContacts/);
    assert.match(workbench, /facade\.clearDemoContacts/);
    const facade = read("src/services/contact-facade-methods.ts");
    assert.match(facade, /async seedDemoContacts/);
    assert.match(facade, /async clearDemoContacts/);
    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
    assert.ok(zh.demoPeopleSeed && en.demoPeopleSeed);
    assert.ok(!Object.values(en).some((value) => /[\u3400-\u9fff]/.test(value)), "英文词表不得残留中文");
    const plugin = JSON.parse(read("plugin.json"));
    assert.equal(plugin.disabledInPublish, true);
    assert.equal(plugin.readme.default, "README.md");
    for (const keyword of ["vCard", "ICS", "MCP"]) assert.ok(plugin.keywords.includes(keyword));
    assert.match(read(".github/workflows/release.yml"), /run-provenance: true/);
    assert.match(read(".github/workflows/release.yml"), /extra-release-assets: dist\/index\.js,dist\/index\.css,plugin\.json/);
    const preflight = read(".github/workflows/linux-zip-preflight.yml");
    for (const sha of ["3d3c42e5aac5ba805825da76410c181273ba90b1", "73e46992e05b19abd31f2f3c20e0e7370d762115", "8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce", "cf430e030ddbb5b0abf93d22962f4752f3646cd9"]) {
        assert.ok(preflight.includes(sha), `linux-zip-preflight 缺 40 位 SHA ${sha}`);
    }
    assert.equal(preflight.includes("@v7") || preflight.includes("@v6"), false);
});
