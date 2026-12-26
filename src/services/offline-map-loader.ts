/**
 * 离线地图数据按需懒加载器：
 * 仅在用户首次打开「地图」视图或「城市探索」地图模式时按需读取 `public/lvct-china-map-data.json`，
 * 实现 0 首屏阻塞与 0 主包体膨胀（严守 vite.config.ts 单 CJS 入口约定）。
 */
import type { OfflineMapDataset } from "../domain/offline-map.ts";
import { fetchLocalMapAssetJson } from "../api/map-asset";
import { resolveLvAssetBase } from "../libs/lv-asset-base.ts";

let cachedDataset: OfflineMapDataset | null = null;
let inflightPromise: Promise<OfflineMapDataset> | null = null;

export function getOfflineMapDatasetSync(): OfflineMapDataset | null {
    return cachedDataset;
}

export function setOfflineMapDatasetForTest(dataset: OfflineMapDataset | null): void {
    cachedDataset = dataset;
    inflightPromise = null;
}

function isValidDataset(raw: unknown): raw is OfflineMapDataset {
    if (!raw || typeof raw !== "object") return false;
    const rec = raw as Partial<OfflineMapDataset>;
    return (
        rec.version === 1
        && Boolean(rec.projection)
        && Array.isArray(rec.provinces)
        && Boolean(rec.cities && typeof rec.cities === "object")
    );
}

export async function loadOfflineMapDataset(): Promise<OfflineMapDataset> {
    if (cachedDataset) return cachedDataset;
    if (inflightPromise) return inflightPromise;

    inflightPromise = (async () => {
        const candidates: string[] = [];
        try {
            const base = resolveLvAssetBase("siyuan-contacts");
            candidates.push(`${base}lvct-china-map-data.json`);
        } catch {}
        candidates.push("./plugins/siyuan-contacts/lvct-china-map-data.json");
        candidates.push("./lvct-china-map-data.json");

        const parsed = await fetchLocalMapAssetJson([...new Set(candidates)]);
        if (!isValidDataset(parsed)) {
            throw new Error("离线地图数据格式无效");
        }
        cachedDataset = parsed;
        return parsed;
    })();

    try {
        return await inflightPromise;
    } finally {
        inflightPromise = null;
    }
}
