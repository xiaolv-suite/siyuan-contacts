/**
 * 测试辅助：合并读取主样式与分包专属 SCSS 源（原样迁出后仍按同一源码口径断言），
 * 以及按同样顺序编译后的 CSS（主包在前、分包在后，与运行期注入顺序一致）。
 */
import fs from "node:fs";
import path from "node:path";
import * as sass from "sass";

const STYLE_SOURCE_FILES = [
    "src/index.scss",
    "src/chunks/contacts-lowfreq.scss",
    "src/chunks/offline-map.scss",
] as const;

function resolveRoot(rootOrSrc = process.cwd()): string {
    if (fs.existsSync(path.join(rootOrSrc, "src", "index.scss"))) return rootOrSrc;
    if (fs.existsSync(path.join(rootOrSrc, "index.scss"))) return path.dirname(rootOrSrc);
    return rootOrSrc;
}

export function readStyleFile(rel: string, rootOrSrc = process.cwd()): string {
    const file = path.join(resolveRoot(rootOrSrc), rel);
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

export function readStyleSources(rootOrSrc = process.cwd()): string {
    const root = resolveRoot(rootOrSrc);
    return STYLE_SOURCE_FILES
        .map((rel) => {
            const file = path.join(root, rel);
            return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
        })
        .join("\n");
}

export function compileStyleSources(rootOrSrc = process.cwd()): string {
    const root = resolveRoot(rootOrSrc);
    return STYLE_SOURCE_FILES
        .map((rel) => {
            const file = path.join(root, rel);
            return fs.existsSync(file) ? sass.compile(file, { style: "compressed" }).css : "";
        })
        .join("\n");
}
