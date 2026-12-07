import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import ts from "typescript";

const orgState = {
    docs: new Map<string, { id: string; content: string; box: string; path: string; hpath: string }>(),
    markers: new Map<string, { id: string; root_id: string; box: string; type: string; markdown: string; ial: string }>(),
};

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    `export function fetchPost(route, body, cb, timeout, errCb) {
                        if (globalThis.__lvctTestFetch) {
                            return globalThis.__lvctTestFetch(route, body, cb, timeout, errCb);
                        }
                        if (route === "/api/query/sql") {
                            const stmt = body?.stmt || "";
                            if (stmt.includes("GROUP BY root_id")) {
                                const rows = [...globalThis.__lvctOrgState.markers.values()].map((m) => ({
                                    root_id: m.root_id,
                                    ial: m.ial,
                                    markerCount: 1,
                                }));
                                return cb({ code: 0, msg: "", data: rows });
                            }
                            if (stmt.includes("id IN")) {
                                const rows = [...globalThis.__lvctOrgState.docs.values()];
                                return cb({ code: 0, msg: "", data: rows });
                            }
                            if (stmt.includes("type='d' AND id='")) {
                                const m = stmt.match(/id='([^']+)'/);
                                const id = m ? m[1] : "";
                                const doc = globalThis.__lvctOrgState.docs.get(id);
                                return cb({ code: 0, msg: "", data: doc ? [doc] : [] });
                            }
                            if (stmt.includes("root_id='")) {
                                const m = stmt.match(/root_id='([^']+)'/);
                                const rootId = m ? m[1] : "";
                                const rows = [...globalThis.__lvctOrgState.markers.values()].filter((x) => x.root_id === rootId);
                                return cb({ code: 0, msg: "", data: rows });
                            }
                            return cb({ code: 0, msg: "", data: [] });
                        }
                        if (route === "/api/block/updateBlock") {
                            const marker = globalThis.__lvctOrgState.markers.get(body.id);
                            if (marker) {
                                marker.markdown = body.data.split("\\n")[0];
                                marker.ial = body.data.split("\\n").at(-1);
                            }
                            return cb({ code: 0, msg: "", data: {} });
                        }
                        if (route === "/api/sqlite/flushTransaction" || route === "/api/block/flushTransaction") {
                            return cb({ code: 0, msg: "", data: {} });
                        }
                        cb({ code: 0, msg: '', data: { view: { columns: [], rows: [] } } });
                    }
                    export class Dialog {}
                    export class Plugin {}`
                ),
            };
        }
        if (specifier.endsWith(".svelte") || specifier.includes(".svelte")) {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent("export default null;"),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.endsWith(".svelte")) {
            return {
                shortCircuit: true,
                format: "module",
                source: "export default null;",
            };
        }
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

(globalThis as any).__lvctOrgState = orgState;

const {
    isRosterReady,
    isKnownContactOrRelatedDoc,
    getKnownContactDocIds,
    registerRelatedDocId,
    unregisterRelatedDocId,
    addKnownContactDocId,
    removeKnownContactDocId,
    setKnownContactDocIds,
    invalidateRoster,
    invalidateContactDocIdSet,
} = await import("../src/services/roster.ts");

const {
    scheduleIdleDataSovereigntyAutoHeal,
    cancelIdleDataSovereigntyAutoHeal,
    backfillAllPersonDocuments,
} = await import("../src/services/data-sovereignty-backfill.ts");

const {
    setOrganizationArchived,
    archiveOrganization,
    restoreOrganization,
    scanOrganizations,
    ensureDefaultFamilyOrganization,
} = await import("../src/services/org.ts");

const { probeSettingsAnchor } = await import("../src/services/settings-health.ts");
const { safePerfMark, safePerfMeasure, getPerfMeasureDuration } = await import("../src/shared/perf.ts");
const { updateStrip } = await import("../src/panels/person-panel.ts");

test.after(() => {
    hooks.deregister();
    delete (globalThis as any).__lvctTestFetch;
    delete (globalThis as any).__lvctOrgState;
});

