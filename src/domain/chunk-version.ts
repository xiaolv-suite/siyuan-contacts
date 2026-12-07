/**
 * 懒分包缓存版本解析（纯函数）：显式传入 > 构建指纹 > package 版本 > 0.0.0。
 * 构建指纹由 vite define 注入，避免同版本热更后浏览器仍用旧 chunk 缓存。
 */
export function resolveContactsChunkVersion(
    explicit: string | undefined,
    buildId: string | undefined,
    packageVersion: string | undefined,
): string {
    const candidates = [explicit, buildId, packageVersion];
    for (const value of candidates) {
        if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "0.0.0";
}
