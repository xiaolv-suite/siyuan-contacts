/**
 * RM6 重载回归：插件连续启用/停用 5 次。
 * - 每次启用只挂一次顶栏、只加载一次工作区；
 * - 每次停用后 window 监听与 eventBus 监听全部归零（无残留监听）；
 * - 重载 5 次后一次数据变更仍只触发一次重载（无重复加载）。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const siyuanStubUrl = "data:text/javascript," + encodeURIComponent(`
export class Plugin {
    constructor() {
        this.name = "siyuan-contacts";
        this.app = { appId: "test-app" };
        this.i18n = {};
        this.__store = new Map();
        this.eventBus = {
            __listeners: new Map(),
            on(name, handler) {
                const set = this.__listeners.get(name) ?? new Set();
                set.add(handler);
                this.__listeners.set(name, set);
            },
            off(name, handler) {
                this.__listeners.get(name)?.delete(handler);
            },
        };
    }
    addIcons() {}
    addCommand() {}
    addTab() {}
    addTopBar() { return undefined; }
    async loadData(key) { return this.__store.has(key) ? structuredClone(this.__store.get(key)) : null; }
    async saveData(key, value) { this.__store.set(key, structuredClone(value)); }
}
export function getFrontend() { return "desktop"; }
export function getActiveEditor() { return null; }
export function openTab() {}
export function openMobileFileById() {}
export function confirm() { return Promise.resolve(true); }
export class Dialog {
    constructor() { this.element = { querySelector: () => null, style: { setProperty() {} } }; }
    destroy() {}
}
export function fetchPost(route, body, callback, _headers, failure) {
    Promise.resolve().then(() => globalThis.__rm6LifecycleKernel(route, body)).then(callback, failure);
}
export function fetchSyncPost() { return Promise.resolve({ code: 0, data: null }); }
`);

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") return { shortCircuit: true, url: siyuanStubUrl };
        if (specifier.endsWith(".scss") || specifier.endsWith(".css")) {
            return { shortCircuit: true, url: "data:text/javascript,export%20default%20%22%22%3B" };
        }
        if (specifier.endsWith(".svelte")) {
            return { shortCircuit: true, url: "data:text/javascript,export%20default%20class%20MockSvelteComponent%20%7B%7D%3B" };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            for (const candidate of [new URL(specifier, context.parentURL), new URL(`${specifier}.ts`, context.parentURL)]) {
                if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
            }
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

test.after(() => hooks.deregister());

// ---- 可计数的 window：所有监听登记在同一个 EventTarget 上，另记一份类型计数 ----
const registered = new Map<string, Set<unknown>>();
const windowTarget = new EventTarget();
const fakeWindow: Record<string, unknown> = {
    setTimeout: (fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
        const timer = globalThis.setTimeout(fn, ms, ...args);
        (timer as { unref?: () => void }).unref?.();
        return timer;
    },
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
        const timer = globalThis.setInterval(fn, ms, ...args);
        (timer as { unref?: () => void }).unref?.();
        return timer;
    }) as unknown,
    clearInterval: globalThis.clearInterval.bind(globalThis),
    addEventListener: (type: string, handler: unknown, options?: unknown) => {
        const set = registered.get(type) ?? new Set();
        set.add(handler);
        registered.set(type, set);
        windowTarget.addEventListener(type, handler as EventListener, options as AddEventListenerOptions);
    },
    removeEventListener: (type: string, handler: unknown, options?: unknown) => {
        registered.get(type)?.delete(handler);
        if (registered.get(type)?.size === 0) registered.delete(type);
        windowTarget.removeEventListener(type, handler as EventListener, options as EventListenerOptions);
    },
    dispatchEvent: (event: Event) => windowTarget.dispatchEvent(event),
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    performance: globalThis.performance,
    __LV_KIT_CHUNKS__: { "lv-kit-compass": { protocol: 210, init: () => ({}) } },
};

function listenerTotal(): number {
    let total = 0;
    for (const set of registered.values()) total += set.size;
    return total;
}

const previousWindow = (globalThis as Record<string, unknown>).window;
const previousBroadcastChannel = (globalThis as Record<string, unknown>).BroadcastChannel;
(globalThis as Record<string, unknown>).BroadcastChannel = undefined;
(globalThis as Record<string, unknown>).window = fakeWindow;
(globalThis as Record<string, unknown>).__rm6LifecycleKernel = async (route: string) => {
    if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
    if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
    if (route === "/api/notebook/lsNotebooks") return { code: 0, msg: "", data: { notebooks: [] } };
    return { code: 0, msg: "", data: null };
};

test.after(() => {
    if (previousWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = previousWindow;
    if (previousBroadcastChannel === undefined) delete (globalThis as Record<string, unknown>).BroadcastChannel;
    else (globalThis as Record<string, unknown>).BroadcastChannel = previousBroadcastChannel;
    delete (globalThis as Record<string, unknown>).__rm6LifecycleKernel;
});

const { default: LvContactsPlugin } = await import("../src/index.ts");

test("RM6 重载 5 次：顶栏/工作区各加载一次，停用后无残留监听，数据变更只触发一次重载", async () => {
    const plugin = new LvContactsPlugin() as unknown as Record<string, unknown> & {
        onload: () => Promise<void>;
        onLayoutReady: () => void;
        onunload: () => Promise<void>;
        eventBus: { __listeners: Map<string, Set<unknown>> };
        reloadWorkspaceState: () => Promise<unknown>;
        addTopBar: () => { remove: () => void };
    };
    let topBars = 0;
    plugin.addTopBar = () => {
        topBars += 1;
        return { remove() {} };
    };
    const originalReload = plugin.reloadWorkspaceState.bind(plugin);
    let reloads = 0;
    plugin.reloadWorkspaceState = async () => {
        reloads += 1;
        return originalReload();
    };

    const baseline = listenerTotal();
    const eventBusTotal = () => [...plugin.eventBus.__listeners.values()].reduce((sum, set) => sum + set.size, 0);

    for (let cycle = 1; cycle <= 5; cycle += 1) {
        await plugin.onload();
        plugin.onLayoutReady();
        await new Promise((resolve) => setTimeout(resolve, 20));

        assert.equal(topBars, cycle, `第 ${cycle} 次启用应只挂载一个顶栏`);
        assert.equal(reloads, cycle * 2 - 1, `第 ${cycle} 次启用应只加载一次工作区`);
        assert.ok(listenerTotal() > baseline, "启用后应登记 window 监听");

        // 宿主在数据变化时回调插件一次；重载 5 次后也必须只触发一次重载（监听未重复堆叠）。
        (plugin as unknown as { onDataChanged: () => void }).onDataChanged();
        await new Promise((resolve) => setTimeout(resolve, 240));
        assert.equal(reloads, cycle * 2, `第 ${cycle} 次重载后一次数据变更只能触发一次重载`);

        await plugin.onunload();
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(listenerTotal(), baseline, `第 ${cycle} 次停用后不得残留 window 监听`);
        assert.equal(eventBusTotal(), 0, `第 ${cycle} 次停用后不得残留 eventBus 监听`);
    }

    assert.equal(topBars, 5);
    assert.equal(listenerTotal(), baseline);
});
