import { buildAmapLaunchPlan, type AmapNativePlatform } from "./amap-uri.ts";

export type AmapLaunchPlatform = AmapNativePlatform | "desktop";

export interface AmapLaunchDeps {
    platform: AmapLaunchPlatform;
    openNative: (uri: string) => void;
    openWeb: (uri: string) => void;
    schedule: (fn: () => void, ms: number) => unknown;
    cancel: (handle: unknown) => void;
    isPageHidden: () => boolean;
    onVisibilityChange: (fn: () => void) => () => void;
    fallbackDelayMs?: number;
}

/**
 * 用户确认后的单条地址外发（纯逻辑，IO 由调用方注入）：
 * - 手机端先唤起高德 App（原生 scheme）；
 * - 页面仍可见（App 未接管）时回退 web 链接；
 * - 页面已隐藏说明 App 已接管，取消回退，避免重复打开。
 * 取消/关闭路径不调用本函数，因此不会产生任何跳转。
 */
export function launchAmapAddress(
    address: string | undefined | null,
    coords: { lng?: number; lat?: number } | null | undefined,
    deps: AmapLaunchDeps,
): boolean {
    const plan = buildAmapLaunchPlan(address, coords, deps.platform);
    if (!plan.web) return false;
    if (!plan.native) {
        deps.openWeb(plan.web);
        return true;
    }

    let settled = false;
    let offVisibility = () => {};
    const finish = () => {
        offVisibility();
        offVisibility = () => {};
    };
    const fallback = () => {
        if (settled) return;
        settled = true;
        finish();
        if (!deps.isPageHidden()) deps.openWeb(plan.web);
    };
    const timer = deps.schedule(fallback, deps.fallbackDelayMs ?? 1200);
    offVisibility = deps.onVisibilityChange(() => {
        if (!deps.isPageHidden() || settled) return;
        settled = true;
        deps.cancel(timer);
        finish();
    });
    try {
        deps.openNative(plan.native);
    } catch {
        if (!settled) {
            settled = true;
            deps.cancel(timer);
            finish();
            deps.openWeb(plan.web);
        }
    }
    return true;
}
