import * as siyuanApi from "siyuan";
import { launchAmapAddress as launchWithDeps, type AmapLaunchDeps } from "../domain/amap-launch.ts";

export type { AmapLaunchDeps, AmapLaunchPlatform } from "../domain/amap-launch.ts";

type PlatformUtilsLike = { isInIOS?: () => boolean; isInAndroid?: () => boolean; openByMobile?: (uri: string) => void };

function platformUtils(): PlatformUtilsLike {
    return ((siyuanApi as unknown as { platformUtils?: PlatformUtilsLike }).platformUtils) ?? {};
}

/** 只按思源前端类型与运行时平台判断，不做 UA 嗅探。 */
export function resolveAmapLaunchPlatform(): AmapLaunchDeps["platform"] {
    if (siyuanApi.getFrontend() !== "mobile") return "desktop";
    const utils = platformUtils();
    if (typeof utils.isInIOS === "function" && utils.isInIOS()) return "ios";
    if (typeof utils.isInAndroid === "function" && utils.isInAndroid()) return "android";
    return "desktop";
}

export function productionAmapDeps(): AmapLaunchDeps {
    return {
        platform: resolveAmapLaunchPlatform(),
        openNative: (uri) => {
            const utils = platformUtils();
            if (typeof utils.openByMobile === "function") utils.openByMobile(uri);
            else if (typeof window !== "undefined") window.location.href = uri;
        },
        openWeb: (uri) => {
            if (typeof window !== "undefined") window.open(uri, "_blank", "noopener,noreferrer");
        },
        schedule: (fn, ms) => window.setTimeout(fn, ms),
        cancel: (handle) => window.clearTimeout(handle as number),
        isPageHidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
        onVisibilityChange: (fn) => {
            if (typeof document === "undefined") return () => {};
            document.addEventListener("visibilitychange", fn);
            return () => document.removeEventListener("visibilitychange", fn);
        },
        fallbackDelayMs: 1200,
    };
}

/** 生产入口：手机优先唤起高德 App，失败回退 web；仅用户确认后调用。 */
export function launchAmapAddress(
    address: string | undefined | null,
    coords: { lng?: number; lat?: number } | null | undefined,
    overrides: Partial<AmapLaunchDeps> = {},
): boolean {
    return launchWithDeps(address, coords, { ...productionAmapDeps(), ...overrides });
}
