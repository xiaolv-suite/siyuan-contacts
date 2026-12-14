// GH3：人脉向小驴雷切注册工作台小组件时，先按能力协商，再决定是否注册。
// 覆盖三种组合（新雷切已退役 / 支持旧接口的雷切 / 未安装雷切）各重载 5 次。
// 负向：新雷切不得被调用 registerHomeModule，也不得再抛出 HOME_SURFACE_RETIRED。
// 正向：旧雷切每次加载只注册一次，重复调用幂等；无能力元数据的旧桥仍按函数注册。
import assert from "node:assert/strict";
import test from "node:test";

const RETIRED_CODE = "HOME_SURFACE_RETIRED";
const RETIRED_CAPABILITY = "homeModule.retired";
const HOME_MODULE_CAPABILITY = "registerHomeModule";

type WindowLike = Record<string, unknown>;
const globalAny = globalThis as unknown as { window?: unknown };
const originalWindow = globalAny.window;

async function freshKit(reload: number): Promise<typeof import("../src/libs/ecosystem-bridge-kit.ts")> {
    return await import(`../src/libs/ecosystem-bridge-kit.ts?gh3-reload=${reload}`);
}

function retiredRaikiri() {
    const counters = { calls: 0, throws: 0 };
    const capabilities = ["whenReady", "openSwitcher", RETIRED_CAPABILITY];
    const bridge = {
        protocol: 1,
        capabilities,
        hasCapability: (name: string) => capabilities.includes(name),
        registerHomeModule: () => {
            counters.calls += 1;
            counters.throws += 1;
            const error = new Error(`小驴雷切工作台表面已下线（${RETIRED_CODE}）`) as Error & { code?: string };
            error.code = RETIRED_CODE;
            throw error;
        },
    };
    return { bridge, counters };
}

function legacyRaikiri() {
    const counters = { calls: 0 };
    const capabilities = ["whenReady", "openSwitcher", HOME_MODULE_CAPABILITY];
    const bridge = {
        protocol: 1,
        capabilities,
        hasCapability: (name: string) => capabilities.includes(name),
        registerHomeModule: () => {
            counters.calls += 1;
            return () => {};
        },
    };
    return { bridge, counters };
}

test("GH3 新雷切（已退役接口）：5 次重载都不调用 registerHomeModule，也不抛异常", async () => {
    try {
        for (let round = 0; round < 5; round += 1) {
            const { bridge, counters } = retiredRaikiri();
            (globalAny as { window?: WindowLike }).window = { siyuanSpeedSwitch: bridge };
            const kit = await freshKit(round);
            const dispose = kit.registerRaikiriModuleSafely({
                moduleId: "contacts-upcoming",
                title: "人脉动态",
                read: async () => ({ items: [] }),
            });
            assert.equal(typeof dispose, "function", `第 ${round + 1} 次重载必须返回可注销句柄`);
            assert.equal(counters.calls, 0, `第 ${round + 1} 次重载不得调用已退役的 registerHomeModule`);
            assert.equal(counters.throws, 0, `第 ${round + 1} 次重载不得触发 HOME_SURFACE_RETIRED`);
        }
    } finally {
        globalAny.window = originalWindow;
    }
});

test("GH3 旧雷切（支持旧接口）：5 次重载每次只注册一次，重复调用幂等", async () => {
    try {
        for (let round = 0; round < 5; round += 1) {
            const { bridge, counters } = legacyRaikiri();
            (globalAny as { window?: WindowLike }).window = { xiaolvRaikiri: bridge };
            const kit = await freshKit(100 + round);
            const options = {
                moduleId: "contacts-upcoming",
                title: "人脉动态",
                read: async () => ({ items: [] }),
            };
            const first = kit.registerRaikiriModuleSafely(options);
            const second = kit.registerRaikiriModuleSafely(options);
            assert.equal(counters.calls, 1, `第 ${round + 1} 次重载重复调用只应注册一次`);
            first();
            second();
        }
    } finally {
        globalAny.window = originalWindow;
    }
});

test("GH3 旧雷切（无能力元数据）：仍按 registerHomeModule 函数注册一次", async () => {
    const counters = { calls: 0 };
    try {
        (globalAny as { window?: WindowLike }).window = {
            lvRaikiri: {
                protocol: 1,
                registerHomeModule: () => {
                    counters.calls += 1;
                    return { unregister: () => {} };
                },
            },
        };
        const kit = await freshKit(300);
        const dispose = kit.registerRaikiriModuleSafely({
            moduleId: "contacts-upcoming",
            title: "人脉动态",
            read: async () => ({ items: [] }),
        });
        assert.equal(counters.calls, 1);
        assert.equal(typeof dispose, "function");
        dispose();
    } finally {
        globalAny.window = originalWindow;
    }
});

test("GH3 未安装雷切：5 次重载安静降级，人脉自身注册入口仍返回句柄", async () => {
    try {
        for (let round = 0; round < 5; round += 1) {
            (globalAny as { window?: WindowLike }).window = {};
            const kit = await freshKit(200 + round);
            assert.doesNotThrow(() => {
                const dispose = kit.registerRaikiriModuleSafely({
                    moduleId: "contacts-upcoming",
                    title: "人脉动态",
                    read: async () => ({ items: [] }),
                });
                assert.equal(typeof dispose, "function", `第 ${round + 1} 次重载缺席时应返回空注销函数`);
                dispose();
            });
        }
    } finally {
        globalAny.window = originalWindow;
    }
});
