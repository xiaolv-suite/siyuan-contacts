import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const stubEl = () => ({
    style: { cssText: "", display: "" },
    setAttribute() {},
    appendChild() {},
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
});
globalThis.window = {
    location: { origin: "http://127.0.0.1" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    setTimeout: (fn) => setTimeout(fn, 0),
    clearTimeout,
    setInterval: () => 1,
    clearInterval() {},
    __LV_KIT_ASSET_OWNER_PLUGIN__: "siyuan-lv-cards",
};
const routeQueries = [];
globalThis.window.describeSharedAiRoute = (query) => {
    routeQueries.push(query);
    return { hops: [{ provider: "user_custom", tierName: "自配商用 Key", configured: true, requiresKey: true, egress: "third_party", leavesDevice: true }], blocked: [], leavesDevice: true, summary: "自配商用 Key" };
};
globalThis.document = {
    head: stubEl(),
    body: stubEl(),
    documentElement: stubEl(),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: stubEl,
    addEventListener() {},
    removeEventListener() {},
};

let fetchCalled = false;
const installed = [];
let savedCalls = [];
globalThis.window.__LV_SECRET_HOST_SERVICE__ = {
    installSession(owner, slots) {
        installed.push([owner, slots.slice()]);
        return {
            owner,
            slots,
            saveSlots(updates, opts) {
                savedCalls.push({ updates, opts });
                return Promise.resolve({ ok: true, persisted: true, verified: true, slots: Object.keys(updates) });
            },
        };
    },
};
globalThis.fetch = async () => { fetchCalled = true; throw new Error("raw fetch should not be called"); };

const code = fs.readFileSync(new URL("../public/lv-kit-ai-hub.js", import.meta.url), "utf8");
vm.runInThisContext(code, { filename: "lv-kit-ai-hub.js" });
const exportObj = globalThis.window.__LV_KIT_CHUNKS__ && globalThis.window.__LV_KIT_CHUNKS__["lv-kit-ai-hub"];
assert.ok(exportObj && typeof exportObj.init === "function");
assert.equal(exportObj.protocol, 210);
assert.equal(globalThis.__LV_KIT_CHUNK_EXPORT__, undefined, "chunk must not leak legacy global export");
const env = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.window.localStorage,
    fetch: globalThis.fetch,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    AbortController,
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    ensureStyles() {},
    injectChunkStyles() {},
    escapeHtml(value) { return String(value ?? ""); },
};
const chunk = exportObj.init(env);
assert.equal(typeof chunk.persistSecretToSiyuanSlot, "function");

const res1 = await chunk.persistSecretToSiyuanSlot("  chunk-secret-123  ");
assert.equal(res1.ok, true);
const res2 = await chunk.persistSecretToSiyuanSlot("chunk-secret-456");
assert.equal(res2.ok, true);
assert.equal(fetchCalled, false, "chunk must not POST setSecrets directly");
assert.equal(installed.length, 1, "chunk reuses a single installed session");
assert.deepEqual(installed[0], ["lv-kit-ai-hub", ["lv_ai_secret_tier2_apikey"]]);
assert.equal(savedCalls.length, 2);
assert.deepEqual(savedCalls[0].updates, { lv_ai_secret_tier2_apikey: "chunk-secret-123" });
assert.equal(savedCalls[0].opts.source, "lv-kit-ai-hub");
assert.deepEqual(savedCalls[1].updates, { lv_ai_secret_tier2_apikey: "chunk-secret-456" });

// AI hub display path passes source to route preview (shared key availability under default-deny)
const flowHtml = chunk.buildAiWaterfallFlowchartHtml("auto");
assert.ok(routeQueries.length >= 1, "waterfall card must query shared route preview");
assert.equal(routeQueries[0].source, "siyuan-lv-cards", "AI hub preview passes host/source to route");
assert.ok(String(flowHtml).length > 0);
chunk.buildAiWaterfallFlowchartHtml("user_custom");
assert.equal(routeQueries[routeQueries.length - 1].preferredProvider, "user_custom");
assert.equal(routeQueries[routeQueries.length - 1].source, "siyuan-lv-cards");

// service unavailable must fail explicitly, never fallback to direct POST
globalThis.window.__LV_SECRET_HOST_SERVICE__ = null;
const freshChunk = exportObj.init(env);
const res3 = await freshChunk.persistSecretToSiyuanSlot("x");
assert.equal(res3.ok, false);
assert.equal(res3.reason, "secret_host_unavailable");
assert.equal(fetchCalled, false);

console.log("KIT-08 ai-hub chunk secret-host + route source test passed");
