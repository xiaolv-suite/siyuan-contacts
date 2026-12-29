import assert from "node:assert/strict";
import test from "node:test";
import { readPersonDetailSources } from "./person-detail-sources.ts";
import fs from "node:fs";
import path from "node:path";
import { translateText } from "../src/domain/translation.ts";
import {
    addTrashEntries,
    addTrashEntry,
    createTrashEntry,
    type TrashArchiveRecord,
    daysUntilTrashExpiration,
    emptyTrashStore,
    filterTrashEntries,
    MAX_TRASH_ENTRIES,
    normalizeTrashStore,
    normalizeTrashStoreForWrite,
    pruneExpiredTrash,
    removeTrashEntry,
    resolveBatchTrashTargets,
    resolveTrashDocumentLocation,
    TRASH_RETENTION_DAYS,
    TRASH_STORE_VERSION,
    TrashCapacityError,
} from "../src/domain/trash.ts";
import { StoreIntegrityError } from "../src/domain/store-integrity.ts";
import { parentDocId, parentDocumentPath, trashArchiveFolderHPath } from "../src/domain/format.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import {
    clearTrashBin,
    dropTrashEntry,
    listTrashEntries,
    loadTrashStoreStrict,
    pushTrashEntries,
    pushTrashEntry,
    runWithTrashLock,
    TRASH_STORAGE_KEY,
} from "../src/data/trash.ts";
import type { Plugin } from "siyuan";

const personDocId = "20261019000000-doc0001";

function mockPerson(docId: string = personDocId, name: string = "张三"): ContactSummary {
    return {
        docId,
        itemId: `item-${docId}`,
        name,
        phone: "13800138000",
        email: "zhangsan@example.com",
        wechat: "wx-zhangsan",
        website: "https://example.com",
        birthday: "1990-05-20",
        isLunar: false,
        group: "朋友",
        tags: ["技术", "设计"],
        relatedItemIds: [],
    };
}

test("E-33 trash: createTrashEntry 完整保留元数据快照并设定 30 天过期", () => {
    const now = 1700000000000;
    const person = { ...mockPerson(), avatar: "assets/avatar-123.jpg" };
    const entry = createTrashEntry(person, now);

    assert.equal(entry.docId, personDocId);
    assert.equal(entry.name, "张三");
    assert.equal(entry.snapshot.phone, "13800138000");
    assert.equal(entry.snapshot.group, "朋友");
    assert.equal(entry.snapshot.avatar, "assets/avatar-123.jpg");
    assert.deepEqual(entry.snapshot.tags, ["技术", "设计"]);
    assert.equal(entry.removedAt, now);
    assert.equal(entry.expiresAt, now + TRASH_RETENTION_DAYS * 86400 * 1000);
    assert.equal(daysUntilTrashExpiration(entry, now), 30);
    assert.equal(daysUntilTrashExpiration(entry, now + 10 * 86400 * 1000), 20);
    assert.equal(daysUntilTrashExpiration(entry, now + 35 * 86400 * 1000), 0);
});

test("E-33 trash: addTrashEntry 置顶、同人去重与自动清理过期记录", () => {
    const base = 1700000000000;
    const day = 86400 * 1000;
    let store = emptyTrashStore();

    // 添加第一条
    const e1 = createTrashEntry(mockPerson("20261019000000-doc0001", "甲"), base);
    store = addTrashEntry(store, e1, base);
    assert.equal(store.entries.length, 1);
    assert.equal(store.entries[0].name, "甲");

    // 添加第二条不同人
    const e2 = createTrashEntry(mockPerson("20261019000000-doc0002", "乙"), base + 1000);
    store = addTrashEntry(store, e2, base + 1000);
    assert.equal(store.entries.length, 2);
    assert.equal(store.entries[0].name, "乙", "最新删除的置顶在最前");

    // 再次删除甲（更新为新快照）
    const e1New = createTrashEntry(mockPerson("20261019000000-doc0001", "甲（改名）"), base + 2000);
    store = addTrashEntry(store, e1New, base + 2000);
    assert.equal(store.entries.length, 2, "同 docId 去重合并");
    assert.equal(store.entries[0].name, "甲（改名）", "甲的新快照置顶");

    // 移除乙
    store = removeTrashEntry(store, e2.id);
    assert.equal(store.entries.length, 1);
    assert.equal(store.entries[0].name, "甲（改名）");

    // 31 天后，自动过期清理
    const futureStore = pruneExpiredTrash(store, base + 31 * day);
    assert.equal(futureStore.entries.length, 0, "超过 30 天自动过期");
});

