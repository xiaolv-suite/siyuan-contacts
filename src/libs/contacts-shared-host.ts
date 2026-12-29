/**
 * 主包核心有状态共享单例注册器（Tier 1 → `window.__lvContactsShared`）：
 * - 仅由主包入口 `src/index.ts` 同步挂载，确保主包、`chunks/libs.js` 与 5 个功能分包
 *   共享同一份 china-regions、i18n-runtime、lv-lunar、close-guard、data-events、api/client 单例；
 * - 仅精确具名导出实际消费符号，维持主包 tree-shaking 且不抬高 `dist/index.js` 体积预算；
 * - 按键合并，绝不整表覆盖已有注册项。
 */
import { getContactsI18nMessages as _sharedI18nRuntime_0, t as _sharedI18nRuntime_1, tError as _sharedI18nRuntime_2 } from "../shared/i18n-runtime.ts";
import { translateText as _domainTranslation_0 } from "../domain/translation.ts";
import { CHINA_REGIONS as _domainChinaRegions_0, LEGACY_LOCATIONS_ATTR as _domainChinaRegions_1, LOCATIONS_ATTR as _domainChinaRegions_2, formatContactLocation as _domainChinaRegions_3, getChinaRegionsRevision as _domainChinaRegions_4, getCitiesByProvinceCode as _domainChinaRegions_5, getDistrictsByCityCode as _domainChinaRegions_6, getProvinceByCode as _domainChinaRegions_7, hydrateChinaRegions as _domainChinaRegions_8, isChinaRegionsHydrated as _domainChinaRegions_9, isValidChinaRegionsDataset as _domainChinaRegions_10, normalizeChinaCityName as _domainChinaRegions_11, normalizeContactLocation as _domainChinaRegions_12, normalizeContactLocations as _domainChinaRegions_13, normalizePreciseCoords as _domainChinaRegions_14, parseChinaRegionFromText as _domainChinaRegions_15, parseContactLocationsAttr as _domainChinaRegions_16, resetChinaRegionsCoreForTest as _domainChinaRegions_17, resolveChinaCity as _domainChinaRegions_18, resolveChinaCityByAdcode as _domainChinaRegions_19, resolveExactChinaCity as _domainChinaRegions_20, serializeContactLocationsAttr as _domainChinaRegions_21, subscribeChinaRegions as _domainChinaRegions_22 } from "../domain/china-regions.ts";
import { LUNAR_DAY_NAMES as _domainLunar_0, LUNAR_MONTH_NAMES as _domainLunar_1, formatLunar as _domainLunar_2, lunarLeapMonth as _domainLunar_3, lunarToSolar as _domainLunar_4, solarToLunar as _domainLunar_5 } from "../domain/lunar.ts";
import { checkCloseGuardItem as _componentsCloseGuard_0, createCloseScope as _componentsCloseGuard_1, useCloseGuard as _componentsCloseGuard_2, withRemoteGuardOwner as _componentsCloseGuard_3 } from "../components/close-guard.ts";
import { emitDataChanged as _libsDataEvents_0, subscribeDataChanged as _libsDataEvents_1 } from "./data-events.ts";
import { assertBlocksWritable as _servicesEncryptedNotebook_0, assertNotebookWritable as _servicesEncryptedNotebook_1, contactEncryptedNotebooks as _servicesEncryptedNotebook_2 } from "../services/encrypted-notebook.ts";
import { BLOCK_ID_REGEX as _apiClient_0, KernelError as _apiClient_1, KernelPermissionError as _apiClient_2, KernelProtocolError as _apiClient_3, KernelResponseError as _apiClient_4, appendBlockDom as _apiClient_5, assertKernelArray as _apiClient_6, assertKernelRecord as _apiClient_7, assertSafeBlockId as _apiClient_8, cleanBlockRefText as _apiClient_9, createDailyNote as _apiClient_10, createDocWithMd as _apiClient_11, createNotebook as _apiClient_12, decodeDocumentExport as _apiClient_13, decodeInsertBlockData as _apiClient_14, decodeString as _apiClient_15, decodeStringMap as _apiClient_16, escapeSqlString as _apiClient_17, firstOperationId as _apiClient_18, isKernel38WriteCompatibilityMode as _apiClient_19, kernelPost as _apiClient_20, listNotebooks as _apiClient_21, moveDocs as _apiClient_22, newNodeId as _apiClient_23, openNotebook as _apiClient_24, querySql as _apiClient_25, retryWhileDocMetadataNotReady as _apiClient_26 } from "../api/client.ts";
import { CONTACTS_SHARED_HOST_GLOBAL } from "./contacts-shared-manifest.ts";

export type ContactsSharedRegistry = Record<string, Record<string, unknown>>;