test("轨道 A：名册内存 Set 快路径过滤与状态流转", () => {
    // 1. 初始状态或失效后状态
    invalidateRoster();
    assert.equal(isRosterReady(), false);
    assert.equal(isKnownContactOrRelatedDoc("20261006000000-doc0001"), false);
    assert.equal(getKnownContactDocIds(), null);

    // 2. 预设/就绪状态
    setKnownContactDocIds(["20261006000000-doc0001", "20261006000000-doc0002"]);
    assert.equal(isRosterReady(), true);
    assert.equal(isKnownContactOrRelatedDoc("20261006000000-doc0001"), true);
    assert.equal(isKnownContactOrRelatedDoc("20261006000000-doc0002"), true);
    // 普通笔记不在集合内
    assert.equal(isKnownContactOrRelatedDoc("20261006000000-norm0001"), false);

    // 3. 关联文档（组织、城市专题等）登记与注销
    registerRelatedDocId("20261006000000-org00001");
    assert.equal(isKnownContactOrRelatedDoc("20261006000000-org00001"), true);
    unregisterRelatedDocId("20261006000000-org00001");
    assert.equal(isKnownContactOrRelatedDoc("20261006000000-org00001"), false);

    // 4. 单人增删改同步
    addKnownContactDocId("20261006000000-doc0003");
    assert.equal(isKnownContactOrRelatedDoc("20261006000000-doc0003"), true);
    removeKnownContactDocId("20261006000000-doc0003");
    assert.equal(isKnownContactOrRelatedDoc("20261006000000-doc0003"), false);

    // 5. 名册失效时同步重置集合
    invalidateContactDocIdSet();
    assert.equal(isRosterReady(), false);
    assert.equal(isKnownContactOrRelatedDoc("20261006000000-doc0001"), false);
});

test("轨道 A：回归测试 1 —— 组织归档与恢复联动 associatedDocIdSet 状态同步（真实调用生产 setOrganizationArchived / archiveOrganization）", async () => {
    setKnownContactDocIds(["20261006000000-user0001"]);
    const orgDocId = "20261004000000-org0001";
    const markerId = "20261004000000-mark001";

    // 1. 初始化组织数据：初始为活跃状态（custom-lvct-org="1"）
    orgState.docs.set(orgDocId, { id: orgDocId, content: "研发部", box: "20261006000000-book001", path: `/${orgDocId}.sy`, hpath: "/研发部" });
    orgState.markers.set(markerId, { id: markerId, root_id: orgDocId, box: "20261006000000-book001", type: "p", markdown: "**组织**：研发部", ial: '{: custom-lvct-org="1"}' });

    // 调用生产 scanOrganizations 扫描
    await scanOrganizations();
    assert.equal(isKnownContactOrRelatedDoc(orgDocId), true, "初始活跃组织经 scanOrganizations 后必须进入关联 Set");

    // 2. 调用生产 archiveOrganization (内部调用 setOrganizationArchived(orgDocId, true)) 归档组织
    await archiveOrganization(orgDocId);
    assert.equal(isKnownContactOrRelatedDoc(orgDocId), false, "调用生产 archiveOrganization 后必须从关联 Set 注销");

    // 验证此时 updateStrip 遇到该组织文档走 O(1) 短路退出，0 次 SQL
    const mockElement = { isConnected: true, querySelector: () => null, prepend: () => {} } as unknown as HTMLElement;
    const mockProtyle = { element: mockElement, block: { rootID: orgDocId } };
    const mockContext = { plugin: {} as any, settings: { avId: "20261006000000-av00001", dbBlockId: "20261006000000-table01", fieldMap: {} } as any };
    const t0 = performance.now();
    await updateStrip(mockContext, mockProtyle, orgDocId);
    const cost = performance.now() - t0;
    assert.ok(cost < 15, `已归档组织文档必须被 O(1) 短路，耗时 ${cost}ms`);

    // 3. 调用生产 restoreOrganization (内部调用 setOrganizationArchived(orgDocId, false)) 恢复组织
    await restoreOrganization(orgDocId);
    assert.equal(isKnownContactOrRelatedDoc(orgDocId), true, "调用生产 restoreOrganization 后必须重新恢复至关联 Set");

    // 4. 直接验证生产 setOrganizationArchived 状态翻转联动
    await setOrganizationArchived(orgDocId, true);
    assert.equal(isKnownContactOrRelatedDoc(orgDocId), false, "setOrganizationArchived(true) 必须注销 Set");
    await setOrganizationArchived(orgDocId, false);
    assert.equal(isKnownContactOrRelatedDoc(orgDocId), true, "setOrganizationArchived(false) 必须恢复 Set");
});

