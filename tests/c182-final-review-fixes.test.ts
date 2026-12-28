/**
 * topic#182 终审阻断修复回归（7 项跨波 P1）：
 * 1. 合并提醒暂缓完整键迁移多条纪念日 + 次级孤儿清理（见 contact-write-services.test.ts）
 * 2. 三处跨插件解析禁止 `?? candidates[0]` 回退到无关插件
 * 3. updateOccasion 取消自动派生不删旧互动；batch append 失败保留旧互动（见 c182-wb-graph-occ.test.ts）
 * 4. 跨分包关闭守卫按所属宿主面板绑定，Workbench 根可感知分包脏态、无关 LvctDialog 不误吞
 * 5. 首页右栏速记透传 date/direction + clearOnSuccess
 * 6. QuickRecordDialog/PersonDetail 透传忌口红线 isTaboo
 * 7. mergeOrganizations 归档失败仍刷新投影并广播事件
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const moduleSource = (source: string) => ({
    shortCircuit: true,
    url: "data:text/javascript," + encodeURIComponent(source),
});
const ORG_STUBS: Record<string, string> = {
    "./org": `
        const f = () => globalThis.__c1ReviewOrgFixture;
        export async function archiveOrganization(...args) { return f().archive(...args); }
        export async function scanOrganizations() { return f().scan(); }
        export async function createOrganization() { return {}; }
        export async function getOrganizationProfile() { return null; }
        export async function listCommonOrgBackground() { return []; }
        export async function listOrganizationMembers() { return []; }
        export async function listOrganizationMembersPage() { return { items: [], total: 0, hasMore: false }; }
        export async function listOrganizationsPage() { return { organizations: [], total: 0, hasMore: false }; }
        export async function listOrganizationsWithMembers() { return []; }
        export async function listPersonOrgMemberships() { return []; }
        export async function removeOrganization() { return {}; }
        export async function removeOrgLinkBlocks() { return []; }
        export async function renameOrganization() {}
        export async function restoreOrganization() {}
        export async function updateOrganizationProfile() { return {}; }
    `,
    "./organization-writes": `
        export async function abandonOrganizationOperation() { return null; }
        export async function confirmOrganizationOperationManually() { return null; }
        export async function inspectOrganizationOperation() { return null; }
        export async function listPendingOrganizationOperations() { return []; }
        export async function resumeOrganizationOperation() { return null; }
    `,
    "./org-member-writes": `
        const f = () => globalThis.__c1ReviewOrgFixture;
        export async function mergeOrganizationsWithProjection(...args) { return f().merge(...args); }
        export async function refreshOrganizationMemberDocuments(...args) { return f().refresh(...args); }
        export async function deleteOrganizationMember() { return {}; }
        export async function editOrganizationMember() { return {}; }
        export async function moveOrganizationMemberWithProjection() { return {}; }
        export async function replaceOrganizationMemberWithProjection() { return {}; }
        export async function saveOrganizationMember() { return {}; }
    `,
    "./lightweight-org": `export async function upgradeLightweightOrgToFormal() { return {}; }`,
    "./org-projections": `
        export async function previewOrganizationProjections() { return { targets: [] }; }
        export async function repairOrganizationProjection() { return { status: "unchanged" }; }
    `,
    "../libs/lv-en-wire": `export async function withPreMigrationSnapshot(_p, _s, _n, fn) { return typeof fn === "function" ? fn() : null; }`,
    "../libs/lv-notice-kit": `export const lvSnapshotVault = { async runBackupNow() { return null; } };`,
    "./org-dossier": `export async function syncOrganizationDocSection() {}`,
    "../libs/data-events": `export function emitDataChanged(...args) { globalThis.__c1ReviewOrgFixture.emit(args); }`,
    "./org-query": `export function invalidateOrganizationScan() {}`,
};

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return moduleSource(
                "export function fetchPost(route,body,callback,_headers,failure){Promise.resolve().then(()=>globalThis.__c1ReviewRequest?.(route,body) ?? {code:0,msg:'',data:null}).then(callback,failure);}\n"
                + "export function fetchSyncPost(route,body){return Promise.resolve({code:0,msg:'',data:null});}\n"
                + "export function getFrontend(){return 'desktop';}\n"
                + "export class Plugin {}\n",
            );
        }
        if (context.parentURL?.endsWith("/src/services/org-service.ts") && ORG_STUBS[specifier]) {
            return moduleSource(ORG_STUBS[specifier]);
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
test.after(() => {
    hooks.deregister();
    delete (globalThis as any).__c1ReviewOrgFixture;
});

const { createOccasion, updateOccasion, deleteOccasion } = await import("../src/services/occasions.ts");
const { createRelationGraphHostBridge } = await import("../src/components/graph/graph-host-bridge.ts");
const { selectRemoteGuardItems } = await import("../src/components/close-guard.ts");

test("终审修复 2：无 siyuan-contacts 插件时不回退到无关插件，relations 源不再含 candidates[0] 回退", async () => {
    let otherCalls = 0;
    const other = {
        name: "unrelated-plugin",
        async loadData() { otherCalls += 1; return { schemaVersion: 1, dismissals: [], records: [] }; },
        async saveData() { otherCalls += 1; },
    };
    const previousWindow = (globalThis as any).window;
    try {
        (globalThis as any).window = { siyuan: { ws: { app: { plugins: [other] } } } };
        await assert.rejects(() => deleteOccasion(undefined, "missing-occasion"), /人脉插件实例尚未就绪/);
        const bridge = createRelationGraphHostBridge();
        await assert.rejects(async () => bridge.loadRelationEdgeMeta(), /宿主插件尚未就绪/);
        assert.equal(otherCalls, 0, "找不到 siyuan-contacts 时不得读写无关插件存储");
    } finally {
        (globalThis as any).window = previousWindow;
    }
    for (const rel of ["src/services/occasions.ts", "src/services/relations.ts", "src/components/graph/graph-host-bridge.ts"]) {
        const src = read(rel);
        assert.doesNotMatch(src, /\?\?\s*candidates\[0\]/, `${rel} 不得保留 ?? candidates[0] 跨插件误写回退`);
        assert.match(src, /name === "siyuan-contacts"/);
    }
});

test("终审修复 4：关闭守卫 remote guard 按宿主容器归属作用域，Workbench root 不漏、无关 LvctDialog 不串弹", () => {
    const settingsItem = { busy: () => false, dirty: () => true, changes: () => ["settings draft"] };
    const dialogItem = { busy: () => false, dirty: () => true, changes: () => ["dialog draft"] };
    let panelA: any;
    const makeOwner = (ownerDialogPanel: any) => ({
        isConnected: true,
        closest: (selector: string) => (selector === ".lvct-dialog-panel" ? ownerDialogPanel : null),
    });
    const settingsOwner = makeOwner(null);
    const dialogOwner = makeOwner(null);
    panelA = { contains: (node: any) => node === dialogOwner };
    dialogOwner.closest = (selector: string) => (selector === ".lvct-dialog-panel" ? panelA : null);
    const workbenchPanel = { contains: (node: any) => node === settingsOwner || node === dialogOwner };
    const panelB = { contains: () => false };
    const g = globalThis as any;
    const previousItems = g.__lvctCloseGuardRemoteItems;
    const previousOwners = g.__lvctCloseGuardRemoteOwners;
    g.__lvctCloseGuardRemoteItems = new Set([settingsItem, dialogItem]);
    g.__lvctCloseGuardRemoteOwners = new Map([
        [settingsItem, settingsOwner],
        [dialogItem, dialogOwner],
    ]);
    try {
        assert.deepEqual(selectRemoteGuardItems(workbenchPanel, "root"), [settingsItem], "Workbench 根作用域应感知低分包设置页脏态且不吞弹窗内项");
        assert.deepEqual(selectRemoteGuardItems(panelA, "panel"), [dialogItem], "所属 LvctDialog 只收本容器内的远端守卫");
        assert.deepEqual(selectRemoteGuardItems(panelB, "panel"), [], "无关 LvctDialog 不得全局吞入其它弹窗/分包的远端守卫");
        assert.deepEqual(new Set(selectRemoteGuardItems(panelA, "all")), new Set([settingsItem, dialogItem]));
    } finally {
        if (previousItems === undefined) delete g.__lvctCloseGuardRemoteItems;
        else g.__lvctCloseGuardRemoteItems = previousItems;
        if (previousOwners === undefined) delete g.__lvctCloseGuardRemoteOwners;
        else g.__lvctCloseGuardRemoteOwners = previousOwners;
    }
    const workbench = read("src/components/Workbench.svelte");
    assert.match(workbench, /createCloseScope\(\(\) => workbenchElement, \{ remote: "root" \}\)/);
    const lazy = read("src/components/LazyContactsLowFreq.svelte");
    assert.match(lazy, /withRemoteGuardOwner\(target, \(\) => mod\.mount\(target, buildChunkProps\(\)\)\)/);
    assert.match(lazy, /withRemoteGuardOwner\(mountTarget, \(\) => mountedHandle\?\.update\?\.\(nextProps\)\)/);
    const lvDialog = read("src/components/LvctDialog.svelte");
    assert.match(lvDialog, /createCloseScope\(\(\) => panel\)/);
});

test("终审修复 3：updateOccasion 取消自动派生不删既有互动，批量追加失败也不清空旧事件", async () => {
    const A = "20260101000000-aaaaaaa";
    const B = "20260102000000-bbbbbbb";
    const memory = new Map<string, unknown>();
    const plugin = {
        async loadData(key: string) { return memory.has(key) ? structuredClone(memory.get(key)) : null; },
        async saveData(key: string, value: unknown) { memory.set(key, structuredClone(value)); },
    } as any;
    const occasion = await createOccasion(plugin, {
        title: "版本活动",
        type: "meal",
        date: "2026-12-01",
        attendees: [{ personDocId: A, name: "甲", role: "guest" }, { personDocId: B, name: "乙", role: "host" }],
        note: "初始",
    });
    const interactionKey = "interaction-events.json";
    const before = structuredClone((memory.get(interactionKey) as any).events);
    assert.equal(before.length, 2);

    // 取消勾选自动派生：旧互动原样保留（不删除、不写墓碑）
    await updateOccasion(plugin, occasion.id, {
        title: "不派生",
        attendees: [{ personDocId: A, name: "甲", role: "host" }],
        deriveInteractions: false,
    }, { syncInteractions: false, syncDocument: false });
    assert.deepEqual((memory.get(interactionKey) as any).events, before);
    assert.deepEqual((memory.get(interactionKey) as any).tombstones, []);

    // 批量追加新事件失败：旧派生互动必须完整保留
    const failing = {
        loadData: plugin.loadData,
        async saveData(key: string, value: unknown) {
            if (key === interactionKey) throw new Error("模拟批量追加失败");
            memory.set(key, structuredClone(value));
        },
    } as any;
    await assert.rejects(() => updateOccasion(failing, occasion.id, {
        title: "追加失败",
        attendees: [{ personDocId: A, name: "甲", role: "host" }],
    }, { syncInteractions: true, syncDocument: false }), /模拟批量追加失败/);
    assert.deepEqual((memory.get(interactionKey) as any).events, before);
    assert.deepEqual((memory.get(interactionKey) as any).tombstones, []);
});

test("终审修复 5：首页右栏速记透传生效日期/方向并成功后清空", () => {
    const dashboard = read("src/components/dashboard/DashboardView.svelte");
    assert.match(dashboard, /<QuickRecordComposer[\s\S]{0,700}clearOnSuccess=\{true\}[\s\S]{0,700}inputWrapClass="lvct-dash__rail-input-row"/);
    assert.match(dashboard, /facade\.recordInteraction\(payload\.person\.docId, payload\.note\.trim\(\) \|\| undefined, payload\.type, \{[^}]*occurredAt[^}]*\(payload\.direction \? \{ direction: payload\.direction \} : \{\}\)/);
});

test("终审修复 6：QuickRecordDialog 与 PersonDetail 透传忌口红线 isTaboo", () => {
    const quickDialog = read("src/components/people/QuickRecordDialog.svelte");
    assert.match(quickDialog, /appendPersonFact\(plugin, payload\.person\.docId, \{[\s\S]{0,300}payload\.factCategory === "preference" && payload\.isTaboo \? \{ isTaboo: true \} : \{\}/);

    const detail = read("src/components/people/PersonDetail.svelte");
    assert.equal((detail.match(/bind:isTaboo=\{detailFactIsTaboo\}/g) ?? []).length, 1, "概览改为纯浏览后由活动页 Composer 绑定忌口状态");
    assert.match(detail, /detailFactIsTaboo = payload\.factCategory === "preference" && Boolean\(payload\.isTaboo\)/);
    assert.match(detail, /detailFactCategory === "preference" && detailFactIsTaboo \? \{ isTaboo: true \} : \{\}/);
});

test("终审修复 7：mergeOrganizations 副组织归档抛错后仍刷新受影响投影并广播事件", async () => {
    const emitted: any[][] = [];
    let refreshCalls = 0;
    const fixture = {
        scan: async () => [{ docId: "source", name: "旧组织", archived: false }],
        archive: async () => { throw new Error("模拟归档失败"); },
        merge: async () => ({
            sourceDocId: "source",
            targetDocId: "target",
            moved: 2,
            convertedToHistory: 1,
            docIds: ["doc1"],
            projections: [],
        }),
        refresh: async (_plugin: unknown, _settings: unknown, docIds: readonly string[]) => {
            refreshCalls += 1;
            return { docIds: [...docIds, "doc2"], projections: [{ docId: "doc1" }, { docId: "doc2" }] };
        },
        emit: (args: any[]) => emitted.push(args),
    };
    (globalThis as any).__c1ReviewOrgFixture = fixture;
    const { OrganizationService } = await import("../src/services/org-service.ts");
    const service = new OrganizationService({
        plugin: {} as any,
        settings: {} as any,
        lifecycleToken: {} as any,
        isLifecycleActive: () => true,
    });
    await assert.rejects(
        () => service.mergeOrganizations("source", "target"),
        /成员已迁移 2 条，但归档副组织失败：模拟归档失败/,
    );
    assert.equal(refreshCalls, 1, "归档失败后必须刷新受影响文档投影");
    assert.ok(emitted.length >= 1, "归档失败后必须广播刷新事件");
    const payload = emitted.at(-1)?.[0];
    assert.deepEqual(payload?.topics, ["organizations", "memberships", "people"]);
    assert.deepEqual(payload?.docIds, ["doc1", "doc2"], "事件应携带刷新后的文档范围");
});

test("终审修复 P2-6：mergeOrganizations 在 scanOrganizations 抛错且刷新投影也抛错时保留原始主异常并广播事件", async () => {
    const emitted: any[][] = [];
    let archiveCalls = 0;
    const fixture = {
        scan: async () => { throw new Error("模拟扫描主异常"); },
        archive: async () => { archiveCalls += 1; },
        merge: async () => ({
            sourceDocId: "source",
            targetDocId: "target",
            moved: 1,
            convertedToHistory: 0,
            docIds: ["doc1"],
            projections: [],
        }),
        refresh: async () => { throw new Error("模拟刷新次异常"); },
        emit: (args: any[]) => emitted.push(args),
    };
    (globalThis as any).__c1ReviewOrgFixture = fixture;
    const { OrganizationService } = await import("../src/services/org-service.ts");
    const service = new OrganizationService({
        plugin: {} as any,
        settings: {} as any,
        lifecycleToken: {} as any,
        isLifecycleActive: () => true,
    });
    await assert.rejects(
        () => service.mergeOrganizations("source", "target"),
        /模拟扫描主异常/,
        "finally 中的刷新投影异常不得覆盖 scanOrganizations 前置主异常",
    );
    assert.equal(archiveCalls, 0);
    assert.ok(emitted.length >= 1, "主异常场景仍应广播刷新事件");
    const payload = emitted.at(-1)?.[0];
    assert.deepEqual(payload?.topics, ["organizations", "memberships", "people"]);
    assert.deepEqual(payload?.docIds, ["doc1"]);
});
