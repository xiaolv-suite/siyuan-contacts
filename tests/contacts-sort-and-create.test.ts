import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import type { Plugin } from "siyuan";
import type { ContactSummary } from "../src/domain/person.ts";
import {
    DEFAULT_VIEW_PREFERENCES,
    normalizeViewPreferences,
    type ViewPreferences,
} from "../src/domain/preferences.ts";
import { PeoplePreferenceSync } from "../src/domain/preferences-concurrency.ts";
import { normalizeSavedViews } from "../src/domain/saved-views.ts";
import {
    isPeopleSortMode,
    mergeContactDocMeta,
    parseContactTimestamp,
    resolveContactUpdatedAt,
    shouldPersistManualSortChange,
    sortPeopleList,
    type ContactDocMetaPatch,
} from "../src/domain/sort-modes.ts";
import { createPreferenceRequests, loadViewPreferences, saveViewPreferences } from "../src/services/preferences.ts";
import { createLifecycleToken } from "../src/domain/lifecycle.ts";
import { requestWorkbenchNavigation, subscribeWorkbenchNavigation } from "../src/libs/data-events.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function makePerson(partial: Partial<ContactSummary> & { docId: string; name: string }): ContactSummary {
    return {
        docId: partial.docId,
        itemId: partial.itemId ?? partial.docId,
        name: partial.name,
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "",
        isLunar: false,
        group: partial.group ?? "",
        tags: partial.tags ?? [],
        relatedItemIds: [],
        ...partial,
    };
}

function createMemoryPlugin(initial: unknown = DEFAULT_VIEW_PREFERENCES): Plugin {
    let stored = structuredClone(initial);
    return {
        async loadData() {
            return structuredClone(stored);
        },
        async saveData(_key: string, next: unknown) {
            stored = structuredClone(next);
        },
    } as unknown as Plugin;
}

test("排序记忆：页内手动切换排序持久化至 preferences.peopleSort，重开可沿用且深链不误覆写", async () => {
    assert.equal(
        shouldPersistManualSortChange({
            nextSort: "updated",
            currentDefaultSort: "name",
            hasDeepLinkOverride: false,
        }),
        true,
    );
    assert.equal(
        shouldPersistManualSortChange({
            nextSort: "updated",
            currentDefaultSort: "updated",
            hasDeepLinkOverride: false,
        }),
        false,
    );
    assert.equal(
        shouldPersistManualSortChange({
            nextSort: "name",
            currentDefaultSort: "updated",
            hasDeepLinkOverride: true,
        }),
        false,
        "来自首页/图谱等临时深链聚焦视图时，切换排序不应覆写用户默认排序偏好",
    );

    const plugin = createMemoryPlugin();
    const initial = await loadViewPreferences(plugin);
    assert.equal(initial.peopleSort, "name");

    const updated = await saveViewPreferences(plugin, { ...initial, peopleSort: "updated" }, initial);
    assert.equal(updated.peopleSort, "updated");

    const reopened = await loadViewPreferences(plugin);
    assert.equal(reopened.peopleSort, "updated");

    const withPin = await saveViewPreferences(plugin, { ...reopened, pinStarredFirst: true }, reopened);
    assert.equal(withPin.pinStarredFirst, true);
    assert.equal((await loadViewPreferences(plugin)).pinStarredFirst, true);
});

test("排序维度枚举与保存视图兼容 updated / stale", () => {
    for (const mode of ["name", "group", "birthday", "recent", "frequency", "created", "updated", "stale"]) {
        assert.equal(isPeopleSortMode(mode), true);
    }
    assert.equal(isPeopleSortMode("unknown"), false);

    const views = normalizeSavedViews([
        {
            id: "v-upd",
            name: "最近修改",
            query: {
                search: "",
                group: "",
                tags: [],
                tagMatch: "all",
                recentFrom: "",
                recentTo: "",
                neverContacted: false,
                sort: "updated",
            },
        },
        {
            id: "v-stale",
            name: "久未联络",
            query: {
                search: "",
                group: "",
                tags: [],
                tagMatch: "all",
                recentFrom: "",
                recentTo: "",
                neverContacted: false,
                sort: "stale",
            },
        },
    ]);
    assert.equal(views.length, 2);
    assert.deepEqual(views.map((v) => v.query.sort), ["updated", "stale"]);

    const prefs: ViewPreferences = normalizeViewPreferences({ peopleSort: "stale", pinStarredFirst: true });
    assert.equal(prefs.peopleSort, "stale");
    assert.equal(prefs.pinStarredFirst, true);
});

