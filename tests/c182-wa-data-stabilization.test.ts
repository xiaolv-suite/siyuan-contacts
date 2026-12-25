/**
 * topic#182 A1 数据止血与生命周期闭环回归：
 * - 关系边元数据端点有序 / directionOwnerDocId / fail-closed 读与严格写 / 删边 / 合并重写 / 迁移包现状优先；
 * - 回收站恢复合并复用全量引擎、保留去向标记防空壳、解绑失败撤回脏快照；
 * - 合并引擎全量漏迁项与 relatedItemIds 不覆写；
 * - 组织 Logo 加密本准入顺序、部门级联延后到保存成功之后；
 * - 跨插件 externalRef 稳定与对账队列超限显式报错、flush 全程持锁。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export function fetchPost(){throw new Error('C182 测试不应访问内核');}\n"
                    + "export function fetchSyncPost(){throw new Error('C182 测试不应访问内核');}\n"
                    + "export function getFrontend(){return 'desktop';}\n",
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

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const {
    RELATION_META_STORAGE_KEY,
    emptyRelationEdgeMetaStore,
    normalizeRelationEdgeMetaStore,
    normalizeRelationEdgeMetaStoreForWrite,
    relationEdgeKey,
    upsertRelationEdgeMeta,
} = await import("../src/domain/relation-meta.ts");
const {
    loadRelationEdgeMeta,
    loadRelationEdgeMetaStore,
    mergeRelationEdgeMetaStore,
    migrateRelationEdgeMetaForMerge,
    removeRelationEdgeMeta,
    saveRelationEdgeMeta,
} = await import("../src/services/relation-meta.ts");
const { StoreIntegrityError } = await import("../src/domain/store-integrity.ts");
const { exportMigrationBundle, previewMigrationImport, importMigrationBundle } = await import("../src/services/migration-bundle.ts");
const { buildDefaultMergePlan, resolveMergePlan, validateMergePlan } = await import("../src/domain/duplicate-merge.ts");
const { emptyDraft } = await import("../src/domain/person.ts");

const A = "20260101000000-aaaaaaa";
const B = "20260102000000-bbbbbbb";
const C = "20260103000000-ccccccc";
const D = "20260104000000-ddddddd";
const E = "20260105000000-eeeeeee";

function mockPlugin(initial: Record<string, unknown> = {}) {
    const memory = new Map<string, unknown>(Object.entries(initial));
    const saves: string[] = [];
    return {
        memory,
        saves,
        async loadData(key: string) {
            return memory.has(key) ? structuredClone(memory.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            saves.push(key);
            memory.set(key, structuredClone(value));
        },
    } as any;
}

test("C182 合并计划农历校验：透传所选方 lunarLeap，非法闰月与自定义农历显式报错", () => {
    const pri = {
        ...emptyDraft(),
        docId: A,
        itemId: "item-pri",
        name: "甲",
        birthday: "1990-05-01",
        isLunar: true,
        lunarLeap: true,
        relatedItemIds: [],
    };
    const secInvalidLeap = {
        ...emptyDraft(),
        docId: B,
        itemId: "item-sec",
        name: "乙",
        birthday: "1992-04-05",
        isLunar: true,
        lunarLeap: true,
        relatedItemIds: [],
    };
    // 选择次人物生日：历法与闰月跟随次人物；1992 无闰 4 月必须判非法而不是静默丢失闰月标记
    const invalidPlan = buildDefaultMergePlan(pri, secInvalidLeap);
    invalidPlan.fields.birthday = { choice: "secondary" };
    assert.ok(validateMergePlan(invalidPlan).some((message) => message.includes("没有对应的闰月")));
    assert.throws(() => resolveMergePlan(invalidPlan), /没有对应的闰月/);

    // 主人物合法闰 5 月：默认选主人物通过且透传 lunarLeap
    const validPlan = buildDefaultMergePlan(pri, { ...secInvalidLeap, isLunar: false, lunarLeap: false, birthday: "1992-06-06" });
    assert.deepEqual(validateMergePlan(validPlan), []);
    const resolved = resolveMergePlan(validPlan);
    assert.equal(resolved.draft.birthday, "1990-05-01");
    assert.equal(resolved.draft.isLunar, true);
    assert.equal(resolved.draft.lunarLeap, true);

    // 自定义日期：旧调用方默认按公历校验且 lunarLeap=false；显式声明农历/闰月才参与并校验
    const customSolar = buildDefaultMergePlan(pri, secInvalidLeap);
    customSolar.fields.birthday = { choice: "custom", customValue: "1992-04-05" };
    assert.deepEqual(validateMergePlan(customSolar), []);
    assert.equal(resolveMergePlan(customSolar).draft.isLunar, false);
    assert.equal(resolveMergePlan(customSolar).draft.lunarLeap, false);
    const customLunarInvalid = buildDefaultMergePlan(pri, secInvalidLeap);
    customLunarInvalid.fields.birthday = {
        choice: "custom",
        customValue: "1992-04-05",
        customIsLunar: true,
        customLunarLeap: true,
    };
    assert.ok(validateMergePlan(customLunarInvalid).some((message) => message.includes("没有对应的闰月")));
});

test("C182 关系边元数据：端点字典序、方向归属校验、清空删边、版本/结构 fail-closed", () => {
    assert.equal(relationEdgeKey(A, B), relationEdgeKey(B, A));
    const key = relationEdgeKey(A, B);

    const directed = upsertRelationEdgeMeta(emptyRelationEdgeMetaStore(), {
        sourceDocId: B,
        targetDocId: A,
        type: "mentor",
        closeness: "close",
        directionOwnerDocId: B,
        note: "  师徒关系  ",
        updatedAt: 1000,
    });
    assert.deepEqual(directed.edges[key], {
        sourceDocId: A,
        targetDocId: B,
        type: "mentor",
        closeness: "close",
        note: "师徒关系",
        directionOwnerDocId: B,
        updatedAt: 1000,
    });
    assert.deepEqual(normalizeRelationEdgeMetaStore(JSON.parse(JSON.stringify(directed))), directed);

    // 非法方向归属（非端点）与非法引荐人（端点）均丢弃
    const invalidOwner = normalizeRelationEdgeMetaStore({
        schemaVersion: 1,
        edges: { [key]: { sourceDocId: A, targetDocId: B, type: "friend", directionOwnerDocId: C, introducerDocId: A } },
    });
    assert.equal(invalidOwner.edges[key]?.directionOwnerDocId, undefined);
    assert.equal(invalidOwner.edges[key]?.introducerDocId, undefined);

    // 清空全部有效字段 → 删边
    const cleared = upsertRelationEdgeMeta(directed, { sourceDocId: A, targetDocId: B, note: "" });
    assert.equal(cleared.edges[key], undefined);

    // 展示读容忍坏条目但版本/结构不兼容必须抛错；写入读对任何坏条目/重复端点都 fail-closed
    assert.deepEqual(normalizeRelationEdgeMetaStore({ schemaVersion: 1, edges: { bad: { sourceDocId: "bad" } } }), emptyRelationEdgeMetaStore());
    assert.throws(() => normalizeRelationEdgeMetaStore({ schemaVersion: 2, edges: {} }), StoreIntegrityError);
    assert.throws(() => normalizeRelationEdgeMetaStore({ schemaVersion: 1, edges: [] }), StoreIntegrityError);
    assert.throws(
        () => normalizeRelationEdgeMetaStoreForWrite({ schemaVersion: 1, edges: { bad: { sourceDocId: A, targetDocId: A, type: "friend" } } }),
        StoreIntegrityError,
    );
    assert.throws(
        () => normalizeRelationEdgeMetaStoreForWrite({ schemaVersion: 1, edges: { [key]: { sourceDocId: A, targetDocId: B, type: "unknown" } } }),
        StoreIntegrityError,
    );
    assert.throws(
        () => normalizeRelationEdgeMetaStoreForWrite({
            schemaVersion: 1,
            edges: {
                [key]: { sourceDocId: A, targetDocId: B, type: "friend" },
                [`${B}~${A}`]: { sourceDocId: B, targetDocId: A, type: "friend" },
            },
        }),
        StoreIntegrityError,
    );
});

test("C182 关系边服务：严格写读不覆盖坏库、删除幂等、合并重写与现状优先", async () => {
    const plugin = mockPlugin();
    const saved = await saveRelationEdgeMeta(plugin, {
        sourceDocId: B,
        targetDocId: A,
        type: "mentor",
        directionOwnerDocId: B,
        note: "导师",
    });
    assert.equal(saved?.sourceDocId, A);
    assert.equal(saved?.targetDocId, B);
    assert.equal(saved?.directionOwnerDocId, B);
    const stored = await loadRelationEdgeMeta(plugin);
    assert.equal(stored[relationEdgeKey(A, B)]?.type, "mentor");
    assert.equal(await removeRelationEdgeMeta(plugin, B, A), true);
    assert.equal(await removeRelationEdgeMeta(plugin, A, B), false, "重复删除幂等");
    assert.deepEqual((await loadRelationEdgeMetaStore(plugin)).edges, {});

    // 坏库 fail-closed：不得静默清空后写回
    const broken = mockPlugin({ [RELATION_META_STORAGE_KEY]: { schemaVersion: 2, edges: {} } });
    await assert.rejects(() => loadRelationEdgeMetaStore(broken), StoreIntegrityError);
    await assert.rejects(() => saveRelationEdgeMeta(broken, { sourceDocId: A, targetDocId: B, note: "x" }), StoreIntegrityError);
    await assert.rejects(() => removeRelationEdgeMeta(broken, A, B), StoreIntegrityError);
    assert.equal(broken.saves.length, 0, "坏库拒绝写入，绝不静默覆盖");

    // 合并迁移：次人物端点/引荐人/方向归属改写到主人物；自环剔除；主人物现状优先补缺失字段
    const seed = {
        schemaVersion: 1,
        edges: {
            [relationEdgeKey(A, C)]: {
                sourceDocId: A,
                targetDocId: C,
                type: "friend",
                note: "主人优先",
                updatedAt: 100,
            },
            [relationEdgeKey(B, C)]: {
                sourceDocId: B,
                targetDocId: C,
                closeness: "close",
                note: "次人物",
                updatedAt: 200,
            },
            [relationEdgeKey(A, B)]: {
                sourceDocId: A,
                targetDocId: B,
                type: "mentor",
                directionOwnerDocId: A,
                note: "自环边",
                updatedAt: 50,
            },
            [relationEdgeKey(B, D)]: {
                sourceDocId: B,
                targetDocId: D,
                type: "client",
                directionOwnerDocId: B,
                updatedAt: 30,
            },
            [relationEdgeKey(C, D)]: {
                sourceDocId: C,
                targetDocId: D,
                type: "classmate",
                introducerDocId: B,
                updatedAt: 20,
            },
            [relationEdgeKey(C, E)]: {
                sourceDocId: C,
                targetDocId: E,
                type: "friend",
                updatedAt: 10,
            },
        },
    };
    const mergedPlugin = mockPlugin({ [RELATION_META_STORAGE_KEY]: seed });
    const migratedCount = await migrateRelationEdgeMetaForMerge(mergedPlugin, A, B);
    assert.equal(migratedCount, 3, "碰撞合并 1 + 改向边 1 + 引荐人重写 1");
    const mergedEdges = (await loadRelationEdgeMetaStore(mergedPlugin)).edges;
    assert.equal(mergedEdges[relationEdgeKey(A, C)]?.type, "friend", "主人物已有类型优先");
    assert.equal(mergedEdges[relationEdgeKey(A, C)]?.closeness, "close", "缺失字段由迁移边补齐");
    assert.equal(mergedEdges[relationEdgeKey(A, C)]?.note, "主人优先", "主人物已有备注优先");
    assert.equal(mergedEdges[relationEdgeKey(A, C)]?.updatedAt, 200);
    assert.equal(mergedEdges[relationEdgeKey(A, B)], undefined, "合并后自环边剔除");
    assert.equal(mergedEdges[relationEdgeKey(A, D)]?.directionOwnerDocId, A, "方向归属次人物改写为主人物");
    assert.equal(mergedEdges[relationEdgeKey(C, D)]?.introducerDocId, A, "引荐人次人物改写为主人物");
    assert.equal(mergedEdges[relationEdgeKey(C, E)]?.type, "friend", "无关边保持");
    assert.deepEqual(mergedEdges[relationEdgeKey(C, E)], seed.edges[relationEdgeKey(C, E)]);

    // 迁移包恢复：只补本机缺失键，不覆盖本机已有补充信息；坏包拒绝导入
    const local = mockPlugin({
        [RELATION_META_STORAGE_KEY]: {
            schemaVersion: 1,
            edges: { [relationEdgeKey(A, B)]: { sourceDocId: A, targetDocId: B, type: "friend", note: "本机保留" } },
        },
    });
    const incoming = {
        schemaVersion: 1,
        edges: {
            [relationEdgeKey(A, B)]: { sourceDocId: A, targetDocId: B, type: "friend", note: "远端不覆盖" },
            [relationEdgeKey(C, D)]: { sourceDocId: C, targetDocId: D, type: "client", closeness: "normal" },
        },
    };
    assert.equal(await mergeRelationEdgeMetaStore(local, incoming), 1);
    const localEdges = (await loadRelationEdgeMetaStore(local)).edges;
    assert.equal(localEdges[relationEdgeKey(A, B)]?.note, "本机保留");
    assert.equal(localEdges[relationEdgeKey(C, D)]?.type, "client");
    await assert.rejects(
        () => mergeRelationEdgeMetaStore(local, { schemaVersion: 2, edges: incoming.edges }),
        StoreIntegrityError,
    );
    assert.equal((await loadRelationEdgeMetaStore(local)).edges[relationEdgeKey(A, B)]?.note, "本机保留");
});

test("C182 迁移包与跨机快照：relationEdgeMeta 导出/预览/现状优先恢复，坏包拒绝", async () => {
    const source = mockPlugin({
        [RELATION_META_STORAGE_KEY]: {
            schemaVersion: 1,
            edges: {
                [relationEdgeKey(A, B)]: { sourceDocId: A, targetDocId: B, type: "friend", note: "来自A" },
                [relationEdgeKey(C, D)]: { sourceDocId: C, targetDocId: D, type: "mentor", directionOwnerDocId: D },
            },
        },
    });
    const text = await exportMigrationBundle(source);
    const parsed = JSON.parse(text);
    assert.equal(Object.keys(parsed.modules.relationEdgeMeta.edges).length, 2, "迁移包必须包含关系边补充信息");
    const preview = previewMigrationImport(text).find((item: any) => item.key === "relationEdgeMeta");
    assert.ok(preview);
    assert.equal(preview.count, 2);

    const target = mockPlugin({
        [RELATION_META_STORAGE_KEY]: {
            schemaVersion: 1,
            edges: { [relationEdgeKey(A, B)]: { sourceDocId: A, targetDocId: B, type: "friend", note: "本机保留" } },
        },
    });
    const result = await importMigrationBundle(target, text);
    assert.deepEqual(result.failed, []);
    const module = result.modules.find((entry: any) => entry.key === "relationEdgeMeta");
    assert.equal(module?.merged, 1);
    const targetEdges = (await loadRelationEdgeMetaStore(target)).edges;
    assert.equal(targetEdges[relationEdgeKey(A, B)]?.note, "本机保留");
    assert.equal(targetEdges[relationEdgeKey(C, D)]?.type, "mentor");

    const badBundle = JSON.stringify({
        schemaVersion: 1,
        storageKey: "lvct-migration-bundle",
        modules: {
            relationEdgeMeta: {
                schemaVersion: 2,
                edges: { [relationEdgeKey(A, B)]: { sourceDocId: A, targetDocId: B, type: "friend" } },
            },
        },
    });
    assert.throws(() => previewMigrationImport(badBundle), /关系边补充信息模块格式或版本不兼容/);
    await assert.rejects(() => importMigrationBundle(target, badBundle), /关系边补充信息模块格式或版本不兼容/);

    const badEdgeBundle = JSON.stringify({
        schemaVersion: 1,
        storageKey: "lvct-migration-bundle",
        modules: {
            relationEdgeMeta: {
                schemaVersion: 1,
                edges: { [relationEdgeKey(A, B)]: { sourceDocId: A, targetDocId: A, type: "friend" } },
            },
        },
    });
    assert.throws(() => previewMigrationImport(badEdgeBundle), StoreIntegrityError);
    await assert.rejects(() => importMigrationBundle(target, badEdgeBundle), StoreIntegrityError);
});

test("C182 源码守卫：回收站合并/撤回、合并漏迁修复、组织 Logo 准入与跨插件稳定 ref", () => {
    const trash = read("src/services/trash.ts");
    const removal = read("src/services/trash-removal.ts");
    assert.match(trash, /mergeContactRecords\(plugin, settings, mergePlan\)/);
    assert.match(trash, /await markTrashEntryMergedUnlocked\(plugin, entry\.id, target\.docId\)/);
    assert.match(trash, /if \(entry\.mergedIntoDocId\)[\s\S]{0,400}cancelled: true/);
    assert.ok(!trash.includes('import("./duplicate-merge.ts")'), "恢复合并必须静态导入，禁止运行期动态 import");
    assert.match(removal, /const previousTrash = await loadTrashStoreStrict\(plugin\)/);
    assert.match(removal, /withdrawDirtyTrashSnapshots\(plugin, settings, \[person\], previousTrash\)/);
    assert.match(removal, /saveTrashStoreSnapshotUnlocked\(plugin, \{/);

    const merge = read("src/services/duplicate-merge.ts");
    assert.match(merge, /relatedItemIds: mergedPerson\.relatedItemIds/);
    assert.match(merge, /withStoreLock\(`person-occupations:\$\{primary\.docId\}`/);
    assert.match(merge, /withStoreLock\(`lightweight-org:\$\{primary\.docId\}`/);
    assert.match(merge, /migrateRelationEdgeMetaForMerge\(plugin, primary\.docId, secondary\.docId\)/);
    assert.match(merge, /loadPersonNote\(secondary\.docId\)/);
    assert.match(merge, /delete item\.docBlockId;[\s\S]{0,160}delete item\.docSyncBlockId;[\s\S]{0,120}delete item\.docMissing;[\s\S]{0,120}item\.docSyncPending = true/);
    assert.match(merge, /failures\.push\(\{ step: "aliases"/);
    assert.match(merge, /REMINDER_DISMISSALS_STORAGE_KEY/);
    assert.match(merge, /REGISTRY_STORAGE_KEY/);
    assert.match(merge, /MERGE_MIGRATED_LABELS/);

    const relations = read("src/services/relations.ts");
    assert.match(relations, /export async function removeRelation\([\s\S]{0,900}removeRelationEdgeMeta\(metaPlugin, person\.docId, other\.docId\)/);
    assert.match(relations, /window\?\.siyuan\?\.ws\?\.app\?\.plugins/);
    const facade = read("src/services/contact-facade-methods.ts");
    assert.match(facade, /await removeRelation\(this\.settings, p1, p2, this as unknown as import\("siyuan"\)\.Plugin\)/);

    const org = read("src/services/org.ts");
    const createAt = org.indexOf("export async function createOrganization(");
    const updateAt = org.indexOf("export async function updateOrganizationProfile(");
    assert.ok(createAt > 0 && updateAt > createAt);
    const createBody = org.slice(createAt, updateAt);
    const createAdoptAt = createBody.indexOf("adoptOrganizationLogoReference(");
    assert.ok(createAdoptAt > 0);
    assert.ok(createBody.indexOf('assertBlocksWritable([result.docId], "写入组织 Logo")') >= 0);
    assert.ok(createBody.indexOf('assertBlocksWritable([result.docId], "写入组织 Logo")') < createAdoptAt, "新建组织加密本准入必须先于 Logo 上传");
    const updateBody = org.slice(updateAt, org.indexOf("export async function ensureDefaultFamilyOrganization("));
    const logoBlock = updateBody.slice(updateBody.indexOf("if (logoChanged)"), updateBody.indexOf("const resolvedProfile"));
    assert.match(logoBlock, /assertBlocksWritable\(\[docId\], "写入组织 Logo"\)/);
    assert.ok(updateBody.indexOf("const saved = await saveOrganizationProfile") < updateBody.indexOf("await cascadeRenameDepartmentMembers"), "部门级联改名必须晚于资料保存成功");

    const followStart = facade.indexOf("async setFollowUpStatus(");
    const followEnd = facade.indexOf("async snoozeFollowUp(", followStart);
    const followBody = facade.slice(followStart, followEnd);
    assert.match(followBody, /const externalRef = `contacts:\$\{item\.personDocId\}:fu:\$\{item\.id\}`/);
    assert.ok(!followBody.includes("Date.now()"), "完成跟进 externalRef 不得带时间戳");
    assert.match(followBody, /removePendingCheckinReconcile\(this, externalRef\)/);
    assert.match(followBody, /revokeCheckinEventForInteraction\(\{/);
    assert.match(facade, /contacts:anniversary:\$\{projection\.item\.personDocId\}:\$\{projection\.item\.id\}:\$\{nextDateKey\}/);
    assert.match(facade, /toLocalDateKey\(projection\.nextDate\)/);
    assert.match(facade, /homeAnniversarySyncKeys/);

    const reconcile = read("src/services/checkin-reconcile.ts");
    assert.match(reconcile, /if \(pending\.length > MAX_PENDING_CHECKIN_EVENTS\) \{[\s\S]{0,260}throw new Error/);
    assert.ok(!reconcile.includes(".slice(-MAX_PENDING_CHECKIN_EVENTS)"));
    assert.match(reconcile, /return await withStoreLock\(CHECKIN_RECONCILE_STORAGE_KEY, async \(\) => \{[\s\S]{0,900}const snapshot = store\.pending\.slice\(0, limit\)/);
});

test("C182 源码守卫：外部桥与打卡助手稳定 externalRef / 同名不碰撞", async () => {
    const bridge = read("src/bridge/external-bridge.ts");
    const recordStart = bridge.indexOf("record: async (personDocId");
    const recordEnd = bridge.indexOf("loadFacts:", recordStart);
    const recordBody = bridge.slice(recordStart, recordEnd);
    assert.match(recordBody, /const stableRef = eventId[\s\S]{0,260}contacts:\$\{personDocId\}:ev:\$\{eventId\}[\s\S]{0,260}contacts:\$\{personDocId\}:ext:\$\{suppliedRef\}[\s\S]{0,160}contacts:\$\{personDocId\}:\$\{occurredAt\}/);
    assert.ok(!recordBody.includes("Date.now()"));

    const checkin = read("src/bridge/checkin.ts");
    assert.match(checkin, /function contactCheckinExternalRef\(itemId: string, personName: string, personDocId\?: string\)/);
    assert.match(checkin, /contacts:\$\{docId\}:checkin:\$\{cleanItemId\}/);
    assert.match(checkin, /contacts:contact:\$\{nameKey\}:\$\{cleanItemId\}/);
    assert.ok(!checkin.includes("externalRef: `contacts:${personName}`"));

    // 实际调用：有 docId 时用 docId，不仅同名不碰撞且同一输入稳定；旧 recordItem 路径也带 externalRef
    const originalWindow = (globalThis as any).window;
    try {
        const captured: any[] = [];
        (globalThis as any).window = {
            siyuanCheckin: {
                protocol: 5,
                capabilities: ["recordItem"],
                recordItem: async (itemId: string, note?: string, options?: any) => {
                    captured.push({ itemId, note, options });
                    return { success: true, recordId: "rec-1" };
                },
            },
        };
        const { recordCheckinForContact } = await import("../src/bridge/checkin.ts");
        assert.equal((await recordCheckinForContact("item-1", "张三", "回访", A)).recorded, true);
        assert.equal(captured[0].options?.externalRef, `contacts:${A}:checkin:item-1`);
        assert.equal((await recordCheckinForContact("item-1", "张三", undefined, A)).recorded, true);
        assert.equal(captured[1].options?.externalRef, `contacts:${A}:checkin:item-1`, "同输入稳定 externalRef");
        (globalThis as any).window = { siyuanCheckin: { protocol: 5, capabilities: [], recordItem: undefined } };
    } finally {
        (globalThis as any).window = originalWindow;
    }
});
