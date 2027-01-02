/* 发布门禁：版本一致性 + dist 产物完整性 + package.zip 存在。任何一项不过即退出码 1。 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const failures = [];
const check = (name, ok, detail = "") => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
    if (!ok) failures.push(name);
};

const plugin = JSON.parse(fs.readFileSync(path.join(root, "plugin.json"), "utf8"));
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const modelTs = fs.readFileSync(path.join(root, "src/domain/model.ts"), "utf8");
const readmeMd = fs.readFileSync(path.join(root, "README.md"), "utf8");
const modelVersionMatch = modelTs.match(/export\s+const\s+PLUGIN_VERSION\s*=\s*"([^"]+)"/);
const modelVersion = modelVersionMatch ? modelVersionMatch[1] : "";
const readmeHasVersion = readmeMd.includes(`v${pkg.version}`);

check("版本一致（plugin.json = package.json）", plugin.version === pkg.version, `${plugin.version} / ${pkg.version}`);
check("版本一致（代码常量 PLUGIN_VERSION = package.json）", modelVersion === pkg.version, `${modelVersion} / ${pkg.version}`);
check("版本一致（README.md 最新版本 = package.json）", readmeHasVersion, `v${pkg.version}`);
check("插件名 = 仓库名约定", plugin.name === pkg.name, plugin.name);

const dist = path.join(root, "dist");
for (const file of [
    "index.js",
    "kernel.js",
    "index.css",
    "plugin.json",
    "icon.png",
    "preview.png",
    "README.md",
    "README.en-US.md",
    "i18n/zh-CN.json",
    "i18n/en.json",
    "chunks/libs.js",
    "chunks/libs.css",
    "chunks/relation-graph.js",
    "chunks/relation-graph.css",
    "chunks/offline-map.js",
    "chunks/settings.js",
    "chunks/settings.css",
    "chunks/data-io.js",
    "chunks/data-io.css",
    "chunks/hub.js",
    "chunks/hub.css",
    "chunks/diary-footprint.js",
    "lvct-china-regions.json",
    "lvct-china-map-data.json",
    "lvct-occupations.json",
]) {
    const p = path.join(dist, file);
    check(`dist/${file}`, fs.existsSync(p) && fs.statSync(p).size > 0);
}

const publishResources = Array.isArray(plugin.publish?.resources) ? plugin.publish.resources : [];
for (const requiredResource of [
    "chunks/libs.js",
    "chunks/libs.css",
    "chunks/relation-graph.js",
    "chunks/relation-graph.css",
    "chunks/offline-map.js",
    "chunks/settings.js",
    "chunks/settings.css",
    "chunks/data-io.js",
    "chunks/data-io.css",
    "chunks/hub.js",
    "chunks/hub.css",
    "chunks/diary-footprint.js",
    "lvct-china-regions.json",
    "lvct-china-map-data.json",
    "lvct-occupations.json",
    "lv-kit-ai-hub.js",
    "lv-kit-ba-store.js",
    "lv-kit-compass.js",
    "lv-kit-compass-daily.js",
    "lv-kit-compass-dock.js",
    "lv-kit-compass-settings.js",
    "lv-kit-reconcile.js",
    "lv-kit-runtime.js",
    "lv-kit-capture.js",
    "lv-kit-vault.js",
]) {
    check(`plugin.json publish.resources 包含 ${requiredResource}`, publishResources.includes(requiredResource));
}

const distManifest = JSON.parse(fs.readFileSync(path.join(dist, "plugin.json"), "utf8"));
check("dist/plugin.json 与源一致", JSON.stringify(distManifest) === JSON.stringify(plugin));
const declaredKernels = Array.isArray(plugin.kernels) ? plugin.kernels : [];
check("plugin.json kernels 包含 windows/linux/darwin", ["windows", "linux", "darwin"].every((item) => declaredKernels.includes(item)), declaredKernels.join(",") || "缺失");
check("plugin.json publish.resources 不包含 kernel.js", !publishResources.includes("kernel.js"));
check("plugin.json publish.resources 不包含 plugin.json", !publishResources.includes("plugin.json"));

const zip = path.join(root, "package.zip");
check("package.zip 存在且非空", fs.existsSync(zip) && fs.statSync(zip).size > 1024, fs.existsSync(zip) ? `${fs.statSync(zip).size}B` : "缺失");
const checksumPath = path.join(root, "package.zip.sha256");
if (fs.existsSync(zip) && fs.statSync(zip).size > 0 && fs.existsSync(checksumPath)) {
    const expected = fs.readFileSync(checksumPath, "utf8").trim().split(/\s+/)[0].toLowerCase();
    const actual = createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
    check("package.zip SHA-256 校验和", /^[0-9a-f]{64}$/.test(expected) && expected === actual, `${expected || "缺失"} / ${actual}`);
} else {
    check("package.zip SHA-256 校验和", false, "package.zip 或 package.zip.sha256 缺失");
}
check("icon.png ≤ 64KiB（集市限制）", fs.statSync(path.join(root, "icon.png")).size <= 64 * 1024, `${fs.statSync(path.join(root, "icon.png")).size}B`);
check("preview.png ≤ 512KiB（集市限制）", fs.statSync(path.join(root, "preview.png")).size <= 512 * 1024, `${fs.statSync(path.join(root, "preview.png")).size}B`);

/* v0.4.0 事故防线：源码动态 import 会让 Rollup 拆出独立 chunk，index.js 顶层出现
   require("./xxx.cjs")——宿主插件 loader 的 require 只认 "siyuan"，加载即抛错
   （表现为顶栏无入口按钮，v0.4.0 实证）。此处强制：dist 只允许单入口 index.js +
   确定性 IIFE 懒加载分包（lv-kit-*.js 与 chunks/relation-graph.js），且 index.js 的
   require 仅限 "siyuan"，IIFE chunk 0 require。 */