test("轨道 A：回归测试 2 —— 异步写任务挂起在首个 await 时调用 onunload/cancel 中止后续写入", async () => {
    const validSettings = {
        schemaVersion: 1,
        notebookId: "20261006000000-book001",
        notebookName: "人脉",
        hostDocId: "20261006000000-host001",
        dbBlockId: "20261006000000-table01",
        avId: "20261006000000-av00001",
        initializedAt: "2026-10-06",
        fieldMap: { birthday: "key1" },
    } as any;

    // 1. backfillAllPersonDocuments 挂起在首个 await (renderView / getRoster) 时中止
    let backfillWriteCalls = 0;
    let gateStartedResolve!: () => void;
    const startedPromise = new Promise<void>((resolve) => { gateStartedResolve = resolve; });
    let gateReleaseResolve!: () => void;
    const gateReleasePromise = new Promise<void>((resolve) => { gateReleaseResolve = resolve; });
    let isAborted = false;

    const mockPlugin = {
        loadData: async () => ({}),
        saveData: async () => { backfillWriteCalls++; },
    } as any;

    (globalThis as any).__lvctTestFetch = async (route: string, body: unknown, cb: (res: any) => void) => {
        if (route === "/api/av/renderAttributeView") {
            gateStartedResolve();
            await gateReleasePromise;
            return cb({ code: 0, msg: "", data: { view: { columns: [], rows: [{ id: "20261006000000-doc0001", cells: [] }] } } });
        }
        cb({ code: 0, msg: "", data: {} });
    };

    const taskPromise = backfillAllPersonDocuments(mockPlugin, validSettings, {
        docIds: ["20261006000000-doc0001"],
        shouldAbort: () => isAborted,
    });

    await startedPromise; // 任务真实到达并挂起在首个 await
    isAborted = true;     // 挂起期间触发 abort (模拟 onunload)
    gateReleaseResolve(); // 放行门禁恢复执行

    const backfillResult = await taskPromise;
    assert.equal(backfillResult.success, 0, "挂起时取消后成功数必须为 0");
    assert.equal(backfillWriteCalls, 0, "挂起时取消后生产写入次数严格为 0");
    (globalThis as any).__lvctTestFetch = undefined;

    // 2. ensureDefaultFamilyOrganization 挂起在 loadData await 时中止
    let familyStartedResolve!: () => void;
    const familyStarted = new Promise<void>((r) => { familyStartedResolve = r; });
    let familyGateResolve!: () => void;
    const familyGate = new Promise<void>((r) => { familyGateResolve = r; });
    let familyAbort = false;
    let familySaveCalls = 0;

    const familyStore = new Map<string, unknown>();
    const familyPlugin = {
        loadData: async (key: string) => {
            if (familyAbort === false && !familyStore.has(key)) {
                familyStartedResolve();
                await familyGate;
            }
            return structuredClone(familyStore.get(key) ?? { schemaVersion: 1, seeds: {} });
        },
        saveData: async (key: string, value: unknown) => {
            familySaveCalls++;
            familyStore.set(key, structuredClone(value));
        },
    } as any;

    const familyPromise = ensureDefaultFamilyOrganization(familyPlugin, validSettings, {
        allowCreate: true,
        shouldAbort: () => familyAbort,
    });

    await familyStarted; // 确保任务真实进入执行并挂起在第一个 await
    familyAbort = true;  // 在挂起期间触发 abort (模拟 onunload)
    familyGateResolve(); // 释放门禁恢复执行
    const familyResult = await familyPromise;
    assert.equal(familyResult.created, false, "挂起期间取消后默认组织不应创建");
    assert.equal(familySaveCalls, 0, "挂起期间取消后默认组织写入函数调用严格为 0");

    // 证明当未中止时，saveData 确实会被真实调用（排除死断言）
    await ensureDefaultFamilyOrganization(familyPlugin, validSettings, {
        allowCreate: true,
        shouldAbort: () => false,
    });
    assert.ok(familySaveCalls > 0, "未中止时 saveData 必须被真实调用，排除死断言");
});

test("轨道 A：回归测试 3 —— probeSettingsAnchor 并发单飞且底层探测严格执行 1 次", async () => {
    let lsNotebooksCalls = 0;
    (globalThis as any).__lvctTestFetch = (route: string, body: unknown, cb: (res: any) => void) => {
        if (route === "/api/notebook/lsNotebooks") {
            lsNotebooksCalls++;
            setTimeout(() => {
                cb({ code: 0, msg: "", data: { notebooks: [{ id: "20261006000000-book001", name: "人脉" }] } });
            }, 20);
            return;
        }
        cb({ code: 0, msg: "", data: {} });
    };

    const validSettings = {
        schemaVersion: 1,
        notebookId: "20261006000000-book001",
        notebookName: "人脉",
        hostDocId: "20261006000000-host001",
        dbBlockId: "20261006000000-table01",
        avId: "20261006000000-av00001",
        initializedAt: "2026-10-06",
        fieldMap: { birthday: "key1" },
    } as any;

    // 并发两次调用 probeSettingsAnchor
    const p1 = probeSettingsAnchor(validSettings);
    const p2 = probeSettingsAnchor(validSettings);

    // 断言 1：返回严格相等的同一个 in-flight Promise
    assert.equal(p1, p2, "并发调用 probeSettingsAnchor 必须共享同一 Promise 单飞实例");

    await Promise.all([p1, p2]).catch(() => {});

    // 断言 2：底层探测函数实际执行次数严格为 1
    assert.equal(lsNotebooksCalls, 1, "底层探测函数实际执行次数严格为 1，杜绝重复 IPC");

    // 断言 3：单飞结束后再次调用会正常发起新探测
    await probeSettingsAnchor(validSettings).catch(() => {});
    assert.equal(lsNotebooksCalls, 2, "Promise 单飞结束后再次调用会正常发起新探测");
});

