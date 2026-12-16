/**
 * 小驴管家桥探测（只读状态与深链，不直接写数据；写入仍走 ecosystem-bridge-kit 的授权/回执链路）。
 * 与打卡桥相同支持窗口多别名，未安装或版本不兼容时优雅降级为不可用。
 */
export type HomeBridgeState = "unsupported" | "pending" | "ready" | "failed";

export interface HomeBridgeStatus {
    readonly state: HomeBridgeState;
    readonly version: string | null;
    /** 管家桥是否暴露打开「提醒/日程」页面入口（用于深链）。 */
    readonly canOpenReminders: boolean;
}

interface HomeBridgeLike {
    protocol?: unknown;
    version?: unknown;
    capabilities?: unknown;
    hasCapability?(name: string): boolean;
    addMemo?(title: string, dueDate: string): Promise<void>;
    openReminders?(): void;
}

function resolveHomeBridge(): HomeBridgeLike | undefined {
    if (typeof window === "undefined") return undefined;
    const host = window as unknown as Record<string, unknown>;
    for (const alias of ["LvHome", "lvHome", "xiaolvHome", "siyuanHome"]) {
        const api = host[alias];
        if (api && typeof api === "object") return api as HomeBridgeLike;
    }
    return undefined;
}

export function detectHomeSyncBridge(): HomeBridgeStatus {
    try {
        const api = resolveHomeBridge();
        if (!api) return { state: "unsupported", version: null, canOpenReminders: false };
        const protocol = api.protocol;
        if (protocol !== undefined && protocol !== 1 && protocol !== "siyuan-home") {
            return { state: "pending", version: null, canOpenReminders: false };
        }
        const hasMemoCapability = typeof api.hasCapability === "function"
            ? (() => { try { return api.hasCapability.call(api, "memo"); } catch { return false; } })()
            : Array.isArray(api.capabilities)
                ? api.capabilities.length === 0 || api.capabilities.includes("memo")
                : true;
        if (!hasMemoCapability || typeof api.addMemo !== "function") {
            return { state: "pending", version: null, canOpenReminders: typeof api.openReminders === "function" };
        }
        const rawVersion = api.version;
        const version = typeof rawVersion === "string" && rawVersion.trim()
            ? rawVersion.trim()
            : (typeof rawVersion === "number" ? String(rawVersion) : null);
        return { state: "ready", version, canOpenReminders: typeof api.openReminders === "function" };
    } catch {
        return { state: "failed", version: null, canOpenReminders: false };
    }
}

/** 深链：打开小驴管家的提醒/日程入口（仅管家桥声明可用时调用）。 */
export function openHomeReminders(): boolean {
    try {
        const api = resolveHomeBridge();
        if (!api || typeof api.openReminders !== "function") return false;
        api.openReminders();
        return true;
    } catch {
        return false;
    }
}
