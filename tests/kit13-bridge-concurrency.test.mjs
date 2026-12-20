import assert from "node:assert/strict";

const trustedExamPlugin = { name: "siyuan-exam", loadData() {}, saveData() {} };
globalThis.window = {
    location: { origin: "http://127.0.0.1" },
    siyuan: { ws: { app: { plugins: [trustedExamPlugin] } } },
};

const kit = await import("../src/libs/ecosystem-bridge-kit.ts");
const SECRET = "SECRET-SHOULD-NOT-APPEAR";

// 1. read bridge reentrancy default reject
let finishFirst;
window.lvExam = {
    protocol: 1,
    capabilities: ["stats.read"],
    stats() { return "ok"; },
};
const first = kit.callBridgeOutcome("exam", "stats.read", () => new Promise((r) => { finishFirst = r; }), {
    accessMode: "read",
    timeoutMs: 5000,
    operationId: "op-reentrant-1",
});
const overlap = await kit.callBridgeOutcome("exam", "stats.read", () => "second", { accessMode: "read" });
assert.equal(overlap.state, "rejected");
assert.equal(overlap.code, "bridge-reentrant-call");
finishFirst("first-done");
const firstRes = await first;
assert.equal(firstRes.state, "applied");
assert.equal(firstRes.data, "first-done");

// 2. allowConcurrent opt-in permits same caller+target+capability overlap
let finishA, finishB;
const a = kit.callBridgeOutcome("exam", "stats.read", () => new Promise((r) => { finishA = r; }), { accessMode: "read", timeoutMs: 5000, allowConcurrent: true });
const b = kit.callBridgeOutcome("exam", "stats.read", () => new Promise((r) => { finishB = r; }), { accessMode: "read", timeoutMs: 5000, allowConcurrent: true });
await new Promise((r) => setTimeout(r, 0));
finishA("A"); finishB("B");
assert.deepEqual((await a).data, "A");
assert.deepEqual((await b).data, "B");

// 3. hop/maxHops/cycle guard
const hopLimited = await kit.callBridgeOutcome("exam", "stats.read", () => "x", { accessMode: "read", hop: 2, maxHops: 2 });
assert.equal(hopLimited.state, "rejected");
assert.equal(hopLimited.code, "bridge-hop-limit");
const cyclic = await kit.callBridgeOutcome("exam", "stats.read", () => "x", { accessMode: "read", callChain: ["exam"], hop: 1 });
assert.equal(cyclic.state, "rejected");
assert.equal(cyclic.code, "bridge-cycle-detected");
assert.equal(cyclic.hop, 1);

// 4. diagnostics never carry args or keys
kit.clearBridgeDiagnostics();
window.lvExam.stats = () => { void SECRET; return SECRET; };
const okOutcome = await kit.callBridgeOutcome("exam", "stats.read", (bridge) => { void SECRET; return bridge.stats(); }, {
    accessMode: "read",
    timeoutMs: 3000,
    operationId: "op-diag-1",
    callerPluginId: "siyuan-exam",
});
assert.equal(okOutcome.state, "applied");
const rejectedOutcome = await kit.callBridgeOutcome("checkin", "events.record.batch", () => "never", {
    timeoutMs: 100,
    operationId: "op-write-denied",
});
assert.equal(rejectedOutcome.state, "rejected");
const diagJson = JSON.stringify(kit.getRecentBridgeDiagnostics());
assert.ok(!diagJson.includes(SECRET), "diagnostics must not include args or returned data");
assert.ok(diagJson.includes("op-write-denied"));
assert.ok(diagJson.includes("events.record.batch"));
assert.ok(kit.getRecentBridgeDiagnostics().length <= 200);

// 5. logCheckinEventOutcome structured states + boolean adapter
const proof = kit.bindTrustedBridgeCaller(trustedExamPlugin);
delete window.lvCheckin;
const unavailable = await kit.logCheckinEventOutcome({
    itemId: "item-1", externalRef: "ref-unavailable", callerPluginId: "siyuan-exam", callerProof: proof,
});
assert.equal(unavailable.state, "unavailable");
assert.equal(await kit.logCheckinEventSafely({
    itemId: "item-1", externalRef: "ref-unavailable", callerPluginId: "siyuan-exam", callerProof: proof,
}), false);

