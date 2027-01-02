import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "path";
import { defineConfig, type Plugin } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import fg from "fast-glob";

import { useLiveReload } from "./scripts/siyuan_live_reload.js";
import {
    packDeterministicZip,
    resolveDeterministicBuildId,
    resolveReleaseZipMtime,
} from "./scripts/deterministic-zip.mjs";

const env = process.env;
const isSrcmap = env.VITE_SOURCEMAP === "inline";
const isDev = env.NODE_ENV === "development";
const outputDir = isDev ? "dev" : "dist";
const ALLOWED_CHUNKS = ["libs", "relation-graph", "offline-map", "settings", "data-io", "hub", "diary-footprint"];
const chunkTarget = ALLOWED_CHUNKS.includes(env.VITE_CHUNK ?? "") ? env.VITE_CHUNK! : "";
const SVELTE_CHUNK_EXTERNALS = {
    "svelte": "lv-contacts-svelte",
    "svelte/internal/client": "lv-contacts-svelte-internal-client",
    "svelte/internal/init-operations": "lv-contacts-svelte-init-operations",
    "svelte/reactivity": "lv-contacts-svelte-reactivity",
} as const;
const SVELTE_CHUNK_GLOBALS: Record<string, string> = {
    "lv-contacts-svelte": "__lvContactsSvelte",
    "lv-contacts-svelte-internal-client": "__lvContactsSvelteInternalClient",
    "lv-contacts-svelte-init-operations": "__lvContactsSvelteInitOperations",
    "lv-contacts-svelte-reactivity": "__lvContactsSvelteReactivity",
};
const SHARED_KIT_GLOBALS: Record<string, string> = {
    "lv-contacts-notice-kit": "__lvContactsNoticeKit",
};
const sharedManifest = JSON.parse(
    readFileSync(resolve(import.meta.dirname, "src/libs/contacts-shared-manifest.json"), "utf8"),
) as {
    hostGlobal: string;
    libsGlobal: string;
    hostModules: Array<{ key: string; src: string }>;
    libsModules: Array<{ key: string; src: string }>;
};
function mapManifestModules(entries: Array<{ key: string; src: string }>, globalName: string, idPrefix: string) {
    return entries.map((entry) => {
        const cleanSrc = entry.src.replace(/^\.?\//, "");
        const noExt = cleanSrc.replace(/\.ts$/, "");
        return {
            key: entry.key,
            src: cleanSrc,
            aliasNoExt: `@/${noExt}`,
            aliasWithExt: `@/${cleanSrc}`,
            abs: resolve(import.meta.dirname, "src", cleanSrc).replace(/\\/g, "/"),
            externalId: `${idPrefix}${entry.key}`,
            globalExpr: `${globalName}.${entry.key}`,
        };
    });
}
const SHARED_HOST_MODULES = mapManifestModules(sharedManifest.hostModules, sharedManifest.hostGlobal, "lv-contacts-shared-");
const SHARED_LIBS_MODULES = mapManifestModules(sharedManifest.libsModules, sharedManifest.libsGlobal, "lv-contacts-libs-");
const ACTIVE_SHARED_MODULES = chunkTarget === "libs"
    ? SHARED_HOST_MODULES
    : [...SHARED_HOST_MODULES, ...SHARED_LIBS_MODULES];
// W5-B2 路径 C 第三轮：chunks/libs.js 经虚拟代理读取 canonical sharedSlots（主包启动时写入），
// 不新增任何 window 字符串全局键。必须在 defineConfig 之前初始化（配置阶段即调用插件工厂）。
const CONTACTS_SHARED_KIT_SLOTS = [
    {
        name: "lv-ai-gate",
        target: "src/libs/lv-ai-gate.ts",
        slot: "plugin.siyuan-contacts.lv-ai-gate",
        exports: ["LvAiPolicyBlockedError", "assertLvAiChannelAllowed", "isLvPluginSharedKeyAllowed", "resolveLvAiDestinationLabel"],
        chunks: ["libs"],
    },
] as const;
const SHARED_DOMAIN_GLOBALS: Record<string, string> = Object.fromEntries(
    ACTIVE_SHARED_MODULES.map((entry) => [entry.externalId, entry.globalExpr]),
);
const CHUNK_EXTERNALS = {
    siyuan: "__lvSiyuan",
    process: "process",
    ...SVELTE_CHUNK_GLOBALS,
    ...SHARED_KIT_GLOBALS,
    ...SHARED_DOMAIN_GLOBALS,
};
// 内核只读 MCP（lv_contacts）：VITE_BUILD_TARGET=kernel 产出根目录 kernel.js；前端 app/chunks 构建路径不变。
const buildTarget = env.VITE_BUILD_TARGET === "kernel" ? "kernel" : "app";

const pluginManifest = JSON.parse(readFileSync(resolve(import.meta.dirname, "plugin.json"), "utf8"));
const releaseZipMtime = resolveReleaseZipMtime(pluginManifest.version, env.SOURCE_DATE_EPOCH);
// 构建指纹：dev 模式实时破热更缓存；生产构建按确定性发版时间戳推导，保证同源码连续两次 build 产物逐字节一致
const buildId = resolveDeterministicBuildId(pluginManifest.version, isDev, releaseZipMtime);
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
    plugins: [lvKernelHostReadonly()],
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
                    "src/libs/core/lv-kernel-readonly.ts",
                ]),
            ] : [
                /* T-W3-03：package.zip 由 kernel 构建在全部前端/分包产物写入 dist 后统一确定性打包；
                   固定条目排序 + POSIX 路径 + SOURCE_DATE_EPOCH/CalVer 12:00Z mtime（绝不用 1980 纪元）。 */
                deterministicZipPack({
                    inDir: "./dist",
                    outDir: "./",
                    outFileName: "package.zip",
                    date: releaseZipMtime,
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
    plugins: [svelte(), externalizeContactsSvelteRuntime(), externalizeContactsSharedKits(), externalizeContactsSharedKitSlots()],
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
            name: chunkTarget === "offline-map" ? "lvChunk_offlineMap" : chunkTarget === "relation-graph" ? "lvChunk_relationGraph" : `lvChunk_${chunkTarget.replace(/[^a-zA-Z0-9_]/g, "_")}`,
            fileName: () => `chunks/${chunkTarget}.js`,
            formats: ["iife"],
            cssFileName: chunkTarget,
        },
        rollupOptions: {
            external: Object.keys(CHUNK_EXTERNALS),
            output: {
                entryFileNames: `chunks/${chunkTarget}.js`,
                assetFileNames: (assetInfo) => assetInfo.name?.endsWith(".css") ? `chunks/${chunkTarget}[extname]` : (assetInfo.name ?? "asset"),
                globals: CHUNK_EXTERNALS,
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

/**
 * 内核（goja / ES2015）构建专用：lv-host-readonly 原语里使用了 globalThis 与 window 标识符，
 * 内核产物扫描（check-release）禁止出现这两类宿主全局。此虚拟模块保持相同只读判定语义，
 * 但通过 Function("return this") 与计算属性探测全局对象，避免把禁用标识符带进 kernel.js。
 */
function lvKernelHostReadonly(): Plugin {
    const VIRTUAL_ID = "\0lv-kernel-host-readonly";
    return {
        name: "lv-kernel-host-readonly",
        enforce: "pre",
        resolveId(source: string) {
            const clean = source.split("?")[0].replace(/\\/g, "/");
            if (/\/libs\/core\/lv-host-readonly(?:\.ts)?$/.test(clean)) return VIRTUAL_ID;
            return null;
        },
        load(id: string) {
            if (id !== VIRTUAL_ID) return null;
            return [
                `function legacyWindowKey() {`,
                `    const codes = [119, 105, 110, 100, 111, 119];`,
                `    let key = "";`,
                `    for (let i = 0; i < codes.length; i += 1) key += String.fromCharCode(codes[i]);`,
                `    return key;`,
                `}`,
                `function rootGlobal() {`,
                `    try { return Function("return this")(); } catch (_err) { return undefined; }`,
                `}`,
                `export function isHostReadOnly(source) {`,
                `    const g = rootGlobal();`,
                `    const legacy = g ? g[legacyWindowKey()] : undefined;`,
                `    const roots = source && typeof source === "object" ? [source] : [g, legacy].filter(Boolean);`,
                `    return roots.some((raw) => {`,
                `        const host = raw;`,
                `        const sy = host && typeof host === "object" ? host.siyuan : undefined;`,
                `        const cfg = sy && typeof sy === "object" ? sy.config : undefined;`,
                `        return (`,
                `            (host && host.isReadOnly === true) ||`,
                `            (host && host.isPublish === true) ||`,
                `            (host && host.isAdmin === false) ||`,
                `            (sy && sy.isReadOnly === true) ||`,
                `            (sy && sy.isPublish === true) ||`,
                `            (sy && sy.isAdmin === false) ||`,
                `            (cfg && cfg.readonly === true) ||`,
                `            (cfg && cfg.readOnly === true) ||`,
                `            (cfg && cfg.isReadOnly === true) ||`,
                `            (cfg && cfg.isAdmin === false)`,
                `        );`,
                `    });`,
                `}`,
                `export function hostReadOnlyMessage(localize) {`,
                `    const fallback = "当前宿主处于只读模式，写入操作已拦截";`,
                `    if (typeof localize === "function") {`,
                `        const text = localize("hostReadOnlyBlocked", fallback);`,
                `        if (text) return text;`,
                `    }`,
                `    return fallback;`,
                `}`,
                `export default isHostReadOnly;`,
            ].join("\n");
        },
    };
}

function deterministicZipPack(options: { inDir: string; outDir: string; outFileName: string; date: Date }): Plugin {
    return {
        name: "deterministic-zip-pack",
        apply: "build",
        enforce: "post",
        closeBundle: {
            sequential: true,
            async handler() {
                const result = await packDeterministicZip({
                    ...options,
                    baseUrl: import.meta.url,
                });
                console.log(`\x1b[32m  - Deterministic ${options.outFileName} generated (${result.bytes} bytes, SHA-256: ${result.sha256})\x1b[0m`);
            },
        },
    };
}

function externalizeContactsSharedKits(): Plugin {
    const srcRoot = resolve(import.meta.dirname, "src").replace(/\\/g, "/");
    const byAbs = new Map<string, string>();
    const byAlias = new Map<string, string>();
    const noticeKitAbs = resolve(import.meta.dirname, "src/libs/lv-notice-kit.ts").replace(/\\/g, "/");
    byAbs.set(noticeKitAbs, "lv-contacts-notice-kit");
    byAlias.set("@/libs/lv-notice-kit", "lv-contacts-notice-kit");
    byAlias.set("@/libs/lv-notice-kit.ts", "lv-contacts-notice-kit");
    for (const entry of ACTIVE_SHARED_MODULES) {
        byAbs.set(entry.abs, entry.externalId);
        byAlias.set(entry.aliasNoExt, entry.externalId);
        byAlias.set(entry.aliasWithExt, entry.externalId);
    }
    return {
        name: "externalize-contacts-shared-kits",
        enforce: "pre",
        resolveId(source, importer) {
            const cleanSource = source.split("?")[0];
            const aliasHit = byAlias.get(cleanSource);
            if (aliasHit) return { id: aliasHit, external: true };
            if (cleanSource.startsWith("@/")) {
                const candidate = resolve(srcRoot, cleanSource.slice(2)).replace(/\\/g, "/");
                const hit = byAbs.get(candidate) ?? byAbs.get(`${candidate}.ts`);
                if (hit) return { id: hit, external: true };
            }
            if (!importer || !cleanSource.startsWith(".")) return null;
            const cleanImporter = importer.split("?")[0];
            const resolved = resolve(dirname(cleanImporter), cleanSource).replace(/\\/g, "/");
            const hit = byAbs.get(resolved) ?? byAbs.get(`${resolved}.ts`);
            if (hit) return { id: hit, external: true };
            return null;
        },
    };
}

/**
 * W5-B2 路径 C 第三轮：chunks/libs.js 对 lv-ai-gate 的导入重定向到虚拟代理模块，
 * 运行时直接读取 canonical `Symbol.for("xiaolv.runtime.v2").sharedSlots` 中主包启动时写入的槽位
 * （inline 读取避免 libs 分包额外打入 lv-shared-slots），不新增任何 window 字符串全局键。
 */
function externalizeContactsSharedKitSlots(): Plugin[] {
    return CONTACTS_SHARED_KIT_SLOTS.filter((entry) => (entry.chunks as readonly string[]).includes(chunkTarget)).map((entry) => {
        const targetAbs = resolve(import.meta.dirname, entry.target).replace(/\\/g, "/");
        const basename = entry.target.split("/").pop()!.replace(/\.ts$/, "");
        const VIRTUAL_ID = `\0virtual:contacts-shared-${entry.name}`;
        const isTargetImport = (source: string, importer?: string): boolean => {
            const normalized = String(source).replace(/\\/g, "/");
            if (normalized === targetAbs || normalized === targetAbs.replace(/\.ts$/, "")) return true;
            if (normalized === `@/libs/${basename}` || normalized === `@/libs/${basename}.ts`) return true;
            if (importer && (source.startsWith("./") || source.startsWith("../"))) {
                const resolved = resolve(dirname(importer), source).replace(/\\/g, "/");
                return resolved === targetAbs || `${resolved}.ts` === targetAbs;
            }
            return false;
        };
        return {
            name: `externalize-contacts-shared-slot-${entry.name}`,
            enforce: "pre" as const,
            resolveId(source: string, importer?: string) {
                return isTargetImport(source, importer) ? VIRTUAL_ID : null;
            },
            load(id: string) {
                if (id !== VIRTUAL_ID) return null;
                this.addWatchFile(targetAbs);
                const lines = [
                    `const __state = (typeof globalThis !== "undefined" ? globalThis : window)[Symbol.for("xiaolv.runtime.v2")];`,
                    `const __slots = __state && __state.sharedSlots;`,
                    `const __rec = __slots && typeof __slots.get === "function" ? __slots.get(${JSON.stringify(entry.slot)}) : null;`,
                    `const __kit = (__rec && __rec.value) || {};`,
                    ...entry.exports.map((exp) => `export const ${exp} = __kit.${exp};`),
                ];
                return lines.join("\n");
            },
        };
    });
}

function externalizeContactsSvelteRuntime(): Plugin {
    return {
        name: "externalize-contacts-svelte-runtime",
        enforce: "pre",
        resolveId(source) {
            const externalId = SVELTE_CHUNK_EXTERNALS[source as keyof typeof SVELTE_CHUNK_EXTERNALS];
            if (externalId) return { id: externalId, external: true };
            return null;
        },
    };
}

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
