/**
 * RM6 复审跟进：
 * - 低② 组织资料 updateOrganizationProfile 的 logoChanged 分支（未变不迁移 / 变更先资源化 / 资源缺失拒绝）；
 * - 必修② 迁移包不含 assets 时，跨工作区恢复必须给出可见的缺失资源提示（有资源/缺资源两态）。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Plugin } from "siyuan";

const siyuanStubUrl = "data:text/javascript," + encodeURIComponent(`
export function fetchPost(route, body, callback, _headers, failure) {
    Promise.resolve().then(() => globalThis.__rm6FollowKernel(route, body)).then(callback, failure);
}
export function fetchSyncPost() { return Promise.resolve({ code: 0, data: null }); }
export function getFrontend() { return "desktop"; }
`);

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") return { shortCircuit: true, url: siyuanStubUrl };
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            for (const candidate of [new URL(specifier, context.parentURL), new URL(`${specifier}.ts`, context.parentURL)]) {
                if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
            }
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});
test.after(() => hooks.deregister());

const { updateOrganizationProfile } = await import("../src/services/org.ts");
const { invalidateOrganizationScan } = await import("../src/services/org-query.ts");
const { importMigrationBundle } = await import("../src/services/migration-bundle.ts");
const { loadOrganizationProfile, ORGANIZATION_PROFILES_STORAGE_KEY } = await import("../src/data/organization-profiles.ts");

const ORG = "20261214000000-org0001";
const MARKER = "20261214000000-mrk0001";
const NOTEBOOK = "20261214000000-nb00001";
const ORG_NAME = "示例公司";

const LEGACY_LOGO = "data:image/png;base64,bGVnYWN5LWxvZ28=";
const NEW_LOGO = "data:image/png;base64,bmV3LWxvZ28=";
const ASSET_LOGO = "assets/lvct-org-logo-existing.png";

interface FollowHarness {
    assets: Map<string, Uint8Array>;
    fetchCalls: string[];
    uploads: number;
    reads: string[];
    orgExists: boolean;
    orgEncrypted: boolean;
}

let harness: FollowHarness;

function installHarness(): FollowHarness {
    const state: FollowHarness = { assets: new Map(), fetchCalls: [], uploads: 0, reads: [], orgExists: true, orgEncrypted: false };
    harness = state;
    (globalThis as unknown as { __rm6FollowKernel: (route: string, body: Record<string, unknown>) => Promise<unknown> }).__rm6FollowKernel =
        async (route, body) => {
            if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
            if (route === "/api/notebook/lsNotebooks") {
                return {
                    code: 0,
                    msg: "",
                    data: { notebooks: [{ id: NOTEBOOK, name: state.orgEncrypted ? "私密本" : "工作", encrypted: state.orgEncrypted }] },
                };
            }
            if (route === "/api/query/sql") {
                const stmt = String(body.stmt ?? "");
                if (stmt.includes("SELECT id, box, type FROM blocks WHERE id IN")) {
                    return {
                        code: 0,
                        msg: "",
                        data: state.orgExists ? [{ id: ORG, box: NOTEBOOK, type: "d" }] : [],
                    };
                }
                if (stmt.includes("GROUP BY root_id")) {
                    return {
                        code: 0,
                        msg: "",
                        data: state.orgExists
                            ? [{ root_id: ORG, ial: `{: id="${MARKER}" custom-lvct-org="1" }`, markerCount: 1 }]
                            : [],
                    };
                }
                if (stmt.includes("SELECT id, content, hpath, box FROM blocks")) {
                    return {
                        code: 0,
                        msg: "",
                        data: state.orgExists ? [{ id: ORG, content: ORG_NAME, hpath: `/${ORG_NAME}`, box: NOTEBOOK }] : [],
                    };
                }
                return { code: 0, msg: "", data: [] };
            }
            throw new Error(`未模拟的 kernel 路由: ${route}`);
        };

    const previousFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        state.fetchCalls.push(url);
        if (url === "/api/asset/upload") {
            state.uploads += 1;
            const form = init?.body as FormData;
            const file = form.get("file[]") as File;
            const bytes = new Uint8Array(await file.arrayBuffer());
            state.assets.set(`assets/${file.name}`, bytes);
            return new Response(JSON.stringify({ code: 0, msg: "", data: { errFiles: [], succMap: { [file.name]: `assets/${file.name}` } } }), { status: 200 });
        }
        if (url.startsWith("/assets/")) {
            const assetPath = url.slice(1).split("?")[0];
            state.reads.push(assetPath);
            const bytes = state.assets.get(assetPath);
            if (!bytes) return new Response("not found", { status: 404 });
            return new Response(bytes, { status: 200, headers: { "content-type": "image/png" } });
        }
        throw new Error(`未模拟的 fetch: ${url}`);
    }) as typeof fetch;
    (globalThis as unknown as { __rm6RestoreFetch?: () => void }).__rm6RestoreFetch = () => {
        globalThis.fetch = previousFetch;
    };
    return state;
}

function mockPlugin() {
    const memory = new Map<string, unknown>();
    return {
        async loadData(key: string) {
            return memory.has(key) ? structuredClone(memory.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            memory.set(key, structuredClone(value));
        },
        _memory: memory,
    } as unknown as Plugin & { _memory: Map<string, unknown> };
}

function profile(overrides: Partial<Record<string, unknown>> = {}) {
    return {
        name: ORG_NAME,
        shortName: "",
        qccUrl: "",
        logoUrl: "",
        logoDataUrl: LEGACY_LOGO,
        description: "旧简介",
        departments: [],
        customFields: [],
        ...overrides,
    };
}

function seedProfiles(plugin: Plugin & { _memory: Map<string, unknown> }, profiles: Record<string, unknown>): void {
    plugin._memory.set(ORGANIZATION_PROFILES_STORAGE_KEY, { schemaVersion: 1, profiles });
}

function bundleFor(profileValue: unknown): string {
    return JSON.stringify({
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        storageKey: "lvct-migration-bundle",
        modules: { organizationProfiles: { schemaVersion: 1, profiles: { [ORG]: profileValue } } },
    });
}

test.beforeEach(() => {
    installHarness();
    invalidateOrganizationScan();
});

test.afterEach(() => {
    (globalThis as unknown as { __rm6RestoreFetch?: () => void }).__rm6RestoreFetch?.();
});

test("RM6 低②：组织资料只改其他字段时 Logo 未变，不迁移存量 Base64、不发资源请求", async () => {
    const plugin = mockPlugin();
    const base = profile();
    seedProfiles(plugin, { [ORG]: base });

    const saved = await updateOrganizationProfile(plugin, ORG, { ...base, description: "新简介" }, base);
    assert.equal(saved.description, "新简介");
    assert.equal(saved.logoDataUrl, LEGACY_LOGO);
    assert.equal(harness.fetchCalls.length, 0, "Logo 未变不得上传或回读资源");
    const stored = await loadOrganizationProfile(plugin, ORG);
    assert.equal(stored?.logoDataUrl, LEGACY_LOGO, "存量 Base64 不得被批量迁移");
});

test("RM6 低②：组织资料 Logo 变更时先上传并回读成功，再写资源引用", async () => {
    const plugin = mockPlugin();
    const base = profile();
    seedProfiles(plugin, { [ORG]: base });

    const saved = await updateOrganizationProfile(plugin, ORG, { ...base, logoDataUrl: NEW_LOGO }, base);
    assert.match(saved.logoDataUrl, /^assets\/lvct-org-logo-[A-Za-z0-9-]+\.png$/);
    assert.equal(harness.uploads, 1);
    assert.equal(harness.reads.length, 1, "切换引用前必须回读新资源");
    const stored = await loadOrganizationProfile(plugin, ORG);
    assert.equal(stored?.logoDataUrl, saved.logoDataUrl);
});

test("RM6 低②：组织资料改到缺失的资源路径时回读失败，保留原 Base64 与其它字段", async () => {
    const plugin = mockPlugin();
    const base = profile();
    seedProfiles(plugin, { [ORG]: base });

    await assert.rejects(
        updateOrganizationProfile(plugin, ORG, { ...base, description: "不应保存", logoDataUrl: "assets/missing-logo.png" }, base),
        /资源无法回读|已保留原资料/,
    );
    const stored = await loadOrganizationProfile(plugin, ORG);
    assert.equal(stored?.logoDataUrl, LEGACY_LOGO);
    assert.equal(stored?.description, "旧简介", "失败时其它字段也不得写入");
});

test("RM6 低②：Logo 已是资源路径且未变时，不重复回读也不改写引用", async () => {
    const plugin = mockPlugin();
    const base = profile({ logoDataUrl: ASSET_LOGO });
    harness.assets.set(ASSET_LOGO, new Uint8Array([1, 2, 3]));
    seedProfiles(plugin, { [ORG]: base });

    const saved = await updateOrganizationProfile(plugin, ORG, { ...base, shortName: "示例" }, base);
    assert.equal(saved.logoDataUrl, ASSET_LOGO);
    assert.equal(harness.fetchCalls.length, 0);
});

test("RM6 低②：组织资料清空 Logo 直接落空值，不触发资源上传或回读", async () => {
    const plugin = mockPlugin();
    const base = profile();
    seedProfiles(plugin, { [ORG]: base });

    const saved = await updateOrganizationProfile(plugin, ORG, { ...base, logoDataUrl: "" }, base);
    assert.equal(saved.logoDataUrl, "");
    assert.equal(harness.fetchCalls.length, 0);
    const stored = await loadOrganizationProfile(plugin, ORG);
    assert.equal(stored?.logoDataUrl, "");
});

test("RM6 必修②：跨工作区恢复且资源存在时不提示缺失，Logo 引用照常落库", async () => {
    const plugin = mockPlugin();
    harness.assets.set(ASSET_LOGO, new Uint8Array([1, 2, 3]));

    const result = await importMigrationBundle(plugin, bundleFor(profile({ logoDataUrl: ASSET_LOGO })));
    assert.deepEqual(result.failed, []);
    assert.deepEqual(result.missingAssets, []);
    assert.equal(result.modules.find((module) => module.key === "organizationProfiles")?.merged, 1);
    const stored = await loadOrganizationProfile(plugin, ORG);
    assert.equal(stored?.logoDataUrl, ASSET_LOGO);
});

test("RM6 必修②：跨工作区恢复缺资源时不静默裂图，明确列出缺失资源", async () => {
    const plugin = mockPlugin();

    const result = await importMigrationBundle(plugin, bundleFor(profile({ logoDataUrl: ASSET_LOGO })));
    assert.deepEqual(result.failed, []);
    assert.equal(result.modules.find((module) => module.key === "organizationProfiles")?.merged, 1);
    assert.equal(result.missingAssets.length, 1, "缺失资源必须进入可见结果");
    assert.equal(result.missingAssets[0].path, ASSET_LOGO);
    assert.equal(result.missingAssets[0].docId, ORG);
    assert.equal(result.missingAssets[0].label, "组织资料");
    const stored = await loadOrganizationProfile(plugin, ORG);
    assert.equal(stored?.logoDataUrl, ASSET_LOGO, "资料仍恢复；提示用户从原工作区复制资源");
});

test("RM6 必修②：老包只有内嵌 Base64 时不发起资源检查", async () => {
    const plugin = mockPlugin();

    const result = await importMigrationBundle(plugin, bundleFor(profile()));
    assert.deepEqual(result.missingAssets, []);
    assert.equal(harness.fetchCalls.length, 0);
    const stored = await loadOrganizationProfile(plugin, ORG);
    assert.equal(stored?.logoDataUrl, LEGACY_LOGO);
});

test("RM6 必修②：恢复结果在设置页可见（缺失资源列表与提示文案已接线）", async () => {
    const settings = readFileSync(new URL("../src/components/SettingsView.svelte", import.meta.url), "utf8");
    assert.match(settings, /缺失资源文件/);
    assert.match(settings, /bundleResult\.missingAssets/);
    assert.match(settings, /对应图片暂时无法显示/);
});

test("C182 加密本 Logo 准入：组织资料变更 Logo 先拦截且零上传；仅改文字仍放行", async () => {
    const plugin = mockPlugin();
    const base = profile();
    seedProfiles(plugin, { [ORG]: base });
    const originalWindow = (globalThis as any).window;
    try {
        harness.orgEncrypted = true;
        (globalThis as any).window = { siyuan: {} };
        await assert.rejects(
            () => updateOrganizationProfile(plugin, ORG, { ...base, logoDataUrl: NEW_LOGO }, base),
            /加密|私密本/,
        );
        assert.equal(harness.uploads, 0, "加密本不得上传任何 Logo 资源");
        assert.equal((await loadOrganizationProfile(plugin, ORG))?.logoDataUrl, LEGACY_LOGO, "失败保留原 Logo");

        const saved = await updateOrganizationProfile(plugin, ORG, { ...base, description: "仅改文字仍允许" }, base);
        assert.equal(saved.description, "仅改文字仍允许");
        assert.equal(harness.uploads, 0);
    } finally {
        (globalThis as any).window = originalWindow;
        harness.orgEncrypted = false;
    }

    const orgSource = readFileSync(new URL("../src/services/org.ts", import.meta.url), "utf8");
    const createAt = orgSource.indexOf("export async function createOrganization(");
    const updateAt = orgSource.indexOf("export async function updateOrganizationProfile(");
    const createBody = orgSource.slice(createAt, updateAt);
    const createAdoptAt = createBody.indexOf("adoptOrganizationLogoReference(");
    assert.ok(createBody.indexOf('assertBlocksWritable([result.docId], "写入组织 Logo")') >= 0);
    assert.ok(createBody.indexOf('assertBlocksWritable([result.docId], "写入组织 Logo")') < createAdoptAt, "新建组织 Logo 准入必须先于上传");
    const updateBody = orgSource.slice(updateAt);
    assert.ok(updateBody.indexOf('assertBlocksWritable([docId], "写入组织 Logo")') < updateBody.indexOf("adoptOrganizationLogoReference("), "更新组织 Logo 准入必须先于上传");
    assert.ok(updateBody.indexOf("saveOrganizationProfile(plugin, docId, resolvedProfile, expected)") < updateBody.indexOf("cascadeRenameDepartmentMembers(plugin, docId, renamedMap)"), "部门级联改名必须晚于资料保存成功");
});
