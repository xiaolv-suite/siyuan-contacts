import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const FALLBACK_RELEASE_DATE = new Date("2026-01-01T12:00:00.000Z");

/**
 * 解析确定性发版 zip 条目时间（T-W3-03）：
 * 1. 优先 `SOURCE_DATE_EPOCH`（正整数秒）；
 * 2. 否则按三段 CalVer `YYYY.M.N` 推导当月发版日 12:00:00Z（绝不用 1980 纪元，防止 WebDAV 误判回滚）；
 *    若第三段序号超过当月天数（如 2026.12.60），锚定当月最后一日 12:00Z 并按 DOS 2 秒精度单调递增，
 *    既留在发版当月又不跨月溢出；
 * 3. 非 CalVer 兜底 2026-01-01T12:00:00Z。
 *
 * @param {string} version
 * @param {string | undefined} [sourceDateEpoch]
 * @returns {Date}
 */
export function resolveReleaseZipMtime(version, sourceDateEpoch) {
    const envEpoch = Number.parseInt(String(sourceDateEpoch ?? "").trim(), 10);
    if (Number.isFinite(envEpoch) && envEpoch > 0) {
        return new Date(envEpoch * 1000);
    }
    const calver = /^(\d{4})\.(\d{1,2})\.(\d{1,3})(?:$|[.-])/.exec(String(version || "").trim());
    if (calver) {
        const year = Number(calver[1]);
        const month = Number(calver[2]);
        const patch = Number(calver[3]);
        if (year >= 2000 && month >= 1 && month <= 12 && patch >= 0) {
            const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
            if (patch <= lastDay) {
                return new Date(Date.UTC(year, month - 1, Math.max(1, patch), 12, 0, 0));
            }
            const extraSeconds = (patch - lastDay) * 2;
            return new Date(Date.UTC(year, month - 1, lastDay, 12, 0, 0) + extraSeconds * 1000);
        }
    }
    return new Date(FALLBACK_RELEASE_DATE.getTime());
}

/**
 * 构造确定性构建指纹（dev 模式保留实时时间戳以破热更缓存；生产构建与发版时间绑定确保同源码双次构建逐字节一致）。
 *
 * @param {string} version
 * @param {boolean} isDev
 * @param {Date} releaseMtime
 * @returns {string}
 */
export function resolveDeterministicBuildId(version, isDev, releaseMtime) {
    const suffix = isDev
        ? Date.now().toString(36)
        : Math.floor(releaseMtime.getTime() / 1000).toString(36);
    return `${version}-${suffix}`;
}

/**
 * 确定性打包 dist 目录为标准 zip（固定条目排序、POSIX `/` 路径、固定 mtime 与权限、level 9 deflate）。
 *
 * @param {{ inDir: string; outDir: string; outFileName: string; date: Date; baseUrl?: string }} options
 * @returns {Promise<{ bytes: number; sha256: string; path: string }>}
 */
export async function packDeterministicZip(options) {
    const req = createRequire(options.baseUrl || import.meta.url);
    const jszipPath = req.resolve("jszip", {
        paths: [req.resolve("vite-plugin-zip-pack")],
    });
    const JSZip = req(jszipPath);
    const zip = new JSZip();
    const fixedDate = options.date instanceof Date && Number.isFinite(options.date.getTime())
        ? options.date
        : new Date(FALLBACK_RELEASE_DATE.getTime());

    /**
     * @param {string} dir
     * @param {any} zipFolder
     */
    function addDir(dir, zipFolder) {
        const entries = readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        for (const entry of entries) {
            const fullPath = resolve(dir, entry);
            const stat = statSync(fullPath);
            if (stat.isDirectory()) {
                zipFolder.file(entry, null, {
                    dir: true,
                    date: fixedDate,
                    unixPermissions: 0o755,
                });
                const nextFolder = zipFolder.folder(entry);
                addDir(fullPath, nextFolder);
            } else {
                const data = readFileSync(fullPath);
                zipFolder.file(entry, data, {
                    date: fixedDate,
                    unixPermissions: 0o644,
                });
            }
        }
    }

    addDir(resolve(options.inDir), zip);
    const buffer = await zip.generateAsync({
        type: "nodebuffer",
        platform: "UNIX",
        compression: "DEFLATE",
        compressionOptions: { level: 9 },
    });

    const targetZip = resolve(options.outDir, options.outFileName);
    writeFileSync(targetZip, buffer);
    const sha256 = createHash("sha256").update(buffer).digest("hex");
    return { bytes: buffer.length, sha256, path: targetZip };
}