test("E-33 trash: 存储读写严格校验与容错归一化", () => {
    // 坏版本抛错
    assert.throws(() => normalizeTrashStoreForWrite({ schemaVersion: 99, entries: [] }), StoreIntegrityError);

    // 坏 docId 抛错
    assert.throws(() => normalizeTrashStoreForWrite({
        schemaVersion: 1,
        entries: [{ id: "t-1", docId: "bad-doc", itemId: "i-1", name: "张三", removedAt: 1, expiresAt: 2 }],
    }), StoreIntegrityError);

    // 容错读取对损坏数据返回空库
    assert.deepEqual(normalizeTrashStore(null), emptyTrashStore());
    assert.deepEqual(normalizeTrashStore("invalid"), emptyTrashStore());
    assert.deepEqual(normalizeTrashStore({ schemaVersion: 2, entries: [] }), emptyTrashStore());
});

test("E-33 trash 数据层：pushTrashEntry、listTrashEntries、dropTrashEntry 与 clearTrashBin 存储闭环", async () => {
    const memory = new Map<string, unknown>();
    const plugin = {
        async loadData(key: string) {
            return memory.has(key) ? structuredClone(memory.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            memory.set(key, structuredClone(value));
        },
    } as unknown as Plugin;

    // 初始状态为空
    assert.deepEqual(await listTrashEntries(plugin), []);

    // 存入第一个联系人
    const personA = mockPerson("20261019000000-doc0001", "联系人甲");
    const list1 = await pushTrashEntry(plugin, personA);
    assert.equal(list1.length, 1);
    assert.equal(list1[0].name, "联系人甲");
    assert.equal(list1[0].snapshot.phone, "13800138000");

    // 存入第二个联系人
    const personB = mockPerson("20261019000000-doc0002", "联系人乙");
    const list2 = await pushTrashEntry(plugin, personB);
    assert.equal(list2.length, 2);
    assert.equal(list2[0].name, "联系人乙");

    // 列表查询
    const entries = await listTrashEntries(plugin);
    assert.equal(entries.length, 2);

    // 移除一条
    const remaining = await dropTrashEntry(plugin, list1[0].id);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].name, "联系人乙");

    // 清空回收站
    await clearTrashBin(plugin);
    assert.deepEqual(await listTrashEntries(plugin), []);

    // 验证严格读取遇到损坏数据抛错
    memory.set(TRASH_STORAGE_KEY, { schemaVersion: 999, entries: [] });
    await assert.rejects(() => loadTrashStoreStrict(plugin), StoreIntegrityError);
});

test("E-33 trash: filterTrashEntries 多维模糊匹配与空搜索", () => {
    const e1 = createTrashEntry(mockPerson("20261019000000-doc0001", "张三"));
    const e2 = createTrashEntry({ ...mockPerson("20261019000000-doc0002", "李四"), phone: "13912345678", group: "设计部", tags: ["UI"] });
    const e3 = createTrashEntry({ ...mockPerson("20261019000000-doc0003", "王五"), phone: "18888888888", group: "技术组", tags: ["架构"] });

    const list = [e1, e2, e3];
    assert.equal(filterTrashEntries(list, "").length, 3);
    assert.deepEqual(filterTrashEntries(list, "张三").map((e) => e.name), ["张三"]);
    assert.deepEqual(filterTrashEntries(list, "139").map((e) => e.name), ["李四"]);
    assert.deepEqual(filterTrashEntries(list, "技术").map((e) => e.name), ["张三", "王五"]);
    assert.deepEqual(filterTrashEntries(list, "不存在").length, 0);
});

