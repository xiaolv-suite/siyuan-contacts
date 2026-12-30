import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import {
    createLvKitShim,
    disposeWave4CanaryShim,
    getWave4CanaryShim,
    initWave4CanaryShim,
    isWave4CanaryShimActive,
} from "../src/libs/wave4-canary-shim.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const RUNTIME_ASSET = path.join(ROOT, "public", "lv-kit-runtime.js");
const RUNTIME_SHA256 = "2f1c60c652b220b58bbb096376e09d95926b234968cd523862c787dbc272d7d4";
const RUNTIME_BYTES = 11839;
const RUNTIME_SYMBOL = Symbol.for("xiaolv.runtime.v2");

function readRuntimeAsset() {
    return fs.readFileSync(RUNTIME_ASSET, "utf8");
}

function makeRuntimeHost() {
    const sandbox = { AbortController, performance, console };
    vm.createContext(sandbox);
    vm.runInContext(readRuntimeAsset(), sandbox, { filename: "lv-kit-runtime.js" });
    const host = vm.runInContext("globalThis", sandbox);
    return { host };
}

test("T-W4-01 canary：public/lv-kit-runtime.js 为根仓原样资产（未被构建改写）", () => {
    const buf = fs.readFileSync(RUNTIME_ASSET);
    const code = buf.toString("utf8");
    assert.equal(buf.length, RUNTIME_BYTES);
    assert.equal(crypto.createHash("sha256").update(buf).digest("hex"), RUNTIME_SHA256);
    assert.ok(code.includes("xiaolv.runtime.v2"));
    assert.ok(code.includes("microkernel"));
    assert.ok(!/\b(?:window|globalThis)\.__LV_[A-Z0-9_]+__\s*=/.test(code), "runtime 不写旧全局");
    const distAsset = path.join(ROOT, "dist", "lv-kit-runtime.js");
    if (fs.existsSync(distAsset)) {
        assert.deepEqual(fs.readFileSync(distAsset), buf, "dist/lv-kit-runtime.js 必须与 public 原字节一致");
    }
});

test("T-W4-01 canary：有 runtime 接入共享模式、共享写受 Leader 闸门、legacy 只读桥不写旧全局", async () => {
    const { host } = makeRuntimeHost();
    const legacyHub = { capsule: (x) => `legacy:${x}` };
    const legacyGlobals = {
        __LV_KIT_RUNTIME_V2__: { version: 2 },
        __LV_NOTICE_HUB__: legacyHub,
        __LV_AI_GATE__: { name: "old-gate" },
        __LV_AI_HUB__: { name: "old-hub" },
        __LV_AI_ROUTER__: { name: "old-router" },
        __LV_KIT_CHUNKS__: { "lv-kit-compass": { version: 210 } },
    };
    for (const [k, v] of Object.entries(legacyGlobals)) host[k] = v;
    const keysBefore = Object.keys(host).filter((k) => k.startsWith("__LV_")).sort();

    const session = await initWave4CanaryShim({
        host,
        pluginId: "siyuan-contacts",
        pluginVersion: "2026.12.65",
        kitVersion: "2026.12.65",
    });
    assert.ok(session);
    assert.equal(session.mode, "shared");
    assert.equal(session.runtimeAttached, true);
    assert.equal(session.isLeader(), true);
    assert.equal(getWave4CanaryShim(), session);
    assert.equal(isWave4CanaryShimActive(), true);
    assert.deepEqual(Object.keys(host).filter((k) => k.startsWith("__LV_")).sort(), keysBefore, "不得写/覆盖旧 __LV_*__");
    assert.equal(host.__LV_NOTICE_HUB__, legacyHub);
    const shared = session.commitSharedWrite(() => 42);
    assert.equal(shared.accepted, true);
    assert.equal(shared.value, 42);
    assert.equal(shared.reason, "ok");

    const bridge = session.legacy;
    assert.equal(bridge.readOnly, true);
    assert.equal(bridge.read("__LV_NOTICE_HUB__"), legacyHub);
    assert.equal(bridge.__LV_NOTICE_HUB__.capsule("x"), "legacy:x");
    bridge.__LV_NOTICE_HUB__ = { hacked: true };
    delete bridge.__LV_AI_GATE__;
    Object.defineProperty(bridge, "__LV_NEW_FROM_BRIDGE__", { value: 1 });
    assert.equal(host.__LV_NOTICE_HUB__, legacyHub);
    assert.equal(host.__LV_AI_GATE__.name, "old-gate");
    assert.equal("__LV_NEW_FROM_BRIDGE__" in host, false);
    assert.deepEqual(Object.keys(host).filter((k) => k.startsWith("__LV_")).sort(), keysBefore);
    delete host.__LV_AI_HUB__;
    assert.equal(bridge.read("__LV_AI_HUB__"), undefined);
    assert.equal(bridge.__LV_AI_HUB__?.name ?? "legacy-unavailable", "legacy-unavailable");

    disposeWave4CanaryShim();
    assert.equal(getWave4CanaryShim(), null);
    assert.equal(session.isActive(), false);
    const state = host[RUNTIME_SYMBOL];
    assert.equal(state.leases.size, 0);
    assert.equal(state.activeCore, null);
    assert.equal(state.coreSemver, null);
    assert.equal(state.hostMounted, false);
    assert.ok(state.retireCount >= 1, "最后租约卸载必须走 retire(epoch)");
    const micro = state.microkernel.inspectMicrokernel();
    assert.equal(micro.leaderId, "");
    assert.equal(micro.candidateIds.length, 0);
    assert.equal(host.__LV_NOTICE_HUB__, legacyHub);
});