test("updated（按最近编辑更新）：时间解析、缺字段安全回退 createdAt 与姓名，绝无 NaN 乱序", () => {
    assert.equal(parseContactTimestamp(Number.NaN), undefined);
    assert.equal(parseContactTimestamp(""), undefined);
    assert.ok((parseContactTimestamp("20261203105500") ?? 0) > 0);
    assert.equal(
        parseContactTimestamp("20261203105500-abc1234"),
        parseContactTimestamp("20261203105500"),
    );

    const pUpdated = makePerson({ docId: "20261001000000-aaaaaaa", name: "赵六", updatedAt: 5_000_000 });
    const pFallbackCreated = makePerson({ docId: "20261002000000-bbbbbbb", name: "钱七", updatedAt: Number.NaN, createdAt: 4_000_000 });
    const pFallbackDocId = makePerson({ docId: "20261201000000-ccccccc", name: "孙八" });
    const pNoTimeA = makePerson({ docId: "doc-a", name: "甲" });
    const pNoTimeB = makePerson({ docId: "doc-b", name: "乙" });

    assert.equal(resolveContactUpdatedAt(pUpdated), 5_000_000);
    assert.equal(resolveContactUpdatedAt(pFallbackCreated), 4_000_000);
    assert.ok(resolveContactUpdatedAt(pFallbackDocId) > 5_000_000);
    assert.equal(resolveContactUpdatedAt(pNoTimeA), 0);

    const sorted = sortPeopleList(
        [pNoTimeB, pFallbackCreated, pUpdated, pNoTimeA, pFallbackDocId],
        { sortMode: "updated" },
    );
    assert.deepEqual(
        sorted.map((p) => p.name),
        ["孙八", "赵六", "钱七", "甲", "乙"],
    );
});

test("stale（按久未联系）：neverContacted 置前、兼顾自定义周期与逾期天数、paused 沉底、未就绪回退姓名", () => {
    const dayMs = 86400 * 1000;
    const nowTime = 1_750_000_000_000;

    const pNeverTight = makePerson({ docId: "d-never-14", name: "从未14天" });
    const pNeverDefault = makePerson({ docId: "d-never-30", name: "从未默认" });
    const pOverdueCustom = makePerson({ docId: "d-40d-14", name: "40天(14天周期)" });
    const pHealthyCustom = makePerson({ docId: "d-40d-180", name: "40天(180天周期)" });
    const pRecent = makePerson({ docId: "d-2d-30", name: "2天前" });
    const pPaused = makePerson({ docId: "d-paused", name: "已暂停" });

    const recent = {
        "d-40d-14": { occurredAt: nowTime - 40 * dayMs, localDate: "2025-05-01" },
        "d-40d-180": { occurredAt: nowTime - 40 * dayMs, localDate: "2025-05-01" },
        "d-2d-30": { occurredAt: nowTime - 2 * dayMs, localDate: "2025-06-08" },
        "d-paused": { occurredAt: nowTime - 200 * dayMs, localDate: "2024-11-20" },
    };
    const cadences = {
        "d-never-14": { days: 14, paused: false },
        "d-40d-14": { days: 14, paused: false },
        "d-40d-180": { days: 180, paused: false },
        "d-paused": { days: 30, paused: true },
    };

    const sorted = sortPeopleList(
        [pPaused, pRecent, pHealthyCustom, pNeverDefault, pOverdueCustom, pNeverTight],
        {
            sortMode: "stale",
            recent,
            recentReady: true,
            cadences,
            defaultCadenceDays: 30,
            nowTime,
        },
    );
    assert.deepEqual(
        sorted.map((p) => p.docId),
        ["d-never-14", "d-never-30", "d-40d-14", "d-40d-180", "d-2d-30", "d-paused"],
    );

    const fallbackWhenNotReady = sortPeopleList(
        [
            makePerson({ docId: "b", name: "乙" }),
            makePerson({ docId: "a", name: "甲" }),
        ],
        { sortMode: "stale", recentReady: false },
    );
    assert.deepEqual(fallbackWhenNotReady.map((p) => p.name), ["甲", "乙"]);
});

