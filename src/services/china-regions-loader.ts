/**
 * 中国 3,237 区县离线数据按需懒加载器：
 * 主包内置 34 省 + 348 地级市轻量同步回退（~7 KB），完整区县字典外置为
 * `public/lvct-china-regions.json`，仅在打开地域选择器或主动请求时按需读取并注入。
 * 缺失/损坏时诚实抛出中文错误，由调用方给出可见提示与重试入口，绝不静默假装为空。
 */
import {
    CHINA_REGIONS,
    hydrateChinaRegions,
    isChinaRegionsHydrated,
    isValidChinaRegionsDataset,
    resetChinaRegionsCoreForTest,
    type RegionProvinceNode,
} from "../domain/china-regions.ts";
import { fetchLocalMapAssetJson } from "../api/map-asset";
import { resolveLvAssetBase } from "../libs/lv-asset-base.ts";

let inflightPromise: Promise<readonly RegionProvinceNode[]> | null = null;

export function buildChinaRegionsCandidateUrls(): string[] {
    const candidates: string[] = [];
    try {
        const base = resolveLvAssetBase("siyuan-contacts");
        candidates.push(`${base}lvct-china-regions.json`);
    } catch {}
    candidates.push("./plugins/siyuan-contacts/lvct-china-regions.json");
    candidates.push("./lvct-china-regions.json");
    return [...new Set(candidates)];
}

export function resetChinaRegionsLoaderForTest(): void {
    inflightPromise = null;
    resetChinaRegionsCoreForTest();
}

export async function loadChinaRegionsDataset(
    fetcher: (urls: readonly string[]) => Promise<unknown> = fetchLocalMapAssetJson,
): Promise<readonly RegionProvinceNode[]> {
    if (isChinaRegionsHydrated()) return CHINA_REGIONS;
    if (inflightPromise) return inflightPromise;

    inflightPromise = (async () => {
        const candidates = buildChinaRegionsCandidateUrls();
        const parsed = await fetcher(candidates);
        if (!isValidChinaRegionsDataset(parsed)) {
            throw new Error("离线省市区县数据格式无效或版本不匹配");
        }
        hydrateChinaRegions(parsed.provinces);
        return CHINA_REGIONS;
    })();

    try {
        return await inflightPromise;
    } finally {
        inflightPromise = null;
    }
}
