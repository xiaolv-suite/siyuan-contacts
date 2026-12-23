import assert from "node:assert/strict";

const storage = new Map();
const storageWrites = [];
globalThis.window = {
    location: { origin: "http://127.0.0.1" },
    localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => { storage.set(k, String(v)); storageWrites.push([k, String(v)]); },
        removeItem: (k) => storage.delete(k),
    },
    siyuan: { config: { secrets: { items: [] } } },
};
globalThis.localStorage = globalThis.window.localStorage;

const hostKit = await import("../src/libs/lv-secret-host.ts");
const {
    LV_SECRET_SLOTS,
    LV_SECRET_HOST_PROTOCOL,
    getLvSecretHostService,
    createLvSecretHostServiceForTesting,
    getRecentSecretHostDiagnostics,
    clearSecretHostDiagnostics,
} = hostKit;
const slotA = LV_SECRET_SLOTS.AI_TIER2_API_KEY;
const slotB = LV_SECRET_SLOTS.CARDS_ANKI_CLIENT_KEY;
const slotC = LV_SECRET_SLOTS.CHECKIN_WEREAD_API_KEY;
const SECRET_A = "sk-secret-A-987654321";
const SECRET_B = "sk-secret-B-123456789";

const jsonRes = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
});

function makeScriptedFetch(handlers) {
    const calls = [];
    const fn = async (url, init = {}) => {
        const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
        calls.push({ url, body });
        const h = handlers[url];
        if (!h) throw new Error(`unexpected url ${url}`);
        return h(body, calls);
    };
    fn.calls = calls;
    return fn;
}

// ---------- 1. fresh read merge preserves concurrent other slot and metadata ----------
{
    window.siyuan = { config: { secrets: { items: [
        { name: slotA, value: "oldA" },
        { name: slotB, value: "staleB-should-be-replaced-by-fresh" },
    ] } } };
    const freshItems = [
        { name: slotA, value: "oldA", note: "keep-meta" },
        { name: "other-plugin-slot", value: "other-value", extra: 1 },
        { name: slotB, value: "freshB-from-other-window" },
    ];
    const fetchFn = makeScriptedFetch({
        "/api/system/getConf": () => jsonRes(200, { code: 0, data: { conf: { secrets: { items: freshItems } } } }),
        "/api/setting/setSecrets": (body) => jsonRes(200, { code: 0, data: { items: body.items } }),
    });
    const service = createLvSecretHostServiceForTesting();
    const session = service.installSession("siyuan-exam", [slotA, slotB]);
    clearSecretHostDiagnostics();
    const res = await session.saveSlots({ [slotA]: SECRET_A }, { fetch: fetchFn, timeoutMs: 1000, source: "siyuan-exam", reason: "settings-save" });
    assert.equal(res.ok, true);
    assert.equal(res.persisted, true);
    assert.equal(res.verified, true);
    assert.deepEqual(res.slots, [slotA]);
    const post = fetchFn.calls.find((c) => c.url === "/api/setting/setSecrets");
    assert.ok(post);
    const postedItems = post.body.items;
    assert.equal(postedItems.length, 3);
    assert.equal(postedItems[0].name, slotA);
    assert.equal(postedItems[0].value, SECRET_A);
    assert.equal(postedItems[0].note, "keep-meta");
    assert.equal(postedItems[1].name, "other-plugin-slot");
    assert.equal(postedItems[1].value, "other-value");
    assert.equal(postedItems[1].extra, 1);
    assert.equal(postedItems[2].name, slotB);
    assert.equal(postedItems[2].value, "freshB-from-other-window");
    // local cache updated from readback only
    assert.equal(window.siyuan.config.secrets.items.find((i) => i.name === slotA).value, SECRET_A);
    assert.equal(window.siyuan.config.secrets.items.find((i) => i.name === slotB).value, "freshB-from-other-window");
    // no localStorage persistence of secrets
    assert.ok(!storageWrites.some(([, v]) => v.includes(SECRET_A) || v.includes(SECRET_B)));
    const diag = JSON.stringify(getRecentSecretHostDiagnostics());
    assert.ok(!diag.includes(SECRET_A), "diagnostics must not contain secret values");
    assert.ok(diag.includes(slotA));
    assert.equal(service.activeSessionCount(), 1);
}