test("星标/重点置顶组合排序：开启后星标联系人始终置顶且层内保留原排序规则", () => {
    const p1 = makePerson({ docId: "doc-1", name: "张三", updatedAt: 100 });
    const p2 = makePerson({ docId: "doc-2", name: "李四", updatedAt: 300 });
    const p3 = makePerson({ docId: "doc-3", name: "王五", updatedAt: 200 });
    const p4 = makePerson({ docId: "doc-4", name: "陈六", updatedAt: 50 });

    const pinnedByUpdated = sortPeopleList([p1, p2, p3, p4], {
        sortMode: "updated",
        starredDocIds: ["doc-1", "doc-4"],
        pinStarredFirst: true,
    });
    assert.deepEqual(pinnedByUpdated.map((p) => p.docId), ["doc-1", "doc-4", "doc-2", "doc-3"]);

    const unpinnedByUpdated = sortPeopleList([p1, p2, p3, p4], {
        sortMode: "updated",
        starredDocIds: ["doc-1", "doc-4"],
        pinStarredFirst: false,
    });
    assert.deepEqual(unpinnedByUpdated.map((p) => p.docId), ["doc-2", "doc-3", "doc-1", "doc-4"]);
});

test("新建直达详情与胶囊入口源码契约：AddPersonDialog / PeopleView / SettingsView / ui-coordinator", () => {
    const addDialog = fs.readFileSync(path.join(ROOT, "src", "components", "people", "AddPersonDialog.svelte"), "utf8");
    assert.match(addDialog, /保存并完善档案/);
    assert.match(addDialog, /submit\(true\)/);
    assert.match(addDialog, /submit\(false\)/);
    assert.match(addDialog, /const person = await persist\(\);\s*onCreated\(person,\s*\{\s*openDetail\s*\}\);\s*onClose\(\);/);

    const peopleView = fs.readFileSync(path.join(ROOT, "src", "components", "people", "PeopleView.svelte"), "utf8");
    assert.match(peopleView, /shouldPersistManualSortChange/);
    assert.match(peopleView, /prefSync\.stagePatch\(\{\s*peopleSort:\s*nextSort\s*\}\)/);
    assert.match(peopleView, /lvct-people__pin-starred-btn/);
    assert.match(peopleView, /value="updated"/);
    assert.match(peopleView, /value="stale" disabled=\{recentState !== "ready"\}/);
    assert.match(peopleView, /text\("peopleSortStaleLoading"/);
    assert.match(peopleView, /text\("peopleSortStaleError"/);
    assert.match(peopleView, /onOpenDetail\(person,\s*"records"\)/);
    assert.match(peopleView, /lvNotify\.capsule\(/);
    assert.match(peopleView, /text\("viewDetailAction"/);
    assert.equal(peopleView.includes("clearBlocksMetaCache()"), false, "刷新名册不得无条件驱逐全局共享 IAL 缓存");
    assert.match(peopleView, /expectedRefreshGen !== refreshGeneration \|\| expectedRosterGen !== rosterLoadGeneration/);

    const settingsView = fs.readFileSync(path.join(ROOT, "src", "components", "SettingsView.svelte"), "utf8");
    assert.match(settingsView, /value="updated"/);
    assert.match(settingsView, /value="stale"/);
    assert.match(settingsView, /draft\.pinStarredFirst/);

    const coordinator = fs.readFileSync(path.join(ROOT, "src", "panels", "ui-coordinator.ts"), "utf8");
    assert.match(coordinator, /options\?\.openDetail/);
    assert.match(coordinator, /closeDialog\(\);\s*openDetail\(\);/);
    assert.match(coordinator, /openDetailInitialTab:\s*"records"/);
    assert.match(coordinator, /translateText\(this\.i18n,\s*"contactCreatedToast"/);
    assert.match(coordinator, /translateText\(this\.i18n,\s*"viewDetailAction"/);
});

test("P1-1 回归：快速切回 name → updated → name 不丢最后一次排序，写失败不卡死后续新版设置", async () => {
    function deferred<T>() {
        let resolve!: (value: T) => void;
        let reject!: (error: Error) => void;
        const promise = new Promise<T>((res, rej) => {
            resolve = res;
            reject = rej;
        });
        return { promise, resolve, reject };
    }

    let stored = structuredClone(DEFAULT_VIEW_PREFERENCES);
    let failWrites = false;
    let writeGate: Promise<void> | undefined;
    const plugin = {
        async loadData() {
            return structuredClone(stored);
        },
        async saveData(_key: string, next: unknown) {
            await writeGate;
            if (failWrites) throw new Error("模拟磁盘写入失败");
            stored = structuredClone(next as ViewPreferences);
        },
    } as unknown as Plugin;

    let parentProps: ViewPreferences = await loadViewPreferences(plugin);
    const sync = new PeoplePreferenceSync(parentProps);
    const requests = createPreferenceRequests({
        load: () => loadViewPreferences(plugin),
        save: (next, baseline) => saveViewPreferences(plugin, next, baseline),
        apply: (next) => {
            parentProps = next;
            sync.receiveConfirmed(next);
        },
    });

    // 1. 挂起第一次写入期间快速 name -> updated -> name
    const gate = deferred<void>();
    writeGate = gate.promise;
    const step1 = sync.stagePatch({ peopleSort: "updated" });
    const p1 = requests.save(step1.next, step1.baseline)
        .then((saved) => { sync.settleSuccess(step1.request, saved); })
        .catch((err) => { sync.settleFailure(step1.request, step1.next); throw err; });

    // 父层 props 此时仍为 name；快速切回 name
    assert.equal(parentProps.peopleSort, "name");
    const step2 = sync.stagePatch({ peopleSort: "name" });
    const p2 = requests.save(step2.next, step2.baseline)
        .then((saved) => { sync.settleSuccess(step2.request, saved); })
        .catch((err) => { sync.settleFailure(step2.request, step2.next); throw err; });

    gate.resolve();
    await Promise.all([p1, p2]);
    assert.equal(sync.hasPendingSort(), false);
    assert.equal(parentProps.peopleSort, "name");
    assert.equal((await loadViewPreferences(plugin)).peopleSort, "name");

    // 2. 同款测试 pinStarredFirst：false -> true -> false 切回不丢失
    const gatePin = deferred<void>();
    writeGate = gatePin.promise;
    const pin1 = sync.stagePatch({ pinStarredFirst: true });
    const pp1 = requests.save(pin1.next, pin1.baseline)
        .then((saved) => { sync.settleSuccess(pin1.request, saved); });
    const pin2 = sync.stagePatch({ pinStarredFirst: false });
    const pp2 = requests.save(pin2.next, pin2.baseline)
        .then((saved) => { sync.settleSuccess(pin2.request, saved); });
    gatePin.resolve();
    await Promise.all([pp1, pp2]);
    assert.equal(sync.hasPendingPin(), false);
    assert.equal(parentProps.pinStarredFirst, false);

    // 3. 写入失败时 pending 必须结算释放，后续设置页保存不同新值（updated / created）不被屏蔽
    writeGate = undefined;
    failWrites = true;
    const failedStep = sync.stagePatch({ peopleSort: "updated" });
    await assert.rejects(
        requests.save(failedStep.next, failedStep.baseline)
            .then((saved) => { sync.settleSuccess(failedStep.request, saved); })
            .catch((err) => {
                sync.settleFailure(failedStep.request, failedStep.next);
                throw err;
            }),
        /模拟磁盘写入失败/,
    );
    assert.equal(sync.hasPendingSort(), false, "保存失败后 pendingSort 必须释放");

    // 设置页随后保存 created（新 revision），名册端不得被卡死的 pending 吞掉
    failWrites = false;
    const fromSettings = await saveViewPreferences(plugin, { ...parentProps, peopleSort: "created" }, parentProps);
    parentProps = fromSettings;
    const received = sync.receiveConfirmed(parentProps);
    assert.equal(received.confirmed.peopleSort, "created");
    assert.equal(sync.hasPendingSort(), false);
});

test("P1-2 回归：全局/罗盘「保存并完善档案」在已有工作台首页与冷启动下均直达 records 详情", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    const target = new EventTarget();
    Object.defineProperty(globalThis, "window", { configurable: true, value: target });
    const owner = {};
    const token = createLifecycleToken();
    const createdPerson = makePerson({ docId: "20261203110000-new0001", name: "测试直达" });

    try {
        // 场景 A：工作台已在首页打开，独立创建弹窗必须先退出 busy 并关闭卸载，再派发直达导航
        let workbenchView = "home";
        let openedDetail: { person: ContactSummary; tab?: string } | null = null;
        let dialogBusy = true;
        let dialogMounted = true;

        const unsubscribeA = subscribeWorkbenchNavigation(owner, (request) => {
            // 模拟 Workbench.openPeople 走 canLeave.requestClose() 检查 orphanScope 是否仍有 busy 项
            if (dialogBusy || dialogMounted) return;
            workbenchView = request.view;
            if (request.focus?.openDetailPerson) {
                openedDetail = {
                    person: request.focus.openDetailPerson,
                    tab: request.focus.openDetailInitialTab,
                };
            }
        }, token);

        try {
            // 正确的收口顺序：persist finally 释放 busy → closeDialog 卸载 → 派发直达
            dialogBusy = false;
            dialogMounted = false;
            requestWorkbenchNavigation(owner, {
                view: "people",
                focus: { openDetailPerson: createdPerson, openDetailInitialTab: "records" },
            }, token);
            assert.equal(workbenchView, "people");
            assert.equal(openedDetail?.person.docId, createdPerson.docId);
            assert.equal(openedDetail?.tab, "records");
        } finally {
            unsubscribeA();
        }

        // 场景 B：冷启动——创建弹窗关闭并排队待办导航后，工作台挂载订阅立即消费并进入详情
        let coldOpenedDetail: { person: ContactSummary; tab?: string } | null = null;
        requestWorkbenchNavigation(owner, {
            view: "people",
            focus: { openDetailPerson: createdPerson, openDetailInitialTab: "records" },
        }, token);

        const unsubscribeB = subscribeWorkbenchNavigation(owner, (request) => {
            if (request.focus?.openDetailPerson) {
                coldOpenedDetail = {
                    person: request.focus.openDetailPerson,
                    tab: request.focus.openDetailInitialTab,
                };
            }
        }, token);
        try {
            assert.equal(coldOpenedDetail?.person.docId, createdPerson.docId);
            assert.equal(coldOpenedDetail?.tab, "records");
        } finally {
            unsubscribeB();
        }
    } finally {
        token.invalidate();
        if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
        else Reflect.deleteProperty(globalThis, "window");
    }
});

test("P2-1 回归：14 位时间戳严格日历校验，拒绝越界日期进位覆盖 createdAt 回退", () => {
    assert.equal(parseContactTimestamp("20261332016100"), undefined);
    assert.equal(parseContactTimestamp("20261332016100-abc1234"), undefined);
    assert.equal(parseContactTimestamp("20260229120000"), undefined, "2026 年非闰年，2 月 29 日非法");
    assert.equal(parseContactTimestamp("20240229120000") !== undefined, true, "2024 年闰年 2 月 29 日合法");
    assert.equal(parseContactTimestamp("20260431120000"), undefined, "4 月 31 日非法");

    const invalidDocIdWithCreated = makePerson({
        docId: "20261332016100-badtime",
        name: "边界人",
        createdAt: 1_700_000_000_000,
    });
    assert.equal(resolveContactUpdatedAt(invalidDocIdWithCreated), 1_700_000_000_000);

    const invalidDocIdNoCreated = makePerson({
        docId: "20261332016100-badtime",
        name: "无时间",
    });
    assert.equal(resolveContactUpdatedAt(invalidDocIdNoCreated), 0);
});

test("P1-1 二审回归：名册保存 updated 失败 → 设置页保存其他字段或同字段 → 点击重试绝不回滚无关设置", async () => {
    let stored = structuredClone(DEFAULT_VIEW_PREFERENCES);
    let failNextSave = false;
    const plugin = {
        async loadData() {
            return structuredClone(stored);
        },
        async saveData(_key: string, next: unknown) {
            if (failNextSave) throw new Error("模拟网络超时");
            stored = structuredClone(next as ViewPreferences);
        },
    } as unknown as Plugin;

    let parentProps: ViewPreferences = await loadViewPreferences(plugin);
    const sync = new PeoplePreferenceSync(parentProps);
    const requests = createPreferenceRequests({
        load: () => loadViewPreferences(plugin),
        save: (next, baseline) => saveViewPreferences(plugin, next, baseline),
        apply: (next) => {
            parentProps = next;
            sync.receiveConfirmed(next);
        },
    });

    // 场景 A：名册保存 peopleSort: "updated" 失败；随后设置页仅更新了 pinStarredFirst: true 和 staleThresholdDays: 93
    // 名册点「重试」只重放 { peopleSort: "updated" }，不得把 pinStarredFirst / staleThresholdDays 盖回 false / 30！
    failNextSave = true;
    const stagedFail = sync.stagePatch({ peopleSort: "updated" });
    await assert.rejects(
        requests.save(stagedFail.next, stagedFail.baseline)
            .then((saved) => sync.settleSuccess(stagedFail.request, saved))
            .catch((err) => { sync.settleFailure(stagedFail.request, stagedFail.next); throw err; }),
        /模拟网络超时/,
    );
    assert.deepEqual(sync.getFailedPatch(), { peopleSort: "updated" });

    failNextSave = false;
    const settingsSaved1 = await saveViewPreferences(plugin, {
        ...parentProps,
        pinStarredFirst: true,
        staleThresholdDays: 93,
    }, parentProps);
    parentProps = settingsSaved1;
    const recv1 = sync.receiveConfirmed(parentProps);
    assert.equal(recv1.hasFailedPatch, true, "设置页未改 peopleSort，失败的排序补丁仍待重试");

    const retry1 = sync.stageRetry();
    const savedRetry1 = await requests.save(retry1.next, retry1.baseline);
    sync.settleSuccess(retry1.request, savedRetry1);
    const persisted1 = await loadViewPreferences(plugin);
    assert.equal(persisted1.peopleSort, "updated");
    assert.equal(persisted1.pinStarredFirst, true, "重试不得回滚设置页保存的 pinStarredFirst");
    assert.equal(persisted1.staleThresholdDays, 93, "重试不得回滚设置页保存的 staleThresholdDays");

    // 场景 B：名册保存 peopleSort: "name" 失败 → 设置页同时保存 peopleSort: "created"、pinStarredFirst: false、staleThresholdDays: 45
    // → 同步收口同字段失败补丁，即使触发重试也绝不把 created / false / 45 盖回旧值！
    failNextSave = true;
    const stagedFail2 = sync.stagePatch({ peopleSort: "name" });
    await assert.rejects(
        requests.save(stagedFail2.next, stagedFail2.baseline)
            .then((saved) => sync.settleSuccess(stagedFail2.request, saved))
            .catch((err) => { sync.settleFailure(stagedFail2.request, stagedFail2.next); throw err; }),
        /模拟网络超时/,
    );
    assert.deepEqual(sync.getFailedPatch(), { peopleSort: "name" });

    failNextSave = false;
    const settingsSaved2 = await saveViewPreferences(plugin, {
        ...parentProps,
        peopleSort: "created",
        pinStarredFirst: false,
        staleThresholdDays: 45,
    }, parentProps);
    parentProps = settingsSaved2;
    const recv2 = sync.receiveConfirmed(parentProps);
    assert.equal(recv2.hasFailedPatch, false, "设置页更新了 peopleSort，失败补丁应同步收口清空");

    const retry2 = sync.stageRetry();
    const savedRetry2 = await requests.save(retry2.next, retry2.baseline);
    sync.settleSuccess(retry2.request, savedRetry2);
    const persisted2 = await loadViewPreferences(plugin);
    assert.equal(persisted2.peopleSort, "created");
    assert.equal(persisted2.pinStarredFirst, false);
    assert.equal(persisted2.staleThresholdDays, 45);
});

test("P1-2 二审回归：缓存命中先返回 updatedAt=123 后延迟完成 project()，最终名册仍保留 updatedAt=123", async () => {
    const basePerson = makePerson({ docId: "doc-last", name: "最后页联系人" });
    let people = [basePerson];
    const roundMetaMap = new Map<string, ContactDocMetaPatch>();

    // 模拟 PeopleView 中延迟完成的完整名册投影 project(people)
    let resolveProject!: (projected: ContactSummary[]) => void;
    const snapshotBeforeMeta = [...people];
    const projectPromise = new Promise<ContactSummary[]>((resolve) => {
        resolveProject = resolve;
    });

    // 1. 缓存命中的元数据查询先返回 updatedAt = 123
    roundMetaMap.set("doc-last", { updatedAt: 123, createdAt: 100 });
    people = mergeContactDocMeta(people, roundMetaMap);
    assert.equal(people[0].updatedAt, 123);

    // 2. 随后 project() 基于较早未含 updatedAt 的快照完成，只补充 profile/isSelf 等投影字段
    resolveProject(snapshotBeforeMeta.map((p) => ({ ...p, isSelf: false })));
    const projected = await projectPromise;

    // 3. PeopleView 提交前合并 roundMetaMap 与当前 people 的元数据，绝不冲空 updatedAt
    people = mergeContactDocMeta(projected, roundMetaMap, people);
    assert.equal(people[0].updatedAt, 123, "完整投影完成后不得把已查到的 updatedAt 覆盖回空");
    assert.equal(people[0].createdAt, 100);
    assert.equal(people[0].isSelf, false);

    // 反向场景：若 project() 先完成，之后异步元数据再到达，同样保留 updatedAt=123
    const roundMetaMap2 = new Map<string, ContactDocMetaPatch>();
    let people2 = [makePerson({ docId: "doc-last-2", name: "后到达" })];
    people2 = mergeContactDocMeta([{ ...people2[0], isSelf: true }], roundMetaMap2, people2);
    assert.equal(people2[0].updatedAt, undefined);
    roundMetaMap2.set("doc-last-2", { updatedAt: 123 });
    people2 = mergeContactDocMeta(people2, roundMetaMap2);
    assert.equal(people2[0].updatedAt, 123);
    assert.equal(people2[0].isSelf, true);
});

test("P2 三审回归：先收到设置页新版 rev+1 改动、后收到旧请求失败结算，stageRetry 绝不再重挂旧字段", async () => {
    let stored = structuredClone(DEFAULT_VIEW_PREFERENCES);
    const plugin = {
        async loadData() {
            return structuredClone(stored);
        },
        async saveData(_key: string, next: unknown) {
            stored = structuredClone(next as ViewPreferences);
        },
    } as unknown as Plugin;

    let parentProps: ViewPreferences = await loadViewPreferences(plugin);
    const sync = new PeoplePreferenceSync(parentProps);

    // 1. 暂存旧请求：peopleSort: "updated"（发起时 baseRevision = 0）
    const oldReq = sync.stagePatch({ peopleSort: "updated" });

    // 2. 在旧请求尚未返回时，设置页已保存 rev=1（peopleSort: "created"）并同步到名册
    const settingsSaved = await saveViewPreferences(plugin, { ...parentProps, peopleSort: "created" }, parentProps);
    parentProps = settingsSaved;
    sync.receiveConfirmed(parentProps);

    // 3. 随后旧请求才报错结算：由于 confirmedFieldRevision.peopleSort (1) > baseRevision (0)，绝不重挂旧字段
    sync.settleFailure(oldReq.request, oldReq.next);
    assert.equal(sync.hasFailedPatch(), false);
    assert.deepEqual(sync.getFailedPatch(), {});

    // 4. 即使调用 stageRetry() 也不再生成 peopleSort: "updated"
    const retry = sync.stageRetry();
    assert.equal(retry.next.peopleSort, "created");
    const afterRetry = await saveViewPreferences(plugin, retry.next, retry.baseline);
    sync.settleSuccess(retry.request, afterRetry);
    assert.equal((await loadViewPreferences(plugin)).peopleSort, "created");
});
