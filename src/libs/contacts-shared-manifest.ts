/**
 * 共享宿主与 libs 分包契约校验器（Wave 4 · 共享 domain IIFE 去重，参照 lv-cards chunks/libs 模式）：
 * - Tier 1 (`__lvContactsShared`)：由主包 `src/index.ts` 同步挂载核心有状态单例
 *   （china-regions / i18n-runtime / lv-lunar / close-guard / data-events / api/client 等），
 *   确保主包与全部分包共享单一实例且主包 `dist/index.js` 保持零体积告警；
 * - Tier 2 (`__lvContactsLibs`)：由共享分包 `dist/chunks/libs.js` 按需先行加载并挂载，
 *   消除 5 个功能分包（relation-graph / offline-map / settings / data-io / hub）间重复打包的共享模块；
 * - `loadContactsChunk` 严守加载顺序：主包共享桥 → `chunks/libs.js` → 目标功能分包，前置缺失立即 fail-closed。
 */
export const CONTACTS_SHARED_HOST_GLOBAL = "__lvContactsShared" as const;
export const CONTACTS_SHARED_LIBS_GLOBAL = "__lvContactsLibs" as const;
export const CONTACTS_SHARED_LIBS_MIN_KEYS = 129;

export const CONTACTS_SHARED_HOST_KEYS = [
    "sharedI18nRuntime",
    "domainTranslation",
    "domainChinaRegions",
    "domainLunar",
    "componentsCloseGuard",
    "libsDataEvents",
    "servicesEncryptedNotebook",
    "apiClient",
] as const;

export const CONTACTS_CORE_HOST_GLOBALS = [
    "__lvSiyuan",
    "__lvContactsNoticeKit",
    "__lvContactsSvelte",
    "__lvContactsSvelteInternalClient",
    "__lvContactsSvelteInitOperations",
    "__lvContactsSvelteReactivity",
] as const;

export interface ContactsHostReadinessResult {
    readonly ok: boolean;
    readonly missingCoreGlobals: readonly string[];
    readonly missingSharedKeys: readonly string[];
}

function readScopeValue(scope: Record<string, unknown> | null | undefined, name: string): unknown {
    const primary = scope
        ?? (typeof window !== "undefined" ? (window as unknown as Record<string, unknown>) : undefined)
        ?? (globalThis as unknown as Record<string, unknown>);
    const direct = primary?.[name];
    return direct !== undefined ? direct : (globalThis as unknown as Record<string, unknown>)[name];
}

export function inspectContactsHostBridgeReadiness(
    scope?: Record<string, unknown> | null,
): ContactsHostReadinessResult {
    const missingCoreGlobals: string[] = [];
    for (const name of CONTACTS_CORE_HOST_GLOBALS) {
        const value = readScopeValue(scope, name);
        if (!value || (typeof value !== "object" && typeof value !== "function")) {
            missingCoreGlobals.push(name);
        }
    }

    const missingSharedKeys: string[] = [];
    const shared = readScopeValue(scope, CONTACTS_SHARED_HOST_GLOBAL);
    if (!shared || typeof shared !== "object") {
        missingSharedKeys.push(CONTACTS_SHARED_HOST_GLOBAL);
    } else {
        const record = shared as Record<string, unknown>;
        for (const key of CONTACTS_SHARED_HOST_KEYS) {
            const entry = record[key];
            if (!entry || (typeof entry !== "object" && typeof entry !== "function")) {
                missingSharedKeys.push(`${CONTACTS_SHARED_HOST_GLOBAL}.${key}`);
            }
        }
    }

    return {
        ok: missingCoreGlobals.length === 0 && missingSharedKeys.length === 0,
        missingCoreGlobals,
        missingSharedKeys,
    };
}

export function inspectContactsLibsReadiness(
    scope?: Record<string, unknown> | null,
): { readonly ok: boolean; readonly missingLibsKeys: readonly string[] } {
    const missingLibsKeys: string[] = [];
    const libs = readScopeValue(scope, CONTACTS_SHARED_LIBS_GLOBAL);
    if (!libs || typeof libs !== "object") {
        missingLibsKeys.push(CONTACTS_SHARED_LIBS_GLOBAL);
        return { ok: false, missingLibsKeys };
    }
    const record = libs as Record<string, unknown>;
    const chunks = readScopeValue(scope, "__lvChunks") as { "siyuan-contacts:libs"?: { shared?: unknown } } | undefined;
    const libsRegistry = chunks?.["siyuan-contacts:libs"];
    const declaredKeys = Array.isArray(libsRegistry?.shared)
        ? libsRegistry.shared.filter((k): k is string => typeof k === "string" && k.length > 0)
        : Object.keys(record);
    if (declaredKeys.length < CONTACTS_SHARED_LIBS_MIN_KEYS) {
        missingLibsKeys.push(`${CONTACTS_SHARED_LIBS_GLOBAL}(expected>=${CONTACTS_SHARED_LIBS_MIN_KEYS},got=${declaredKeys.length})`);
    }
    for (const key of declaredKeys) {
        const entry = record[key];
        if (!entry || (typeof entry !== "object" && typeof entry !== "function")) {
            missingLibsKeys.push(`${CONTACTS_SHARED_LIBS_GLOBAL}.${key}`);
        }
    }
    return {
        ok: missingLibsKeys.length === 0,
        missingLibsKeys,
    };
}

function formatMissingPreview(items: readonly string[]): string {
    return items.length > 6 ? `${items.slice(0, 6).join(", ")} 等 ${items.length} 项` : items.join(", ");
}

export function assertContactsHostBridgeReady(scope?: Record<string, unknown> | null): void {
    const result = inspectContactsHostBridgeReadiness(scope);
    if (result.ok) return;
    const preview = formatMissingPreview([...result.missingCoreGlobals, ...result.missingSharedKeys]);
    throw new Error(`人脉分包共享宿主桥未就绪（缺少：${preview}），请确认主包已初始化后重试`);
}

export function assertContactsLibsReady(scope?: Record<string, unknown> | null): void {
    const result = inspectContactsLibsReadiness(scope);
    if (result.ok) return;
    const preview = formatMissingPreview(result.missingLibsKeys);
    throw new Error(`人脉共享分包 libs 未就绪（缺少：${preview}），严禁跳过前置依赖加载功能分包`);
}
