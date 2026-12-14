/**
 * RM6 媒体资源化对照基准（可复跑）：
 *   node --expose-gc scripts/rm6-media-bench.mjs [--json <path>]
 *
 * 对照「内嵌 Base64」与「资源路径」两种存量在同样大库下的：
 * - 记录体积：600 条人物 IAL + 12 个组织 Logo 的 organization-profiles.json；
 * - 首屏：名册第一页 200 条 IAL 的解析与头像装配耗时（中位数）；
 * - 内存：持有第一页头像映射的堆增量（GC 后，中位数）。
 *
 * 说明：这是数据层基准（与 ui-smoke 的真实浏览器首屏不同），用于衡量记录与解析成本。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const { organizationIalAttributes } = await import(pathToFileURL(resolve(root, "src/domain/organization-operations.ts")).href);

const PEOPLE = 600;
const FIRST_PAGE = 200;
const PEOPLE_WITH_CARD = 120;
const ORGS = 12;

function pseudoRandomBytes(size, seed) {
    const buffer = Buffer.alloc(size);
    let value = seed;
    for (let index = 0; index < size; index += 1) {
        value = (value * 1103515245 + 12345) & 0x7fffffff;
        buffer[index] = value & 0xff;
    }
    return buffer;
}

const AVATAR_BYTES = pseudoRandomBytes(6 * 1024, 11);          // 160×160 WebP 量级
const CARD_BYTES = pseudoRandomBytes(120 * 1024, 23);          // 1200px 名片 WebP 量级
const LOGO_BYTES = pseudoRandomBytes(512 * 1024, 37);          // 组织 Logo 量级
const AVATAR_BASE64 = AVATAR_BYTES.toString("base64");
const CARD_BASE64 = CARD_BYTES.toString("base64");
const LOGO_BASE64 = LOGO_BYTES.toString("base64");

function personDocId(index) {
    return `20261214000000-p${String(index).padStart(5, "0")}`;
}

function assetPath(kind, index, ext) {
    return `assets/lvct-${kind}-${String(index).padStart(6, "0")}-x9k2m4.${ext}`;
}

function ialFor(index, mode) {
    const avatar = mode === "embedded" ? `data:image/webp;base64,${AVATAR_BASE64}` : assetPath("avatar", index, "webp");
    const card = index < PEOPLE_WITH_CARD
        ? (mode === "embedded" ? `data:image/webp;base64,${CARD_BASE64}` : assetPath("business-card", index, "webp"))
        : "";
    const attrs = [`id="${personDocId(index)}"`, `custom-lvct-avatar="${avatar}"`, `icon="${avatar}"`];
    if (card) attrs.push(`custom-lvct-business-card="${card}"`);
    return `{: ${attrs.join(" ")} }`;
}

function buildRoster(mode) {
    const rows = [];
    for (let index = 0; index < PEOPLE; index += 1) rows.push(ialFor(index, mode));
    return rows;
}

function buildProfiles(mode) {
    const logo = mode === "embedded" ? `data:image/png;base64,${LOGO_BASE64}` : assetPath("org-logo", 1, "png");
    const profiles = {};
    for (let index = 0; index < ORGS; index += 1) {
        profiles[`20261214000000-o${String(index).padStart(5, "0")}`] = {
            name: `组织 ${index}`,
            shortName: "",
            qccUrl: "",
            logoUrl: "",
            logoDataUrl: logo,
            description: "用于体积对照的占位组织资料",
            departments: [],
            customFields: [],
        };
    }
    return JSON.stringify({ schemaVersion: 1, profiles });
}

function median(values) {
    const sorted = [...values].sort((left, right) => left - right);
    return sorted[Math.floor(sorted.length / 2)];
}

function gcNow() {
    if (typeof globalThis.gc === "function") {
        globalThis.gc();
        globalThis.gc();
    }
}

function measureRosterPage(rows) {
    let avatars = 0;
    for (let index = 0; index < FIRST_PAGE; index += 1) {
        const attrs = organizationIalAttributes(rows[index]);
        if (attrs["custom-lvct-avatar"] || attrs["icon"]) avatars += 1;
    }
    return { avatars };
}

function runMode(mode) {
    const rows = buildRoster(mode);
    const profilesJson = buildProfiles(mode);
    // 预热，避免 V8 首次编译混进首屏耗时。
    for (let index = 0; index < 3; index += 1) measureRosterPage(rows);

    const parseTimes = [];
    const avatarCounts = [];
    for (let index = 0; index < 9; index += 1) {
        gcNow();
        const start = process.hrtime.bigint();
        const result = measureRosterPage(rows);
        parseTimes.push(Number(process.hrtime.bigint() - start) / 1e6);
        avatarCounts.push(result.avatars);
    }
    if (avatarCounts.some((count) => count !== FIRST_PAGE)) throw new Error("首屏头像装配数量不符");

    const rowBytes = rows.reduce((sum, row) => sum + Buffer.byteLength(row), 0);
    const firstPageBytes = rows.slice(0, FIRST_PAGE).reduce((sum, row) => sum + Buffer.byteLength(row), 0);
    return {
        mode,
        rosterRecords: PEOPLE,
        rosterBytes: rowBytes,
        firstPageBytes,
        profilesJsonBytes: Buffer.byteLength(profilesJson),
        firstPageParseMedianMs: Number(median(parseTimes).toFixed(2)),
        heapUsedBytes: workingSetHeap(rows, profilesJson),
    };
}

/** 在持有大库名册、组织资料与首屏头像缓存时，GC 后的进程堆占用（同一进程内绝对值需单模式运行）。 */
function workingSetHeap(rows, profilesJson) {
    const map = new Map();
    for (let index = 0; index < FIRST_PAGE; index += 1) {
        const attrs = organizationIalAttributes(rows[index]);
        map.set(personDocId(index), attrs["custom-lvct-avatar"] || attrs["icon"] || "");
    }
    if (map.size !== FIRST_PAGE) throw new Error("名册缓存装配数量不符");
    if (!profilesJson) throw new Error("组织资料快照缺失");
    gcNow();
    return process.memoryUsage().heapUsed;
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`;
const percent = (before, after) => `${(((after - before) / before) * 100).toFixed(1)}%`;

const modeIndex = process.argv.indexOf("--mode");
const singleMode = modeIndex >= 0 ? process.argv[modeIndex + 1] : "";
if (singleMode && singleMode !== "embedded" && singleMode !== "assets") {
    throw new Error("--mode 只接受 embedded 或 assets");
}

let report;
if (singleMode) {
    const result = runMode(singleMode);
    report = [
        `== RM6 单模式堆占用（${singleMode}）==`,
        `人物 IAL 记录总字节: ${result.rosterBytes} B`,
        `organization-profiles.json: ${result.profilesJsonBytes} B`,
        `持有 600 条名册 + ${ORGS} 个组织资料 + 首屏 ${FIRST_PAGE} 条头像缓存，GC 后堆占用: ${result.heapUsedBytes} B (${mb(result.heapUsedBytes)})`,
    ].join("\n");
} else {
    const embedded = runMode("embedded");
    const assets = runMode("assets");
    report = [
        "== RM6 媒体资源化对照（数据层大库基准）==",
        `人物记录 ${PEOPLE} 条（其中 ${PEOPLE_WITH_CARD} 条含名片）、组织 ${ORGS} 个；首屏按名册第一页 ${FIRST_PAGE} 条计。`,
        "",
        "指标                          内嵌 Base64        资源路径            变化",
        `人物 IAL 记录总字节           ${String(embedded.rosterBytes).padStart(12)} B  ${String(assets.rosterBytes).padStart(12)} B  ${percent(embedded.rosterBytes, assets.rosterBytes)}`,
        `  其中首屏 200 条             ${String(embedded.firstPageBytes).padStart(12)} B  ${String(assets.firstPageBytes).padStart(12)} B  ${percent(embedded.firstPageBytes, assets.firstPageBytes)}`,
        `organization-profiles.json    ${String(embedded.profilesJsonBytes).padStart(12)} B  ${String(assets.profilesJsonBytes).padStart(12)} B  ${percent(embedded.profilesJsonBytes, assets.profilesJsonBytes)}`,
        `首屏解析中位数                ${String(embedded.firstPageParseMedianMs).padStart(12)} ms ${String(assets.firstPageParseMedianMs).padStart(12)} ms ${percent(embedded.firstPageParseMedianMs, assets.firstPageParseMedianMs)}`,
        "",
        `记录总体积：${mb(embedded.rosterBytes + embedded.profilesJsonBytes)} → ${mb(assets.rosterBytes + assets.profilesJsonBytes)}（${percent(embedded.rosterBytes + embedded.profilesJsonBytes, assets.rosterBytes + assets.profilesJsonBytes)}）`,
        `首屏记录：${kb(embedded.firstPageBytes)} → ${kb(assets.firstPageBytes)}（${percent(embedded.firstPageBytes, assets.firstPageBytes)}）`,
        "内存堆占用：分别运行 `--mode embedded` 与 `--mode assets`（各自全新进程，GC 后取绝对堆占用）。",
        "说明：首屏耗时为名册第一页 IAL 解析 + 头像装配的数据层中位数（9 轮，预热 3 轮），非 Electron 首次绘制。",
    ].join("\n");
}

console.log(report);
const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && process.argv[outIndex + 1]) {
    const out = resolve(process.argv[outIndex + 1]);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${report}\n`, "utf8");
}
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex >= 0 && process.argv[jsonIndex + 1]) {
    const out = resolve(process.argv[jsonIndex + 1]);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify({ singleMode: singleMode || null, at: new Date().toISOString() }, null, 2)}\n`, "utf8");
}