let checkinMode = "recorded";
window.lvCheckin = {
    protocol: 1,
    hasCapability: (cap) => cap === "events.record.batch",
    async recordEventsBatch(events) {
        if (checkinMode === "timeout") return new Promise(() => {});
        if (checkinMode === "duplicate") return [{ kind: "duplicate" }];
        if (checkinMode === "ignored") return [{ kind: "ignored" }];
        return [{ kind: "recorded", id: String(events[0]?.externalRef || "") }];
    },
};
const applied = await kit.logCheckinEventOutcome({
    itemId: "item-1", externalRef: "ref-1", callerPluginId: "siyuan-exam", callerProof: proof,
});
assert.equal(applied.state, "applied");
assert.equal(applied.data, true);
assert.equal(applied.operationId, "checkin:siyuan-exam:ref-1");

checkinMode = "duplicate";
const duplicate = await kit.logCheckinEventOutcome({
    itemId: "item-1", externalRef: "ref-1", callerPluginId: "siyuan-exam", callerProof: proof,
});
assert.equal(duplicate.state, "applied");
assert.equal(duplicate.data, true);

checkinMode = "ignored";
const ignored = await kit.logCheckinEventOutcome({
    itemId: "item-1", externalRef: "ref-ignored", callerPluginId: "siyuan-exam", callerProof: proof,
});
assert.equal(ignored.state, "rejected");
assert.equal(ignored.code, "checkin-not-recorded");
assert.equal(await kit.logCheckinEventSafely({
    itemId: "item-1", externalRef: "ref-ignored", callerPluginId: "siyuan-exam", callerProof: proof,
}), false);

checkinMode = "recorded";
assert.equal(await kit.logCheckinEventSafely({
    itemId: "item-1", externalRef: "ref-bool", callerPluginId: "siyuan-exam", callerProof: proof,
}), true);

// 6. lazy retry proof session recovers after registry becomes ready
const latePlugin = { name: "siyuan-glean", loadData() {}, saveData() {} };
window.siyuan.ws.app.plugins = [trustedExamPlugin];
const session = kit.createBridgeCallerProofSession(latePlugin, { source: "glean-test" });
assert.equal(session.getProof(), undefined, "bind failure should not be cached as proof");
window.siyuan.ws.app.plugins.push(latePlugin);
const recovered = session.ensureBound();
assert.ok(recovered && recovered.pluginId === "siyuan-glean");
session.dispose();
assert.equal(session.getProof(), undefined);

// 7. real nested wrapper/provider loop: checkin handler -> getExamStatsSafely -> exam handler -> logCheckinEventOutcome -> cycle rejected
{
    const homePlugin = { name: "siyuan-home", loadData() {}, saveData() {} };
    window.siyuan.ws.app.plugins = [trustedExamPlugin, homePlugin];
    const homeProof = kit.bindTrustedBridgeCaller(homePlugin);
    const examProofLoop = kit.bindTrustedBridgeCaller(trustedExamPlugin);
    window.lvCheckin = {
        protocol: 1,
        hasCapability: (c) => c === "events.record.batch" || c === "events.record",
        async recordEventsBatch() {
            await kit.getExamStatsSafely();
            return [{ kind: "failed" }];
        },
    };
    window.lvExam = {
        protocol: 1,
        capabilities: ["stats.read", "statsRead", "stats"],
        hasCapability: (c) => c === "stats.read" || c === "statsRead" || c === "stats",
        async statsRead() {
            await kit.logCheckinEventOutcome({ itemId: "back", externalRef: "loop-back", callerPluginId: "siyuan-exam", callerProof: examProofLoop });
            return { todayAnswered: 1 };
        },
        stats() { return null; },
    };
    kit.clearBridgeDiagnostics();
    const outer = await kit.logCheckinEventOutcome({ itemId: "i", externalRef: "loop-outer", callerPluginId: "siyuan-home", callerProof: homeProof });
    assert.equal(outer.state, "rejected", "real nested wrapper loop must be rejected");
    const diags = kit.getRecentBridgeDiagnostics();
    const cycle = diags.find((d) => d.message === "bridge-cycle-detected" || d.code === "bridge-cycle-detected");
    assert.ok(cycle, "real nested wrapper loop must record bridge-cycle-detected");
    assert.ok(Array.isArray(cycle.chain) && cycle.chain.length >= 3, "cycle diagnostic carries inherited chain");
    assert.equal(cycle.chain[0], "checkin");
    assert.equal(cycle.chain[cycle.chain.length - 1], "checkin");
}

console.log("KIT-13 bridge concurrency/diagnostics/proof test passed");