// ---------- 2. POST response without items triggers fresh `/api/system/getConf` readback ----------
{
    const freshItems = [{ name: slotB, value: "oldB" }];
    const readbackItems = [{ name: slotB, value: SECRET_B }];
    let confCalls = 0;
    const fetchFn = makeScriptedFetch({
        "/api/system/getConf": () => {
            confCalls += 1;
            return jsonRes(200, { code: 0, data: { conf: { secrets: { items: confCalls === 1 ? freshItems : readbackItems } } } });
        },
        "/api/setting/setSecrets": () => jsonRes(200, { code: 0, data: {} }),
    });
    const service = createLvSecretHostServiceForTesting();
    const session = service.installSession("siyuan-lv-cards", [slotB]);
    const res = await session.saveSlots({ [slotB]: SECRET_B }, { fetch: fetchFn, timeoutMs: 1000 });
    assert.equal(res.ok, true);
    assert.equal(res.persisted, true);
    assert.equal(confCalls, 2, "must perform post-write readback when response omits data.items");
}

// ---------- 3. target readback mismatch fails explicitly, cache unchanged ----------
{
    const stale = [{ name: slotA, value: "oldA" }];
    window.siyuan = { config: { secrets: { items: stale.map((i) => ({ ...i })) } } };
    const fetchFn = makeScriptedFetch({
        "/api/system/getConf": () => jsonRes(200, { code: 0, data: { conf: { secrets: { items: stale } } } }),
        "/api/setting/setSecrets": () => jsonRes(200, { code: 0, data: { items: [{ name: slotA, value: "oldA" }] } }),
    });
    const service = createLvSecretHostServiceForTesting();
    const session = service.installSession("siyuan-exam", [slotA]);
    const res = await session.saveSlots({ [slotA]: SECRET_A }, { fetch: fetchFn, timeoutMs: 1000 });
    assert.equal(res.ok, false);
    assert.equal(res.persisted, false);
    assert.equal(res.reason, "secret_readback_mismatch");
    assert.equal(window.siyuan.config.secrets.items[0].value, "oldA", "cache must not be updated on mismatch");
}

// ---------- 4. non-target slot modified concurrently -> concurrent_modification ----------
{
    const freshItems = [{ name: slotA, value: "oldA" }, { name: "other-slot", value: "v1" }];
    const readbackItems = [{ name: slotA, value: SECRET_A }, { name: "other-slot", value: "v2-changed-by-other" }];
    const fetchFn = makeScriptedFetch({
        "/api/system/getConf": () => jsonRes(200, { code: 0, data: { conf: { secrets: { items: freshItems } } } }),
        "/api/setting/setSecrets": () => jsonRes(200, { code: 0, data: { items: readbackItems } }),
    });
    const service = createLvSecretHostServiceForTesting();
    const session = service.installSession("siyuan-exam", [slotA]);
    const res = await session.saveSlots({ [slotA]: SECRET_A }, { fetch: fetchFn, timeoutMs: 1000 });
    assert.equal(res.ok, false);
    assert.equal(res.persisted, false);
    assert.equal(res.reason, "concurrent_modification");
}

// ---------- 5. pre-read failure / HTTP failure / readonly ----------
{
    const service = createLvSecretHostServiceForTesting();
    const session = service.installSession("siyuan-exam", [slotA]);
    const badRead = makeScriptedFetch({
        "/api/system/getConf": () => jsonRes(500, { code: 500 }),
        "/api/setting/setSecrets": () => { throw new Error("must not POST"); },
    });
    const r1 = await session.saveSlots({ [slotA]: SECRET_A }, { fetch: badRead, timeoutMs: 500 });
    assert.equal(r1.ok, false);
    assert.equal(r1.persisted, false);
    assert.equal(r1.reason, "secrets_read_failed");
    assert.ok(!badRead.calls.some((c) => c.url === "/api/setting/setSecrets"));

    const failPost = makeScriptedFetch({
        "/api/system/getConf": () => jsonRes(200, { code: 0, data: { conf: { secrets: { items: [] } } } }),
        "/api/setting/setSecrets": () => jsonRes(500, {}),
    });
    const r2 = await session.saveSlots({ [slotA]: SECRET_A }, { fetch: failPost, timeoutMs: 500 });
    assert.equal(r2.ok, false);
    assert.equal(r2.reason, "http_500");

    const roPost = makeScriptedFetch({
        "/api/system/getConf": () => jsonRes(200, { code: 0, data: { conf: { secrets: { items: [] } } } }),
        "/api/setting/setSecrets": () => jsonRes(403, {}),
    });
    const r3 = await session.saveSlots({ [slotA]: SECRET_A }, { fetch: roPost, timeoutMs: 500 });
    assert.equal(r3.ok, false);
    assert.equal(r3.persisted, false);
    assert.equal(r3.reason, "readonly_or_non_admin");
    assert.equal(r3.readOnlyFallback, true);

    window.siyuan.isReadOnly = true;
    let fetchCalled = false;
    const roHost = async () => { fetchCalled = true; return jsonRes(200, {}); };
    const r4 = await session.saveSlots({ [slotA]: SECRET_A }, { fetch: roHost });
    assert.equal(r4.ok, false);
    assert.equal(r4.reason, "readonly_or_non_admin");
    assert.equal(r4.readOnlyFallback, true);
    assert.equal(fetchCalled, false, "readonly must short-circuit before fetch");
    delete window.siyuan.isReadOnly;
}