test("E-33 trash: i18n 剩余天数与删除时间插值正确", () => {
    const zh = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../public/i18n/zh-CN.json"), "utf8"));
    const en = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../public/i18n/en.json"), "utf8"));

    assert.equal(translateText(zh, "trashDaysRemaining", "剩余 {n} 天", { n: 15 }), "剩余 15 天");
    assert.equal(translateText(en, "trashDaysRemaining", "{n} days remaining", { n: 15 }), "15 days remaining");

    assert.equal(translateText(zh, "trashRemovedAt", "删除时间：{date}", { date: "2026-10-29" }), "删除时间：2026-10-29");
    assert.equal(translateText(en, "trashRemovedAt", "Deleted at: {date}", { date: "2026-10-29" }), "Deleted at: 2026-10-29");
});

test("E-33 可选归档：原路径记录随快照持久化，坏归档记录不污染恢复", () => {
    const now = 1700000000000;
    const parentId = "20261018000000-parent1";
    const archive: TrashArchiveRecord = {
        originalDocPath: `/${parentId}/${personDocId}.sy`,
        originalHPath: "/03-小驴人脉/人物档案/张三",
        notebookId: "20261017000000-book001",
        archiveFolderHPath: "/03-小驴人脉/已删除人脉",
        archivedHPath: "/03-小驴人脉/已删除人脉/张三",
        movedAt: now,
    };
    const entry = createTrashEntry(mockPerson(), now, [], archive);
    assert.deepEqual(entry.archive, archive, "归档记录必须完整保留供恢复回原路径");

    const store = addTrashEntry(emptyTrashStore(), entry, now);
    assert.deepEqual(normalizeTrashStore(JSON.parse(JSON.stringify(store))).entries[0].archive, archive);

    const restoredArchive = { ...archive, restoredHPath: "/03-小驴人脉/人物档案/张三", restoredAt: now + 1000 };
    const restoredStore = addTrashEntry(emptyTrashStore(), createTrashEntry(mockPerson(), now, [], restoredArchive), now);
    assert.deepEqual(normalizeTrashStore(JSON.parse(JSON.stringify(restoredStore))).entries[0].archive, restoredArchive);
    const halfRestored = normalizeTrashStore({
        schemaVersion: 1,
        entries: [{ ...createTrashEntry(mockPerson(), now, [], archive), archive: { ...archive, restoredHPath: "/只给路径" } }],
    });
    assert.equal(halfRestored.entries[0].archive?.restoredHPath, undefined, "restoredHPath/restoredAt 必须成对保留");

    // 原路径与人物 docId 不一致时，读取归一化丢弃归档记录而不是留下错误恢复目标
    const mismatched = { ...entry, archive: { ...archive, originalDocPath: `/${parentId}/20261019000000-other01.sy` } };
    const normalized = normalizeTrashStore({ schemaVersion: 1, entries: [mismatched] });
    assert.equal(normalized.entries.length, 1);
    assert.equal(normalized.entries[0].archive, undefined);
    assert.equal(normalized.entries[0].docId, personDocId);

    assert.throws(() => normalizeTrashStoreForWrite({
        schemaVersion: 1,
        entries: [{ ...entry, archive: { ...archive, originalDocPath: "bad-path" } }],
    }), StoreIntegrityError, "写前检查必须拒绝无效归档路径");
});

