/**
 * 本地离线地图静态资源读取（严格置于 api/ 层遵守架构边界约束）。
 */
export async function fetchLocalMapAssetJson(candidateUrls: readonly string[]): Promise<unknown> {
    let lastErr: unknown;
    for (const url of candidateUrls) {
        try {
            const res = await fetch(url, { cache: "force-cache" });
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
