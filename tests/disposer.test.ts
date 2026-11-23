import test from "node:test";
import assert from "node:assert/strict";
import { DisposerRegistry } from "../src/libs/disposer.ts";

test("DisposerRegistry: 基础注册、LIFO 逆序执行与多次 dispose 100% 幂等", () => {
    const registry = new DisposerRegistry();
    const calls: number[] = [];

    registry.add(() => calls.push(1));
    registry.add(() => calls.push(2));
    registry.add(() => calls.push(3));

    assert.equal(registry.isDisposed, false);
    registry.dispose();
    assert.equal(registry.isDisposed, true);

    // 必须满足 LIFO 逆序释放：3 -> 2 -> 1
    assert.deepEqual(calls, [3, 2, 1]);

    // 多次调用 dispose 必须 100% 幂等，不重复执行
    registry.dispose();
    registry.dispose();
    assert.deepEqual(calls, [3, 2, 1]);
});

test("DisposerRegistry: Set 去重契约，相同清理句柄重复注册只执行一次", () => {
    const registry = new DisposerRegistry();
    const calls: string[] = [];
    const sharedFn = () => calls.push("shared");

    registry.add(sharedFn);
    registry.add(sharedFn); // 重复注册
    registry.add(() => calls.push("other"));

    registry.dispose();
    // sharedFn 仅执行一次，且保持 LIFO 顺序
    assert.deepEqual(calls, ["other", "shared"]);
});

test("DisposerRegistry: remove 能够主动移除尚未执行的清理任务", () => {
    const registry = new DisposerRegistry();
    const calls: number[] = [];

    const fn1 = () => calls.push(1);
    const unregisterFn2 = registry.add(() => calls.push(2));
    registry.add(fn1);

    // 移除 fn1 与 fn2
    registry.remove(fn1);
    unregisterFn2();

    registry.add(() => calls.push(3));

    registry.dispose();
    assert.deepEqual(calls, [3]);
});

test("DisposerRegistry: 异常隔离保障，单个清理抛错不阻断后续清理管线", (t) => {
    const registry = new DisposerRegistry();
    const calls: number[] = [];
    t.mock.method(console, "warn", () => {});

    registry.add(() => calls.push(1));
    registry.add(() => {
        calls.push(2);
        throw new Error("simulated cleanup error");
    });
    registry.add(() => calls.push(3));

    assert.doesNotThrow(() => {
        registry.dispose();
    });

    // 即使 2 抛错，3 和 1 依然全部被执行（逆序：3 -> 2(error) -> 1）
    assert.deepEqual(calls, [3, 2, 1]);
    assert.equal(registry.isDisposed, true);
});

test("DisposerRegistry: 树状级联支持，父级释放自动递归释放全部子注册表", () => {
    const parent = new DisposerRegistry();
    const child1 = parent.createChild();
    const child2 = parent.createChild();
    const grandchild = child1.createChild();

    const executed: string[] = [];
    parent.add(() => executed.push("parent"));
    child1.add(() => executed.push("child1"));
    child2.add(() => executed.push("child2"));
    grandchild.add(() => executed.push("grandchild"));

    parent.dispose();

    assert.equal(parent.isDisposed, true);
    assert.equal(child1.isDisposed, true);
    assert.equal(child2.isDisposed, true);
    assert.equal(grandchild.isDisposed, true);

    assert.ok(executed.includes("parent"));
    assert.ok(executed.includes("child1"));
    assert.ok(executed.includes("child2"));
    assert.ok(executed.includes("grandchild"));
});

test("DisposerRegistry: 子级注册表先于父级释放时，自动从父级解除引用", () => {
    const parent = new DisposerRegistry();
    const child = parent.createChild();

    let childDisposed = false;
    child.add(() => {
        childDisposed = true;
    });

    child.dispose();
    assert.equal(childDisposed, true);

    // 此时再 dispose 父级，不应该有重复调用或抛错
    assert.doesNotThrow(() => {
        parent.dispose();
    });
});

test("DisposerRegistry: 已释放状态下注册资源，立即安全就地执行", () => {
    const registry = new DisposerRegistry();
    registry.dispose();
    assert.equal(registry.isDisposed, true);

    let executed = false;
    registry.add(() => {
        executed = true;
    });

    assert.equal(executed, true);
});

test("DisposerRegistry: 兼容多形态资源对象 { dispose } 与 { destroy }", () => {
    const registry = new DisposerRegistry();
    let disposedCount = 0;
    let destroyedCount = 0;

    registry.add({ dispose: () => { disposedCount += 1; } });
    registry.add({ destroy: () => { destroyedCount += 1; } });

    registry.dispose();
    assert.equal(disposedCount, 1);
    assert.equal(destroyedCount, 1);
});

test("DisposerRegistry: 定时器句柄与事件监听安全清理", () => {
    const registry = new DisposerRegistry();
    let timeoutCleared = false;
    let intervalCleared = false;
    let eventRemoved = false;

    const origClearTimeout = globalThis.clearTimeout;
    const origClearInterval = globalThis.clearInterval;

    globalThis.clearTimeout = ((id: any) => {
        if (id === 123) timeoutCleared = true;
    }) as any;

    globalThis.clearInterval = ((id: any) => {
        if (id === 456) intervalCleared = true;
    }) as any;

    try {
        registry.addTimeout(123);
        registry.addInterval(456);

        const target = new EventTarget();
        const listener = () => {};
        target.removeEventListener = (type: string) => {
            if (type === "test-event") eventRemoved = true;
        };

        registry.addEventListener(target, "test-event", listener);

        registry.dispose();
        assert.equal(timeoutCleared, true);
        assert.equal(intervalCleared, true);
        assert.equal(eventRemoved, true);
    } finally {
        globalThis.clearTimeout = origClearTimeout;
        globalThis.clearInterval = origClearInterval;
    }
});