const distFiles = fs.readdirSync(dist, { recursive: false });
const ALLOWED_LV_KIT_CHUNKS = /^lv-kit-(?:compass|compass-daily|compass-dock|compass-settings|ba-store|ai-hub|vault|capture|reconcile|runtime)\.js$/;
const ALLOWED_ROOT_JS = new Set(["index.js", "kernel.js"]);
const extraJs = distFiles.filter((name) => /\.cjs$|\.mjs$/.test(name) || (/\.js$/.test(name) && !ALLOWED_ROOT_JS.has(name) && !ALLOWED_LV_KIT_CHUNKS.test(name)));
check("dist 无非白名单 js chunk（宿主 require shim 不解析相对路径）", extraJs.length === 0, extraJs.join(",") || "仅 index.js + kernel.js + lv-kit 确定性分包");

const kernelJsPath = path.join(dist, "kernel.js");
if (fs.existsSync(kernelJsPath)) {
    const kernelJs = fs.readFileSync(kernelJsPath, "utf8");
    const kernelRequires = [...kernelJs.matchAll(/\brequire\(\s*(["'])([^"']+)\1\s*\)/g)].map((match) => match[2]);
    check("kernel.js 为纯 IIFE（0 require）", kernelRequires.length === 0, kernelRequires.join(",") || "0 require");
    const classField = findClassFieldSample(kernelJs);
    const forbidden = [
        [/\\p\{/, "\\p{"],
        [/\?\./, "?."],
        [/\?\?/, "??"],
        [/\bcatch\s*\{/, "catch{}"],
        [/(?:^|[^.\w$])fetch\s*\(/, "bare fetch("],
        [/\bTextEncoder\b/, "TextEncoder"],
        [/\bnew\s+URL\s*\(/, "new URL"],
        [/\bIntl\./, "Intl."],
        [/\bwindow\b/, "window"],
        [/\bdocument\b/, "document"],
        [/\brequire\s*\(/, "require("],
        [/\bprocess\s*\./, "process."],
        [/\blocalStorage\b/, "localStorage"],
        [/\bmodule\.exports\b/, "module.exports"],
        [/\bglobalThis\b/, "globalThis"],
        [/\bBuffer\b/, "Buffer"],
        [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
        [/\bcrypto\b/, "crypto"],
        [/\bsetTimeout\b/, "setTimeout"],
        [/\bnode:/, "node:"],
    ].filter(([re]) => re.test(kernelJs)).map(([, label]) => label);
    if (classField) forbidden.push(`ES2022 class field (${classField})`);
    check("kernel.js goja/ES2015 安全（无 \\p{ / ES2019+ 语法 / 裸 fetch/TextEncoder/new URL/Intl. / DOM / Node 全局）", forbidden.length === 0, forbidden.join(",") || "clean");
} else {
    check("dist/kernel.js 存在", false, "缺失");
}

/* ES2022 类字段（如压缩产物里的 `class X{code;constructor(){}}`）静态检测：
   按 class 体顶层成员扫描，跳过方法参数与嵌套块，避免误伤普通方法。 */
function findClassFieldSample(src) {
    const classRe = /\bclass\b/g;
    let match;
    while ((match = classRe.exec(src))) {
        let open = classRe.lastIndex;
        while (open < src.length && src[open] !== "{") open += 1;
        if (src[open] !== "{") continue;
        let depth = 0;
        let chunk = "";
        let close = open;
        for (let i = open; i < src.length; i += 1) {
            const ch = src[i];
            if (ch === "{") {
                depth += 1;
                continue;
            }
            if (ch === "}") {
                depth -= 1;
                if (depth === 0) {
                    close = i;
                    break;
                }
                continue;
            }
            if (depth === 1) chunk += ch;
        }
        classRe.lastIndex = Math.max(classRe.lastIndex, close);
        let paren = 0;
        let bracket = 0;
        for (let i = 0; i < chunk.length; i += 1) {
            const ch = chunk[i];
            if (ch === "(") paren += 1;
            else if (ch === ")") paren -= 1;
            else if (ch === "[") bracket += 1;
            else if (ch === "]") bracket -= 1;
            if (paren !== 0 || bracket !== 0) continue;
            const field = chunk.slice(i).match(/^(?:static\s+)?([A-Za-z_$][\w$]*)\s*(?=[;=])/);
            if (field && field[1] !== "constructor") return field[0].trim();
        }
    }
    return "";
}
const chunksDir = path.join(dist, "chunks");
const chunkFiles = fs.existsSync(chunksDir) ? fs.readdirSync(chunksDir) : [];
/* chunks/offline-map.css 是 VITE_CHUNK=offline-map 构建的 CSS 副产物（AmapAssist 组件样式；
   同款规则已在 dist/index.css 中，chunk-loader 的 CHUNKS_WITH_CSS 不含 offline-map，运行期不注入）。
   若将来把 offline-map 加进 CHUNKS_WITH_CSS，必须同时把 chunks/offline-map.css 写进
   plugin.json publish.resources，否则集市安装副本缺该文件会 404。 */
const ALLOWED_CHUNK_FILES = new Set(["libs.js", "libs.css", "relation-graph.js", "relation-graph.css", "offline-map.js", "offline-map.css", "settings.js", "settings.css", "data-io.js", "data-io.css", "hub.js", "hub.css", "diary-footprint.js"]);
const unexpectedChunkFiles = chunkFiles.filter((name) => !ALLOWED_CHUNK_FILES.has(name));
check("dist/chunks 仅含白名单 IIFE 分包", unexpectedChunkFiles.length === 0, unexpectedChunkFiles.join(",") || chunkFiles.join(","));
const indexJs = fs.readFileSync(path.join(dist, "index.js"), "utf8");
const requiredIds = [...indexJs.matchAll(/\brequire\(\s*(["'])([^"']+)\1\s*\)/g)].map((match) => match[2]);
const foreignRequires = [...new Set(requiredIds.filter((id) => id !== "siyuan"))];
check("index.js require 仅限 siyuan", foreignRequires.length === 0, foreignRequires.join(",") || `共 ${requiredIds.length} 处均为 siyuan`);
for (const chunkJsName of ["libs.js", "relation-graph.js", "offline-map.js", "settings.js", "data-io.js", "hub.js", "diary-footprint.js"]) {
    const chunkJsPath = path.join(chunksDir, chunkJsName);
    if (fs.existsSync(chunkJsPath)) {
        const chunkJs = fs.readFileSync(chunkJsPath, "utf8");
        const chunkRequires = [...chunkJs.matchAll(/\brequire\(\s*(["'])([^"']+)\1\s*\)/g)].map((match) => match[2]);
        check(`chunks/${chunkJsName} 为纯 IIFE（0 require）`, chunkRequires.length === 0, chunkRequires.join(",") || "0 require");
    }
}
const libsChunkCssPath = path.join(chunksDir, "libs.css");
if (fs.existsSync(libsChunkCssPath)) {
    const libsChunkCss = fs.readFileSync(libsChunkCssPath, "utf8");
    check("chunks/libs.css 包含 0 条 :has(", (libsChunkCss.match(/:has\(/g) ?? []).length === 0);
}
const graphChunkCssPath = path.join(chunksDir, "relation-graph.css");
if (fs.existsSync(graphChunkCssPath)) {
    const graphChunkCss = fs.readFileSync(graphChunkCssPath, "utf8");
    check("chunks/relation-graph.css 包含 0 条 :has(", (graphChunkCss.match(/:has\(/g) ?? []).length === 0);
}

if (failures.length > 0) {
    console.error(`\n发布门禁未通过：${failures.length} 项`);
    process.exit(1);
}
console.log("\n发布门禁全部通过 ✔");
