import { createWindowInvalidationBus, type LvBroadcastChannelCtor, type LvWindowEventTargetLike, type LvWindowInvalidationBus, type LvWindowStorageLike } from "./core/lv-window-bus.ts";
import { createLifecycleToken, type LifecycleToken } from "../domain/lifecycle.ts";
import { acceptDataChange, isNavigationDocId, mergeDataChanges, normalizeDataChange } from "../domain/navigation.ts";
import type { VersionedDataChange } from "../domain/navigation.ts";
import type { PeopleSortMode } from "../domain/sort-modes.ts";
import type { ContactSummary } from "../domain/person.ts";
import type { WorkspaceState } from "../domain/workspace-state.ts";

/**
 * FUNC-01.7：数据变化通知的窗口内/跨窗口事件通道。
 *
 * 宿主在数据库/存储变化时对每个窗口的插件实例回调 `onDataChanged`；插件入口把回调防抖后经本通道广播，
 * 同源页面再通过跨窗口失效总线补齐插件自身发起的块写入，工作台组件订阅后
 * 原地刷新（revision bump），不刷新浏览器全局、不依赖插件重载。
 * 跨窗口广播统一委托给 kit 的 `createWindowInvalidationBus`（BroadcastChannel → localStorage/storage
 * 降级 → no-op），本模块只保留业务事件编码、本地 CustomEvent 派发与可销毁订阅语义。
 * 放在 libs 以便 index.ts 与组件共同引用而不产生循环依赖。
 */

export const LVCT_DATA_CHANGED = "lvct-data-changed";
export const LVCT_WORKSPACE_STATE = "lvct-workspace-state";
export const DATA_EVENTS_BUS_CHANNEL = `${LVCT_DATA_CHANGED}:channel`;

export type DataChangeDetail = VersionedDataChange;

export function emitWorkspaceState(state: WorkspaceState): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent<WorkspaceState>(LVCT_WORKSPACE_STATE, { detail: state }));
}

interface DataEventsTargetLike extends LvWindowEventTargetLike {
    dispatchEvent?(event: Event): boolean;
}

export interface DataEventsBridgeOptions {
    channel?: string;
    sourceId?: string;
    origin?: string;
    /** 本地窗口事件目标；可传解析函数（默认每次解析 globalThis.window），便于测试替换。 */
    target?: DataEventsTargetLike | null | (() => DataEventsTargetLike | null | undefined);
    storage?: LvWindowStorageLike | null;
    BroadcastChannelImpl?: LvBroadcastChannelCtor | null;
    /** 传给 lv-window-bus 的 storage 事件目标；默认由总线自行解析 window。 */
    busEventTarget?: LvWindowEventTargetLike | null;
    now?: () => number;
}

export interface DataEventsBridge {
    readonly channel: string;
    readonly mode: LvWindowInvalidationBus["mode"];
    readonly supported: boolean;
    readonly origin: string;
    readonly sourceId: string;
    readonly bus: LvWindowInvalidationBus;
    emit(change?: Omit<DataChangeDetail, "revision">, token?: LifecycleToken): void;
    subscribe(
        handler: (change: DataChangeDetail) => void,
        options?: { token?: LifecycleToken },
    ): () => void;
    subscribeDebounced(
        handler: (change: DataChangeDetail) => void,
        options?: { delayMs?: number; invalidate?: () => void; token?: LifecycleToken },
    ): () => void;
    dispose(): void;
}

function resolveGlobalWindow(): DataEventsTargetLike | null {
    const g = globalThis as unknown as { window?: DataEventsTargetLike };
    return g.window && typeof g.window.dispatchEvent === "function" ? g.window : null;
}

/**
 * Node 的 BroadcastChannel 默认 ref 事件循环；浏览器无 unref。包一层在可用时 unref，
 * 保持原有 data-events 对测试/后台进程不悬挂的行为。
 */
