import assert from "node:assert/strict";
import test from "node:test";
import {
    createDataEventsBridge,
    DATA_EVENTS_BUS_CHANNEL,
    disposeDataEventsBridge,
    emitDataChanged,
    LVCT_DATA_CHANGED,
    subscribeDataChanged,
} from "../src/libs/data-events.ts";
import type { LvBroadcastChannelCtor } from "../src/libs/core/lv-window-bus.ts";

class FakeBroadcastChannel {
    public name: string;
    public closed = false;
    public onmessage: ((event: { data?: unknown }) => void) | null = null;
    private readonly hub: FakeBroadcastChannelHub;

    constructor(name: string, hub: FakeBroadcastChannelHub) {
        this.name = name;
        this.hub = hub;
        hub.register(this);
    }

    public deliver(event: { data?: unknown }): void {
        if (this.closed) return;
        this.onmessage?.(event);
    }

    public postMessage(message: unknown): void {
        if (this.closed) return;
        this.hub.broadcast(this, message);
    }

    public close(): void {
        this.closed = true;
        this.onmessage = null;
        this.hub.unregister(this);
    }
}

class FakeBroadcastChannelHub {
    private readonly channels = new Map<string, Set<FakeBroadcastChannel>>();
    public echoSelf = false;
    public created: FakeBroadcastChannel[] = [];
    public readonly Ctor: LvBroadcastChannelCtor;

    constructor() {
        const hub = this;
        this.Ctor = class {
            private readonly inner: FakeBroadcastChannel;
            constructor(name: string) {
                this.inner = new FakeBroadcastChannel(name, hub);
                hub.created.push(this.inner);
            }
            get onmessage(): ((event: { data?: unknown }) => void) | null {
                return this.inner.onmessage;
            }
            set onmessage(handler: ((event: { data?: unknown }) => void) | null) {
                this.inner.onmessage = handler;
            }
            postMessage(message: unknown): void {
                this.inner.postMessage(message);
            }
            close(): void {
                this.inner.close();
            }
        } as unknown as LvBroadcastChannelCtor;
    }

    private broadcast(sender: FakeBroadcastChannel, message: unknown): void {
        const group = this.channels.get(sender.name);
        if (!group) return;
        for (const target of [...group]) {
            if (target === sender && !this.echoSelf) continue;
            if (target.closed) continue;
            const payload = message === undefined ? undefined : JSON.parse(JSON.stringify(message));
            target.deliver({ data: payload });
        }
    }

    register(channel: FakeBroadcastChannel): void {
        let group = this.channels.get(channel.name);
        if (!group) {
            group = new Set();
            this.channels.set(channel.name, group);
        }
        group.add(channel);
    }

    unregister(channel: FakeBroadcastChannel): void {
        this.channels.get(channel.name)?.delete(channel);
    }
}

function createMemoryStorage() {
    const map = new Map<string, string>();
    return {
        map,
        storage: {
            getItem(key: string): string | null {
                return map.has(key) ? map.get(key)! : null;
            },
            setItem(key: string, value: string): void {
                map.set(key, value);
            },
        },
    };
}

function createTrackedTarget() {
    const target = new EventTarget();
    let added = 0;
    let removed = 0;
    const active = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const originalAdd = target.addEventListener.bind(target);
    const originalRemove = target.removeEventListener.bind(target);
    target.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean) => {
        added += 1;
        if (listener) {
            let set = active.get(type);
            if (!set) {
                set = new Set();
                active.set(type, set);
            }
            set.add(listener);
        }
        originalAdd(type, listener, options);
    }) as typeof target.addEventListener;
    target.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: EventListenerOptions | boolean) => {
        removed += 1;
        if (listener) active.get(type)?.delete(listener);
        originalRemove(type, listener, options);
    }) as typeof target.removeEventListener;
    return {
        target,
        stats: {
            get added() { return added; },
            get removed() { return removed; },
            get active() { return active; },
        },
    };
}

function dispatchStorageEvent(target: EventTarget, key: string, newValue: string): void {
    const event = new Event("storage");
    Object.defineProperty(event, "key", { value: key });
    Object.defineProperty(event, "newValue", { value: newValue });
    target.dispatchEvent(event);
}