// ---------- 6. empty value deletes slot; duplicate target slots deduped ----------
{
    const freshItems = [
        { name: slotA, value: "oldA" },
        { name: slotA, value: "dupA" },
        { name: "other", value: "keep" },
    ];
    const fetchFn = makeScriptedFetch({
        "/api/system/getConf": () => jsonRes(200, { code: 0, data: { conf: { secrets: { items: freshItems } } } }),
        "/api/setting/setSecrets": (body) => jsonRes(200, { code: 0, data: { items: body.items } }),
    });
    const service = createLvSecretHostServiceForTesting();
    const session = service.installSession("siyuan-exam", [slotA]);
    const res = await session.saveSlots({ [slotA]: "" }, { fetch: fetchFn, timeoutMs: 1000 });
    assert.equal(res.ok, true);
    const posted = fetchFn.calls.find((c) => c.url === "/api/setting/setSecrets").body.items;
    assert.deepEqual(posted, [{ name: "other", value: "keep" }]);
}

// ---------- 7. validation + session lifecycle ----------
{
    const service = createLvSecretHostServiceForTesting();
    const session = service.installSession("siyuan-exam", [slotA]);
    const fetchFn = makeScriptedFetch({});
    assert.equal((await session.saveSlots({ [slotB]: "x" }, { fetch: fetchFn })).reason, "invalid_slot");
    assert.equal((await session.saveSlots({ [slotA]: 123 }, { fetch: fetchFn })).reason, "invalid_value");
    assert.equal((await service.saveHostSecrets({ [slotA]: "x" }, { fetch: fetchFn })).reason, "session_required");
    session.dispose();
    assert.equal((await session.saveSlots({ [slotA]: "x" }, { fetch: fetchFn })).reason, "invalid_session");
    assert.equal(service.activeSessionCount(), 0);
    assert.equal(fetchFn.calls.length, 0);
}

