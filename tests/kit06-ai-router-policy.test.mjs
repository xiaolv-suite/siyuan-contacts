import assert from "node:assert/strict";

const secretStore = { "lv_ai_secret_tier2_apikey": "shared-secret-key" };
const storage = new Map();
globalThis.window = {
    location: { origin: "http://127.0.0.1" },
    localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: (k) => storage.delete(k),
    },
    __LV_SECRET_PLUGIN__: { getSecret: (slot) => secretStore[slot] || "" },
    __LV_AI_GATE__: null,
};
const state = { siyuanOnly: false, allowed: {}, throwChannels: new Set(), code: "ai_origin_mismatch" };
const policyError = (code, msg) => {
    const err = new Error(msg || code);
    err.name = "LvAiPolicyBlockedError";
    err.code = code;
    return err;
};
globalThis.__LV_AI_GATE__ = {
    getLvEcosystemToggles: () => ({ aiSiyuanOnly: state.siyuanOnly, aiSharedKeyAllowedPlugins: state.allowed }),
    isLvPluginSharedKeyAllowed: (source) => {
        const pid = String(source || "");
        if (!pid) return true;
        return state.allowed[pid] !== false;
    },
    assertLvAiChannelAllowed: (ctx) => {
        const ch = String(ctx.channel || "").toLowerCase();
        const isSiyuan = ch === "siyuan" || ch === "siyuan_editor" || ch === "siyuan_legacy" || ch === "rule_fallback";
        if (state.siyuanOnly && !isSiyuan) throw policyError("ai_siyuan_only", "已开启仅允许思源本体 AI");
        if (state.throwChannels.has(ch)) throw policyError(state.code, "policy blocked");
    },
};

const kit = await import("../src/libs/lv-ai-router.ts");
const { LvAiRouter, UserCustomAiProvider, describeAiRoute } = kit;

const baseConfig = () => ({
    enableSiyuan: false,
    enableRuleFallback: true,
    userCustom: { apiKey: "sk-explicit-123456", baseUrl: "https://api.example.com/v1", model: "m" },
    ollama: { enabled: false },
    publicFree: { enabled: false },
    defaultTimeoutMs: 300,
    maxTotalTimeoutMs: 1500,
});

// A. default waterfall: policy rejection is caught into fallbackHistory and local rule fallback continues
state.throwChannels = new Set(["user_custom"]);
state.code = "ai_origin_mismatch";
const r1 = new LvAiRouter(baseConfig());
const res1 = await r1.chat({ messages: [{ role: "user", content: "A 默认瀑布策略拦截" }], source: "siyuan-exam" });
assert.equal(res1.ok, false);
assert.equal(res1.provider, "rule_fallback");
assert.equal(res1.isFallback, true);
assert.equal(res1.policyCode, "ai_origin_mismatch");
const h1 = (res1.fallbackHistory || []).find((h) => h.provider === "user_custom");
assert.ok(h1, "blocked user_custom recorded in fallbackHistory");
assert.equal(h1.policyCode, "ai_origin_mismatch");
assert.equal(h1.error, "ai_policy_blocked");

// B. explicit preferred user_custom blocked by policy -> continue default waterfall instead of throwing
const r2 = new LvAiRouter(baseConfig());
const res2 = await r2.chat({
    messages: [{ role: "user", content: "B 首选通道策略拦截" }],
    preferredProvider: "user_custom",
    source: "siyuan-exam",
});
assert.equal(res2.ok, false);
assert.equal(res2.provider, "rule_fallback");
assert.equal(res2.isFallback, true);
assert.equal(res2.policyCode, "ai_origin_mismatch");
const h2 = (res2.fallbackHistory || []).find((h) => h.provider === "user_custom");
assert.ok(h2 && h2.policyCode === "ai_origin_mismatch", "preferred policy block continues to rule fallback");

// C. aiSiyuanOnly blocks external preferred and falls through to local rule
state.siyuanOnly = true;
state.throwChannels = new Set();
const r3 = new LvAiRouter(baseConfig());
const res3 = await r3.chat({
    messages: [{ role: "user", content: "C 仅思源模式外部首选" }],
    preferredProvider: "user_custom",
    source: "siyuan-exam",
});
assert.equal(res3.provider, "rule_fallback");
assert.equal(res3.policyCode, "ai_siyuan_only");
const h3 = (res3.fallbackHistory || []).find((h) => h.provider === "user_custom");
assert.ok(h3 && h3.policyCode === "ai_siyuan_only", "ai_siyuan_only recorded");
state.siyuanOnly = false;

