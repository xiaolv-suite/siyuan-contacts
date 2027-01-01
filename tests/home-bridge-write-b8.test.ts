/**
 * B8：人脉门面 → 小驴管家写桥迁移回归。
 *
 * - sendGreetingReminderToHome / syncAnniversariesToHome 改走 callBridgeOutcome（写模式显式 accessMode=write）；
 * - 仅 applied && data===true 视为成功；unavailable / not_ready / unsupported / rejected / unknown 一律 fail-closed false；
 * - 写调用默认串行单飞：同 caller+target+capability 并发第二次被拒（rejected）且不触达 addMemo；
 * - 纪念日去重缓存只在确认成功后写入，unknown 后重试仍会真正调用；
 * - 只读宿主直接返回 false，不调用桥。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export function fetchPost(){return Promise.resolve({code:0,data:null});}"
                    + "\nexport function fetchSyncPost(){return {code:0,data:null};}"
                    + "\nexport function getFrontend(){return 'desktop';}"
                    + "\nexport class Plugin{constructor(){this.i18n={};this.name='siyuan-contacts';this.eventBus={on(){},off(){}};} addIcons(){} addCommand(){} addTab(){} addTopBar(){return {remove(){}};} async loadData(){return null;} async saveData(){}}"
                    + "\nexport class Dialog{constructor(){this.element={querySelector:()=>null,style:{setProperty(){}}};} destroy(){}}"
                    + "\nexport class Menu{addItem(){} open(){}}"
                    + "\nexport function getActiveEditor(){return null;}"
                    + "\nexport function openTab(){}"
                    + "\nexport function openMobileFileById(){}",
                ),
            };
        }
        if (specifier.endsWith(".scss") || specifier.endsWith(".css")) {
            return { shortCircuit: true, url: "data:text/javascript,export%20default%20%22%22%3B" };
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

const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
const { clearContactsBridgeCallerProof, initContactsBridgeCallerProof } = await import("../src/services/bridge-caller-proof.ts");

const originalWindow = (globalThis as { window?: unknown }).window;

interface MemoCall {
    title: string;
    dueDate: string;
}

function makeHarness(options: {
    bridge?: Record<string, unknown> | null;
    hostReadOnly?: boolean;
} = {}) {
    const plugin: any = {
        name: "siyuan-contacts",
        async loadData() { return null; },
        async saveData() { /* noop */ },
    };
    const calls: MemoCall[] = [];
    const defaultBridge = () => ({
        protocol: "siyuan-home",
        version: "1.0.0",
        whenReady: async () => true,
        hasCapability: (cap: string) => cap === "memo",
        addMemo: async (title: string, dueDate: string) => {
            calls.push({ title, dueDate });
        },
        ...(options.bridge ?? {}),
    });
    const win: Record<string, any> = {
        location: { origin: "http://localhost" },
        dispatchEvent: () => true,
        siyuan: {
            ...(options.hostReadOnly ? { isReadOnly: true } : {}),
            ws: { app: { plugins: [plugin] } },
        },
    };
    if (options.bridge !== null) win.siyuanHome = options.bridge === undefined ? defaultBridge() : options.bridge;
    (globalThis as any).window = win;
    initContactsBridgeCallerProof(plugin);
    const fakeThis = { settings: {}, isLifecycleActive: () => true };
    return {
        plugin,
        calls,
        win,
        fakeThis,
        cleanup() {
            clearContactsBridgeCallerProof(plugin);
            (globalThis as any).window = originalWindow;
        },
    };
}

test("B8：问候/纪念日备忘成功 applied 时返回 true，并传递正确标题与日期", async () => {
    const h = makeHarness();
    try {
        const greeting = await contactFacadeMethods.sendGreetingReminderToHome.call(h.fakeThis, "张三", 3);
        assert.equal(greeting, true);
        assert.equal(h.calls.length, 1);
        assert.match(h.calls[0].title, /张三/);
        assert.match(h.calls[0].dueDate, /^\d{4}-\d{2}-\d{2}$/);

        const anniversary = await contactFacadeMethods.syncAnniversariesToHome.call(h.fakeThis, "结婚纪念日", "2027-01-02", "k1");
        assert.equal(anniversary, true);
        assert.equal(h.calls.length, 2);
        assert.equal(h.calls[1].title, "[人脉纪念日] 结婚纪念日");
        assert.equal(h.calls[1].dueDate, "2027-01-02");
    } finally {
        h.cleanup();
    }
});

