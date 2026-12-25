/**
 * RM4 · 统一成员写入、删除标记与变更通知
 *
 * 验收：
 * 1. 双端离线修改成员和偏好，按两种顺序合并：删除项不复活，名册与详情一致，受影响文档逐一刷新；
 * 2. 并发改同一项可看到冲突，不静默覆盖；
 * 3. 成员写入与偏好删除补齐受影响文档 ID；偏好删除保留墓碑，读回退不得复活。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../src/domain/model.ts";
import type { OrgMembership } from "../src/domain/org-membership.ts";

interface OrgFixture {
    organizations: { docId: string; archived: boolean; removed?: boolean }[];
    people: { docId: string }[];
    orgDocIds: string[];
    beforeRoster?: () => void;
    projectionReads: number;
    projectionDocIds: (string[] | undefined)[];
    activeProjections: number;
    maxActiveProjections: number;
    projectionDelay: number;
    dossierCalls: string[];
    reports: Record<string, unknown>;
    createdOrg: { docId: string; profileSaved?: boolean };
    emitted: { topics?: string[]; docIds?: string[] }[];
    prefDocSyncs: string[];
}

const emptyFixture = (): OrgFixture => ({
    organizations: [],
    people: [],
    orgDocIds: [],
    projectionReads: 0,
    projectionDocIds: [],
    activeProjections: 0,
    maxActiveProjections: 0,
    projectionDelay: 5,
    dossierCalls: [],
    reports: {},
    createdOrg: { docId: "" },
    emitted: [],
    prefDocSyncs: [],
});
let fixture: OrgFixture = emptyFixture();
Object.assign(globalThis, { __rm4Fixture: () => fixture });

const moduleSource = (source: string) => ({ shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(source) });
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        const parent = context.parentURL ?? "";
        if (specifier === "siyuan") return moduleSource("export function fetchPost(){ throw new Error('RM4 测试不应访问内核'); }");
        if (parent.endsWith("/src/services/org-member-writes.ts")) {
            if (specifier === "./org") return moduleSource("export async function scanOrganizations(){ return globalThis.__rm4Fixture().organizations; }");
            if (specifier === "./roster") return moduleSource("export function invalidateRoster(){} export async function getRoster(){ const f=globalThis.__rm4Fixture(); f.beforeRoster?.(); return f.people; }");
            if (specifier === "./org-projections") return moduleSource(`
                export async function previewOrganizationProjections(_plugin, _settings, docIds){
                    const f=globalThis.__rm4Fixture();
                    f.projectionReads+=1;
                    f.projectionDocIds.push(docIds ? [...docIds] : undefined);
                    f.activeProjections+=1;
                    f.maxActiveProjections=Math.max(f.maxActiveProjections,f.activeProjections);
                    await new Promise((resolve)=>setTimeout(resolve, f.projectionDelay));
                    f.activeProjections-=1;
                    return { anchorKey:"anchor", sourceSnapshot:"snapshot", targets:(docIds ?? []).map((docId)=>({
                        docId, name:docId, kind:f.orgDocIds.includes(docId)?"organization":"person",
                        attrName:"custom-lvct-test", markdown:"", retryKey:"retry:"+docId, blockers:[],
                        state:"unchanged", existing:[],
                    })) };
                }
                export async function repairOrganizationProjection(_plugin, _settings, _preview, retryKey){
                    return { docId: retryKey.slice("retry:".length), retryKey, status:"unchanged" };
                }
            `);
            if (specifier === "./org-dossier") return moduleSource("export async function syncOrganizationDocSection(_plugin, orgDocId){ globalThis.__rm4Fixture().dossierCalls.push(orgDocId); }");
        }
        if (parent.endsWith("/src/services/org-service.ts")) {
            if (specifier === "./org") return moduleSource(`
                export async function archiveOrganization(){}
                export async function createOrganization(){ return globalThis.__rm4Fixture().createdOrg; }
                export async function getOrganizationProfile(){ return null; }
                export async function listCommonOrgBackground(){ return []; }
                export async function listOrganizationMembers(){ return []; }
                export async function listOrganizationMembersPage(){ return {}; }
                export async function listOrganizationsPage(){ return {}; }
                export async function listOrganizationsWithMembers(){ return []; }
                export async function listPersonOrgMemberships(){ return []; }
                export async function removeOrganization(){}
                export async function removeOrgLinkBlocks(){}
                export async function renameOrganization(){}
                export async function restoreOrganization(){}
                export async function scanOrganizations(){ return []; }
                export async function updateOrganizationProfile(){ return {}; }
            `);
            if (specifier === "./org-query") return moduleSource("export function invalidateOrganizationScan(){}");
            if (specifier === "./organization-writes") return moduleSource("export async function inspectOrganizationOperation(){} export async function listPendingOrganizationOperations(){return [];} export async function resumeOrganizationOperation(){} export async function confirmOrganizationOperationManually(){} export async function abandonOrganizationOperation(){}");
            if (specifier === "./org-member-writes") return moduleSource(`
                export async function deleteOrganizationMember(){ return globalThis.__rm4Fixture().reports.remove; }
                export async function editOrganizationMember(){ return globalThis.__rm4Fixture().reports.update; }
                export async function moveOrganizationMemberWithProjection(){ return globalThis.__rm4Fixture().reports.move; }
                export async function replaceOrganizationMemberWithProjection(){ return globalThis.__rm4Fixture().reports.replace; }
                export async function saveOrganizationMember(){ return globalThis.__rm4Fixture().reports.add; }
                export async function mergeOrganizationsWithProjection(){ return { sourceDocId:"", targetDocId:"", moved:0, convertedToHistory:0, docIds:[], projections:[] }; }
                export async function refreshOrganizationMemberDocuments(_plugin, _settings, docIds){ return { docIds, projections:[] }; }
            `);
            if (specifier === "./lightweight-org") return moduleSource("export async function upgradeLightweightOrgToFormal(){ return { upgraded:false, alreadyUpgraded:true, createdOrg:false, remaining:[] }; }");
            if (specifier === "./org-projections") return moduleSource("export async function previewOrganizationProjections(){} export async function repairOrganizationProjection(){}");
            if (specifier === "../libs/lv-en-wire") return moduleSource("export async function withPreMigrationSnapshot(_options, run){ return run ? run() : undefined; }");
            if (specifier === "../libs/lv-notice-kit") return moduleSource("export const lvSnapshotVault={ runBackupNow: async()=>({}) };");
            if (specifier === "./org-dossier") return moduleSource("export async function syncOrganizationDocSection(){}");
            if (specifier === "../libs/data-events") return moduleSource("export function emitDataChanged(change){ globalThis.__rm4Fixture().emitted.push(change); }");
        }
        if (parent.endsWith("/src/services/social-preference-sync.ts") && specifier === "./doc-section") {
            return moduleSource("export async function syncSocialPreferencesDocSection(_plugin, docId){ globalThis.__rm4Fixture().prefDocSyncs.push(docId); }");
        }
        if (specifier === "../api/client" && parent.endsWith("/src/data/org-membership.ts")) {
            return moduleSource("let n=0; export function newNodeId(){ n+=1; return '2026101800000'+n+'-new0001'; }");
        }
        if (specifier.startsWith(".") && parent.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", parent);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) return { shortCircuit: true, format: "module", source:
            ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText };
        return nextLoad(url, context);
    },
});
test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__rm4Fixture");
});

function memoryPlugin(initial: Record<string, unknown> = {}) {
    const memory = new Map<string, unknown>(Object.entries(structuredClone(initial)));
    let writes = 0;
    const plugin = {
        loadData: async (key: string) => (memory.has(key) ? structuredClone(memory.get(key)) : null),
        saveData: async (key: string, value: unknown) => { writes += 1; memory.set(key, structuredClone(value)); },
        data: {},
    } as unknown as Plugin;
    return { plugin, memory, writes: () => writes };
}

const settings = { notebookId: "nb", avId: "av", dbBlockId: "db" } as ContactsSettings;
const ORG = "20261018000000-orga001";
const ORG2 = "20261018000000-orgb001";
const PERSON = "20261018000000-person1";
const PERSON2 = "20261018000000-person2";
const PERSON3 = "20261018000000-person3";

const membership = (patch: Partial<OrgMembership> = {}): OrgMembership => ({
    id: "20261018000000-member1",
    orgDocId: ORG,
    personDocId: PERSON,
    department: "研发",
    title: "工程师",
    joinedOn: "2024-01-01",
    leftOn: "",
    status: "active",
    ...patch,
});

const preference = (id: string, personDocId = PERSON, content = `偏好 ${id}`, updatedAt = 1000) => ({
    id,
    personDocId,
    category: "dietary" as const,
    content,
    isTaboo: false,
    createdAt: 1000,
    updatedAt,
});

/* ---------------- 偏好：删除墓碑、双端两种顺序、读回退不复活 ---------------- */