// ---------- 8. lock fallback serializes two owners and prevents lost updates ----------
{
    const server = { items: [{ name: "seed", value: "seed-value" }] };
    let active = 0;
    let maxActive = 0;
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    const slowFetch = async (url, init = {}) => {
        active += 1;
        if (active > maxActive) maxActive = active;
        try {
            await delay(15);
            const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
            if (url === "/api/system/getConf") {
                return jsonRes(200, { code: 0, data: { conf: { secrets: { items: server.items.map((i) => ({ ...i })) } } } });
            }
            if (url === "/api/setting/setSecrets") {
                server.items = body.items.map((i) => ({ ...i }));
                return jsonRes(200, { code: 0, data: {} });
            }
            throw new Error("unexpected url");
        } finally {
            active -= 1;
        }
    };
    const service = createLvSecretHostServiceForTesting();
    const s1 = service.installSession("siyuan-exam", [slotA]);
    const s2 = service.installSession("siyuan-contacts", [slotB]);
    const [r1, r2] = await Promise.all([
        s1.saveSlots({ [slotA]: SECRET_A }, { fetch: slowFetch, timeoutMs: 2000 }),
        s2.saveSlots({ [slotB]: SECRET_B }, { fetch: slowFetch, timeoutMs: 2000 }),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.ok(maxActive <= 1, `writes must be serialized by shared lock, saw overlap ${maxActive}`);
    const names = server.items.map((i) => i.name).sort();
    assert.deepEqual(names, [slotA, "seed", slotB].sort(), "neither concurrent write may be lost");
}

// ---------- 8b. Web Locks: lockTimeoutMs only bounds lock acquisition, never task execution ----------
{
    const makeLocks = () => {
        let tail = Promise.resolve();
        return {
            request(_name, cb) {
                const prev = tail;
                let release;
                const gate = new Promise((resolve) => { release = resolve; });
                tail = prev.catch(() => {}).then(() => gate);
                return prev.catch(() => {}).then(async () => {
                    try { return await cb(); } finally { release(); }
                });
            },
        };
    };
    const locks = makeLocks();
    window.navigator = { locks };
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    let serverItems = [{ name: "keep-lock", value: "keep" }];
    const slowFetch = async (url, init = {}) => {
        await delay(25);
        if (url === "/api/system/getConf") {
            return jsonRes(200, { code: 0, data: { conf: { secrets: { items: serverItems.map((it) => ({ ...it })) } } } });
        }
        if (url === "/api/setting/setSecrets") {
            const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
            serverItems = (body.items || []).map((it) => ({ ...it }));
            return jsonRes(200, { code: 0, data: { items: serverItems.map((it) => ({ ...it })) } });
        }
        throw new Error(`unexpected ${url}`);
    };
    const service = createLvSecretHostServiceForTesting();
    const session = service.installSession("siyuan-exam", [slotA]);
    window.siyuan = { config: { secrets: { items: [] } } };
    // total task ~50ms > lockTimeoutMs 20; must still succeed and never return fake locked_timeout.
    const res = await session.saveSlots({ [slotA]: SECRET_A }, { fetch: slowFetch, timeoutMs: 1000, lockTimeoutMs: 20 });
    assert.equal(res.ok, true);
    assert.equal(res.persisted, true);
    assert.equal(res.verified, true);
    assert.equal(window.siyuan.config.secrets.items.find((it) => it.name === slotA)?.value, SECRET_A);

    // lock wait timeout: queued behind held lock -> locked_timeout and task/reentrant side effect must never run.
    let fetchCalls = 0;
    const countingFetch = async (url, init = {}) => { fetchCalls += 1; return slowFetch(url, init); };
    const hold = locks.request("hold-test", async () => { await delay(80); });
    const waiting = await session.saveSlots({ [slotA]: "should-not-write" }, { fetch: countingFetch, timeoutMs: 500, lockTimeoutMs: 12 });
    assert.equal(waiting.ok, false);
    assert.equal(waiting.persisted, false);
    assert.equal(waiting.reason, "locked_timeout");
    await hold;
    await delay(40);
    assert.equal(fetchCalls, 0, "timed-out waiter must skip task when lock later granted");

    // installLvSecretHost({allowedSlots: []}) must not widen to all known slots
    const emptySvc = createLvSecretHostServiceForTesting();
    const emptySession = hostKit.installLvSecretHost({ owner: "empty-owner", service: emptySvc, allowedSlots: [] });
    assert.deepEqual(emptySession.slots, []);
    const emptyRes = await emptySession.saveSlots({ [slotA]: "x" }, { fetch: async () => { throw new Error("must not fetch"); } });
    assert.equal(emptyRes.reason, "invalid_slot");
    emptySession.dispose();
    delete window.navigator;
}

// ---------- 9. session memory fallback (migration failure) is memory-only ----------
{
    window.siyuan = { config: { secrets: { items: [] } } };
    const service = createLvSecretHostServiceForTesting();
    const session = service.installSession("siyuan-checkin", [slotC]);
    assert.equal(session.readSlot(slotC), "");
    assert.equal(session.rememberSessionSecret(slotC, "weread-memory-only"), true);
    assert.equal(session.readSlot(slotC), "weread-memory-only");
    const st = session.status([slotC]);
    assert.deepEqual(st, [{ slot: slotC, configured: true, source: "session_memory" }]);
    assert.equal(JSON.stringify(st).includes("weread-memory-only"), false);
    session.dispose();
    assert.equal(session.readSlot(slotC), "");
    assert.deepEqual(session.status([slotC]), [{ slot: slotC, configured: false, source: "none" }]);
}

// ---------- 10. shared window service has no raw global read/write names ----------
{
    const shared = getLvSecretHostService();
    assert.equal(shared.protocol, LV_SECRET_HOST_PROTOCOL);
    assert.equal(typeof shared.readSlot, "undefined");
    assert.equal(typeof window.resolveTier2ApiKey, "undefined");
    assert.equal(typeof window.saveTier2SecretToHost, "undefined");
    assert.equal(window.__LV_SECRET_HOST_SERVICE__.protocol, LV_SECRET_HOST_PROTOCOL);
    assert.ok(!JSON.stringify(Object.keys(window.__LV_SECRET_HOST_SERVICE__)).includes("getSecret"));
}

// ---------- 11. gate default-deny for shared AI Key; 8 known plugins default true ----------
{
    storageWrites.length = 0;
    const gate = await import("../src/libs/lv-ai-gate.ts");
    const { isLvPluginSharedKeyAllowed, assertLvAiChannelAllowed, getLvEcosystemToggles, setLvEcosystemToggles, createDefaultLvEcosystemToggles } = gate;
    const defaults = createDefaultLvEcosystemToggles();
    assert.equal(Object.keys(defaults.aiSharedKeyAllowedPlugins).length, 8);
    assert.equal(isLvPluginSharedKeyAllowed(""), false, "empty source must be denied");
    assert.equal(isLvPluginSharedKeyAllowed(undefined), false, "missing source must be denied");
    assert.equal(isLvPluginSharedKeyAllowed("unknown-plugin"), false, "unknown source must be denied");
    for (const id of Object.keys(defaults.aiSharedKeyAllowedPlugins)) {
        assert.equal(isLvPluginSharedKeyAllowed(id), true, `${id} default allowed`);
    }
    setLvEcosystemToggles({ aiSharedKeyAllowedPlugins: { "siyuan-contacts": false } });
    assert.equal(isLvPluginSharedKeyAllowed("siyuan-contacts"), false, "user opt-out honored");
    assert.equal(isLvPluginSharedKeyAllowed("siyuan-exam"), true, "other known plugin unaffected");
    assert.equal(isLvPluginSharedKeyAllowed("unknown-plugin"), false);

    let deniedCode = null;
    try {
        assertLvAiChannelAllowed({ source: "unknown-plugin", channel: "user_custom", usesSharedKey: true });
    } catch (e) { deniedCode = e?.code || null; }
    assert.equal(deniedCode, "ai_shared_key_denied");
    // explicit private key (usesSharedKey=false) not affected by shared allowlist
    assert.doesNotThrow(() => assertLvAiChannelAllowed({ source: "unknown-plugin", channel: "user_custom", usesSharedKey: false, endpoint: "https://api.example.com/v1" }));
}

// ---------- 12. router delegates writes to secret host + legacy plaintext stripped immediately ----------
{
    const router = await import("../src/libs/lv-ai-router.ts");
    const posted = [];
    window.fetch = async (url, init = {}) => {
        if (String(url).includes("/api/system/getConf")) {
            return { ok: true, status: 200, json: async () => ({ code: 0, data: { conf: { secrets: { items: [{ name: "keep-slot", value: "keep-value" }] } } } }) };
        }
        if (String(url).includes("/api/setting/setSecrets")) {
            const body = JSON.parse(init.body || "{}");
            posted.push(body);
            return { ok: true, status: 200, json: async () => ({ code: 0, data: { items: body.items } }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    window.siyuan = { config: { secrets: { items: [] } } };
    const saved = await router.saveTier2SecretToHost("sk-router-new-999");
    assert.equal(saved.ok, true, "router write delegates to secret host and verifies readback");
    assert.equal(posted.length, 1);
    assert.ok(posted[0].items.some((it) => it.name === "keep-slot" && it.value === "keep-value"), "fresh snapshot non-target slot preserved");
    assert.ok(posted[0].items.some((it) => it.name === "lv_ai_secret_tier2_apikey" && it.value === "sk-router-new-999"));

    const legacyKey = "sk-legacy-plaintext-123";
    storage.set("lv_ai_router_config_v1", JSON.stringify({ userCustom: { apiKey: legacyKey, baseUrl: "https://api.example.com/v1" } }));
    const loaded = router.loadAiRouterConfig();
    assert.equal(loaded.userCustom?.apiKey, undefined, "loadAiRouterConfig runtime view has no plaintext");
    assert.ok(!String(storage.get("lv_ai_router_config_v1")).includes(legacyKey), "legacy plaintext stripped from localStorage immediately");
    await router.waitForLegacyAiRouterSecretMigration();
    const cleanedRaw = String(storage.get("lv_ai_router_config_v1"));
    assert.ok(!cleanedRaw.includes(legacyKey), "plaintext never written back after migration");
    assert.equal(JSON.parse(cleanedRaw).userCustom.hasSecret, true, "host verified metadata set after migration success");

    // migration failure: plaintext stripped immediately, never written back, session memory keeps key + explicit warning
    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => { warnings.push(args.map((a) => String(a)).join(" ")); };
    try {
        window.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
        window.siyuan = { config: { secrets: { items: [] } } };
        const failKey = "sk-legacy-fail-456";
        storage.set("lv_ai_router_config_v1", JSON.stringify({ userCustom: { apiKey: failKey, baseUrl: "https://api.example.com/v1" } }));
        const failLoaded = router.loadAiRouterConfig();
        assert.equal(failLoaded.userCustom?.apiKey, undefined);
        assert.ok(!String(storage.get("lv_ai_router_config_v1")).includes(failKey), "failure path strips plaintext immediately");
        await router.waitForLegacyAiRouterSecretMigration();
        assert.ok(!String(storage.get("lv_ai_router_config_v1")).includes(failKey), "failure never writes plaintext back");
        assert.equal(JSON.parse(String(storage.get("lv_ai_router_config_v1"))).userCustom.hasSecret, false);
        assert.ok(warnings.some((w) => w.includes("LvAiRouter") && w.includes("仅本次会话内存有效")), "failure emits explicit migration warning");
        assert.equal(router.resolveTier2ApiKey(undefined, "siyuan-exam"), failKey, "failed migration key remains current-page memory fallback");
        assert.equal(router.resolveTier2ApiKey(undefined, "unknown-plugin"), "", "unknown source shared key denied");
        assert.equal(router.resolveTier2ApiKey(undefined, ""), "", "empty source shared key denied");
        assert.equal(router.resolveTier2ApiKey(undefined), "", "missing source shared key denied");
        // P2-4：显式/共享 apiKey 一律须过 source 共享白名单；无/未知 source 拒绝，已授权官方 source 返回。
        assert.equal(router.resolveTier2ApiKey("explicit-private-key", ""), "", "explicit key rejected without source");
        assert.equal(router.resolveTier2ApiKey("explicit-private-key", "unknown-plugin"), "", "explicit key rejected for unknown source");
        assert.equal(router.resolveTier2ApiKey("explicit-private-key", "siyuan-exam"), "explicit-private-key", "explicit key allowed for authorized official source");
        // notice 侧 resolveSharedSecretFromHost 必须带 source 调 window.resolveTier2ApiKey，才能读到 router 失败迁移的内存兜底 Key。
        const resolveCalls = [];
        let capturedChatKey = "";
        window.resolveTier2ApiKey = (explicit, source) => {
            resolveCalls.push({ explicit, source });
            return source === "siyuan-exam" ? failKey : "";
        };
        window.__LV_KIT_CHUNKS__ = {
            "lv-kit-ai-hub": {
                protocol: 210,
                init() {
                    return {
                        queueAiChatRequest: async (opts) => {
                            capturedChatKey = String(opts?.apiKey || "");
                            return { content: "ok", model: "m", totalTokens: 1 };
                        },
                    };
                },
            },
        };
        delete window.__LV_AI_GATEWAY__;

        // 先验证 notice 在自身内存无 Key 时可经 window.resolveTier2ApiKey(undefined, source) 读到 router 失败迁移的内存兜底 Key
        storage.delete("lv_ai_shared_config");
        const noticeKit = await import("../src/libs/lv-notice-kit.ts");
        const chatRes = await noticeKit.lvAi.chat({ source: "siyuan-exam", endpoint: "https://api.example.com/v1", model: "m", messages: [{ role: "user", content: "hi" }] });
        assert.equal(chatRes.content, "ok");
        assert.ok(resolveCalls.some((c) => c.source === "siyuan-exam"), "notice passes source to window.resolveTier2ApiKey");
        assert.equal(capturedChatKey, failKey, "notice reads router failed-migration memory key via source");

        // notice-kit migration failure path: warning + no plaintext persistence + hasSecret false
        storage.delete("lv_ai_shared_config");
        noticeKit.lvAi.setConfig({ endpoint: "https://api.example.com/v1", apiKey: "sk-notice-fail-789", model: "deepseek-chat" });
        await noticeKit.lvAi.waitForLegacyMigration();
        const noticeRaw = String(storage.get("lv_ai_shared_config") || "");
        assert.ok(!noticeRaw.includes("sk-notice-fail-789"), "notice legacy plaintext never persists");
        assert.equal(JSON.parse(noticeRaw).hasSecret, false, "notice host metadata stays false on failed write");
        assert.ok(warnings.some((w) => w.includes("LvNoticeKit") && w.includes("仅本次会话内存有效")), "notice failure emits explicit warning");
    } finally {
        console.warn = origWarn;
    }
}

console.log("KIT-07/08 secret-host + gate default-deny test passed");