test("抽屉位置文案纯函数：restoredAt 原父/根目录、仍在归档夹、普通条目四态", () => {
    const now = 1700000000000;
    const notebookId = "20261017000000-book001";
    const baseArchive: TrashArchiveRecord = {
        originalDocPath: "/20261018000000-parent1/20261019000000-doc0001.sy",
        originalHPath: "/03-小驴人脉/人物档案/张三",
        notebookId,
        archiveFolderHPath: "/03-小驴人脉/已删除人脉",
        archivedHPath: "/03-小驴人脉/已删除人脉/张三",
        movedAt: now,
    };
    const restoredParent = createTrashEntry(mockPerson(), now, [], {
        ...baseArchive, restoredHPath: "/03-小驴人脉/人物档案/张三", restoredAt: now + 1,
    });
    assert.deepEqual(resolveTrashDocumentLocation(restoredParent), { kind: "restored", hpath: "/03-小驴人脉/人物档案/张三" });

    const restoredRoot = createTrashEntry(mockPerson(), now, [], {
        ...baseArchive, restoredHPath: "/张三", restoredAt: now + 1,
    });
    assert.deepEqual(resolveTrashDocumentLocation(restoredRoot), { kind: "restored", hpath: "/张三" });

    const stillArchived = createTrashEntry(mockPerson(), now, [], baseArchive);
    assert.deepEqual(resolveTrashDocumentLocation(stillArchived), { kind: "archived", hpath: baseArchive.originalHPath });

    const inPlace = createTrashEntry(mockPerson(), now, []);
    assert.deepEqual(resolveTrashDocumentLocation(inPlace), { kind: "in-place" });
});

test("P1-3 重试继承：roster-only 重试不得覆盖同 docId 的归档原路径", () => {
    const now = 1700000000000;
    const archive: TrashArchiveRecord = {
        originalDocPath: "/20261018000000-parent1/20261019000000-doc0001.sy",
        originalHPath: "/03-小驴人脉/人物档案/张三",
        notebookId: "20261017000000-book001",
        archiveFolderHPath: "/03-小驴人脉/已删除人脉",
        archivedHPath: "/03-小驴人脉/已删除人脉/张三",
        movedAt: now,
    };
    const archived = createTrashEntry(mockPerson(), now, [], archive);
    const store = addTrashEntry(emptyTrashStore(), archived, now);
    const retry = createTrashEntry({ ...mockPerson(), name: "张三（重试）" }, now + 1000, []);
    const afterRetry = addTrashEntry(store, retry, now + 1000);
    assert.equal(afterRetry.entries.length, 1);
    assert.equal(afterRetry.entries[0].name, "张三（重试）", "重试快照仍应更新为最新");
    assert.deepEqual(afterRetry.entries[0].archive, archive, "唯一原路径记录必须继承，不能被 roster-only 重试抹掉");
});