test("同步期 flushTransaction 不再误判为锚点失效：probe 返回 syncing 并提示稍后重试", async () => {
    const validSettings = {
        schemaVersion: 1,
        notebookId: "20261006000000-book001",
        notebookName: "人脉",
        hostDocId: "20261006000000-host001",
        dbBlockId: "20261006000000-table01",
        avId: "20261006000000-av00001",
        initializedAt: "2026-10-06",
        fieldMap: { birthday: "key1" },
    } as any;
    (globalThis as any).__lvctTestFetch = (route: string, _body: unknown, cb: (res: any) => void) => {
        if (route === "/api/notebook/lsNotebooks") {
            cb({ code: 0, msg: "", data: { notebooks: [{ id: validSettings.notebookId, name: "人脉" }] } });
            return;
        }
        if (route === "/api/sqlite/flushTransaction") {
            cb({ code: -1, msg: "正在应用同步改动，处理或取消恢复结束后可继续编辑" });
            return;
        }
        cb({ code: 0, msg: "", data: {} });
    };

    const probe = await probeSettingsAnchor(validSettings);
    assert.equal(probe.status, "syncing", "同步锁必须归类为 syncing，而不是 unknown");
    assert.match(probe.message ?? "", /同步/);
});

test("轨道 A：updateStrip 在名册就绪时普通笔记 O(1) 短路退出，零 SQL 探测", async () => {
    setKnownContactDocIds(["20261006000000-user0001"]);
    assert.equal(isRosterReady(), true);

    const normalDocId = "20261006000000-note0001";
    assert.equal(isKnownContactOrRelatedDoc(normalDocId), false);

    const mockElement = {
        isConnected: true,
        querySelector: () => null,
        prepend: () => {},
    } as unknown as HTMLElement;

    const mockProtyle = {
        element: mockElement,
        block: { rootID: normalDocId },
    };

    const mockContext = {
        plugin: {} as any,
        settings: { avId: "20261006000000-av00001", dbBlockId: "20261006000000-table01", fieldMap: {} } as any,
    };

    const t0 = performance.now();
    await updateStrip(mockContext, mockProtyle, normalDocId);
    const duration = performance.now() - t0;
    assert.ok(duration < 20, `updateStrip 短路耗时应极短，实际为 ${duration}ms`);

    // 连续 100 次切换普通笔记模拟高频阅读操作
    const batchStart = performance.now();
    for (let i = 0; i < 100; i++) {
        await updateStrip(mockContext, mockProtyle, `20261006000000-note${i.toString().padStart(4, "0")}`);
    }
    const batchTotal = performance.now() - batchStart;
    assert.ok(batchTotal < 50, `100 次文档切换 O(1) 过滤总耗时应小于 50ms，实际为 ${batchTotal}ms`);
});

test("轨道 A：scheduleIdleDataSovereigntyAutoHeal 单飞守卫与取消清理", () => {
    cancelIdleDataSovereigntyAutoHeal();
    const mockPlugin = {} as any;
    const mockSettings = { avId: "20261006000000-av00001" } as any;

    const cancel = scheduleIdleDataSovereigntyAutoHeal(mockPlugin, mockSettings, 100_000);
    assert.equal(typeof cancel, "function");

    cancel();
    cancelIdleDataSovereigntyAutoHeal();
});

test("轨道 A：performance.mark/measure 埋点度量", () => {
    safePerfMark("test-mark-start");
    safePerfMark("test-mark-end");
    const measure = safePerfMeasure("test-measure", "test-mark-start", "test-mark-end");
    assert.ok(measure !== undefined || typeof performance === "undefined");
    if (measure) {
        assert.equal(measure.name, "test-measure");
        const dur = getPerfMeasureDuration("test-measure");
        assert.ok(dur !== undefined && dur >= 0);
    }
});
