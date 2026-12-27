import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "path";
import { defineConfig, type Plugin } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import zipPack from "vite-plugin-zip-pack";
import fg from "fast-glob";

import { useLiveReload } from "./scripts/siyuan_live_reload.js";

const env = process.env;
const isSrcmap = env.VITE_SOURCEMAP === "inline";
const isDev = env.NODE_ENV === "development";
const outputDir = isDev ? "dev" : "dist";
const chunkTarget = env.VITE_CHUNK === "relation-graph" || env.VITE_CHUNK === "offline-map" || env.VITE_CHUNK === "contacts-lowfreq" ? env.VITE_CHUNK : "";
// 内核只读 MCP（lv_contacts）：VITE_BUILD_TARGET=kernel 产出根目录 kernel.js；前端 app/chunks 构建路径不变。
const buildTarget = env.VITE_BUILD_TARGET === "kernel" ? "kernel" : "app";

const pluginManifest = JSON.parse(readFileSync(resolve(import.meta.dirname, "plugin.json"), "utf8"));
// 构建指纹：同版本热更后分片 URL 仍能失效旧缓存（显式 options.version 仍优先）
const buildId = `${pluginManifest.version}-${Date.now().toString(36)}`;
const packageImageTargets = [
    ["icon", "icon.png"],
    ["preview", "preview.png"],
].flatMap(([field, legacyName]) => {
    const fileName = pluginManifest[field] || (existsSync(legacyName) ? legacyName : "");
    return fileName ? [{ src: `./${fileName}`, dest: "./" }] : [];
});

console.log("isDev=>", isDev);
console.log("isSrcmap=>", isSrcmap);
console.log("outputDir=>", outputDir);
if (chunkTarget) console.log("chunkTarget=>", chunkTarget);

export default defineConfig(buildTarget === "kernel" ? {
    resolve: {
        alias: {
            "@": resolve(import.meta.dirname, "src"),
        },
    },
    publicDir: false,
    build: {
        outDir: outputDir,
        emptyOutDir: false,
        minify: true,
        target: "es2015",
        sourcemap: isSrcmap ? "inline" : false,
        lib: {
            entry: resolve(import.meta.dirname, "src/kernel.ts"),
            name: "LvContactsKernel",
            fileName: () => "kernel.js",
            formats: ["iife"],
        },
        rollupOptions: {
            plugins: isDev ? [
                watchExternalFiles([
                    "src/kernel.ts",
                    "src/libs/lv-kernel-mcp.ts",
                    "src/api/kernel-readonly.ts",
                ]),
            ] : [
                /* package.zip 由 kernel 构建在全部前端/分包产物写入 dist 后统一打包；
                   条目 mtime 保持真实构建时间（vite-plugin-zip-pack 直接采用落盘时间）。 */
                zipPack({
                    inDir: "./dist",
                    outDir: "./",
                    outFileName: "package.zip",
                }),
            ],
            external: [],
            output: {
                entryFileNames: "kernel.js",
            },
        },
    },
} : chunkTarget ? {
    resolve: {
        alias: {
            "@": resolve(import.meta.dirname, "src"),
        },
    },
    publicDir: false,
    plugins: [svelte()],
    define: {
        "process.env.DEV_MODE": JSON.stringify(isDev),
        "process.env.NODE_ENV": JSON.stringify(env.NODE_ENV),
        "__LV_VERSION__": JSON.stringify(pluginManifest.version),
        "__LV_BUILD_ID__": JSON.stringify(buildId),
    },
    build: {
        outDir: outputDir,
        emptyOutDir: false,
        minify: true,
        sourcemap: isSrcmap ? "inline" : false,
        lib: {
            entry: resolve(import.meta.dirname, `src/chunks/${chunkTarget}.ts`),
            name: chunkTarget === "offline-map" ? "lvChunk_offlineMap" : chunkTarget === "contacts-lowfreq" ? "lvChunk_contactsLowFreq" : "lvChunk_relationGraph",
            fileName: () => `chunks/${chunkTarget}.js`,
            formats: ["iife"],
            cssFileName: chunkTarget,
        },
        rollupOptions: {
            external: ["siyuan", "process"],
            output: {
                entryFileNames: `chunks/${chunkTarget}.js`,
                assetFileNames: (assetInfo) => assetInfo.name?.endsWith(".css") ? `chunks/${chunkTarget}[extname]` : (assetInfo.name ?? "asset"),
                globals: { siyuan: "__lvSiyuan", process: "process" },
            },
        },
    },
} : {
    resolve: {
        alias: {
            "@": resolve(import.meta.dirname, "src"),
        }
    },

    publicDir: "public",

    plugins: [
        svelte(),
        viteStaticCopy({
            targets: [
                ...packageImageTargets,
                { src: "./README*.md", dest: "./" },
                { src: "./plugin.json", dest: "./" },
            ],
        }),
        /* i18n 兼容别名：源只保留 zh-CN/en 一份权威，构建时生成思源下划线命名副本。
           writeBundle 阶段写入 dist，zipPack 在其后的 closeBundle 打包，能进 package.zip。 */
        i18nAliases([
            ["public/i18n/zh-CN.json", "zh_CN.json"],
            ["public/i18n/en.json", "en_US.json"],
        ]),
    ],

    define: {
        "process.env.DEV_MODE": JSON.stringify(isDev),
        "process.env.NODE_ENV": JSON.stringify(env.NODE_ENV),
        "__LV_VERSION__": JSON.stringify(pluginManifest.version),
        "__LV_BUILD_ID__": JSON.stringify(buildId),
    },

    build: {
        outDir: outputDir,
        emptyOutDir: false,
        minify: true,
        sourcemap: isSrcmap ? "inline" : false,

        lib: {
            entry: resolve(import.meta.dirname, "src/index.ts"),
            fileName: () => "index.js",
            cssFileName: "index",
            formats: ["cjs"],
        },
        rollupOptions: {
            plugins: isDev ? [
                useLiveReload({ outputDir }),
                watchExternalFiles([
                    "public/i18n/**",
                    "./README*.md",
                    "./plugin.json"
                ])
            ] : [],

            external: ["siyuan", "process"],

            output: {
                entryFileNames: "[name].js",
                /* 思源插件 loader 只加载入口 index.js；禁止 dynamic import 产生外置 chunk。
                   Vite 8/Rolldown 使用 codeSplitting=false（inlineDynamicImports 已弃用）。 */
                codeSplitting: false,
                assetFileNames: (assetInfo) => assetInfo.name ?? "asset",
            },
        },
    },
});

function watchExternalFiles(patterns: string[]): Plugin {
    return {
        name: "watch-external",
        async buildStart() {
            const files = await fg(patterns);
            for (const file of files) {
                this.addWatchFile(file);
            }
        }
    };
}

function i18nAliases(pairs: Array<[source: string, alias: string]>): Plugin {
    return {
        name: "lv-i18n-aliases",
        apply: "build",
        writeBundle(options) {
            const outDir = options.dir ?? resolve(import.meta.dirname, outputDir);
            const i18nDir = resolve(outDir, "i18n");
            mkdirSync(i18nDir, { recursive: true });
            for (const [source, alias] of pairs) {
                copyFileSync(resolve(import.meta.dirname, source), resolve(i18nDir, alias));
            }
        }
    };
}