test("RM4 偏好：删除保留墓碑，双端两种合并顺序均不复活", async () => {
    const domain = await import("../src/domain/social-preferences.ts");
    const data = await import("../src/data/social-preferences.ts");
    const p1 = preference("spf-1");
    const p2 = preference("spf-2");
    const p3 = preference("spf-3");

    const build = async (items: ReturnType<typeof preference>[], removeId?: string) => {
        const state = memoryPlugin({ [data.PERSON_SOCIAL_PREFERENCES_STORAGE_KEY]: { schemaVersion: 1, preferences: { [PERSON]: items } } });
        if (removeId) await data.removePersonSocialPreference(state.plugin, PERSON, removeId);
        const store = await data.loadSocialPreferencesStore(state.plugin);
        return { ...state, store };
    };

    for (const order of ["B->A", "A->B"] as const) {
        const a = await build([p1, p2], p1.id);
        const b = await build([p1, p2, p3]);
        const incomingA = await data.loadSocialPreferencesStore(a.plugin);
        const incomingB = await data.loadSocialPreferencesStore(b.plugin);
        if (order === "B->A") {
            await data.mergeSocialPreferencesStore(a.plugin, incomingB);
        } else {
            await data.mergeSocialPreferencesStore(b.plugin, incomingA);
        }
        const mergedA = await data.loadSocialPreferencesStore(a.plugin);
        const mergedB = await data.loadSocialPreferencesStore(b.plugin);
        if (order === "B->A") {
            await data.mergeSocialPreferencesStore(b.plugin, mergedA);
        } else {
            await data.mergeSocialPreferencesStore(a.plugin, mergedB);
        }
        const finalA = await data.loadSocialPreferencesStore(a.plugin);
        const finalB = await data.loadSocialPreferencesStore(b.plugin);
        assert.deepEqual(finalA.preferences[PERSON]?.map((item) => item.id), ["spf-2", "spf-3"], order);
        assert.deepEqual(finalB.preferences[PERSON]?.map((item) => item.id), ["spf-2", "spf-3"], order);
        assert.ok(finalA.deletedIds?.includes("spf-1"), order);
        assert.ok(finalB.deletedIds?.includes("spf-1"), order);
        assert.deepEqual(domain.normalizeSocialPreferencesStore(finalA), finalA, order);
    }
});

