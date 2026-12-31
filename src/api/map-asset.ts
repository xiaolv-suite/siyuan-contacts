/**
 * 本地离线地图静态资源读取（严格置于 api/ 层遵守架构边界约束）。
 */
import { fetchWithTimeout } from "../libs/core/lv-http.ts";

export const MAP_ASSET_FETCH_TIMEOUT_MS = 15_000;

export interface FetchLocalMapAssetOptions {
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
}

export async function fetchLocalMapAssetJson(
    candidateUrls: readonly string[],
    options: FetchLocalMapAssetOptions = {},
): Promise<unknown> {
    const fetchImpl = options.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
    if (!fetchImpl) throw new Error("离线地图数据加载失败：当前环境不支持 fetch");
    const timeoutMs = Number.isFinite(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
        ? options.timeoutMs!
        : MAP_ASSET_FETCH_TIMEOUT_MS;
    let lastErr: unknown;
    for (const url of candidateUrls) {
        try {
            const res = await fetchWithTimeout(url, { cache: "force-cache" }, {
                timeoutMs,
                fetchFn: fetchImpl,
            });
            if (!res.ok) {
                lastErr = new Error(`HTTP ${res.status} (${url})`);
                continue;
            }
            return await res.json();
        } catch (err) {
            lastErr = err;
        }
    }
    throw lastErr instanceof Error ? lastErr : new Error("离线地图数据加载失败");
}