function createDefaultBroadcastChannelCtor(): LvBroadcastChannelCtor | null {
    const Native = (globalThis as unknown as { BroadcastChannel?: new (name: string) => unknown }).BroadcastChannel;
    if (typeof Native !== "function") return null;
    const NativeCtor = Native as new (name: string) => unknown;
    return class UnrefBroadcastChannel {
        private inner: {
            postMessage(message: unknown): void;
            close?: () => void;
            unref?: () => void;
            onmessage: ((event: { data?: unknown }) => void) | null;
        };
        public onmessage: ((event: { data?: unknown }) => void) | null = null;

        constructor(name: string) {
            this.inner = new NativeCtor(name) as typeof this.inner;
            if (typeof this.inner.unref === "function") {
                try {
                    this.inner.unref();
                } catch {
                    // ignore
                }
            }
            this.inner.onmessage = (event) => {
                this.onmessage?.(event);
            };
        }

        postMessage(message: unknown): void {
            this.inner.postMessage(message);
        }

        close(): void {
            this.inner.onmessage = null;
            try {
                this.inner.close?.();
            } catch {
                // ignore
            }
        }
    } as unknown as LvBroadcastChannelCtor;
}

function encodeDataChange(detail: DataChangeDetail): string {
    try {
        return JSON.stringify(detail);
    } catch {
        return "";
    }
}

function decodeDataChange(reason: string): DataChangeDetail | null {
    if (!reason) return null;
    try {
        return normalizeDataChange(JSON.parse(reason));
    } catch {
        return null;
    }
}

const defaultSourceId = `window-${Math.random().toString(36).slice(2)}`;