test("RM4 偏好：整人清除墓碑阻止旧备份复活，读回退不再写回已删除项", async () => {
    const domain = await import("../src/domain/social-preferences.ts");
    const data = await import("../src/data/social-preferences.ts");
    const oldItems = [preference("spf-old-1"), preference("spf-old-2")];
    const a = memoryPlugin({ [data.PERSON_SOCIAL_PREFERENCES_STORAGE_KEY]: { schemaVersion: 1, preferences: { [PERSON]: oldItems } } });
    const b = memoryPlugin({ [data.PERSON_SOCIAL_PREFERENCES_STORAGE_KEY]: { schemaVersion: 1, preferences: { [PERSON]: oldItems } } });
    await data.purgePersonSocialPreferences(a.plugin, PERSON);
    const purged = await data.loadSocialPreferencesStore(a.plugin);
    assert.deepEqual(purged.deletedAll, [PERSON]);
    await data.mergeSocialPreferencesStore(a.plugin, await data.loadSocialPreferencesStore(b.plugin));
    assert.equal((await data.loadSocialPreferencesStore(a.plugin)).preferences[PERSON], undefined);
    await data.mergeSocialPreferencesStore(b.plugin, await data.loadSocialPreferencesStore(a.plugin));
    assert.equal((await data.loadSocialPreferencesStore(b.plugin)).preferences[PERSON], undefined);

    const imported = await data.importPersonSocialPreferences(a.plugin, PERSON, oldItems);
    assert.deepEqual(imported, []);
    assert.equal((await data.loadSocialPreferencesStore(a.plugin)).preferences[PERSON], undefined);

    const removed = memoryPlugin({ [data.PERSON_SOCIAL_PREFERENCES_STORAGE_KEY]: { schemaVersion: 1, preferences: { [PERSON]: [preference("spf-keep"), preference("spf-del")] } } });
    await data.removePersonSocialPreference(removed.plugin, PERSON, "spf-del");
    const visible = await data.importPersonSocialPreferences(removed.plugin, PERSON, [preference("spf-del"), preference("spf-keep")]);
    assert.deepEqual(visible.map((item) => item.id), ["spf-keep"]);
    const store = await data.loadSocialPreferencesStore(removed.plugin);
    assert.deepEqual(store.preferences[PERSON]?.map((item) => item.id), ["spf-keep"]);
    assert.deepEqual(store.deletedIds, ["spf-del"]);
    assert.throws(() => domain.addSocialPreference(store, preference("spf-del")), /已删除|墓碑|删除标记/);
});

