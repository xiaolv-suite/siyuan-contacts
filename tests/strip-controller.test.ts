import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent("export function fetchPost(){} export class Dialog {} export class Plugin {}"),
            };
        }
        if (specifier.endsWith(".svelte") || specifier.includes(".svelte")) {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent("export default class {};"),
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
                    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

const { StripController, STRIP_CLASS } = await import("../src/panels/strip-controller.ts");
const { createLifecycleToken } = await import("../src/domain/lifecycle.ts");
const { DisposerRegistry } = await import("../src/libs/disposer.ts");

test("StripController: WeakMap 代际计数器防止异步回调竞态覆盖", () => {
    const controller = new StripController();
    const mockElement = { isConnected: true, querySelector: () => null } as unknown as HTMLElement;

    const req1 = controller.nextRequest(mockElement);
    const req2 = controller.nextRequest(mockElement);

    assert.equal(req1, 1);
    assert.equal(req2, 2);

    // req1 已经过期，isCurrent 必须判定为 false
    assert.equal(controller.isCurrent(mockElement, req1, "doc-1"), false);
    // req2 依然有效，isCurrent 为 true
    assert.equal(controller.isCurrent(mockElement, req2, "doc-1"), true);
});

test("StripController: 禁负缓存契约，未命中文档不设置任何永久黑名单", async () => {
    let renderCalls = 0;
    const controller = new StripController(
        () => ({
            plugin: {} as any,
            settings: { notebookId: "nb", avId: "av", dbBlockId: "db" } as any,
            lifecycleToken: createLifecycleToken(),
        }),
        async (_ctx, _protyle, rootId) => {
            renderCalls++;
        },
    );

    const mockElement = {
        isConnected: true,
        querySelector: () => null,
    } as unknown as HTMLElement;

    const mockProtyle = {
        element: mockElement,
        block: { rootID: "20261023000000-newdoc1" },
    };

    // 第一次打开文档：正常触发渲染
    await controller.updateStrip(
        { plugin: {} as any, settings: {} as any },
        mockProtyle,
        "20261023000000-newdoc1",
    );
    assert.equal(renderCalls, 1);

    // 第二次打开相同文档：依然允许探测渲染，绝不被任何负缓存拦截
    await controller.updateStrip(
        { plugin: {} as any, settings: {} as any },
        mockProtyle,
        "20261023000000-newdoc1",
    );
    assert.equal(renderCalls, 2);
});

test("StripController: handleProtyleDestroy 移除条带 DOM 并注销活跃引用", () => {
    const controller = new StripController();
    let removed = false;

    const mockStrip = {
        remove: () => {
            removed = true;
        },
    };

    const mockElement = {
        isConnected: true,
        querySelector: (sel: string) => (sel === `.${STRIP_CLASS}` ? mockStrip : null),
    } as unknown as HTMLElement;

    controller.registerActive(mockElement, {
        context: {} as any,
        protyle: { element: mockElement },
        rootId: "doc-1",
    });

    assert.equal(controller.activeCount, 1);

    controller.handleProtyleDestroy({
        detail: { protyle: { element: mockElement } },
    });

    assert.equal(removed, true);
    assert.equal(controller.activeCount, 0);
});

test("StripController: dispose 满足 Disposer 树状级联清理契约", () => {
    const disposer = new DisposerRegistry();
    const controller = new StripController();
    let removed = false;

    const mockStrip = {
        remove: () => {
            removed = true;
        },
    };

    const mockElement = {
        isConnected: true,
        querySelector: (sel: string) => (sel === `.${STRIP_CLASS}` ? mockStrip : null),
    } as unknown as HTMLElement;

    controller.registerActive(mockElement, {
        context: {} as any,
        protyle: { element: mockElement },
        rootId: "doc-1",
    });

    disposer.add(() => controller.dispose());

    assert.equal(controller.isDisposed, false);
    disposer.dispose();

    assert.equal(controller.isDisposed, true);
    assert.equal(removed, true);
    assert.equal(controller.activeCount, 0);
});

test("StripController: 插件生命周期集成回归（onload → event → renderer → onunload 单实例归零）", async () => {
    const token = createLifecycleToken();
    let rendered = false;
    let unmounted = false;

    const mockStripElement = {
        remove: () => {
            unmounted = true;
        },
    };
    const mockDomElement = {
        isConnected: true,
        querySelector: (sel: string) => (sel === `.${STRIP_CLASS}` ? mockStripElement : null),
    } as unknown as HTMLElement;

    const mockPlugin: any = {
        settings: { notebookId: "nb", avId: "av", dbBlockId: "db" },
        lifecycleToken: token,
        isLifecycleActive: () => token.isAlive(),
    };

    const disposer = new DisposerRegistry();
    let controllerInstance!: typeof StripController.prototype;

    controllerInstance = new StripController(
        () => ({
            plugin: mockPlugin,
            settings: mockPlugin.settings,
            lifecycleToken: mockPlugin.lifecycleToken,
            stripController: controllerInstance,
        }),
        async (ctx, protyle, rootId) => {
            rendered = true;
            controllerInstance.registerActive(protyle.element, { context: ctx, protyle, rootId });
        },
    );
    disposer.add(() => controllerInstance.dispose());
    mockPlugin.stripController = controllerInstance;

    // 1. 模拟 protyle 事件到达触发控制器调度
    controllerInstance.handleProtyleEvent({
        detail: {
            protyle: {
                element: mockDomElement,
                block: { rootID: "20261023000000-doc0001" },
            },
        },
    });

    // 允许异步微任务调度运行
    await new Promise((resolve) => setTimeout(resolve, 10));

    // 断言：单一生产 controller 实例成功调度并登记活跃条带
    assert.equal(rendered, true);
    assert.equal(controllerInstance.activeCount, 1);
    assert.equal(controllerInstance.isDisposed, false);

    // 2. 模拟 onunload 触发 disposer.dispose() 逆序释放
    disposer.dispose();

    // 断言：单实例状态彻底归零！无影子残留！
    assert.equal(controllerInstance.isDisposed, true);
    assert.equal(controllerInstance.activeCount, 0);
    assert.equal(unmounted, true);
    assert.equal(controllerInstance.hasDataSubscription, false);
});

test("updateStrip: 生产链路自动使用 context.stripController 实例，绝不依赖影子单例", async () => {
    let rendererHit = false;
    const token = createLifecycleToken();
    const controller = new StripController(
        undefined,
        async () => {
            rendererHit = true;
        },
    );

    const mockElement = { isConnected: true, querySelector: () => null } as unknown as HTMLElement;
    const mockProtyle = { element: mockElement, block: { rootID: "20261023000000-doc0002" } };

    const context: any = {
        plugin: { stripController: controller },
        settings: { notebookId: "nb", avId: "av", dbBlockId: "db" },
        lifecycleToken: token,
    };

    const { updateStrip } = await import("../src/panels/person-panel.ts");
    await updateStrip(context, mockProtyle, "20261023000000-doc0002");

    assert.equal(rendererHit, true);
    assert.equal(controller.activeCount, 1);

    controller.dispose();
    assert.equal(controller.activeCount, 0);
});

test("StripController: 严格单处构造与单次登记，真卸载时仅 dispose 1 次", () => {
    let disposeCount = 0;
    const disposer = new DisposerRegistry();
    const controller = new StripController();
    const originalDispose = controller.dispose.bind(controller);
    controller.dispose = () => {
        disposeCount++;
        originalDispose();
    };

    // 模拟 onload 单处构造与单次登记到 disposer
    disposer.add(() => controller.dispose());

    assert.equal(disposeCount, 0);
    assert.equal(controller.isDisposed, false);

    // 模拟 onunload 触发释放
    disposer.dispose();

    assert.equal(disposeCount, 1, "卸载时 dispose 必须严格执行且仅执行 1 次");
    assert.equal(controller.isDisposed, true);

    // 再次调用 dispose 验证幂等性
    disposer.dispose();
    assert.equal(disposeCount, 1);
});