test("T-W4-01 canary：脚本加载路径成功（/plugins/siyuan-contacts/lv-kit-runtime.js 原样加载）", async () => {
    const calls = [];
    const runtimeCode = readRuntimeAsset();
    const sandbox = {
        AbortController,
        performance,
        console,
        location: { protocol: "http:", pathname: "/stage/build/app/index.html" },
    };
    const documentStub = {
        createElement(tag) {
            return { tag, id: "", src: "", async: false, onload: null, onerror: null };
        },
        head: {
            appendChild(el) {
                calls.push(el.src);
                vm.runInContext(runtimeCode, sandbox, { filename: "lv-kit-runtime.js" });
                if (typeof el.onload === "function") el.onload();
            },
        },
        body: {},
    };
    sandbox.document = documentStub;
    vm.createContext(sandbox);
    const host = vm.runInContext("globalThis", sandbox);
    const session = await initWave4CanaryShim({
        host,
        pluginId: "siyuan-contacts",
        pluginVersion: "2026.12.65",
    });
    assert.ok(session);
    assert.equal(calls.length, 1);
    assert.equal(calls[0], "/plugins/siyuan-contacts/lv-kit-runtime.js");
    assert.equal(session.mode, "shared");
    assert.equal(session.runtimeAttached, true);
    assert.equal(session.isLeader(), true);
    disposeWave4CanaryShim();
    assert.equal(host[RUNTIME_SYMBOL].leases.size, 0);
});

test("T-W4-01 canary：无 runtime / 脚本加载失败静默降级轻壳，不创建协议状态、不写旧全局", async () => {
    const legacyHub = { capsule: () => "legacy-ok" };
    const host = { __LV_NOTICE_HUB__: legacyHub };
    const session = await initWave4CanaryShim({
        host,
        pluginId: "siyuan-contacts",
        pluginVersion: "2026.12.65",
    });
    assert.ok(session);
    assert.equal(session.mode, "light-shell");
    assert.equal(session.runtimeAttached, false);
    assert.equal(session.fallbackReason, "runtime_load_failed");
    assert.equal(session.isLeader(), false);
    assert.equal(session.commitSharedWrite(() => "shared").accepted, false);
    assert.equal(session.writeWithFencing(() => "local").accepted, true);
    assert.equal(session.legacy.read("__LV_NOTICE_HUB__"), legacyHub);
    assert.equal(host[RUNTIME_SYMBOL], undefined, "降级不得创建半成品 canonical 状态");
    assert.deepEqual(Object.keys(host).sort(), ["__LV_NOTICE_HUB__"]);
    disposeWave4CanaryShim();
    assert.equal(session.isActive(), false);
    assert.deepEqual(Object.keys(host).sort(), ["__LV_NOTICE_HUB__"]);
    assert.equal(host.__LV_NOTICE_HUB__, legacyHub);
});

