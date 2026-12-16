import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";

type MockHandler = (route: string, body: Record<string, unknown>) => unknown;
let mockRouteHandler: MockHandler = () => [];

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export default {}; export function fetchPost(route, body, cb){ Promise.resolve().then(async () => cb(await globalThis.__lvctFactConcMock(route, body))).catch((e) => cb({ code: -1, msg: e.message })); }",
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
process.on("exit", () => hooks.deregister());

(globalThis as unknown as { __lvctFactConcMock: MockHandler }).__lvctFactConcMock = (route, body) => mockRouteHandler(route, body);

const { loadPersonFactsFromDoc, savePersonFactsToDoc, appendPersonFact, updatePersonFacts } = await import("../src/services/doc-section.ts");
const { createExternalBridgeApi } = await import("../src/services/external-bridge.ts");
const { BridgeError } = await import("../src/domain/external-bridge.ts");

const DOC = "20261031100000-persons";
const DOC2 = "20261031100000-person2";
const ROW1 = "20261031100000-row0001";
const ROW2 = "20261031100000-row0002";
const ROOT = path.resolve(import.meta.dirname, "..");

function fact(id: string, text: string, extra: Record<string, unknown> = {}) {
    return { id, text, category: "quote" as const, date: "2026-12-16", ...extra };
}

function installKernelMock(options: { readDelayMs?: number; writeDelayMs?: number } = {}) {
    const blocks: Array<{ id: string; markdown: string }> = [];
    let seq = 0;
    let failNextWrite = false;
    mockRouteHandler = (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("type = 'd'")) return { code: 0, msg: "", data: [{ id: DOC }] };
            if (stmt.includes("custom-lvct-facts")) {
                return {
                    code: 0,
                    msg: "",
                    data: blocks.map((block) => ({ ...block })),
                    __delay: options.readDelayMs ?? 0,
                };
            }
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/block/insertBlock") {
            if (failNextWrite) {
                failNextWrite = false;
                return { code: -1, msg: "写入失败", data: null };
            }
            seq += 1;
            const id = `20261031100000-f${String(seq).padStart(6, "0")}`;
            blocks.push({ id, markdown: String(body.data ?? "") });
            return { code: 0, msg: "", data: [{ doOperations: [{ action: "insert", id }] }], __delay: options.writeDelayMs ?? 0 };
        }
        if (route === "/api/block/updateBlock") {
            if (failNextWrite) {
                failNextWrite = false;
                return { code: -1, msg: "写入失败", data: null };
            }
            const target = blocks.find((block) => block.id === body.id);
            if (!target) return { code: -1, msg: "block not found", data: null };
            target.markdown = String(body.data ?? "");
            return { code: 0, msg: "", data: null, __delay: options.writeDelayMs ?? 0 };
        }
        if (route === "/api/block/deleteBlock") {
            const index = blocks.findIndex((block) => block.id === body.id);
            if (index >= 0) blocks.splice(index, 1);
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: [] };
    };
    const dispatcher: MockHandler = async (route, body) => {
        const result = mockRouteHandler(route, body) as { __delay?: number } & Record<string, unknown>;
        if (result && typeof result === "object" && "__delay" in result) {
            const ms = Number(result.__delay ?? 0);
            delete result.__delay;
            if (ms > 0) await new Promise<void>((resolve) => setTimeout(resolve, ms));
        }
        return result;
    };
    (globalThis as unknown as { __lvctFactConcMock: MockHandler }).__lvctFactConcMock = dispatcher;
    return {
        blocks,
        setFailNextWrite() { failNextWrite = true; },
    };
}

test("M-12 appendPersonFact：并发追加两项事实不丢更新", async () => {
    installKernelMock({ readDelayMs: 5, writeDelayMs: 5 });
    const results = await Promise.all([
        appendPersonFact(null, DOC, fact("f-a", "事实 A")),
        appendPersonFact(null, DOC, fact("f-b", "事实 B")),
    ]);
    assert.equal(results.every((entry) => entry.appended), true);
    const loaded = await loadPersonFactsFromDoc(DOC);
    assert.deepEqual(loaded.map((item) => item.id).sort(), ["f-a", "f-b"]);
});