test("data-events: 跨窗口经 lv-window-bus 广播数据变化，保留订阅语义与来源去重", () => {
    const hub = new FakeBroadcastChannelHub();
    const a = createTrackedTarget();
    const b = createTrackedTarget();
    const bridgeA = createDataEventsBridge({
        sourceId: "win-a",
        origin: "origin-a",
        target: a.target,
        BroadcastChannelImpl: hub.Ctor,
    });
    const bridgeB = createDataEventsBridge({
        sourceId: "win-b",
        origin: "origin-b",
        target: b.target,
        BroadcastChannelImpl: hub.Ctor,
    });
    assert.equal(bridgeA.mode, "broadcast-channel");
    assert.equal(bridgeB.mode, "broadcast-channel");
    assert.equal(bridgeA.supported, true);

    const receivedA: unknown[] = [];
    const receivedB: unknown[] = [];
    const unsubA = bridgeA.subscribe((change) => receivedA.push(change));
    const unsubB = bridgeB.subscribe((change) => receivedB.push(change));

    bridgeA.emit({ topics: ["people"], docIds: ["20260101000000-abcdefg"] });
    assert.equal(receivedA.length, 1);
    assert.equal(receivedB.length, 1);
    const delivered = receivedB[0] as { sourceId?: string; revision?: number; topics?: string[]; docIds?: string[]; version?: number };
    assert.equal(delivered.sourceId, "win-a");
    assert.equal(delivered.version, 1);
    assert.equal(delivered.revision, 1);
    assert.deepEqual(delivered.topics, ["people"]);
    assert.deepEqual(delivered.docIds, ["20260101000000-abcdefg"]);

    bridgeA.emit({ topics: ["all"] });
    assert.equal(receivedA.length, 2);
    assert.equal(receivedB.length, 2);
    assert.equal((receivedB[1] as { revision?: number }).revision, 2);

    unsubA();
    unsubB();
    bridgeA.dispose();
    bridgeB.dispose();
});

test("data-events: 总线忽略自身 origin 回环消息", () => {
    const hub = new FakeBroadcastChannelHub();
    hub.echoSelf = true;
    const a = createTrackedTarget();
    const bridge = createDataEventsBridge({
        sourceId: "win-a",
        origin: "origin-a",
        target: a.target,
        BroadcastChannelImpl: hub.Ctor,
    });
    let events = 0;
    a.target.addEventListener(LVCT_DATA_CHANGED, () => { events += 1; });
    let received = 0;
    const unsub = bridge.subscribe(() => { received += 1; });
    bridge.emit({ topics: ["people"] });
    assert.equal(events, 1, "本地只应派发一次，回环消息必须被总线按 origin 过滤");
    assert.equal(received, 1);
    unsub();
    bridge.dispose();
});

test("data-events: 无 BroadcastChannel 时降级 localStorage/storage 事件并跨窗口送达", () => {
    const shared = createMemoryStorage();
    const a = createTrackedTarget();
    const b = createTrackedTarget();
    const bridgeA = createDataEventsBridge({
        sourceId: "win-a",
        origin: "origin-a",
        target: a.target,
        BroadcastChannelImpl: null,
        storage: shared.storage,
        busEventTarget: a.target,
    });
    const bridgeB = createDataEventsBridge({
        sourceId: "win-b",
        origin: "origin-b",
        target: b.target,
        BroadcastChannelImpl: null,
        storage: shared.storage,
        busEventTarget: b.target,
    });
    assert.equal(bridgeA.mode, "storage");
    assert.equal(bridgeA.supported, true);
    assert.equal(bridgeB.mode, "storage");

    const receivedB: Array<{ sourceId?: string; docIds?: string[] }> = [];
    const unsubB = bridgeB.subscribe((change) => receivedB.push(change));
    bridgeA.emit({ docIds: ["20260101000000-abcdefg"] });

    const key = `lv_bus_${DATA_EVENTS_BUS_CHANNEL}`;
    const stored = shared.map.get(key);
    assert.ok(stored, "storage 降级必须写入 lv_bus_<channel>");
    const invalidation = JSON.parse(stored!);
    assert.equal(invalidation.type, "invalidate");
    assert.equal(invalidation.channel, DATA_EVENTS_BUS_CHANNEL);
    assert.equal(invalidation.origin, "origin-a");

    dispatchStorageEvent(b.target, key, stored!);
    assert.equal(receivedB.length, 1);
    assert.equal(receivedB[0].sourceId, "win-a");
    assert.deepEqual(receivedB[0].docIds, ["20260101000000-abcdefg"]);

    // 损坏的 storage 载荷不应抛错或派发事件。
    dispatchStorageEvent(b.target, key, "{not-json");
    assert.equal(receivedB.length, 1);

    unsubB();
    bridgeA.dispose();
    bridgeB.dispose();
});