test("RM4 偏好：坏墓碑写前整体拒绝，旧库无墓碑可正常读取", async () => {
    const domain = await import("../src/domain/social-preferences.ts");
    const legacy = { schemaVersion: 1, preferences: { [PERSON]: [preference("spf-1")] } };
    assert.deepEqual(domain.normalizeSocialPreferencesStoreForWrite(legacy).deletedIds, undefined);
    for (const bad of [
        { schemaVersion: 1, preferences: {}, deletedIds: "spf-1" },
        { schemaVersion: 1, preferences: {}, deletedIds: [42] },
        { schemaVersion: 1, preferences: {}, deletedIds: ["spf-1", "spf-1"] },
        { schemaVersion: 1, preferences: {}, deletedAll: ["not-a-doc-id"] },
        { schemaVersion: 1, preferences: {}, deletedAll: [PERSON, PERSON] },
    ]) {
        assert.throws(() => domain.normalizeSocialPreferencesStoreForWrite(bad), /删除标记|墓碑/);
    }
});

test("RM4 偏好：合并后逐人刷新详情文档，清除与新增都通知到人", async () => {
    const data = await import("../src/data/social-preferences.ts");
    const sync = await import("../src/services/social-preference-sync.ts");
    const a = memoryPlugin({ [data.PERSON_SOCIAL_PREFERENCES_STORAGE_KEY]: { schemaVersion: 1, preferences: { [PERSON]: [preference("spf-1"), preference("spf-2")] } } });
    fixture = emptyFixture();
    await data.removePersonSocialPreference(a.plugin, PERSON, "spf-1");
    const incoming = {
        schemaVersion: 1 as const,
        preferences: {
            [PERSON]: [preference("spf-2"), preference("spf-3")],
            [PERSON2]: [preference("spf-4", PERSON2)],
        },
    };
    const result = await sync.mergeSocialPreferencesWithDocRefresh(a.plugin, incoming);
    assert.equal(result.merged, 2);
    assert.equal(result.removed, 0);
    assert.deepEqual(new Set(result.docIds), new Set([PERSON, PERSON2]));
    assert.deepEqual(new Set(fixture.prefDocSyncs), new Set([PERSON, PERSON2]));
    const store = await data.loadSocialPreferencesStore(a.plugin);
    assert.deepEqual(store.preferences[PERSON]?.map((item) => item.id), ["spf-2", "spf-3"]);
    assert.deepEqual(store.preferences[PERSON2]?.map((item) => item.id), ["spf-4"]);
});

/* ---------------- 成员写入：共用写锁、冲突、受影响文档 ---------------- */

const orgMembershipData = await import("../src/data/org-membership.ts");

function memberState(members: OrgMembership[]) {
    return memoryPlugin({ [orgMembershipData.ORG_MEMBERSHIP_STORAGE_KEY]: { schemaVersion: 1, memberships: members } });
}

test("RM4 成员：并发写共用写锁串行，同一成员并发修改一笔成功一笔冲突", async () => {
    const writes = await import("../src/services/org-member-writes.ts");
    const state = memberState([membership()]);
    fixture = { ...emptyFixture(), organizations: [{ docId: ORG, archived: false }], people: [{ docId: PERSON }], orgDocIds: [ORG], projectionDelay: 15 };
    const [first, second] = await Promise.allSettled([
        writes.editOrganizationMember(state.plugin, settings, membership().id, { title: "甲" }, membership()),
        writes.editOrganizationMember(state.plugin, settings, membership().id, { title: "乙" }, membership()),
    ]);
    const settled = [first, second];
    assert.equal(settled.filter((entry) => entry.status === "fulfilled").length, 1);
    const rejected = settled.find((entry) => entry.status === "rejected") as PromiseRejectedResult;
    assert.match(String(rejected.reason?.message ?? rejected.reason), /未覆盖新事实|重新读取|变化/);
    assert.equal(state.writes(), 1);
    assert.equal(fixture.dossierCalls.filter((docId) => docId === ORG).length, 1);
    const stored = await orgMembershipData.loadOrgMembershipStore(state.plugin);
    assert.equal(stored.memberships[0].title === "甲" || stored.memberships[0].title === "乙", true);
});

