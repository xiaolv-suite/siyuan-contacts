/**
 * Wave 4 回归：小驴人脉共享 domain IIFE 去重（Tier 1 宿主有状态单例 + Tier 2 `chunks/libs.js`）：
 * 1. 清单 1:1 对齐与 AST 级零 undefined 导出锁定；
 * 2. 严格 chunk 加载顺序（宿主桥 → `chunks/libs.js` → 功能分包）与缺桥 fail-closed；
 * 3. 真实 `dist/chunks/*.js` 独立加载、正序与逆序共存执行（smoke-dist 契约，0 require，无运行时 undefined）；
 * 4. 重复数据去重与未压缩 JS 体积下降回归守卫。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import {
    CONTACTS_CORE_HOST_GLOBALS,
    CONTACTS_SHARED_HOST_GLOBAL,
    CONTACTS_SHARED_HOST_KEYS,
    CONTACTS_SHARED_LIBS_GLOBAL,
    CONTACTS_SHARED_LIBS_MIN_KEYS,
    assertContactsHostBridgeReady,
    assertContactsLibsReady,
    inspectContactsHostBridgeReadiness,
    inspectContactsLibsReadiness,
} from "../src/libs/contacts-shared-manifest.ts";
import {
    createContactsSharedHostRegistry,
    installContactsSharedHost,
} from "../src/libs/contacts-shared-host.ts";
import { configureContactsI18n } from "../src/shared/i18n-runtime.ts";
import {
    contactsChunkDomId,
    contactsChunkRegistryKey,
    invalidateContactsChunk,
    loadContactsChunk,
    type ContactsChunkName,
} from "../src/libs/chunk-loader.ts";
import { writeSharedSlot } from "../src/libs/core/lv-shared-slots.ts";
import { CONTACTS_AI_GATE_SHARED_SLOT } from "../src/libs/shared-kit-shared-slot.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC_ROOT = path.join(ROOT, "src");
const FEATURE_CHUNKS: readonly ContactsChunkName[] = [
    "relation-graph",
    "offline-map",
    "settings",
    "data-io",
    "hub",
];

interface SharedManifestJson {
    hostGlobal: string;
    libsGlobal: string;
    hostModules: Array<{ key: string; src: string }>;
    libsModules: Array<{ key: string; src: string; kind?: "ts" | "svelte" }>;
}

const manifest: SharedManifestJson = JSON.parse(
    readFileSync(path.join(SRC_ROOT, "libs/contacts-shared-manifest.json"), "utf8"),
);

function resolveLocal(fromFile: string, spec: string): string | null {
    let base: string;
    if (spec.startsWith("@/")) base = path.join(SRC_ROOT, spec.slice(2));
    else if (spec.startsWith(".")) base = path.resolve(path.dirname(fromFile), spec);
    else return null;
    const clean = base.split("?")[0];
    const noExt = clean.replace(/\.(ts|js|mjs)$/, "");
    for (const candidate of [
        clean,
        `${clean}.ts`,
        `${clean}.svelte`,
        `${clean}.js`,
        `${noExt}.ts`,
        `${noExt}.js`,
        `${noExt}.svelte`,
        path.join(clean, "index.ts"),
    ]) {
        if (existsSync(candidate) && statSync(candidate).isFile()) {
            return path.normalize(candidate);
        }
    }
    return null;
}

function parseRuntimeImports(filePath: string): Array<{ spec: string; names: string[]; isStar: boolean }> {
    const raw = readFileSync(filePath, "utf8");
    const code = filePath.endsWith(".svelte")
        ? [...raw.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join("\n")
        : raw;
    const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const out: Array<{ spec: string; names: string[]; isStar: boolean }> = [];
    for (const stmt of sf.statements) {
        if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
            const clause = stmt.importClause;
            if (!clause || clause.isTypeOnly) continue;
            const names: string[] = [];
            let isStar = false;
            if (clause.name) names.push("default");
            if (clause.namedBindings) {
                if (ts.isNamespaceImport(clause.namedBindings)) isStar = true;
                else if (ts.isNamedImports(clause.namedBindings)) {
                    for (const el of clause.namedBindings.elements) {
                        if (!el.isTypeOnly) names.push((el.propertyName ?? el.name).text);
                    }
                }
            }
            if (isStar || names.length > 0) out.push({ spec: stmt.moduleSpecifier.text, names, isStar });
        } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
            if (stmt.isTypeOnly) continue;
            const names: string[] = [];
            let isStar = false;
            if (!stmt.exportClause || ts.isNamespaceExport(stmt.exportClause)) isStar = true;
            else if (ts.isNamedExports(stmt.exportClause)) {
                for (const el of stmt.exportClause.elements) {
                    if (!el.isTypeOnly) names.push((el.propertyName ?? el.name).text);
                }
            }
            if (isStar || names.length > 0) out.push({ spec: stmt.moduleSpecifier.text, names, isStar });
        }
    }
    return out;
}

async function withChunkSandbox(run: (ctx: { win: Record<string, any> }) => Promise<void> | void): Promise<void> {
    const g = globalThis as Record<string, any>;
    const savedKeys = [
        "window",
        "document",
        "Element",
        "Node",
        "Text",
        "__lvSiyuan",
        "__lvChunks",
        "__lvContactsSvelte",
        "__lvContactsSvelteInternalClient",
        "__lvContactsSvelteInitOperations",
        "__lvContactsSvelteReactivity",
        "__lvContactsNoticeKit",
        CONTACTS_SHARED_HOST_GLOBAL,
        CONTACTS_SHARED_LIBS_GLOBAL,
    ];
    const snapshot = new Map<string, { has: boolean; value: unknown }>();
    for (const k of savedKeys) {
        snapshot.set(k, { has: Object.prototype.hasOwnProperty.call(g, k), value: g[k] });
    }
    // W5-B2 路径 C 三轮：libs 分包经 canonical sharedSlots 读取主包写入的 lv-ai-gate；
    // smoke 单跑 libs（不跑主包 index.js）时在此按契约 seed 该槽，并保存/恢复 canonical 状态 Symbol。
    const runtimeStateSymbol = Symbol.for("xiaolv.runtime.v2");
    const hadRuntimeState = Object.prototype.hasOwnProperty.call(g, runtimeStateSymbol);
    const prevRuntimeState = g[runtimeStateSymbol];

    class FakeNode {
        get firstChild(): null { return null; }
        get nextSibling(): null { return null; }
    }
    class FakeElement extends FakeNode {}
    class FakeText extends FakeNode {}

    const win: Record<string, any> = {
        location: { href: "http://127.0.0.1:6806/stage/build/app/index.html" },
        __lvChunks: { existingSentinel: { ok: true } },
    };
    const doc = {
        baseURI: "http://127.0.0.1:6806/stage/build/app/index.html",
        getElementById: () => null,
        createElement: () => ({ id: "", textContent: "", style: {}, setAttribute: () => {}, remove: () => {} }),
        head: { appendChild: () => undefined },
        body: { appendChild: () => undefined },
    };

    g.Element = FakeElement;
    g.Node = FakeNode;
    g.Text = FakeText;
    g.window = win;
    g.document = doc;
    g.__lvSiyuan = {};
    g.__lvContactsSvelte = await import("svelte");
    g.__lvContactsSvelteInternalClient = await import("svelte/internal/client");
    g.__lvContactsSvelteInitOperations = {};
    g.__lvContactsSvelteReactivity = await import("svelte/reactivity");
    g.__lvContactsNoticeKit = new Proxy({}, { get: () => () => undefined });
    delete g[CONTACTS_SHARED_HOST_GLOBAL];
    delete g[CONTACTS_SHARED_LIBS_GLOBAL];
    delete win[CONTACTS_SHARED_HOST_GLOBAL];
    delete win[CONTACTS_SHARED_LIBS_GLOBAL];
    delete g[runtimeStateSymbol];
    writeSharedSlot(g as Record<string | symbol, any>, CONTACTS_AI_GATE_SHARED_SLOT, {
        LvAiPolicyBlockedError: class SmokeGateError extends Error {},
        assertLvAiChannelAllowed: () => undefined,
        isLvPluginSharedKeyAllowed: () => true,
        resolveLvAiDestinationLabel: () => "",
    }, { ownerId: "smoke-test", version: 1 });

    for (const name of ["libs", ...FEATURE_CHUNKS] as const) {
        invalidateContactsChunk(name);
    }

    try {
        await run({ win });
    } finally {
        for (const name of ["libs", ...FEATURE_CHUNKS] as const) {
            invalidateContactsChunk(name);
        }
        for (const [k, prev] of snapshot.entries()) {
            if (prev.has) g[k] = prev.value;
            else delete g[k];
        }
        if (hadRuntimeState) g[runtimeStateSymbol] = prevRuntimeState;
        else delete g[runtimeStateSymbol];
    }
}

test("manifest 与宿主注册表 1:1 对齐且无任何 undefined 导出", () => {
    assert.equal(manifest.hostGlobal, CONTACTS_SHARED_HOST_GLOBAL);
    assert.equal(manifest.libsGlobal, CONTACTS_SHARED_LIBS_GLOBAL);
    assert.deepEqual([...CONTACTS_SHARED_HOST_KEYS], manifest.hostModules.map((m) => m.key));
    assert.equal(CONTACTS_SHARED_LIBS_MIN_KEYS, manifest.libsModules.length);

    const hostReg = createContactsSharedHostRegistry();
    assert.deepEqual(Object.keys(hostReg).sort(), manifest.hostModules.map((m) => m.key).sort());
    for (const [modKey, modExports] of Object.entries(hostReg)) {
        assert.equal(typeof modExports, "object", `${modKey} 必须为非空对象`);
        assert.ok(Object.keys(modExports).length > 0, `${modKey} 不得为空导出表`);
        for (const [sym, value] of Object.entries(modExports)) {
            assert.notEqual(value, undefined, `宿主共享桥 ${modKey}.${sym} 不得为 undefined`);
        }
    }
});

test("AST 校验：5 个功能分包与 libs 分包从宿主共享桥导入的符号 100% 非 undefined", () => {
    const hostByAbs = new Map(
        manifest.hostModules.map((m) => [path.normalize(path.join(SRC_ROOT, m.src)), m.key]),
    );
    const libsByAbs = new Map(
        manifest.libsModules.map((m) => [path.normalize(path.join(SRC_ROOT, m.src)), m.key]),
    );
    const noticeKitAbs = path.normalize(path.join(SRC_ROOT, "libs/lv-notice-kit.ts"));
    const hostReg = createContactsSharedHostRegistry();

    const walkAndCheck = (entryRel: string, stopAt: Set<string>, checkAgainst: Map<string, string>) => {
        const visited = new Set<string>();
        const stack = [path.normalize(path.join(ROOT, entryRel))];
        while (stack.length > 0) {
            const file = stack.pop()!;
            if (visited.has(file)) continue;
            visited.add(file);
            if (!/\.(ts|svelte|js)$/.test(file)) continue;
            for (const imp of parseRuntimeImports(file)) {
                if (imp.spec.endsWith(".scss") || imp.spec.endsWith(".css") || imp.spec.includes("?inline")) continue;
                const target = resolveLocal(file, imp.spec);
                if (!target) continue;
                const hostKey = checkAgainst.get(target);
                if (hostKey) {
                    assert.equal(imp.isStar, false, `${file} 不应星号导入外置模块 ${hostKey}`);
                    const modExports = hostReg[hostKey];
                    assert.ok(modExports, `缺少宿主共享模块 ${hostKey}`);
                    for (const sym of imp.names) {
                        assert.notEqual(
                            modExports[sym],
                            undefined,
                            `${path.relative(ROOT, file)} 导入的 ${hostKey}.${sym} 在宿主注册表中缺失或为 undefined`,
                        );
                    }
                    continue;
                }
                if (!stopAt.has(target) && !visited.has(target)) {
                    stack.push(target);
                }
            }
        }
    };

    const stopForFeature = new Set([noticeKitAbs, ...hostByAbs.keys(), ...libsByAbs.keys()]);
    for (const chunk of FEATURE_CHUNKS) {
        walkAndCheck(`src/chunks/${chunk}.ts`, stopForFeature, hostByAbs);
    }
    const stopForLibs = new Set([noticeKitAbs, ...hostByAbs.keys()]);
    walkAndCheck("src/chunks/libs.ts", stopForLibs, hostByAbs);
});

test("chunk 加载顺序强守卫：宿主桥缺失或 libs 未就绪时 fail-closed 且不注入脏脚本", async () => {
    await withChunkSandbox(async ({ win }) => {
        const injected: string[] = [];

        // 1. 宿主 __lvContactsShared 未挂载 -> 任何分包立即拒绝且 0 脚本注入
        const preCheck = inspectContactsHostBridgeReadiness(win);
        assert.equal(preCheck.ok, false);
        assert.ok(preCheck.missingSharedKeys.includes(CONTACTS_SHARED_HOST_GLOBAL));
        await assert.rejects(
            loadContactsChunk("relation-graph", {
                baseCandidates: ["/plugins/siyuan-contacts/"],
                scriptInjector: async (name) => { injected.push(name); },
                cssInjector: () => {},
            }),
            /人脉分包共享宿主桥未就绪/,
        );
        assert.deepEqual(injected, [], "宿主桥未就绪时严禁注入任何分包脚本");

        // 2. 宿主桥缺失单个关键键（如 domainChinaRegions）-> 仍精准拒绝
        installContactsSharedHost();
        const savedRegions = (globalThis as any)[CONTACTS_SHARED_HOST_GLOBAL].domainChinaRegions;
        delete (globalThis as any)[CONTACTS_SHARED_HOST_GLOBAL].domainChinaRegions;
        assert.throws(() => assertContactsHostBridgeReady(), /domainChinaRegions/);
        (globalThis as any)[CONTACTS_SHARED_HOST_GLOBAL].domainChinaRegions = savedRegions;
        assert.doesNotThrow(() => assertContactsHostBridgeReady());

        // 3. 宿主桥就绪但 libs 未注入 __lvContactsLibs -> 加载功能分包失败且绝不越级注入功能分包
        await assert.rejects(
            loadContactsChunk("settings", {
                baseCandidates: ["/plugins/siyuan-contacts/"],
                scriptInjector: async (name) => {
                    injected.push(name);
                    if (name === "libs") {
                        win.__lvChunks[contactsChunkRegistryKey("libs")] = { shared: [] }; // 伪造联系人空注册表（命名空间键）
                    }
                },
                cssInjector: () => {},
            }),
            /人脉共享分包 libs 未就绪/,
        );
        assert.deepEqual(injected, ["libs"], "libs 未就绪时严禁继续注入 settings.js");
        assert.equal(inspectContactsLibsReadiness(win).ok, false);

        // 4. 严守自动前置顺序：加载 hub 自动先加载 libs 再加载 hub，随后加载 data-io 复用已就绪 libs
        injected.length = 0;
        const cssInjected: string[] = [];
        const libsCode = readFileSync(path.join(ROOT, "dist/chunks/libs.js"), "utf8");
        const hubCode = readFileSync(path.join(ROOT, "dist/chunks/hub.js"), "utf8");
        const dataIoCode = readFileSync(path.join(ROOT, "dist/chunks/data-io.js"), "utf8");
        const codeByName: Record<string, string> = { libs: libsCode, hub: hubCode, "data-io": dataIoCode };

        const hubMod = await loadContactsChunk("hub", {
            baseCandidates: ["/plugins/siyuan-contacts/"],
            scriptInjector: async (name) => {
                injected.push(name);
                new Function(codeByName[name])();
            },
            cssInjector: (name) => { cssInjected.push(name); },
        });
        assert.equal(typeof hubMod.mount, "function");
        assert.deepEqual(injected, ["libs", "hub"], "首次加载功能分包必须严格先 libs 后 hub");
        assert.deepEqual(cssInjected, ["libs", "hub"], "libs.css 与 hub.css 按序注入");
        assert.doesNotThrow(() => assertContactsLibsReady());

        const dataIoMod = await loadContactsChunk("data-io", {
            baseCandidates: ["/plugins/siyuan-contacts/"],
            scriptInjector: async (name) => {
                injected.push(name);
                new Function(codeByName[name])();
            },
            cssInjector: (name) => { cssInjected.push(name); },
        });
        assert.equal(typeof dataIoMod.mount, "function");
        assert.deepEqual(injected, ["libs", "hub", "data-io"], "后续功能分包直接复用已加载的 libs，不重复注入");
    });
});

test("跨插件共享 __lvChunks 命名冲突：闪卡/考试 libs、闪卡 hub、拾遗 settings 已占用时联系人仍加载自身分包", async () => {
    await withChunkSandbox(async ({ win }) => {
        const cardsLibs = { shared: Array.from({ length: 12 }, (_, i) => `cardsShared${i}`) };
        const cardsHub = { mount() { throw new Error("不得误挂载闪卡 hub"); } };
        const gleanSettings = { mount() { throw new Error("不得误挂载拾遗 settings"); } };
        // 模拟同窗口先打开过闪卡/考试/拾遗：它们会把通用键 libs/hub/settings 写进同一个 __lvChunks。
        win.__lvChunks.libs = cardsLibs;
        win.__lvChunks.hub = cardsHub;
        win.__lvChunks.settings = gleanSettings;
        installContactsSharedHost();

        const codeByName: Record<string, string> = {};
        for (const name of ["libs", "hub", "settings", "data-io"] as const) {
            codeByName[name] = readFileSync(path.join(ROOT, `dist/chunks/${name}.js`), "utf8");
        }
        const injected: string[] = [];
        const options = {
            baseCandidates: ["/plugins/siyuan-contacts/"],
            scriptInjector: async (name: ContactsChunkName) => {
                injected.push(name);
                new Function(codeByName[name])();
            },
            cssInjector: () => {},
        };

        const hubMod = await loadContactsChunk("hub", options);
        assert.notEqual(hubMod, cardsHub, "不得把闪卡 __lvChunks.hub 误当联系人 hub 分包");
        assert.equal(typeof hubMod.mount, "function");
        assert.deepEqual(injected, ["libs", "hub"], "闪卡 libs 已占用时仍必须先加载联系人自己的 libs 再加载 hub");
        assert.ok(win.__lvContactsLibs && typeof win.__lvContactsLibs === "object");
        assert.equal(Array.isArray(win.__lvChunks[contactsChunkRegistryKey("libs")]?.shared), true);
        assert.equal(win.__lvChunks.libs, cardsLibs, "不得覆盖闪卡注册的 __lvChunks.libs");
        assert.equal(win.__lvChunks.hub, cardsHub, "不得覆盖闪卡注册的 __lvChunks.hub");
        assert.equal(win.__lvChunks.settings, gleanSettings, "不得覆盖拾遗注册的 __lvChunks.settings");

        const settingsMod = await loadContactsChunk("settings", options);
        assert.notEqual(settingsMod, gleanSettings, "不得把拾遗 __lvChunks.settings 误当联系人 settings 分包");
        const dataIoMod = await loadContactsChunk("data-io", options);
        assert.equal(typeof dataIoMod.mount, "function");
        assert.deepEqual(injected, ["libs", "hub", "settings", "data-io"]);
        assert.equal(win.__lvChunks.settings, gleanSettings, "加载联系人分包不得删除/覆盖拾遗 settings 键");
    });
});

test("DOM id 跨插件隔离：contacts 使用 siyuan-contacts-chunk-* 前缀，invalidate 不摘除闪卡/考试节点", async () => {
    await withChunkSandbox(async () => {
        const seen: string[] = [];
        const removed: string[] = [];
        const foreignJs = { id: "lv-chunk-js-hub", remove: () => removed.push("lv-chunk-js-hub") };
        const foreignCss = { id: "lv-chunk-css-hub", remove: () => removed.push("lv-chunk-css-hub") };
        const ownJs = { id: contactsChunkDomId("js", "hub"), remove: () => removed.push(ownJs.id) };
        const ownCss = { id: contactsChunkDomId("css", "hub"), remove: () => removed.push(ownCss.id) };
        const map = new Map<string, unknown>([
            [foreignJs.id, foreignJs],
            [foreignCss.id, foreignCss],
            [ownJs.id, ownJs],
            [ownCss.id, ownCss],
        ]);
        const baseDoc = (globalThis as any).document;
        (globalThis as any).document = {
            ...baseDoc,
            getElementById: (id: string) => {
                seen.push(id);
                return map.get(id) ?? null;
            },
        };

        invalidateContactsChunk("hub");
        assert.ok(seen.includes(contactsChunkDomId("js", "hub")), "必须查询 contacts 专属 js id");
        assert.ok(seen.includes(contactsChunkDomId("css", "hub")), "必须查询 contacts 专属 css id");
        assert.equal(seen.includes("lv-chunk-js-hub"), false, "不得触碰闪卡/考试裸 js id");
        assert.equal(seen.includes("lv-chunk-css-hub"), false, "不得触碰闪卡/人脉裸 css id");
        assert.deepEqual(
            [...removed].sort(),
            [contactsChunkDomId("js", "hub"), contactsChunkDomId("css", "hub")].sort(),
            "invalidate 只移除 contacts 自身命名空间节点",
        );

        const src = readFileSync(path.join(SRC_ROOT, "libs/chunk-loader.ts"), "utf8");
        assert.equal(src.includes("lv-chunk-js-${name}"), false, "loader 不得再硬编码裸 js DOM id");
        assert.equal(src.includes("lv-chunk-css-${name}"), false, "loader 不得再硬编码裸 css DOM id");
        assert.ok(src.includes('contactsChunkDomId("js", name)'), "脚本注入/清理必须走 contactsChunkDomId");
        assert.ok(src.includes('contactsChunkDomId("css", name)'), "样式注入/清理必须走 contactsChunkDomId");
    });
});

test("smoke-dist 实跑：6 个真实 IIFE 分包支持独立加载、正序与逆序共存且 0 require / 0 undefined", async () => {
    const allChunks: readonly ContactsChunkName[] = ["libs", ...FEATURE_CHUNKS];
    const codes = new Map<ContactsChunkName, string>();
    for (const name of allChunks) {
        const p = path.join(ROOT, `dist/chunks/${name}.js`);
        assert.equal(existsSync(p), true, `缺少构建产物 dist/chunks/${name}.js（请先 pnpm build）`);
        const code = readFileSync(p, "utf8");
        assert.equal([...code.matchAll(/\brequire\(\s*(["'])([^"']+)\1\s*\)/g)].length, 0, `${name}.js 必须 0 require`);
        codes.set(name, code);
    }

    const assertValidFeatureRegistry = (win: Record<string, any>, name: ContactsChunkName) => {
        assert.equal(win.__lvChunks.existingSentinel?.ok, true, `${name} 不得整表覆盖 __lvChunks`);
        const mod = win.__lvChunks[contactsChunkRegistryKey(name)];
        assert.equal(typeof mod?.mount, "function", `${name} 必须导出 mount 函数`);
        if (name === "data-io") {
            assert.equal(typeof mod?.services?.exportMigrationBundle, "function");
            assert.equal(typeof mod?.services?.importMigrationBundle, "function");
            assert.equal(typeof mod?.services?.previewMigrationImport, "function");
        }
    };

    const assertLibsComplete = (win: Record<string, any>) => {
        const libsReg = (globalThis as any)[CONTACTS_SHARED_LIBS_GLOBAL] as Record<string, unknown>;
        assert.ok(libsReg && typeof libsReg === "object");
        assert.deepEqual(
            [...(win.__lvChunks[contactsChunkRegistryKey("libs")]?.shared ?? [])].sort(),
            manifest.libsModules.map((m) => m.key).sort(),
            "__lvChunks[\"siyuan-contacts:libs\"].shared 必须与 manifest.libsModules 逐项一致",
        );
        for (const entry of manifest.libsModules) {
            const val = libsReg[entry.key];
            assert.ok(val && (typeof val === "object" || typeof val === "function"), `__lvContactsLibs.${entry.key} 缺失`);
            if (entry.kind !== "svelte") {
                for (const [sym, fn] of Object.entries(val as Record<string, unknown>)) {
                    assert.notEqual(fn, undefined, `__lvContactsLibs.${entry.key}.${sym} 不得为 undefined`);
                }
            }
        }
    };

    // 1. 正序全量共存
    await withChunkSandbox(({ win }) => {
        installContactsSharedHost();
        new Function(codes.get("libs")!)();
        assertLibsComplete(win);
        for (const name of FEATURE_CHUNKS) {
            new Function(codes.get(name)!)();
            assertValidFeatureRegistry(win, name);
        }
        // 核验有状态单例与宿主同一引用（例如 i18n-runtime 词典配置与 china-regions）
        const shared = (globalThis as any)[CONTACTS_SHARED_HOST_GLOBAL];
        assert.equal(typeof shared.sharedI18nRuntime.t, "function");
        assert.equal(typeof shared.domainChinaRegions.hydrateChinaRegions, "function");
        configureContactsI18n({ __wave4SharedProbe: "shared-ok" });
        try {
            assert.equal(shared.sharedI18nRuntime.t("__wave4SharedProbe", "fallback"), "shared-ok");
        } finally {
            configureContactsI18n(undefined);
        }
    });

    // 2. 逆序全量共存
    await withChunkSandbox(({ win }) => {
        installContactsSharedHost();
        new Function(codes.get("libs")!)();
        assertLibsComplete(win);
        for (const name of [...FEATURE_CHUNKS].reverse()) {
            new Function(codes.get(name)!)();
            assertValidFeatureRegistry(win, name);
        }
    });

    // 3. 每个功能分包独立加载（仅 libs + 单个分包，隔离验证无跨功能分包隐式依赖）
    for (const target of FEATURE_CHUNKS) {
        await withChunkSandbox(({ win }) => {
            installContactsSharedHost();
            new Function(codes.get("libs")!)();
            assertLibsComplete(win);
            new Function(codes.get(target)!)();
            assertValidFeatureRegistry(win, target);
        });
    }

    // 4. 核心宿主全局变量白名单仍全部存在
    for (const key of CONTACTS_CORE_HOST_GLOBALS) {
        assert.ok(readFileSync(path.join(SRC_ROOT, "index.ts"), "utf8").includes(key), `src/index.ts 必须挂载 ${key}`);
    }
});

test("去重效果与未压缩 JS 体积下降回归守卫", () => {
    const allChunks: readonly ContactsChunkName[] = ["libs", ...FEATURE_CHUNKS];
    const forbiddenDuplicatedMarkers: Array<[label: string, needle: string]> = [
        ["china-regions 省市内置表", "黑龙江"],
        ["i18n-runtime 单例", "configureContactsI18n"],
        ["api/client 写准入边界", "assertWriteAdmission"],
    ];

    for (const [label, needle] of forbiddenDuplicatedMarkers) {
        for (const name of allChunks) {
            const code = readFileSync(path.join(ROOT, `dist/chunks/${name}.js`), "utf8");
            assert.equal(
                code.includes(needle),
                false,
                `dist/chunks/${name}.js 不应再重复内联 ${label}（${needle}），应通过 __lvContactsShared 共享宿主读取`,
            );
        }
    }

    // 未压缩 JS 体积红线：基线 dc14269c 5 个功能分包合计 3,047,868 B；
    // 去重后 5 个功能分包显著压降（< 2.25 MB），含 libs.js 在内全 6 分包净降 > 400 KB（< 2.65 MB）。
    const featureBytes = FEATURE_CHUNKS.reduce(
        (sum, name) => sum + statSync(path.join(ROOT, `dist/chunks/${name}.js`)).size,
        0,
    );
    const totalBytes = featureBytes + statSync(path.join(ROOT, "dist/chunks/libs.js")).size;
    assert.ok(featureBytes < 2_250_000, `5 个功能分包合计应 < 2,250,000 B（原 3,047,868 B），实际 ${featureBytes} B`);
    assert.ok(totalBytes < 2_650_000, `含 libs.js 在内全部 6 分包合计应 < 2,650,000 B（原 3,047,868 B），实际 ${totalBytes} B`);
});
