import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { registerHooks } from "node:module";
import ts from "typescript";

const SRC = join(fileURLToPath(new URL(".", import.meta.url)), "..", "src");

let mockRouteHandler: (route: string, body: Record<string, unknown>) => unknown = () => ({ code: 0, msg: "", data: null });

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export default {}; export function getActiveEditor(){ return globalThis.__lvctC0ActiveEditor?.() ?? null; } export function fetchPost(route, body, cb){ Promise.resolve().then(() => cb(globalThis.__lvctC0Mock(route, body))).catch((e) => cb({ code: -1, msg: e.message })); }",
                ),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});
test.after(() => hooks.deregister());
(globalThis as unknown as { __lvctC0Mock: typeof mockRouteHandler }).__lvctC0Mock = (route, body) => mockRouteHandler(route, body);

const { resolveAutoHealAction } = await import("../src/services/data-sovereignty-backfill.ts");
const { normalizeLuteComparableMarkdown } = await import("../src/api/blocks.ts");
const { runPersonDocMirror, disposeDocMirrorScheduler } = await import("../src/services/doc-mirror.ts");

test("C0-6 开机 180s 体检默认只读，显式 autoWrite 才允许写入（正负）", () => {
    assert.equal(resolveAutoHealAction(0), "idle");
    assert.equal(resolveAutoHealAction(3), "read-only", "默认必须只读，禁止静默改写 .sy");
    assert.equal(resolveAutoHealAction(3, { autoWrite: false }), "read-only");
    assert.equal(resolveAutoHealAction(3, { autoWrite: true }), "write", "显式开启仍保留回填能力");
});

test("C0-1 doc-mirror 失败重试有上限且指数退避，绝不无限循环", async () => {
    const DOC = "20261031100000-person2";
    mockRouteHandler = (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("type = 'd'")) return { code: 0, msg: "", data: [{ id: DOC }] };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/av/renderAttributeView") return { code: -1, msg: "模拟名册读取失败", data: null };
        return { code: 0, msg: "", data: null };
    };
    const plugin = { settings: { avId: "av", dbBlockId: "db", notebookId: "nb", fieldMap: {} }, loadData: async () => null, saveData: async () => {} } as any;

    const originalSetTimeout = globalThis.setTimeout;
    const scheduled: Array<{ delay: number; fn: () => unknown }> = [];
    (globalThis as any).setTimeout = (fn: () => unknown, delay?: number) => {
        scheduled.push({ fn, delay: Number(delay ?? 0) });
        return scheduled.length as any;
    };
    const retrySchedules = () => scheduled.filter((entry) => entry.delay === 1_500 || entry.delay === 3_000);
    try {
        const exhausted = await runPersonDocMirror(plugin, DOC, 2);
        assert.equal(exhausted, false);
        assert.equal(retrySchedules().length, 0, "已到重试上限时不得再安排重试");

        const firstFailure = await runPersonDocMirror(plugin, DOC, 0);
        assert.equal(firstFailure, false);
        assert.equal(retrySchedules().length, 1, "首次失败只安排一次补偿");
        assert.equal(retrySchedules()[0].delay, 1_500, "首次补偿应等待 1.5s");
    } finally {
        (globalThis as any).setTimeout = originalSetTimeout;
        disposeDocMirrorScheduler();
    }
});