test("B8：桥不可用(unavailable) / 未就绪(not_ready) / 无能力(unsupported) 均 fail-closed false", async () => {
    {
        const h = makeHarness({ bridge: null });
        try {
            assert.equal(await contactFacadeMethods.sendGreetingReminderToHome.call(h.fakeThis, "张三", 1), false);
            assert.equal(await contactFacadeMethods.syncAnniversariesToHome.call(h.fakeThis, "纪念日", "2027-01-02", "k-missing"), false);
            assert.equal(h.calls.length, 0);
        } finally {
            h.cleanup();
        }
    }
    {
        const h = makeHarness({ bridge: { whenReady: async () => false } });
        try {
            assert.equal(await contactFacadeMethods.sendGreetingReminderToHome.call(h.fakeThis, "张三", 1), false);
            assert.equal(h.calls.length, 0);
        } finally {
            h.cleanup();
        }
    }
    {
        const h = makeHarness({ bridge: { hasCapability: () => false } });
        try {
            assert.equal(await contactFacadeMethods.syncAnniversariesToHome.call(h.fakeThis, "纪念日", "2027-01-02", "k-unsupported"), false);
            assert.equal(h.calls.length, 0);
        } finally {
            h.cleanup();
        }
    }
});

test("B8：结果未确认(unknown，桥抛错/超时) fail-closed false，纪念日缓存不落毒且重试可成功", async () => {
    let mode: "throw" | "ok" = "throw";
    const h = makeHarness({
        bridge: {
            addMemo: async (title: string, dueDate: string) => {
                if (mode === "throw") throw new Error("transport-lost");
                h.calls.push({ title, dueDate });
            },
        },
    });
    try {
        assert.equal(await contactFacadeMethods.sendGreetingReminderToHome.call(h.fakeThis, "张三", 2), false);
        assert.equal(await contactFacadeMethods.syncAnniversariesToHome.call(h.fakeThis, "纪念日", "2027-01-02", "k-unknown"), false);
        assert.equal(h.calls.length, 0);

        mode = "ok";
        assert.equal(await contactFacadeMethods.syncAnniversariesToHome.call(h.fakeThis, "纪念日", "2027-01-02", "k-unknown"), true);
        assert.equal(h.calls.length, 1, "unknown 后重试必须重新真正调用 addMemo");
        // 确认成功后才写去重缓存：同键同内容不再重复调用。
        assert.equal(await contactFacadeMethods.syncAnniversariesToHome.call(h.fakeThis, "纪念日", "2027-01-02", "k-unknown"), true);
        assert.equal(h.calls.length, 1);
        // 同键内容变化时仍应重新写入。
        assert.equal(await contactFacadeMethods.syncAnniversariesToHome.call(h.fakeThis, "纪念日改名", "2027-01-02", "k-unknown"), true);
        assert.equal(h.calls.length, 2);
    } finally {
        h.cleanup();
    }
});

test("B8：写调用默认串行单飞，并发第二次被 rejected 且不触达 addMemo", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const h = makeHarness({
        bridge: {
            addMemo: async (title: string, dueDate: string) => {
                await gate;
                h.calls.push({ title, dueDate });
            },
        },
    });
    try {
        const first = contactFacadeMethods.syncAnniversariesToHome.call(h.fakeThis, "纪念日", "2027-01-02", "k-concurrent");
        await new Promise((resolve) => setTimeout(resolve, 20));
        const second = await contactFacadeMethods.syncAnniversariesToHome.call(h.fakeThis, "纪念日", "2027-01-02", "k-concurrent-2");
        assert.equal(second, false, "写桥并发第二次应被默认单飞拒绝");
        release();
        assert.equal(await first, true);
        assert.equal(h.calls.length, 1);
    } finally {
        h.cleanup();
    }
});

test("B8：缺可信调用凭据被 rejected fail-closed false；只读宿主直接拒绝且不触达桥", async () => {
    {
        const h = makeHarness();
        try {
            clearContactsBridgeCallerProof(h.plugin);
            // 清掉凭据后未重新绑定：写调用应被授权门禁拒绝。
            const cleared = await contactFacadeMethods.sendGreetingReminderToHome.call(h.fakeThis, "张三", 1);
            assert.equal(cleared, false);
        } finally {
            h.cleanup();
        }
    }
    {
        const h = makeHarness({ hostReadOnly: true });
        try {
            assert.equal(await contactFacadeMethods.sendGreetingReminderToHome.call(h.fakeThis, "张三", 1), false);
            assert.equal(await contactFacadeMethods.syncAnniversariesToHome.call(h.fakeThis, "纪念日", "2027-01-02", "k-ro"), false);
            assert.equal(h.calls.length, 0);
        } finally {
            h.cleanup();
        }
    }
});
