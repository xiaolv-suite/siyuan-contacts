import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { translateText } from "../src/domain/translation.ts";
import {
    addTrashEntries,
    addTrashEntry,
    createTrashEntry,
    daysUntilTrashExpiration,
    emptyTrashStore,
    filterTrashEntries,
    MAX_TRASH_ENTRIES,
    normalizeTrashStore,
    normalizeTrashStoreForWrite,
    pruneExpiredTrash,
    removeTrashEntry,
    resolveBatchTrashTargets,
    TRASH_RETENTION_DAYS,
    TRASH_STORE_VERSION,
    TrashCapacityError,
} from "../src/domain/trash.ts";
import { StoreIntegrityError } from "../src/domain/store-integrity.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import {
    clearTrashBin,
    dropTrashEntry,
    listTrashEntries,
    loadTrashStoreStrict,
    pushTrashEntries,
    pushTrashEntry,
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
    const fnStart = peopleView.indexOf("async function removeSelected()");
    const fnEnd = peopleView.indexOf("function handleGlobalKeydown", fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    const fnBody = peopleView.slice(fnStart, fnEnd);
    assert.match(fnBody, /resolveBatchTrashTargets/, "PeopleView.removeSelected 必须先全量解析快照");
    assert.equal(fnBody.includes("restIds"), false, "严禁存在缺快照 ID 回退 removeContacts(restIds) 的绕过分支");
    assert.equal(/removeContacts\s*\(\s*settings\s*,\s*selectedIds\s*\)/.test(fnBody), false, "严禁整批直接用 selectedIds 绕过快照校验");
});