test("RM4 成员：不同成员的写事务也共用写锁，投影与详情刷新不交叠", async () => {
    const writes = await import("../src/services/org-member-writes.ts");
    const secondMember = membership({ id: "20261018000000-member9", personDocId: PERSON2, title: "产品" });
    const state = memberState([membership(), secondMember]);
    fixture = { ...emptyFixture(), organizations: [{ docId: ORG, archived: false }], people: [{ docId: PERSON }, { docId: PERSON2 }], orgDocIds: [ORG], projectionDelay: 20 };
    const [first, second] = await Promise.allSettled([
        writes.editOrganizationMember(state.plugin, settings, membership().id, { title: "甲" }, membership()),
        writes.editOrganizationMember(state.plugin, settings, secondMember.id, { title: "乙" }, secondMember),
    ]);
    assert.equal(first.status, "fulfilled");
    assert.equal(second.status, "fulfilled");
    assert.equal(state.writes(), 2);
    assert.equal(fixture.maxActiveProjections, 1, "两个成员写事务不得同时进入投影修复");
    assert.equal(fixture.dossierCalls.length, 2);
});

test("RM4 成员：调动/替补补齐旧组织、旧人物与详情文档刷新", async () => {
    const writes = await import("../src/services/org-member-writes.ts");
    const state = memberState([membership()]);
    fixture = { ...emptyFixture(), organizations: [{ docId: ORG, archived: false }, { docId: ORG2, archived: false }], people: [{ docId: PERSON }, { docId: PERSON2 }], orgDocIds: [ORG, ORG2] };

    const moved = await writes.moveOrganizationMemberWithProjection(state.plugin, settings, membership().id, ORG2, membership());
    assert.deepEqual(new Set(moved.docIds), new Set([ORG, ORG2, PERSON]));
    assert.deepEqual(new Set(fixture.dossierCalls), new Set([ORG, ORG2]));
    assert.ok(fixture.projectionDocIds.some((ids) => ids && [ORG, ORG2, PERSON].every((docId) => ids.includes(docId))));

    fixture = { ...emptyFixture(), organizations: [{ docId: ORG, archived: false }], people: [{ docId: PERSON }, { docId: PERSON2 }], orgDocIds: [ORG] };
    const replaceState = memberState([membership()]);
    const replaced = await writes.replaceOrganizationMemberWithProjection(replaceState.plugin, settings, {
        formerId: membership().id,
        personDocId: PERSON2,
        joinedOn: "2026-01-01",
        leftOn: "2025-12-31",
    }, membership());
    assert.equal(replaced.membership.status, "active");
    assert.deepEqual(new Set(replaced.docIds), new Set([ORG, PERSON, PERSON2]));
    assert.deepEqual(new Set(fixture.dossierCalls), new Set([ORG]));
    assert.ok(fixture.projectionDocIds.some((ids) => ids && [ORG, PERSON, PERSON2].every((docId) => ids.includes(docId))));
});