test("C0-2/5 syncFullPersonDocument 严格顺序写、收尾批量核对，且不得无条件删 followups", () => {
    const source = readFileSync(join(SRC, "services", "doc-section.ts"), "utf8");
    assert.doesNotMatch(source, /await Promise\.all\(\[\s*safeRun\(\(\) => syncPersonProfileDocSectionUnlocked/, "21 路并发写必须移除");
    assert.match(source, /for \(const task of tasks\)\s*\{\s*await safeRun\(task\);/s);
    assert.match(source, /findDuplicateMarkedAttrs\(person\.docId, MANAGED_SECTION_ATTRS\)/);
    assert.doesNotMatch(source, /const legacyStaticFollowups = await readMarkedBlocks[\s\S]{0,500}?deleteBlock\(b\.id\)/, "不得在 syncFullPersonDocument 外层无条件删除 followups");
    assert.match(source, /getManagedSectionHash\(plugin, personDocId, FOLLOWUPS_SECTION_ATTR\)/);
});

test("C0-3/4 多键注释归一与组织投影判等复用 Lute 规范化", () => {
    const blocks = readFileSync(join(SRC, "api", "blocks.ts"), "utf8");
    assert.match(blocks, /MANAGED_COMMENT_RE/);
    assert.match(blocks, /DuplicateMarkedBlockError/);
    const org = readFileSync(join(SRC, "services", "org-projections.ts"), "utf8");
    assert.match(org, /normalizeLuteComparableMarkdown\(stripProjectionIal/);
    assert.match(org, /projectionMatchingBlocks/);
    assert.match(org, /deleteBlock\(duplicate\.id\)/);
});

test("C0-5 managed-section-hashes 纳入迁移包与跨机快照", () => {
    const bundle = readFileSync(join(SRC, "services", "migration-bundle.ts"), "utf8");
    assert.match(bundle, /SECTION_HASHES_STORAGE_KEY, status: "included", module: "sectionHashes"/);
    assert.match(bundle, /loadManagedSectionHashes\(plugin\)/);
    assert.match(bundle, /mergeManagedSectionHashes\(plugin, modules\.sectionHashes\)/);
    const vault = readFileSync(join(SRC, "services", "snapshot-vault.ts"), "utf8");
    assert.match(vault, /exportMigrationBundle/);
    assert.match(vault, /importMigrationBundle/);
});

test("C0-5 回收站/重名合并不得用缺省快照反向抹掉通讯与轻量组织", () => {
    const trash = readFileSync(join(SRC, "services", "trash.ts"), "utf8");
    assert.match(trash, /重读名册未完成|恢复后必须按最新名册重新读取完整人物|enrichContactProfiles\(\[syncPerson\], plugin\)/, "trash 恢复后必须重读完整人物");
    const merge = readFileSync(join(SRC, "services", "duplicate-merge.ts"), "utf8");
    assert.match(merge, /channels: mergedChannelsForDocSync \?\? mergedPerson\.channels/);
    assert.match(merge, /mergedLocationsForDocSync \? \{ locations: mergedLocationsForDocSync \}/);
    assert.match(merge, /syncChannelsDocSection\(primary\.docId, mergedChannelsForDocSync, \{ plugin \}\)/);
    const facade = readFileSync(join(SRC, "services", "contact-facade-methods.ts"), "utf8");
    assert.match(facade, /syncChannelsDocSection\(personDocId, normalized, \{ plugin: this \}\)/);
    const backfill = readFileSync(join(SRC, "services", "data-sovereignty-backfill.ts"), "utf8");
    assert.match(backfill, /syncChannelsDocSection\(person\.docId, channels, \{ plugin \}\)/);
    assert.match(backfill, /hasChannels = \(person\.channels\?\.length \?\? 0\) > 0/);
});

test("C0-7 全局 CSS 污染清除：字号与 hover 选择器全部限定插件根", () => {
    const scss = readFileSync(join(SRC, "index.scss"), "utf8");
    assert.doesNotMatch(scss, /^\.font-size-1[0-3]\s*\{/m, "不得保留无前缀 .font-size-* 全局选择器");
    assert.doesNotMatch(scss, /^\s*\.anniv-name-btn:hover,\s*$/m);
    assert.doesNotMatch(scss, /^\s*\.tab-btn:hover\s*\{\s*$/m);
    assert.match(scss, /:is\(\.lvct-tab-root, \.lvct-dialog-root, \.lvct-workbench, \.lvct-sheet\) \.font-size-10/);
});

test("C0-8 init.ts 写入口加密本守卫 + ui-coordinator dispose 解构修复", () => {
    const init = readFileSync(join(SRC, "services", "init.ts"), "utf8");
    assert.match(init, /isEncryptedNotebookBlocked\(notebook\)/);
    assert.match(init, /EncryptedNotebookError/);
    const ui = readFileSync(join(SRC, "panels", "ui-coordinator.ts"), "utf8");
    assert.doesNotMatch(ui, /const \{ close \} = this\.openOwnedDialog/);
    assert.match(ui, /const dispose = this\.openOwnedDialog/);
});

test("C0 大文档归一化压测：0.8MB 正文（约 8.7MB .sy）不出现病态耗时", () => {
    const line = "- 2026-12-14 见面：聊工作与家庭 <!-- id:20261214000000-row0001 kind:work -->\n";
    const markdown = line.repeat(120_000);
    assert.ok(markdown.length > 8_000_000, "构造 8MB 级正文");
    const started = performance.now();
    const normalized = normalizeLuteComparableMarkdown(markdown);
    const elapsed = performance.now() - started;
    assert.ok(normalized.length < markdown.length);
    assert.ok(elapsed < 5_000, `归一化耗时 ${elapsed.toFixed(1)}ms 应保持在秒级内`);
});