test("T-W4-01 canary：2 新金丝雀(contacts+home) + 6 旧内联混版共存，单写者/Leader 退任/旧全局只读穿透", () => {
    const { host } = makeRuntimeHost();
    const oldKeys = [
        "__LV_KIT_RUNTIME_V2__",
        "__LV_NOTICE_HUB__",
        "__LV_AI_GATE__",
        "__LV_AI_HUB__",
        "__LV_AI_ROUTER__",
        "__LV_KIT_CHUNKS__",
    ];
    for (const key of oldKeys) host[key] = { key, legacy: true };
    const keysBefore = Object.keys(host).filter((k) => k.startsWith("__LV_")).sort();
    assert.equal(keysBefore.length, 6);

    const contacts = createLvKitShim({
        host,
        pluginId: "siyuan-contacts",
        pluginVersion: "2026.12.65",
        kitVersion: "2026.12.65",
    });
    const home = createLvKitShim({
        host,
        pluginId: "siyuan-home",
        pluginVersion: "2026.12.65",
        kitVersion: "2026.12.65",
    });
    assert.equal(contacts.mode, "shared");
    assert.equal(home.mode, "shared");
    assert.equal(contacts.isLeader(), true);
    assert.equal(home.isLeader(), false);
    assert.deepEqual(Object.keys(host).filter((k) => k.startsWith("__LV_")).sort(), keysBefore);

    const ledger = [];
    for (let i = 0; i < 10; i += 1) {
        const a = contacts.commitSharedWrite(() => ledger.push(`contacts:${i}`));
        const b = home.commitSharedWrite(() => ledger.push(`home:${i}`));
        assert.equal(a.accepted, true);
        assert.equal(b.accepted, false);
        assert.equal(b.reason, "fenced_stale_epoch_or_lease");
    }
    assert.equal(ledger.length, 10);
    assert.ok(ledger.every((x) => x.startsWith("contacts:")));

    const bridge = home.legacy;
    assert.equal(bridge.read("__LV_NOTICE_HUB__").legacy, true);
    bridge.__LV_NOTICE_HUB__ = { hacked: true };
    assert.equal(host.__LV_NOTICE_HUB__.legacy, true);
    assert.deepEqual(Object.keys(host).filter((k) => k.startsWith("__LV_")).sort(), keysBefore);

    const facade = host[RUNTIME_SYMBOL].microkernel;
    const oldProxy = facade.getLeaderProxy();
    assert.equal(oldProxy.getPluginId(), "siyuan-contacts");
    contacts.dispose();
    assert.equal(home.isLeader(), true);
    assert.equal(oldProxy.getPluginId(), undefined);
    const out = home.commitSharedWrite(() => ledger.push("home:after"));
    assert.equal(out.accepted, true);
    assert.equal(ledger.at(-1), "home:after");
    home.dispose();
    const state = host[RUNTIME_SYMBOL];
    assert.equal(state.leases.size, 0);
    assert.equal(state.activeCore, null);
    assert.ok(state.retireCount >= 1);
    assert.deepEqual(Object.keys(host).filter((k) => k.startsWith("__LV_")).sort(), keysBefore, "全流程不得写/删旧键");
});

test("T-W4-01 canary 接线：onload 初始化 / onunload 退任释放", () => {
    const src = fs.readFileSync(path.join(ROOT, "src", "index.ts"), "utf8");
    assert.match(src, /initWave4CanaryShim\s*\(/);
    assert.match(src, /disposer\.add\(\(\) => disposeWave4CanaryShim\(\)\)/);
    const idx = src.indexOf("async onunload(");
    assert.ok(idx >= 0, "must define onunload");
    const tail = src.slice(idx);
    assert.match(tail, /disposeWave4CanaryShim\s*\(/);
});