test("RM4 成员：双端两种顺序合并，删除项不复活且逐项刷新受影响文档", async () => {
    const writes = await import("../src/services/org-member-writes.ts");
    const keep = membership({ id: "20261018000000-member1" });
    const deleted = membership({ id: "20261018000000-member2", personDocId: PERSON2, title: "将删除" });
    const added = membership({ id: "20261018000000-member3", personDocId: PERSON3, title: "另一端新增" });

    const build = async (members: OrgMembership[], deleteId?: string) => {
        const state = memberState(members);
        if (deleteId) {
            const store = await orgMembershipData.loadOrgMembershipStore(state.plugin);
            await orgMembershipData.removeOrgMembership(state.plugin, deleteId, store.memberships.find((item) => item.id === deleteId));
        }
        return state;
    };

    for (const order of ["B->A", "A->B"] as const) {
        const a = await build([keep, deleted], deleted.id);
        const b = await build([keep, deleted, added]);
        const incomingA = await orgMembershipData.loadOrgMembershipStore(a.plugin);
        const incomingB = await orgMembershipData.loadOrgMembershipStore(b.plugin);
        fixture = { ...emptyFixture(), organizations: [{ docId: ORG, archived: false }], people: [{ docId: PERSON }, { docId: PERSON2 }, { docId: PERSON3 }], orgDocIds: [ORG] };

        if (order === "B->A") {
            const r1 = await writes.mergeOrganizationMembershipsWithRefresh(a.plugin, settings, incomingB, new Set([PERSON, PERSON2, PERSON3]), new Set([ORG]));
            assert.ok(r1.docIds.includes(ORG) && r1.docIds.includes(PERSON3));
            const r2 = await writes.mergeOrganizationMembershipsWithRefresh(b.plugin, settings, await orgMembershipData.loadOrgMembershipStore(a.plugin), new Set([PERSON, PERSON2, PERSON3]), new Set([ORG]));
            assert.ok(r2.docIds.includes(PERSON2), "删除墓碑也必须触发旧组织/人物文档刷新");
        } else {
            await writes.mergeOrganizationMembershipsWithRefresh(b.plugin, settings, incomingA, new Set([PERSON, PERSON2, PERSON3]), new Set([ORG]));
            await writes.mergeOrganizationMembershipsWithRefresh(a.plugin, settings, await orgMembershipData.loadOrgMembershipStore(b.plugin), new Set([PERSON, PERSON2, PERSON3]), new Set([ORG]));
        }
        const finalA = await orgMembershipData.loadOrgMembershipStore(a.plugin);
        const finalB = await orgMembershipData.loadOrgMembershipStore(b.plugin);
        const idsA = finalA.memberships.map((item) => item.id).sort();
        const idsB = finalB.memberships.map((item) => item.id).sort();
        assert.deepEqual(idsA, [keep.id, added.id].sort(), order);
        assert.deepEqual(idsB, [keep.id, added.id].sort(), order);
        assert.ok(finalA.tombstones?.includes(deleted.id), order);
        assert.ok(finalB.tombstones?.includes(deleted.id), order);
        assert.ok(fixture.dossierCalls.every((docId) => docId === ORG), order);
    }
});

/* ---------------- 通知：org-service 必须带齐受影响文档 ID ---------------- */

test("RM4 通知：成员增删改调动替补都带齐受影响文档 ID", async () => {
    const { OrganizationService } = await import("../src/services/org-service.ts");
    const { createLifecycleToken } = await import("../src/domain/lifecycle.ts");
    const token = createLifecycleToken();
    const service = new OrganizationService({ plugin: {} as Plugin, settings, lifecycleToken: token, isLifecycleActive: () => true });
    const report = { membership: membership(), fact: "verified", projections: [], docIds: [ORG, PERSON, PERSON2] };
    fixture = { ...emptyFixture(), reports: { add: report, remove: report, update: report, move: report, replace: report } };

    const calls: [string, () => Promise<unknown>][] = [
        ["add", () => service.addOrganizationMember(ORG, PERSON, { title: "工程师" })],
        ["remove", () => service.removeOrganizationMember(membership().id, membership())],
        ["update", () => service.updateOrganizationMember(membership().id, { title: "负责人" }, membership())],
        ["move", () => service.moveOrganizationMember(membership().id, ORG2, membership())],
        ["replace", () => service.replaceOrganizationMember(membership().id, PERSON2, { joinedOn: "2026-01-01", leftOn: "2025-12-31" }, membership())],
    ];
    for (const [name, run] of calls) {
        fixture.emitted = [];
        await run();
        const emitted = fixture.emitted.at(-1);
        assert.ok(emitted, name);
        assert.deepEqual(new Set(emitted.docIds), new Set([ORG, PERSON, PERSON2]), name);
        assert.ok(emitted.topics?.includes("memberships"), name);
    }

    fixture.emitted = [];
    fixture.createdOrg = { docId: ORG2 };
    await service.createOrganization("新组织");
    assert.deepEqual(fixture.emitted.at(-1)?.docIds, [ORG2]);
    fixture.emitted = [];
    await service.saveOrganizationProfile(ORG, { name: "组织" } as never);
    assert.deepEqual(fixture.emitted.at(-1)?.docIds, [ORG]);
});
