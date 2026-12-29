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
const { runPersonDocMirror, disposeDocMirrorScheduler, bindDocMirrorTypingListeners, unbindDocMirrorTypingListeners } = await import("../src/services/doc-mirror.ts");
const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
const { initializeWorkspace } = await import("../src/services/init.ts");
const { EncryptedNotebookError } = await import("../src/libs/lv-encrypted-notebook.ts");
const { mergeManagedSectionHashes, loadManagedSectionHashes, SECTION_HASHES_STORAGE_KEY } = await import("../src/data/section-hashes.ts");
const { ManagedSectionUserEditError } = await import("../src/services/doc-section.ts");
const { channelsSectionMarkdown, CHANNELS_SECTION_ATTR } = await import("../src/domain/doc-section.ts");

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

        // 真实执行定时回调：attempt 0 → 1（3s）→ 2（停止），不产生无限链
        const retry1 = retrySchedules()[0];
        scheduled.length = 0;
        await retry1.fn();
        assert.equal(retrySchedules().length, 1, "第二次失败仍只安排一次补偿");
        assert.equal(retrySchedules()[0].delay, 3_000, "第二次补偿应等待 3s");
        const retry2 = retrySchedules()[0];
        scheduled.length = 0;
        await retry2.fn();
        assert.equal(retrySchedules().length, 0, "第三次失败必须停止自动重试");
    } finally {
        (globalThis as any).setTimeout = originalSetTimeout;
        disposeDocMirrorScheduler();
    }
});

test("C0-1 doc-mirror 同文档 inFlight 单飞，重复触发只补跑一次", async () => {
    const DOC = "20261031100000-person3";
    let avCalls = 0;
    mockRouteHandler = (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("type = 'd'")) return { code: 0, msg: "", data: [{ id: DOC }] };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/av/renderAttributeView") {
            avCalls += 1;
            return { code: -1, msg: "模拟名册读取失败", data: null };
        }
        return { code: 0, msg: "", data: null };
    };
    const plugin = { settings: { avId: "av", dbBlockId: "db", notebookId: "nb", fieldMap: {} }, loadData: async () => null, saveData: async () => {} } as any;
    const originalSetTimeout = globalThis.setTimeout;
    const scheduled: Array<{ delay: number; fn: () => unknown }> = [];
    (globalThis as any).setTimeout = (fn: () => unknown, delay?: number) => {
        scheduled.push({ fn, delay: Number(delay ?? 0) });
        return scheduled.length as any;
    };
    try {
        const first = runPersonDocMirror(plugin, DOC, 0);
        const second = runPersonDocMirror(plugin, DOC, 0);
        assert.equal(await second, false, "并发触发应直接并入 in-flight");
        await first;
        assert.equal(avCalls, 1, "同一文档同一时刻只允许一次名册读取");
        assert.equal(scheduled.filter((entry) => entry.delay === 0).length, 1, "跑完只补跑一次 trailing");
    } finally {
        (globalThis as any).setTimeout = originalSetTimeout;
        disposeDocMirrorScheduler();
    }
});