export function createDataEventsBridge(options: DataEventsBridgeOptions = {}): DataEventsBridge {
    const channel = String(options.channel || DATA_EVENTS_BUS_CHANNEL).trim() || DATA_EVENTS_BUS_CHANNEL;
    const sourceId = String(options.sourceId || defaultSourceId);
    const origin = String(options.origin || sourceId);
    const resolveTarget = (): DataEventsTargetLike | null => {
        if (typeof options.target === "function") return options.target() ?? null;
        if (options.target !== undefined) return options.target;
        return resolveGlobalWindow();
    };
    let revision = 0;

    const dispatchLocal = (detail: DataChangeDetail): void => {
        const target = resolveTarget();
        if (target && typeof target.dispatchEvent === "function") {
            target.dispatchEvent(new CustomEvent<DataChangeDetail>(LVCT_DATA_CHANGED, { detail }));
        }
    };

    const bus = createWindowInvalidationBus({
        channel,
        origin,
        now: options.now,
        BroadcastChannelImpl: "BroadcastChannelImpl" in options
            ? options.BroadcastChannelImpl
            : createDefaultBroadcastChannelCtor(),
        storage: options.storage,
        eventTarget: options.busEventTarget,
        onInvalidate: (message) => {
            const normalized = decodeDataChange(message.reason);
            if (!normalized || normalized.sourceId === sourceId) return;
            dispatchLocal(normalized);
        },
    });

    const subscribe: DataEventsBridge["subscribe"] = (handler, subscribeOptions = {}) => {
        const token = createLifecycleToken(subscribeOptions.token);
        const seen = new Map<string, number>();
        const target = resolveTarget();
        const wrapped = (event: unknown) => {
            if (!token.isAlive()) return;
            const detail = (event as CustomEvent<DataChangeDetail>).detail;
            const normalized = detail === undefined || detail === null
                ? { revision: ++revision, sourceId, version: 1 as const }
                : normalizeDataChange(detail);
            if (normalized && acceptDataChange(seen, normalized)) handler(normalized);
        };
        if (token.isAlive() && target && typeof target.addEventListener === "function") {
            target.addEventListener(LVCT_DATA_CHANGED, wrapped);
        }
        token.onDispose(() => {
            if (target && typeof target.removeEventListener === "function") {
                target.removeEventListener(LVCT_DATA_CHANGED, wrapped);
            }
        });
        return token.invalidate;
    };

    const subscribeDebounced: DataEventsBridge["subscribeDebounced"] = (handler, debounceOptions = {}) => {
        const token = createLifecycleToken(debounceOptions.token);
        let timer: ReturnType<typeof setTimeout> | undefined;
        let pending: DataChangeDetail | undefined;
        const unsubscribe = subscribe((change) => {
            if (!change || typeof change.revision !== "number") return;
            if (!token.isAlive()) return;
            debounceOptions.invalidate?.();
            pending = mergeDataChanges(pending, change);
            clearTimeout(timer);
            if (!token.isAlive()) return;
            timer = setTimeout(() => {
                timer = undefined;
                const merged = pending;
                pending = undefined;
                if (token.isAlive() && merged) handler(merged);
            }, debounceOptions.delayMs ?? 400);
        }, { token });
        token.onDispose(() => {
            clearTimeout(timer);
            timer = undefined;
            pending = undefined;
            unsubscribe();
        });
        return token.invalidate;
    };

    return {
        channel,
        origin,
        sourceId,
        bus,
        get mode() {
            return bus.mode;
        },
        get supported() {
            return bus.supported;
        },
        emit(change: Omit<DataChangeDetail, "revision"> = {}, token?: LifecycleToken): void {
            if (token && !token.isAlive()) return;
            const detail: DataChangeDetail = { ...change, version: 1 as const, sourceId, revision: ++revision };
            const target = resolveTarget();
            if (target && typeof target.dispatchEvent === "function") {
                target.dispatchEvent(new CustomEvent<DataChangeDetail>(LVCT_DATA_CHANGED, { detail }));
                const ecosystemDetail = {
                    v: 1,
                    source: "siyuan-contacts",
                    type: "data-changed",
                    eventId: `contacts_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                    at: new Date().toISOString(),
                };
                target.dispatchEvent(new CustomEvent("lv-contacts:data-changed", { detail: ecosystemDetail }));
            }
            bus.notify(encodeDataChange(detail));
        },
        subscribe,
        subscribeDebounced,
        dispose(): void {
            bus.dispose();
        },
    };
}

let defaultBridge: DataEventsBridge | null = null;

function getDefaultBridge(): DataEventsBridge {
    if (!defaultBridge) {
        defaultBridge = createDataEventsBridge({ sourceId: defaultSourceId, origin: defaultSourceId });
    }
    return defaultBridge;
}

/** 插件卸载/重载时解绑跨窗口总线（关闭 BroadcastChannel / 移除 storage 监听）；之后调用会按需重建。 */
export function disposeDataEventsBridge(): void {
    const current = defaultBridge;
    defaultBridge = null;
    current?.dispose();
}

/** 插件入口调用：广播一次数据变化（调用方负责防抖合并连续事件） */
export function emitDataChanged(change: Omit<DataChangeDetail, "revision"> = {}, token?: LifecycleToken): void {
    getDefaultBridge().emit(change, token);
}

/** 组件调用：订阅数据变化，返回取消订阅函数 */
export function subscribeDataChanged(
    handler: (change: DataChangeDetail) => void,
    options: { token?: LifecycleToken } = {},
): () => void {
    return getDefaultBridge().subscribe(handler, options);
}

export function subscribeDataChangedDebounced(
    handler: (change: DataChangeDetail) => void,
    options: { delayMs?: number; invalidate?: () => void; token?: LifecycleToken } = {},
): () => void {
    return getDefaultBridge().subscribeDebounced(handler, options);
}

export const LVCT_PERSON_NAVIGATION = "lvct-person-navigation";
export interface PersonNavigationRequest {
    docId: string;
    source: "document";
    trigger?: HTMLElement;
    /** FUNC-14：打开详情后要精准定位并柔和高亮的区域（如 followup 跟进区）。 */
    target?: "followup";
    /** FUNC-14：高亮持续毫秒数；缺省 3000。 */
    highlightMs?: number;
}
const pendingPersonNavigation = new WeakMap<object, { request: PersonNavigationRequest; token?: LifecycleToken; detach?: () => void }>();

export function requestPersonNavigation(owner: object, request: PersonNavigationRequest, token?: LifecycleToken): void {
    if (!isNavigationDocId(request.docId) || request.source !== "document" || token && !token.isAlive()) return;
    pendingPersonNavigation.get(owner)?.detach?.();
    const entry = { request, token, detach: undefined as (() => void) | undefined };
    pendingPersonNavigation.set(owner, entry);
    entry.detach = token?.onDispose(() => {
        if (pendingPersonNavigation.get(owner) === entry) pendingPersonNavigation.delete(owner);
    });
    window.dispatchEvent(new CustomEvent(LVCT_PERSON_NAVIGATION, { detail: { owner } }));
}

export function subscribePersonNavigation(owner: object, handler: (request: PersonNavigationRequest) => void, parentToken?: LifecycleToken): () => void {
    const token = createLifecycleToken(parentToken);
    const deliver = () => {
        if (!token.isAlive()) return;
        const entry = pendingPersonNavigation.get(owner);
        if (!entry || entry.token && !entry.token.isAlive()) return;
        pendingPersonNavigation.delete(owner);
        entry.detach?.();
        handler(entry.request);
    };
    const wrapped = (event: Event) => {
        if ((event as CustomEvent<{ owner?: object }>).detail?.owner === owner) deliver();
    };
    if (token.isAlive()) window.addEventListener(LVCT_PERSON_NAVIGATION, wrapped);
    token.onDispose(() => window.removeEventListener(LVCT_PERSON_NAVIGATION, wrapped));
    deliver();
    return token.invalidate;
}

export const LVCT_WORKBENCH_NAVIGATION = "lvct-workbench-navigation";
export interface WorkbenchNavigationRequest {
    view: "home" | "people" | "graph" | "orgs" | "settings";
    focus?: {
        itemIds?: readonly string[];
        memberDocIds?: readonly string[];
        label?: string;
        sort?: PeopleSortMode;
        workQuery?: string;
        openDetailPerson?: ContactSummary;
        openDetailInitialTab?: "overview" | "activity" | "records" | "relations";
    };
    openRegionExplorer?: { city?: string };
    editOrgDocId?: string;
}
const pendingWorkbenchNavigation = new WeakMap<object, { request: WorkbenchNavigationRequest; token?: LifecycleToken; detach?: () => void }>();

export function requestWorkbenchNavigation(owner: object, request: WorkbenchNavigationRequest, token?: LifecycleToken): void {
    if (!owner || token && !token.isAlive()) return;
    pendingWorkbenchNavigation.get(owner)?.detach?.();
    const entry = { request, token, detach: undefined as (() => void) | undefined };
    pendingWorkbenchNavigation.set(owner, entry);
    entry.detach = token?.onDispose(() => {
        if (pendingWorkbenchNavigation.get(owner) === entry) pendingWorkbenchNavigation.delete(owner);
    });
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new CustomEvent(LVCT_WORKBENCH_NAVIGATION, { detail: { owner } }));
    }
}

export function subscribeWorkbenchNavigation(owner: object, handler: (request: WorkbenchNavigationRequest) => void, parentToken?: LifecycleToken): () => void {
    const token = createLifecycleToken(parentToken);
    const deliver = () => {
        if (!token.isAlive()) return;
        const entry = pendingWorkbenchNavigation.get(owner);
        if (!entry || entry.token && !entry.token.isAlive()) return;
        pendingWorkbenchNavigation.delete(owner);
        entry.detach?.();
        handler(entry.request);
    };
    const wrapped = (event: Event) => {
        if ((event as CustomEvent<{ owner?: object }>).detail?.owner === owner) deliver();
    };
    if (typeof window !== "undefined" && token.isAlive()) {
        window.addEventListener(LVCT_WORKBENCH_NAVIGATION, wrapped);
    }
    token.onDispose(() => {
        if (typeof window !== "undefined") window.removeEventListener(LVCT_WORKBENCH_NAVIGATION, wrapped);
    });
    deliver();
    return token.invalidate;
}