test("data-events: BroadcastChannel 与 storage 均不可用时降级 no-op，本地事件仍正常", () => {
    const a = createTrackedTarget();
    const bridge = createDataEventsBridge({
        sourceId: "win-a",
        origin: "origin-a",
        target: a.target,
        BroadcastChannelImpl: null,
        storage: null,
        busEventTarget: null,
    });
    assert.equal(bridge.mode, "none");
    assert.equal(bridge.supported, false);
    const received: unknown[] = [];
    const unsub = bridge.subscribe((change) => received.push(change));
    bridge.emit({ topics: ["people"] });
    assert.equal(received.length, 1);
    unsub();
    bridge.dispose();
});

test("data-events: dispose 真正解绑 BroadcastChannel（close/onmessage）并停止跨窗口投递", () => {
    const hub = new FakeBroadcastChannelHub();
    const a = createTrackedTarget();
    const b = createTrackedTarget();
    const bridgeA = createDataEventsBridge({
        sourceId: "win-a",
        origin: "origin-a",
        target: a.target,
        BroadcastChannelImpl: hub.Ctor,
    });
    const bridgeB = createDataEventsBridge({
        sourceId: "win-b",
        origin: "origin-b",
        target: b.target,
        BroadcastChannelImpl: hub.Ctor,
    });
    let receivedB = 0;
    const unsubB = bridgeB.subscribe(() => { receivedB += 1; });
    bridgeA.emit({ topics: ["people"] });
    assert.equal(receivedB, 1);

    bridgeB.dispose();
    bridgeB.dispose();
    const closedChannels = hub.created.filter((channel) => channel.closed);
    assert.ok(closedChannels.length >= 1, "dispose 必须调用 BroadcastChannel.close()");
    assert.ok(closedChannels.every((channel) => channel.onmessage === null));

    bridgeA.emit({ topics: ["people"] });
    assert.equal(receivedB, 1, "dispose 后不得再收到跨窗口事件");
    unsubB();
    bridgeA.dispose();
});

test("data-events: dispose 移除 storage 监听并解绑，不留悬空订阅", () => {
    const shared = createMemoryStorage();
    const a = createTrackedTarget();
    const b = createTrackedTarget();
    const bridgeA = createDataEventsBridge({
        sourceId: "win-a",
        origin: "origin-a",
        target: a.target,
        BroadcastChannelImpl: null,
        storage: shared.storage,
        busEventTarget: a.target,
    });
    const bridgeB = createDataEventsBridge({
        sourceId: "win-b",
        origin: "origin-b",
        target: b.target,
        BroadcastChannelImpl: null,
        storage: shared.storage,
        busEventTarget: b.target,
    });
    assert.equal(a.stats.added, 1);
    let receivedA = 0;
    const unsubA = bridgeA.subscribe(() => { receivedA += 1; });
    bridgeB.emit({ topics: ["people"] });
    const key = `lv_bus_${DATA_EVENTS_BUS_CHANNEL}`;
    const stored = shared.map.get(key)!;
    dispatchStorageEvent(a.target, key, stored);
    assert.equal(receivedA, 1);

    bridgeA.dispose();
    assert.equal(a.stats.removed, 1, "dispose 必须调用 removeEventListener 移除 storage 监听");
    bridgeB.emit({ topics: ["all"] });
    const stored2 = shared.map.get(key)!;
    dispatchStorageEvent(a.target, key, stored2);
    assert.equal(receivedA, 1);
    unsubA();
    bridgeB.dispose();
});

test("data-events: 默认模块单例 API 兼容且可 dispose 后按需重建", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    const target = new EventTarget();
    Object.defineProperty(globalThis, "window", { configurable: true, value: target });
    try {
        let received = 0;
        const unsubscribe = subscribeDataChanged(() => { received += 1; });
        emitDataChanged({ topics: ["people"], docIds: ["20260101000000-abcdefg"] });
        assert.equal(received, 1);
        disposeDataEventsBridge();
        unsubscribe();
        const unsubscribe2 = subscribeDataChanged(() => { received += 1; });
        emitDataChanged({ topics: ["all"] });
        assert.equal(received, 2);
        unsubscribe2();
    } finally {
        disposeDataEventsBridge();
        if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
        else Reflect.deleteProperty(globalThis, "window");
    }
});