test("C0-P1 同一 Protyle element 切换文档后打字守卫跟随新 docId", async () => {
    const DOC_A = "20261031100000-person4";
    const DOC_B = "20261031100000-person5";
    const handlers = new Map<string, EventListener>();
    const element = {
        addEventListener: (name: string, handler: EventListener) => { handlers.set(name, handler); },
        removeEventListener: () => {},
    } as unknown as HTMLElement;
    bindDocMirrorTypingListeners(DOC_A, element);
    bindDocMirrorTypingListeners(DOC_B, element);
    handlers.get("input")!(new Event("input"));

    (globalThis as any).__lvctC0ActiveEditor = () => ({ protyle: { block: { rootID: DOC_B } } });
    mockRouteHandler = (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [] };
        return { code: 0, msg: "", data: null };
    };
    const plugin = { settings: { avId: "av", dbBlockId: "db", notebookId: "nb", fieldMap: {} }, loadData: async () => null, saveData: async () => {} } as any;
    const originalSetTimeout = globalThis.setTimeout;
    const scheduled: number[] = [];
    (globalThis as any).setTimeout = (_fn: () => unknown, delay?: number) => {
        scheduled.push(Number(delay ?? 0));
        return scheduled.length as any;
    };
    try {
        const ran = await runPersonDocMirror(plugin, DOC_B);
        assert.equal(ran, false);
        assert.deepEqual(scheduled, [3_000], "切文档后 input 必须登记新 docId 并推迟同步");
    } finally {
        (globalThis as any).setTimeout = originalSetTimeout;
        (globalThis as any).__lvctC0ActiveEditor = undefined;
        unbindDocMirrorTypingListeners(element);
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
    assert.match(org, /normalizeLuteComparableMarkdown\(markedBlockContent/);
    assert.match(org, /allProjectionBlocksMatch/);
    assert.match(org, /deleteBlock\(duplicate\.id\)/);
    assert.match(org, /基线校验必须先于任何删块/);
});

test("C0-5 managed-section-hashes 纳入迁移包与跨机快照", () => {
    const bundle = readFileSync(join(SRC, "services", "migration-bundle.ts"), "utf8");
    const meta = readFileSync(join(SRC, "domain", "migration-bundle-meta.ts"), "utf8");
    assert.match(meta, /"managed-section-hashes\.json", status: "included", module: "sectionHashes"/);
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
    assert.match(merge, /syncChannelsDocSection\(primary\.docId, mergedChannelsForDocSync, \{[\s\S]{0,220}approvedExistingHash: approvedChannelsHash/);
    assert.match(merge, /approvedProfileSnapshot: primary/);
    const facade = readFileSync(join(SRC, "services", "contact-facade-methods.ts"), "utf8");
    assert.match(facade, /syncChannelsDocSection\(personDocId, normalized, \{ plugin: this, approvedExistingHash/);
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

test("C0-P0 savePersonChannels 老用户缺哈希未手改可升级补指纹；手改 fail-closed", async () => {
    const DOC = "20261214000000-chan001";
    const BLOCK = "20261214000000-chanblk";
    const oldChannels = [{ id: "c1", type: "phone" as const, label: "手机", value: "13800000000", isPrimary: true }];
    const newChannels = [{ id: "c1", type: "phone" as const, label: "手机", value: "13900000000", isPrimary: true }];
    let blockMarkdown = `${channelsSectionMarkdown(oldChannels)}\n{: ${CHANNELS_SECTION_ATTR}="1"}`;
    let updates = 0;
    mockRouteHandler = (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/attr/setBlockAttrs") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("SELECT ial") && stmt.includes("id =")) {
                return { code: 0, msg: "", data: [{ ial: `{: custom-lvct-channels="${encodeURIComponent(JSON.stringify(oldChannels))}"}` }] };
            }
            if (stmt.includes("type = 'd'") && stmt.includes("id =")) return { code: 0, msg: "", data: [{ id: DOC }] };
            if (stmt.includes(CHANNELS_SECTION_ATTR)) return { code: 0, msg: "", data: [{ id: BLOCK, markdown: blockMarkdown }] };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/block/updateBlock") {
            updates += 1;
            blockMarkdown = String(body.data ?? "");
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/block/insertBlock") {
            updates += 1;
            blockMarkdown = String(body.data ?? "");
            return { code: 0, msg: "", data: [{ doOperations: [{ id: BLOCK, action: "insert" }] }] };
        }
        return { code: 0, msg: "", data: null };
    };
    const memory = new Map<string, unknown>();
    const plugin = {
        settings: { avId: "" },
        loadData: async (key: string) => memory.get(key) ?? null,
        saveData: async (key: string, value: unknown) => { memory.set(key, value); },
    } as any;

    await contactFacadeMethods.savePersonChannels.call(plugin, DOC, newChannels);
    assert.equal(updates, 1, "老用户未手改的旧通讯区块应允许一次正常升级写入");
    assert.ok(blockMarkdown.includes("13900000000"));
    const hashes = await loadManagedSectionHashes(plugin);
    assert.ok(hashes.hashes[`${DOC}::${CHANNELS_SECTION_ATTR}`], "写后必须补管理指纹");

    // 手改区块：额外手写行使旧值指纹不匹配，必须保留原文且不补指纹
    const handEdited = `${channelsSectionMarkdown(oldChannels)}\n- 用户手写：仅工作日上午联系\n{: ${CHANNELS_SECTION_ATTR}="1"}`;
    blockMarkdown = handEdited;
    updates = 0;
    memory.delete(SECTION_HASHES_STORAGE_KEY);
    await contactFacadeMethods.savePersonChannels.call(plugin, DOC, [{ ...newChannels[0], value: "13700000000" }]);
    assert.equal(updates, 0, "手改区块必须 fail-closed，不能静默覆写");
    assert.equal(blockMarkdown, handEdited);
    assert.equal((await loadManagedSectionHashes(plugin)).hashes[`${DOC}::${CHANNELS_SECTION_ATTR}`], undefined);
});

test("C0-P0 手动同步首次暴露 unverifiable 且不覆写；forceAdoptHash 二次成功并写指纹", async () => {
    const DOC = "20261214000000-mansyn1";
    const BLOCK = "20261214000000-mansblk";
    const PROFILE_BLOCK = "20261214000000-profblk";
    const handEdited = "## 往来记录\n\n- 2026-01-01 📞 电话：用户手写保留我";
    let blockMarkdown = handEdited;
    let profileMarkdown = "";
    let updates = 0;
    const memory = new Map<string, unknown>();
    memory.set("interaction-events.json", {
        schemaVersion: 1,
        events: [{
            id: "ev-manual", personDocId: DOC, occurredAt: 1767225600000, localDate: "2026-01-01",
            type: "call", note: "插件写入的新内容", source: "manual",
        }],
        tombstones: [],
    });
    memory.set("follow-ups.json", { schemaVersion: 1, items: [] });
    memory.set("exchange-records.json", { schemaVersion: 1, records: [] });
    memory.set("person-anniversaries.json", { schemaVersion: 1, anniversaries: {} });
    memory.set("contacts-settings.json", {
        schemaVersion: 1, notebookId: "20261214000000-book001", notebookName: "测试",
        hostDocId: DOC, dbBlockId: "20261214000000-db00001", avId: "20261214000000-av00001",
        fieldMap: {}, interactionWriteTarget: "profile", initializedAt: "2026-12-14",
    });
    memory.set("org-membership.json", { schemaVersion: 1, memberships: [], tombstones: [] });
    memory.set("person-relationship-labels.json", { schemaVersion: 1, labels: [] });

    mockRouteHandler = (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("type = 'd'") && stmt.includes(DOC)) return { code: 0, msg: "", data: [{ id: DOC }] };
            if (stmt.includes("custom-lvct-interactions")) return { code: 0, msg: "", data: [{ id: BLOCK, markdown: blockMarkdown }] };
            if (stmt.includes("custom-lvct-profile")) return { code: 0, msg: "", data: profileMarkdown ? [{ id: PROFILE_BLOCK, markdown: profileMarkdown }] : [] };
            if (stmt.includes("SELECT id, ial") && stmt.includes("custom-lvct-%")) return { code: 0, msg: "", data: [{ id: BLOCK, ial: '{: custom-lvct-interactions="1"}' }] };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/block/updateBlock" && body.id === BLOCK) {
            updates += 1;
            blockMarkdown = String(body.data ?? "");
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/block/updateBlock" && body.id === PROFILE_BLOCK) {
            profileMarkdown = String(body.data ?? "");
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            const data = String(body.data ?? "");
            if (data.includes("custom-lvct-profile")) {
                profileMarkdown = data;
                return { code: 0, msg: "", data: [{ doOperations: [{ id: PROFILE_BLOCK, action: "insert" }] }] };
            }
            return { code: 0, msg: "", data: [{ doOperations: [{ id: BLOCK, action: "insert" }] }] };
        }
        return { code: 0, msg: "", data: null };
    };
    const plugin = {
        loadData: async (key: string) => memory.get(key) ?? null,
        saveData: async (key: string, value: unknown) => { memory.set(key, value); },
    } as any;
    const person = {
        docId: DOC, itemId: "item-1", name: "手动同步测试", phone: "", email: "", wechat: "", website: "",
        birthday: "", isLunar: false, group: "", tags: [], relatedItemIds: [],
        profile: {
            readAt: 1,
            affiliations: { state: "known", value: { family: [], work: [], education: [], unspecified: [], history: [], unresolved: [] } },
            relationship: { state: "known", labels: null },
        },
    } as any;

    await assert.rejects(
        () => contactFacadeMethods.syncPersonDocument.call(plugin, person),
        (error: unknown) => error instanceof ManagedSectionUserEditError && error.reason === "unverifiable",
        "首次手动同步必须暴露 unverifiable 给 UI 确认入口",
    );
    assert.equal(updates, 0, "未确认前不得覆写手改正文");
    assert.ok(blockMarkdown.includes("用户手写保留我"));

    await contactFacadeMethods.syncPersonDocument.call(plugin, person, { forceAdoptHash: true });
    assert.equal(updates, 1, "人工确认后应允许覆写");
    assert.ok(blockMarkdown.includes("插件写入的新内容"));
    assert.ok((await loadManagedSectionHashes(plugin)).hashes[`${DOC}::custom-lvct-interactions`], "采用后必须建立管理指纹");
});

test("C0-P0 init 加密本在 openNotebook 之前拒绝（Locked/Unlocked 均 0 打开）", async () => {
    for (const state of ["Locked", "Unlocked"]) {
        let openCalls = 0;
        mockRouteHandler = (route) => {
            if (route === "/api/notebook/lsNotebooks") {
                return { code: 0, msg: "", data: { notebooks: [{
                    id: "20261214000000-book001", name: "加密人脉", closed: true,
                    encrypted: true, unlocked: state === "Unlocked", state,
                }] } };
            }
            if (route === "/api/notebook/openNotebook") {
                openCalls += 1;
                return { code: 0, msg: "", data: null };
            }
            return { code: 0, msg: "", data: null };
        };
        const plugin = { loadData: async () => null, saveData: async () => {} } as any;
        await assert.rejects(
            () => initializeWorkspace(plugin, { notebookName: "加密人脉" } as any, () => {}),
            (error: unknown) => error instanceof EncryptedNotebookError,
            `${state} 加密本必须直接抛出 EncryptedNotebookError`,
        );
        assert.equal(openCalls, 0, `${state} 加密本不得触发 openNotebook`);
    }
});

test("C0-P1 managed-section-hashes 跨机合并只补缺失、绝不覆盖本机指纹", async () => {
    const localKey = "20261214000000-doc0001::custom-lvct-profile";
    const remoteOnlyKey = "20261214000000-doc0002::custom-lvct-channels-section";
    const memory = new Map<string, unknown>([[SECTION_HASHES_STORAGE_KEY, {
        schemaVersion: 1,
        hashes: { [localKey]: "a".repeat(64) },
    }]]);
    const plugin = {
        loadData: async (key: string) => memory.get(key) ?? null,
        saveData: async (key: string, value: unknown) => { memory.set(key, value); },
    } as any;
    const added = await mergeManagedSectionHashes(plugin, {
        schemaVersion: 1,
        hashes: {
            [localKey]: "b".repeat(64),
            [remoteOnlyKey]: "c".repeat(64),
        },
    });
    assert.equal(added, 1, "只补本机缺失指纹");
    const merged = await loadManagedSectionHashes(plugin);
    assert.equal(merged.hashes[localKey], "a".repeat(64), "本机指纹不得被远端覆盖");
    assert.equal(merged.hashes[remoteOnlyKey], "c".repeat(64));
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

test("C0 loadPersonChannels：custom-lvct-channels 损坏 JSON 显式报恢复提示，不静默返回 []", async () => {
    const { PersonChannelsCorruptError, parseChannelsAttribute } = await import("../src/domain/person-channels.ts");
    const malformed = parseChannelsAttribute;
    assert.throws(() => malformed("{bad-json", "custom-lvct-channels"), (err: unknown) => {
        assert.ok(err instanceof PersonChannelsCorruptError);
        assert.match((err as Error).message, /custom-lvct-channels/);
        assert.match((err as Error).message, /恢复/);
        return true;
    });
    const DOC = "20261214000000-chanbad";
    mockRouteHandler = (route, body) => {
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("ial")) {
                return {
                    code: 0,
                    msg: "",
                    data: [{ id: DOC, ial: `{: id="${DOC}" custom-lvct-channels="${encodeURIComponent("{bad-json")}"}` }],
                };
            }
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: null };
    };
    const plugin = { settings: {}, lifecycleToken: 1 } as any;
    await assert.rejects(
        () => contactFacadeMethods.loadPersonChannels.call(plugin, DOC),
        (err: unknown) => {
            assert.ok(err instanceof PersonChannelsCorruptError);
            assert.match((err as Error).message, /custom-lvct-channels/);
            assert.match((err as Error).message, /恢复/);
            return true;
        },
    );
});