test("P1-4 串行化：在途回收站生命周期持锁时，清空必须等待且不得删除在途状态", async () => {
    const memory = new Map<string, unknown>();
    const plugin = {
        async loadData(key: string) {
            return memory.has(key) ? structuredClone(memory.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            memory.set(key, structuredClone(value));
        },
    } as unknown as Plugin;
    await pushTrashEntry(plugin, mockPerson());
    assert.equal((await listTrashEntries(plugin)).length, 1);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let entered = false;
    const lifecycle = runWithTrashLock(async () => {
        entered = true;
        await gate;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(entered, true);

    let cleared = false;
    const clearTask = clearTrashBin(plugin).then(() => { cleared = true; });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(cleared, false, "清空不得越过在途归档/恢复生命周期");
    assert.equal((await listTrashEntries(plugin)).length, 1, "在途期间快照不得被删除");

    release();
    await lifecycle;
    await clearTask;
    assert.equal(cleared, true);
    assert.deepEqual(await listTrashEntries(plugin), []);
});

test("E-33 可选归档：父文档路径与「已删除人脉」文件夹路径为纯函数", () => {
    const parentId = "20261018000000-parent1";
    const childId = "20261018000000-child01";
    const grandChildId = "20261018000000-grand01";
    assert.equal(parentDocumentPath(`/${parentId}/${childId}.sy`), `/${parentId}.sy`);
    assert.equal(parentDocumentPath(`/${parentId}/${childId}/${grandChildId}.sy`), `/${parentId}/${childId}.sy`);
    assert.equal(parentDocumentPath(`/${childId}.sy`), null, "根级文档移回根目录 /");
    assert.throws(() => parentDocumentPath("/not-a-doc-path"), /物理路径非法/);
    assert.equal(parentDocId(`/${parentId}/${childId}.sy`), parentId);
    assert.equal(parentDocId(`/${parentId}/${childId}/${grandChildId}.sy`), childId);
    assert.equal(parentDocId(`/${childId}.sy`), null, "根级文档没有父文档 ID");

    assert.equal(trashArchiveFolderHPath({ notebookName: "小驴人脉", rootPath: "/03-小驴人脉" }), "/03-小驴人脉/已删除人脉");
    assert.equal(trashArchiveFolderHPath({ notebookName: "独立笔记本" }), "/独立笔记本/已删除人脉");
});

test("E-33 可选归档：源码顺序保证移动失败不解绑，恢复先移回原路径", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const restoreService = fs.readFileSync(path.join(root, "src/services/trash.ts"), "utf8");
    const removalService = fs.readFileSync(path.join(root, "src/services/trash-removal.ts"), "utf8");
    const service = restoreService + "\n" + removalService;
    const batchStart = removalService.indexOf("export async function removeContactsToTrash");
    const batchEnd = removalService.indexOf("export async function restoreContactFromTrash", batchStart);
    assert.ok(batchStart >= 0);
    const batchBody = removalService.slice(batchStart, removalService.length);
    const archiveMarker = batchBody.indexOf("// 归档模式：容量预检");
    assert.ok(archiveMarker > 0, "批处理必须存在独立的归档分支");
    const archiveBody = batchBody.slice(archiveMarker);
    const preflightAt = archiveBody.indexOf("preflightTrashCapacity");
    const moveAt = archiveBody.indexOf("movePersonDocumentToArchive");
    const pushAt = archiveBody.indexOf("pushTrashEntries");
    const unbindAt = archiveBody.indexOf("removeContacts(");
    assert.ok(preflightAt > 0 && preflightAt < moveAt, "容量预检必须先于移动");
    assert.ok(moveAt < pushAt && pushAt < unbindAt, "归档顺序必须是移动并核实 → 写 30 天快照 → 解绑");
    assert.match(batchBody, /rollbackArchiveMove/, "移动或写快照失败必须回滚已移动文档");
    assert.match(batchBody, /error instanceof ArchiveMoveFailure/, "批量失败必须把当前失败项也纳入回滚清单");
    assert.match(batchBody, /未解绑任何联系人/);
    assert.match(service, /class ArchiveMoveFailure/);
    assert.match(service, /await moveDocs\(\[before\.path\][\s\S]{0,1600}ArchiveMoveFailure/, "moveDocs 必须包在失败回滚边界内");
    assert.match(service, /isDirectChildOf\(after, folder\)/, "归档落点必须是归档夹直接子级");

    const restoreStart = restoreService.indexOf("export async function restoreContactFromTrash");
    const restoreBody = restoreService.slice(restoreStart, restoreService.indexOf("/** 查询当前未过期的回收站条目列表 */", restoreStart));
    const restoreArchiveAt = restoreBody.indexOf("await restoreArchivedDocument(entry)");
    const duplicateAt = restoreBody.indexOf("duplicateResolution");
    const bindAt = restoreBody.indexOf("bindDocsAsRows");
    assert.ok(duplicateAt > 0 && restoreArchiveAt > duplicateAt && restoreArchiveAt < bindAt, "查重取消/合并必须先于文档移回，恢复移回必须先于绑行");
    const markRestoredAt = restoreBody.indexOf("markTrashArchiveRestoredUnlocked");
    assert.ok(markRestoredAt > restoreArchiveAt && markRestoredAt < bindAt, "移回成功后必须立即持久化 restoredHPath，再进入绑定");
    assert.match(restoreBody, /rollbackRestoreToArchive\(entry, entry\.archive\)[\s\S]{0,320}文档位置状态未能持久化[\s\S]{0,120}已取消恢复/, "状态持久化失败必须回滚到归档夹并中止在绑定之前");
    assert.match(service, /moveDocs\(\[current\.path\], archive\.notebookId, target\.path\)/);
    assert.match(service, /archive\.originalDocPath/, "恢复回原路径必须使用记录的物理路径");
    assert.match(service, /landedUnderTarget\(after\.path, target\.path\)/, "恢复落点必须核对解析后的目标父文档且 docId 不变");
    assert.match(service, /rollbackRestoreToArchive\(entry, archive\)/, "恢复落点异常必须移回归档夹并中止");
    assert.match(service, /parentDocId\(current\.path\) === parentDocId\(originalDocPath\)/, "回滚判等按父文档 ID 兼容改名/移位");
});

test("E-33 可选归档：删除确认显式选择移动，默认选项保持原文档不动", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const detail = readPersonDetailSources(root);
    assert.match(detail, /detailRemoveArchiveToggle/, "单人删除确认必须说明可选归档");
    assert.match(detail, /archiveDocument \? "archive-document" : "roster-only"/);
    assert.ok(detail.includes('text("detailRemoveArchiveHint", ""'), "确认文案必须说明 30 天快照与文档的关系");
    assert.match(JSON.parse(fs.readFileSync(path.join(root, "public/i18n/zh-CN.json"), "utf8")).detailRemoveArchiveHint, /30 天回收站快照只保存资料与关系/);

    const people = fs.readFileSync(path.join(root, "src/components/people/PeopleView.svelte"), "utf8");
    assert.match(people, /removeArchiveDocument \? "archive-document"/);
    assert.match(people, /同时把人物文档移动到「已删除人脉」/);
    assert.match(people, /恢复联系人时会自动移回原位置/);
    assert.match(people, /\{#if onRemoveContactsToTrash\}\s*<label/, "批量归档勾选只能在批量服务回调存在时显示");

    const settingsView = fs.readFileSync(path.join(root, "src/components/SettingsView.svelte"), "utf8");
    assert.match(settingsView, /明确勾选「移动到已删除人脉」才会移动/, "Settings 文案必须说明默认保留、显式选择才移动");
    assert.match(settingsView, /restored\.pathWarnings\?\.length/, "Settings 必须分开处理路径提示");
    assert.match(settingsView, /文档已移到笔记本根目录（原父文档不存在）；回收站快照已消费/, "Settings 路径回退不得误报快照保留");
    assert.match(settingsView, /部分关联恢复存在告警（快照已保留）/, "Settings 仅关系告警提示快照保留");

    const drawer = fs.readFileSync(path.join(root, "src/components/people/TrashDrawer.svelte"), "utf8");
    assert.match(drawer, /resolveTrashDocumentLocation/, "位置文案必须走纯函数");
    assert.match(drawer, /documentLocationText\(entry\)/);
    assert.match(drawer, /trashDocMovedOut/, "已移出归档夹的列表文案");
    assert.match(drawer, /trashDocRestoredTip/, "已移出归档夹的 tooltip 使用最近记录位置");
    assert.match(drawer, /mergeConfirmText\(dupCtx\.entry\)/, "merge 确认文案必须走同一位置函数");
    assert.match(drawer, /mergeSuccessText\(entry, res\.name\)/, "merge 成功文案必须走同一位置函数");
    assert.match(drawer, /trashMergeConfirmRestored/, "restoredAt 时 merge 确认不得说仍在归档夹");
    assert.match(drawer, /trashMergeSuccessRestored/, "restoredAt 时 merge 成功不得说仍在归档夹");
    assert.match(drawer, /async function loadData\(options\?: \{ preserveError\?: boolean \}\)/, "loadData 必须支持 preserveError");
    assert.match(drawer, /alive && !options\?\.preserveError\) errorText/, "preserveError 时回读失败不得覆盖原错误");
    assert.match(drawer, /errorText = e instanceof Error[\s\S]{0,260}loadData\(\{ preserveError: true \}\)\.catch/, "恢复失败后必须保留原错误并回读条目");
    assert.match(drawer, /entry\.archive\?\.archivedHPath \?\? loc\.hpath/, "archived merge 成功提示必须显示归档夹实际位置，而不是原路径");
    assert.match(drawer, /e instanceof TrashRestoreLocationPersistError/, "回滚失败必须识别中性位置错误");
    assert.match(drawer, /restoredHPath: e\.hpath \?\? "文档位置未记录"/, "回滚失败且无位置时必须显示中性未记录，不能继续显示仍在归档夹");
    assert.match(drawer, /pathWarnings\?\.length/, "路径提示必须与关系告警分开展示");
    assert.match(drawer, /文档已移到笔记本根目录（原父文档不存在）；回收站快照已消费/, "路径回退要用完成口径");
    assert.match(drawer, /部分关联关系未完成（快照已保留）/, "只有关系告警才提示快照保留");
});

function makeBatchDocId(index: number): string {
    const suffix = String(index).padStart(7, "0");
    return `20261127000000-${suffix}`;
}

test("E-33 trash 容量零丢失保障：201 位独立联系人原子拒绝不截断，近满 195+10 不驱逐任何未到期快照", async () => {
    const now = 1700000000000;
    const day = 86400 * 1000;

    // 1. 空回收站一次性移入 201 位独立联系人：必须原子抛 TrashCapacityError，绝不静默截断为 200
    const batch201 = Array.from({ length: MAX_TRASH_ENTRIES + 1 }, (_, i) =>
        createTrashEntry(mockPerson(makeBatchDocId(i + 1), `联系人${i + 1}`), now),
    );
    assert.throws(
        () => addTrashEntries(emptyTrashStore(), batch201, now),
        (err: unknown) => err instanceof TrashCapacityError && err.existingUnexpiredCount === 0 && err.incomingCount === 201,
    );

    // 2. 回收站已有 195 条未到期快照，再移入 10 位新联系人：必须拒绝且 195 条旧快照 0 驱逐
    const existing195 = Array.from({ length: 195 }, (_, i) =>
        createTrashEntry(mockPerson(makeBatchDocId(i + 1), `旧人${i + 1}`), now - 5 * day),
    );
    const store195 = addTrashEntries(emptyTrashStore(), existing195, now);
    assert.equal(store195.entries.length, 195);

    const incoming10 = Array.from({ length: 10 }, (_, i) =>
        createTrashEntry(mockPerson(makeBatchDocId(1001 + i), `新人${i + 1}`), now),
    );
    assert.throws(
        () => addTrashEntries(store195, incoming10, now),
        (err: unknown) => err instanceof TrashCapacityError && err.existingUnexpiredCount === 195 && err.incomingCount === 10 && err.availableSlots === 5,
    );
    assert.equal(store195.entries.length, 195, "原 store 不可被原地修改或驱逐");

    // 3. 满 200 条未到期时，单人 addTrashEntry 也不得驱逐最旧的未到期快照
    const existing200 = Array.from({ length: MAX_TRASH_ENTRIES }, (_, i) =>
        createTrashEntry(mockPerson(makeBatchDocId(i + 1), `满人${i + 1}`), now - day),
    );
    const store200 = addTrashEntries(emptyTrashStore(), existing200, now);
    assert.throws(
        () => addTrashEntry(store200, createTrashEntry(mockPerson(makeBatchDocId(9999), "溢出一号"), now), now),
        TrashCapacityError,
    );

    // 4. 若 200 条中包含 10 条已超过 30 天过期快照，应先清理过期再写入 10 条新快照
    const mixedStore = {
        schemaVersion: TRASH_STORE_VERSION,
        entries: [
            ...existing195.slice(0, 190),
            ...Array.from({ length: 10 }, (_, i) =>
                createTrashEntry(mockPerson(makeBatchDocId(500 + i), `过期${i}`), now - 35 * day),
            ),
        ],
    };
    const afterPruneAndAdd = addTrashEntries(mixedStore, incoming10, now);
    assert.equal(afterPruneAndAdd.entries.length, MAX_TRASH_ENTRIES);
    assert.equal(afterPruneAndAdd.entries.filter((e) => e.name.startsWith("过期")).length, 0);
    assert.equal(afterPruneAndAdd.entries.filter((e) => e.name.startsWith("旧人")).length, 190);
    assert.equal(afterPruneAndAdd.entries.filter((e) => e.name.startsWith("新人")).length, 10);

    // 5. 数据层 pushTrashEntries 在容量不足时写锁内原子拒绝、不覆盖原存储
    const memory = new Map<string, unknown>();
    let saveCalls = 0;
    const plugin = {
        async loadData(key: string) {
            return memory.has(key) ? structuredClone(memory.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            saveCalls += 1;
            memory.set(key, structuredClone(value));
        },
    } as unknown as Plugin;

    await pushTrashEntries(
        plugin,
        existing195.map((e) => ({ person: mockPerson(e.docId, e.name) })),
    );
    const savesBefore = saveCalls;
    await assert.rejects(
        () => pushTrashEntries(plugin, incoming10.map((e) => ({ person: mockPerson(e.docId, e.name) }))),
        TrashCapacityError,
    );
    assert.equal(saveCalls, savesBefore, "超限拒绝不得触发 saveData 覆盖原回收站");
    const persisted = await listTrashEntries(plugin);
    assert.equal(persisted.length, 195, "已有 195 条未到期快照必须 100% 保留");
});

test("E-33 trash 批量移除解析守卫：缺快照 ID 整批拒绝，PeopleView 无直接 removeContacts 回退分支", () => {
    const p1 = mockPerson(makeBatchDocId(1), "甲");
    const cache: Record<string, ContactSummary> = { [p1.itemId]: p1 };

    const bad = resolveBatchTrashTargets([p1.itemId, "item-missing-snapshot"], (id) => cache[id]);
    assert.equal(bad.ok, false);
    assert.deepEqual(bad.targets, []);
    assert.deepEqual(bad.missingIds, ["item-missing-snapshot"]);
    assert.match(bad.error ?? "", /拒绝|回收站/);

    const ok = resolveBatchTrashTargets([p1.itemId, p1.itemId], (id) => cache[id]);
    assert.equal(ok.ok, true);
    assert.equal(ok.targets.length, 1);
    assert.equal(ok.targets[0].itemId, p1.itemId);

    const peopleViewPath = path.resolve(import.meta.dirname, "../src/components/people/PeopleView.svelte");
    const peopleView = fs.readFileSync(peopleViewPath, "utf8");
    const fnStart = peopleView.indexOf("function removeSelected()");
    const fnEnd = peopleView.indexOf("function handleGlobalKeydown", fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    const fnBody = peopleView.slice(fnStart, fnEnd);
    assert.match(fnBody, /resolveBatchTrashTargets/, "PeopleView.removeSelected 必须先全量解析快照");
    assert.equal(fnBody.includes("restIds"), false, "严禁存在缺快照 ID 回退 removeContacts(restIds) 的绕过分支");
    assert.equal(/removeContacts\s*\(\s*settings\s*,\s*selectedIds\s*\)/.test(fnBody), false, "严禁整批直接用 selectedIds 绕过快照校验");
});