// D. isConfigured(source) honors shared-key source allowlist
const providerNoExplicit = new UserCustomAiProvider({});
state.allowed = { "siyuan-exam": true, "siyuan-contacts": false };
assert.equal(providerNoExplicit.isConfigured("siyuan-exam"), true);
assert.equal(providerNoExplicit.isConfigured("siyuan-contacts"), false);

// E. testChannel / probeTier2 never throw on policy rejection
state.throwChannels = new Set(["user_custom"]);
state.code = "ai_siyuan_only";
const r4 = new LvAiRouter(baseConfig());
const testRes = await r4.testChannel("user_custom", "siyuan-exam");
assert.equal(testRes.ok, false);
assert.equal(testRes.error, "ai_policy_blocked");
const probeRes = await r4.probeTier2(300, "siyuan-exam");
assert.equal(probeRes.ok, false);
assert.equal(probeRes.error, "ai_policy_blocked");

state.throwChannels = new Set();
state.allowed = { "siyuan-contacts": false };
const r5 = new LvAiRouter({ ...baseConfig(), userCustom: { baseUrl: "https://api.example.com/v1" } });
const probeDenied = await r5.probeTier2(300, "siyuan-contacts");
assert.equal(probeDenied.ok, false);
assert.equal(probeDenied.error, "ai_shared_key_denied");
state.allowed = {};

// F. describeAiRoute aligns with chat: preferred blocked by policy continues to remaining default hops
state.siyuanOnly = true;
const plan = describeAiRoute({
    ...baseConfig(),
    enableSiyuan: true,
    userCustom: { apiKey: "sk-explicit-123456", baseUrl: "https://api.example.com/v1" },
}, { preferredProvider: "user_custom", source: "siyuan-exam" });
assert.equal(plan.aiSiyuanOnly, true);
assert.deepEqual(plan.hops.map((h) => h.provider), ["siyuan", "rule_fallback"]);
const blockedCustom = plan.blocked.find((b) => b.provider === "user_custom");
assert.ok(blockedCustom && /隐私闸门|拦截/.test(blockedCustom.blockedReason));
assert.ok(!plan.summary.includes("直接失败"), "summary must not claim non-existent abort");
state.siyuanOnly = false;

// G. getLvAiPolicyCode is cross-bundle friendly (name/code detection)
assert.equal(kit.getLvAiPolicyCode(policyError("ai_shared_key_denied")), "ai_shared_key_denied");
assert.equal(kit.getLvAiPolicyCode({ name: "LvAiPolicyBlockedError", code: "LV_AI_POLICY_BLOCKED" }), "ai_policy_blocked");
assert.equal(kit.getLvAiPolicyCode(new Error("plain")), null);

// H. router internal fallback gate (no window.__LV_AI_GATE__) aligns gate default-deny;
//    P2-4: explicit/shared apiKey requires authorized source (shared whitelist); known 8 source resolves host slot.
{
    delete globalThis.__LV_AI_GATE__;
    window.__LV_AI_GATE__ = null;
    assert.equal(kit.resolveTier2ApiKey(undefined, "unknown-plugin"), "", "fallback gate denies unknown source shared key");
    // P2-4：显式/共享 apiKey 一律须过 source 共享白名单；无/未知 source 拒绝，已授权官方 source 返回。
    assert.equal(kit.resolveTier2ApiKey("sk-explicit-123456", ""), "", "explicit key rejected without source");
    assert.equal(kit.resolveTier2ApiKey("sk-explicit-123456", "unknown-plugin"), "", "explicit key rejected for unknown source");
    assert.equal(kit.resolveTier2ApiKey("sk-explicit-123456", "siyuan-exam"), "sk-explicit-123456", "explicit key allowed for authorized official source");
    assert.equal(kit.resolveTier2ApiKey(undefined, "siyuan-exam"), "shared-secret-key", "known 8 source allowed by default");
}

console.log("KIT-06 ai router policy fallback test passed");