export function createContactsSharedHostRegistry(): ContactsSharedRegistry {
    return {
        sharedI18nRuntime: { getContactsI18nMessages: _sharedI18nRuntime_0, t: _sharedI18nRuntime_1, tError: _sharedI18nRuntime_2 },
        domainTranslation: { translateText: _domainTranslation_0 },
        domainChinaRegions: { CHINA_REGIONS: _domainChinaRegions_0, LEGACY_LOCATIONS_ATTR: _domainChinaRegions_1, LOCATIONS_ATTR: _domainChinaRegions_2, formatContactLocation: _domainChinaRegions_3, getChinaRegionsRevision: _domainChinaRegions_4, getCitiesByProvinceCode: _domainChinaRegions_5, getDistrictsByCityCode: _domainChinaRegions_6, getProvinceByCode: _domainChinaRegions_7, hydrateChinaRegions: _domainChinaRegions_8, isChinaRegionsHydrated: _domainChinaRegions_9, isValidChinaRegionsDataset: _domainChinaRegions_10, normalizeChinaCityName: _domainChinaRegions_11, normalizeContactLocation: _domainChinaRegions_12, normalizeContactLocations: _domainChinaRegions_13, normalizePreciseCoords: _domainChinaRegions_14, parseChinaRegionFromText: _domainChinaRegions_15, parseContactLocationsAttr: _domainChinaRegions_16, resetChinaRegionsCoreForTest: _domainChinaRegions_17, resolveChinaCity: _domainChinaRegions_18, resolveChinaCityByAdcode: _domainChinaRegions_19, resolveExactChinaCity: _domainChinaRegions_20, serializeContactLocationsAttr: _domainChinaRegions_21, subscribeChinaRegions: _domainChinaRegions_22 },
        domainLunar: { LUNAR_DAY_NAMES: _domainLunar_0, LUNAR_MONTH_NAMES: _domainLunar_1, formatLunar: _domainLunar_2, lunarLeapMonth: _domainLunar_3, lunarToSolar: _domainLunar_4, solarToLunar: _domainLunar_5 },
        componentsCloseGuard: { checkCloseGuardItem: _componentsCloseGuard_0, createCloseScope: _componentsCloseGuard_1, useCloseGuard: _componentsCloseGuard_2, withRemoteGuardOwner: _componentsCloseGuard_3 },
        libsDataEvents: { emitDataChanged: _libsDataEvents_0, subscribeDataChanged: _libsDataEvents_1 },
        servicesEncryptedNotebook: { assertBlocksWritable: _servicesEncryptedNotebook_0, assertNotebookWritable: _servicesEncryptedNotebook_1, contactEncryptedNotebooks: _servicesEncryptedNotebook_2 },
        apiClient: { BLOCK_ID_REGEX: _apiClient_0, KernelError: _apiClient_1, KernelPermissionError: _apiClient_2, KernelProtocolError: _apiClient_3, KernelResponseError: _apiClient_4, appendBlockDom: _apiClient_5, assertKernelArray: _apiClient_6, assertKernelRecord: _apiClient_7, assertSafeBlockId: _apiClient_8, cleanBlockRefText: _apiClient_9, createDailyNote: _apiClient_10, createDocWithMd: _apiClient_11, createNotebook: _apiClient_12, decodeDocumentExport: _apiClient_13, decodeInsertBlockData: _apiClient_14, decodeString: _apiClient_15, decodeStringMap: _apiClient_16, escapeSqlString: _apiClient_17, firstOperationId: _apiClient_18, isKernel38WriteCompatibilityMode: _apiClient_19, kernelPost: _apiClient_20, listNotebooks: _apiClient_21, moveDocs: _apiClient_22, newNodeId: _apiClient_23, openNotebook: _apiClient_24, querySql: _apiClient_25, retryWhileDocMetadataNotReady: _apiClient_26 },
    };
}

export function installContactsSharedHost(
    target?: Record<string, unknown>,
): ContactsSharedRegistry {
    const registry = createContactsSharedHostRegistry();
    const g = globalThis as unknown as Record<string, unknown>;
    const w = typeof window !== "undefined" ? (window as unknown as Record<string, unknown>) : undefined;
    const primary = target ?? w ?? g;
    const existing = (primary[CONTACTS_SHARED_HOST_GLOBAL] ?? g[CONTACTS_SHARED_HOST_GLOBAL]) as
        | ContactsSharedRegistry
        | undefined;
    const merged: ContactsSharedRegistry = {
        ...(existing && typeof existing === "object" ? existing : {}),
        ...registry,
    };
    if (target) {
        target[CONTACTS_SHARED_HOST_GLOBAL] = merged;
    } else {
        if (w) w[CONTACTS_SHARED_HOST_GLOBAL] = merged;
        g[CONTACTS_SHARED_HOST_GLOBAL] = merged;
    }
    return merged;
}