test("M-12 appendPersonFact：同 sourceRef 重放与并发只保留一条并返回原项", async () => {
    installKernelMock({ readDelayMs: 3, writeDelayMs: 3 });
    const first = await appendPersonFact(null, DOC, fact("f-first", "同一出处", { sourceRef: "glean:clip:42" }));
    const replay = await appendPersonFact(null, DOC, fact("f-second", "同一出处重试", { sourceRef: "glean:clip:42" }));
    assert.equal(first.appended, true);
    assert.equal(replay.appended, false);
    assert.equal(replay.item.id, "f-first");

    const concurrent = await Promise.all([
        appendPersonFact(null, DOC, fact("f-c1", "并发同源", { sourceRef: "shared:ref:9" })),
        appendPersonFact(null, DOC, fact("f-c2", "并发同源", { sourceRef: "shared:ref:9" })),
    ]);
    assert.equal(concurrent.filter((entry) => entry.appended).length, 1);
    const loaded = await loadPersonFactsFromDoc(DOC);
    assert.equal(loaded.length, 2);
    assert.equal(loaded.filter((item) => item.sourceRef === "shared:ref:9").length, 1);
    // 已存在的同一 sourceRef 不同 id 重放也不追加
    const replayWithSameId = await appendPersonFact(null, DOC, fact("f-first", "同一出处", { sourceRef: "glean:clip:42" }));
    assert.equal(replayWithSameId.appended, false);
    assert.equal((await loadPersonFactsFromDoc(DOC)).length, 2);
});

test("M-12 updatePersonFacts：锁内读改写与并发更新不覆盖，结果以回读为准", async () => {
    installKernelMock({ readDelayMs: 4, writeDelayMs: 4 });
    const [one, two] = await Promise.all([
        updatePersonFacts(null, DOC, (current) => [...current, fact("u-1", "更新一")]),
        updatePersonFacts(null, DOC, (current) => [...current, fact("u-2", "更新二")]),
    ]);
    const loaded = await loadPersonFactsFromDoc(DOC);
    assert.deepEqual(loaded.map((item) => item.id).sort(), ["u-1", "u-2"]);
    assert.deepEqual(one.map((item) => item.id), ["u-1"]);
    assert.deepEqual(two.map((item) => item.id).sort(), ["u-1", "u-2"]);

    // 并发追加与删除互不覆盖
    await Promise.all([
        appendPersonFact(null, DOC, fact("u-3", "追加")),
        updatePersonFacts(null, DOC, (current) => current.filter((item) => item.id !== "u-1")),
    ]);
    const after = await loadPersonFactsFromDoc(DOC);
    assert.deepEqual(after.map((item) => item.id).sort(), ["u-2", "u-3"]);
});

test("M-12 updatePersonFacts：按 id/sourceRef 去重，写入失败显式抛错且保留旧事实", async () => {
    const mock = installKernelMock();
    await savePersonFactsToDoc(DOC, [
        fact("legacy-a", "旧一", { sourceRef: "ref:a" }),
        fact("legacy-a", "重复 id"),
        fact("legacy-b", "旧二", { sourceRef: "ref:a" }),
    ]);
    const cleaned = await updatePersonFacts(null, DOC, () => [
        fact("legacy-a", "旧一", { sourceRef: "ref:a" }),
        fact("legacy-a", "重复 id"),
        fact("legacy-b", "旧二", { sourceRef: "ref:a" }),
    ]);
    assert.equal(cleaned.length, 1);
    assert.equal((await loadPersonFactsFromDoc(DOC)).length, 1);

    mock.setFailNextWrite();
    await assert.rejects(updatePersonFacts(null, DOC, (current) => [fact("will-fail", "写入失败"), ...current]), /写入失败|回读未核实|标记区块/);
    const loaded = await loadPersonFactsFromDoc(DOC);
    assert.equal(loaded.length, 1);
    assert.equal(loaded.some((item) => item.id === "will-fail"), false);
});

