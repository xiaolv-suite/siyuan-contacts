/**
 * 第四波 D2：架构瘦身（离线地图去 notice kit / 分包专属 CSS 迁出）、
 * MCP 无头 3 阻断与核心数据/尾部回归。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { normalizeInteractionStore } from "../src/domain/interactions.ts";
import { SQLQueryCoalescer } from "../src/api/sql-coalescer.ts";
import { withRemoteGuardOwner } from "../src/components/close-guard.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

test("D2 离线地图：resolveLvAssetBase 抽成零 DOM helper，分包入口不再引 lv-notice-kit", () => {
    const assetBase = read("src/libs/lv-asset-base.ts");
    assert.match(assetBase, /export function resolveLvAssetBase/);
    assert.doesNotMatch(assetBase, /from\s+["'][^"']+["']/, "轻 helper 不得有顶层 import 依赖");
    assert.doesNotMatch(assetBase.replace(/\/\*[\s\S]*?\*\//g, ""), /lv-notice-kit|document\./);

    const chunkLoader = read("src/libs/chunk-loader.ts");
    const offlineLoader = read("src/services/offline-map-loader.ts");
    assert.match(chunkLoader, /from "\.\/lv-asset-base\.ts"/);
    assert.doesNotMatch(chunkLoader, /from ["']\.?\.?\/?.*lv-notice-kit/);
    assert.match(offlineLoader, /from "\.\.\/libs\/lv-asset-base\.ts"/);
    assert.doesNotMatch(offlineLoader, /lv-notice-kit/);

    const distMap = path.join(ROOT, "dist/chunks/offline-map.js");
    if (existsSync(distMap)) {
        const bundle = readFileSync(distMap, "utf8");
        assert.equal(bundle.includes("lv-notice"), false, "offline-map.js 不得再带 lv-notice-kit 运行时");
        assert.equal(bundle.includes("lvNotify"), false);
    }
});

test("D2 CSS 分包化：分包专属源迁出主 index.scss 并进入对应入口 SCSS", () => {
    const mainScss = read("src/index.scss");
    const lowScss = read("src/chunks/contacts-lowfreq.scss");
    const offlineScss = read("src/chunks/offline-map.scss");
    assert.doesNotMatch(mainScss, /\.lvct-offline-map\b/);
    assert.doesNotMatch(mainScss, /\.lvct-occ-dialog\b/);
    assert.doesNotMatch(mainScss, /\.lvct-review__cell\b/);
    assert.doesNotMatch(mainScss, /\.lvct-orgs-view\b/);
    assert.doesNotMatch(mainScss, /\.lvct-org-manager__layout\b/);
    assert.match(offlineScss, /\.lvct-offline-map\s*\{/);
    assert.match(offlineScss, /\.lvct-map-canvas\s*\{/);
    assert.match(lowScss, /\.lvct-occ-dialog\s*\{/);
    assert.match(lowScss, /\.lvct-org-manager\s*\{/);
    assert.match(lowScss, /\.lvct-orgs-view\s*\{/);
    // 共用主包组件（OrgComboBox / 详情内联组织添加块 / ExchangeLedger）样式仍留在主样式表
    assert.match(mainScss, /\.lvct-org-combo\s*\{/);
    assert.match(mainScss, /\.lvct-org-add-details\s*\{/);
    assert.match(mainScss, /\.lvct-exchange-row\s*\{/);

    const entryOffline = read("src/chunks/offline-map.ts");
    const entryLow = read("src/chunks/contacts-lowfreq.ts");
    assert.match(entryOffline, /offline-map\.scss\?inline/);
    assert.match(entryLow, /contacts-lowfreq\.scss/);

    const distIndexCss = path.join(ROOT, "dist/index.css");
    const distLowCss = path.join(ROOT, "dist/chunks/contacts-lowfreq.css");
    if (existsSync(distIndexCss)) {
        const mainCss = readFileSync(distIndexCss, "utf8");
        assert.equal(mainCss.includes("lvct-offline-map"), false);
        assert.equal(mainCss.includes("lvct-orgs-view"), false);
    }
    if (existsSync(distLowCss)) {
        const css = readFileSync(distLowCss, "utf8");
        assert.ok(css.includes("lvct-orgs-view"));
        assert.ok(css.includes("lvct-occ-dialog"));
    }
});

test("D2 MCP 无头阻断：client 无顶层 siyuan 静态导入、doc-section 去 notice-kit、kinship 用 globalThis", () => {
    const client = read("src/api/client.ts");
    assert.doesNotMatch(client, /^\s*import\s+\*\s+as\s+siyuanSdk\s+from\s+["']siyuan["']/m);
    assert.doesNotMatch(client, /from\s+["']siyuan["']/);
    assert.match(client, /createHttpKernelTransport/);
    const adapter = read("src/api/siyuan-sdk-adapter.ts");
    assert.match(adapter, /import \* as siyuanSdk from "siyuan"/);

    const docSection = read("src/services/doc-section.ts");
    assert.doesNotMatch(docSection, /lv-notice-kit/);
    assert.match(docSection, /from "\.\/doc-section-seam"/);
    const seam = read("src/services/doc-section-seam.ts");
    assert.match(seam, /configureDocSectionRuntime/);
    assert.doesNotMatch(seam, /^import .*lv-notice-kit/m);

    const kinship = read("src/services/kinship-service.ts");
    assert.doesNotMatch(kinship, /\bwindow\.(?:setTimeout|clearTimeout)\b/);
    assert.match(kinship, /globalThis\.setTimeout/);
    assert.match(kinship, /globalThis\.clearTimeout/);
});

test("D2 无头 import 回归：无 window/document/siyuan 时可加载领域+传输层并执行核心读路径", () => {
    const script = `
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") throw new Error("BLOCKED_SIYUAN");
        if (specifier.includes("lv-notice-kit")) throw new Error("BLOCKED_LV_NOTICE_KIT");
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier.endsWith(".ts") ? specifier : specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return { shortCircuit: true, format: "module", source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
            }).outputText };
        }
        return nextLoad(url, context);
    },
});
if (typeof window !== "undefined" || typeof document !== "undefined") throw new Error("DOM_POLLUTED");
const { setKernelTransport } = await import("./src/api/client.ts");
let calls = 0;
setKernelTransport({ post: async (route, body) => {
    calls += 1;
    if (route === "/api/query/sql") {
        const stmt = String(body?.stmt ?? "");
        if (stmt.includes("type = 'd'") && stmt.includes("SELECT id FROM blocks")) return { code: 0, msg: "", data: [{ id: "20261225000000-doc0001" }] };
    }
    return { code: 0, msg: "", data: [] };
} });
const { loadPersonFactsFromDoc } = await import("./src/services/doc-section.ts");
const facts = await loadPersonFactsFromDoc("20261225000000-doc0001");
if (!Array.isArray(facts) || calls < 1) throw new Error("READ_PATH_NOT_EXECUTED");
console.log("HEADLESS_OK calls=" + calls);
`;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 60000,
    });
    assert.equal(result.status, 0, `child failed:\n${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /HEADLESS_OK calls=\d+/);
});

test("D2 数据主权：check 覆盖全部 20 项受控区并保留渠道早退与静默错误收口", () => {
    const backfill = read("src/services/data-sovereignty-backfill.ts");
    assert.match(backfill, /MANAGED_SECTION_ATTRS\.map/);
    assert.match(backfill, /hasChannels = \(person\.channels\?\.length \?\? 0\) > 0/);
    assert.match(backfill, /for \(const attr of MANAGED_SECTION_ATTRS\)/);
    assert.doesNotMatch(backfill, /readMarkedBlocksByRoots\(docIds, (?:CHANNELS_SECTION_ATTR|PROJECTS_SECTION_ATTR|PROFILE_SECTION_ATTR)\)/);

    const diary = read("src/services/diary.ts");
    assert.doesNotMatch(diary, /setBlockAttrs\([^;]*\)\.catch\(\(\)\s*=>\s*\{\}\)/);
    assert.match(diary, /applyDiaryBlockAnchors/);
    assert.match(diary, /anchorWarning/);

    const facade = read("src/services/contact-facade-methods.ts");
    const silentSync = facade.split(/\r?\n/).filter((line) => /sync\w*DocSection|syncPersonProfileDocSection/.test(line) && /\.catch\(\(\)\s*=>\s*\{\}\)/.test(line));
    assert.deepEqual(silentSync, [], "doc-section 同步 catch 不得静默吞错");
    assert.match(facade, /warnDocSectionSyncFailure/);
});

test("D2 尾部回归：交互 externalRef/tombstones、close-guard pending owner 栈、sql-coalescer 有限并发与取消", async () => {
    const base = { personDocId: "doc-1", occurredAt: 1000, localDate: "2026-12-25", source: "manual" as const };
    const store = normalizeInteractionStore({
        schemaVersion: 1,
        tombstones: ["", "  ", "del-1", "del-1", "del-2"],
        events: [
            { ...base, id: "e1", externalRef: "" },
            { ...base, id: "e2", externalRef: "   " },
            { ...base, id: "e3", externalRef: "ref-x" },
            { ...base, id: "e4", externalRef: " ref-x " },
        ],
    });
    assert.deepEqual(store.tombstones, ["del-1", "del-2"]);
    assert.equal(store.events.length, 3, "空 externalRef 不应作为幂等键，同 ref 应去重");
    assert.equal("externalRef" in store.events.find((e) => e.id === "e1")!, false);
    assert.equal(store.events.find((e) => e.id === "e3")?.externalRef, "ref-x");

    const globals = globalThis as any;
    const ownerA = { id: "A" } as unknown as HTMLElement;
    const ownerB = { id: "B" } as unknown as HTMLElement;
    withRemoteGuardOwner(ownerA, () => {
        withRemoteGuardOwner(ownerB, () => {});
    });
    assert.equal(globals.__lvctCloseGuardMountOwner, ownerB, "嵌套时最内层 owner 生效");
    await Promise.resolve();
    assert.equal(globals.__lvctCloseGuardMountOwner, null, "微任务结束后 pending owner 必须清空");
    withRemoteGuardOwner(ownerA, () => {});
    withRemoteGuardOwner(ownerB, () => {});
    assert.equal(globals.__lvctCloseGuardMountOwner, ownerB);
    await Promise.resolve();
    assert.equal(globals.__lvctCloseGuardMountOwner, null, "同 tick 交错 owner 不得残留过期 owner");

    const coalescerSrc = read("src/api/sql-coalescer.ts");
    assert.match(coalescerSrc, /DEFAULT_FALLBACK_CONCURRENCY = 3/);
    assert.match(coalescerSrc, /DEFAULT_CHUNK_CONCURRENCY = 3/);
    assert.match(coalescerSrc, /signal\?: AbortSignal/);

    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;
    const coalescer = new SQLQueryCoalescer({
        timeoutMs: 5000,
        sqlExecutor: async (_stmt, options) => {
            observedSignal = options?.signal;
            await new Promise((_resolve, reject) => {
                options?.signal?.addEventListener("abort", () => reject(new Error("pipe aborted")));
            });
            return [];
        },
    });
    const pending = coalescer.queryBlockIal("abort-doc", { signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    await assert.rejects(pending, /SQLQueryCoalescer\] aborted|abort/i);
    assert.ok(observedSignal instanceof AbortSignal, "底层 SQL 应收到内部取消信号");
    assert.notEqual(observedSignal, controller.signal, "首个调用方信号不得直接绑定整批/共享 SQL");
    assert.equal(observedSignal!.aborted, true, "唯一 waiter 取消后整批已无活跃调用方，底层 SQL 信号应中止");

    // 并发多批处理仍按源序执行，结果不串批
    const batches: string[] = [];
    const multi = new SQLQueryCoalescer({
        maxBatchSize: 1,
        sqlExecutor: async (stmt) => {
            const id = stmt.match(/WHERE id IN \('([^']+)'\)/)![1];
            batches.push(id);
            await new Promise((resolve) => setTimeout(resolve, id === "d1" ? 15 : 1));
            return [{ id, ial: "ial-" + id, content: "body-" + id }];
        },
    });
    const values = await Promise.all([multi.queryBlockIal("d1"), multi.queryBlockIal("d2"), multi.queryBlockIal("d3")]);
    assert.deepEqual(values, ["ial-d1", "ial-d2", "ial-d3"]);
    assert.equal(batches.length, 3);
});