function bridgeFixture(delays = { loadMs: 5, saveMs: 5 }) {
    const state = {
        roster: [
            { docId: DOC, itemId: ROW1, name: "测试甲", group: "", tags: [] },
            { docId: DOC2, itemId: ROW2, name: "测试乙", group: "", tags: [] },
        ],
        facts: new Map<string, Array<Record<string, unknown>>>(),
        factLoads: 0,
        factSaves: 0,
        locks: 0,
        activeFactOps: 0,
        maxActiveFactOps: 0,
    };
    let queue = Promise.resolve();
    const wait = (ms: number) => ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
    const deps: any = {
        settings: () => ({
            schemaVersion: 1, notebookId: "20261004000000-notebk1", notebookName: "人脉",
            hostDocId: "20261004000000-host001", avId: "20261004000000-av00001", dbBlockId: "20261004000000-block01",
            fieldMap: {}, initializedAt: "2026-10-04",
            externalBridgeProfileEnabled: true, externalBridgeWriteEnabled: true,
        }),
        guard: () => { if (!state.locks && state.roster.length === 0) throw new BridgeError("disposed", "getPerson"); },
        lock: async (task: () => Promise<unknown>) => {
            state.locks += 1;
            const pending = queue.then(task);
            queue = pending.then(() => {}, () => {});
            return pending;
        },
        readRequests: async () => ({ schemaVersion: 1, requests: [] }),
        saveRequests: async () => {},
        people: async () => structuredClone(state.roster),
        search: async (_settings: any, keyword: string) => structuredClone(state.roster).filter((p: any) => p.name.includes(keyword)),
        reachable: async (docId: string) => docId === DOC || docId === DOC2,
        newRequest: () => ({}),
        create: async () => { throw new Error("unused"); },
        event: async () => null,
        record: async () => ({ recorded: true }),
        loadFacts: async (docId: string) => {
            state.factLoads += 1;
            state.activeFactOps += 1;
            state.maxActiveFactOps = Math.max(state.maxActiveFactOps, state.activeFactOps);
            await wait(delays.loadMs);
            const result = structuredClone(state.facts.get(docId) ?? []);
            state.activeFactOps -= 1;
            return result;
        },
        saveFacts: async (docId: string, items: readonly any[]) => {
            state.factSaves += 1;
            state.activeFactOps += 1;
            state.maxActiveFactOps = Math.max(state.maxActiveFactOps, state.activeFactOps);
            await wait(delays.saveMs);
            state.facts.set(docId, structuredClone(items) as Array<Record<string, unknown>>);
            state.activeFactOps -= 1;
        },
    };
    return { state, deps, api: createExternalBridgeApi(deps) };
}

test("M-12 桥 appendFact：持 locked 串行化并发追加，不丢事实", async () => {
    const { state, api } = bridgeFixture({ loadMs: 8, saveMs: 8 });
    const beforeLocks = state.locks;
    const [first, second] = await Promise.all([
        api.appendFact(DOC, { text: "桥并发一", sourceRef: "bridge:1" }),
        api.appendFact(DOC, { text: "桥并发二", sourceRef: "bridge:2" }),
    ]);
    assert.ok(state.locks > beforeLocks, "appendFact 必须经桥 locked() 串行化");
    assert.equal(state.maxActiveFactOps <= 1, true, "appendFact 读写阶段不得并发交叠");
    const stored = state.facts.get(DOC) ?? [];
    assert.equal(stored.length, 2);
    assert.deepEqual(stored.map((item: any) => item.id).sort(), [first.id, second.id].sort());
});

test("M-12 桥 appendFact：同 sourceRef 重放幂等返回原事实且不重复写；getFacts 校验人物", async () => {
    const { state, api } = bridgeFixture({ loadMs: 1, saveMs: 1 });
    const first = await api.appendFact(DOC, { text: "幂等事实", category: "quote", sourceRef: "glean:clip:7" });
    const saveCountAfterFirst = state.factSaves;
    const replay = await api.appendFact(DOC, { text: "幂等事实", category: "quote", sourceRef: "glean:clip:7" });
    assert.equal(replay.id, first.id);
    assert.equal(state.factSaves, saveCountAfterFirst);
    assert.equal((state.facts.get(DOC) ?? []).length, 1);

    const concurrent = await Promise.all([
        api.appendFact(DOC, { text: "并发同源", sourceRef: "bridge:same" }),
        api.appendFact(DOC, { text: "并发同源", sourceRef: "bridge:same" }),
    ]);
    assert.equal(concurrent[0].id, concurrent[1].id);
    assert.equal((state.facts.get(DOC) ?? []).filter((item: any) => item.sourceRef === "bridge:same").length, 1);

    await assert.rejects(() => api.getFacts("not-a-doc-id"), (error: any) => error instanceof BridgeError && error.code === "invalid_input");
    await assert.rejects(() => api.getFacts("20261004000000-missing"), (error: any) => error instanceof BridgeError && error.code === "person_not_found");
    assert.equal((await api.getFacts(DOC)).length, state.facts.get(DOC)!.length);
});

test("M-12 静态守门：五处事实写入入口统一走新服务，不再锁外 load+save", () => {
    const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
    const quick = read("src/components/people/QuickRecordDialog.svelte");
    assert.match(quick, /appendPersonFact/);
    assert.match(quick, /updatePersonFacts/);
    assert.doesNotMatch(quick, /savePersonFactsToDoc\s*\(/);

    const capture = read("src/components/capture/CaptureDialog.svelte");
    assert.match(capture, /appendPersonFact/);

    const mobile = read("src/components/dashboard/MobileQuickRecordModal.svelte");
    assert.match(mobile, /appendPersonFact/);

    const merge = read("src/services/duplicate-merge.ts");
    assert.match(merge, /updatePersonFacts/);

    const bridge = read("src/bridge/external-bridge.ts");
    assert.match(bridge, /updatePersonFacts|mutateFacts/);
});
