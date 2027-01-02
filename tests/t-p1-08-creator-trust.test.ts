/**
 * T-P1-08 / T-P207-02：自媒体博主信任清单（独立信息源视口）
 * 覆盖：4 档信任等级、URL/账号查重、50 位博主硬隔离（降温/生日/往来/久未联系/行动卡）、
 * 一人一文档纯 Markdown、外部桥与 MCP 只读查询、双语词典与 CSS 零增长。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, after } from "node:test";
import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../src/domain/model.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import type { ExchangeRecord } from "../src/domain/exchanges.ts";
import type { InteractionStore } from "../src/domain/interactions.ts";
import {
    CREATOR_DOC_FOLDER_TITLE,
    CREATOR_TRUST_LEVELS,
    CREATOR_TRUST_STORAGE_KEY,
    creatorAccountConflict,
    creatorDocumentHPath,
    creatorIsDueForVerification,
    dedupeCreatorAccounts,
    lookupCreatorTrust,
    normalizeCreatorTrustRecord,
    normalizeCreatorTrustStore,
    normalizeCreatorPlatform,
    normalizeCreatorTrustLevel,
    normalizeCreatorUrl,
    parseCreatorTrustStoreForWrite,
    renderCreatorTrustMarkdown,
} from "../src/domain/creator-trust.ts";
import { buildCoolingRadarItems } from "../src/domain/cooling-radar.ts";
import { upcomingBirthdays } from "../src/domain/occasions.ts";
import { lastInteractionByPerson, staleContacts } from "../src/domain/interactions.ts";
import { computeExchangesSummary } from "../src/domain/exchanges-summary.ts";
import { computeRelationshipHealthDistribution } from "../src/domain/cadence.ts";
import { buildActionCards } from "../src/domain/action-list.ts";
import { setKernelTransport } from "../src/api/client.ts";
import {
    CREATOR_TRUST_ATTR,
    CREATOR_TRUST_ID_ATTR,
    deleteCreatorTrustRecord,
    loadCreatorTrustSnapshot,
    queryCreatorTrust,
    saveCreatorTrustRecord,
} from "../src/services/creator-trust.ts";

const NB_ID = "20260101000000-notes01";
const DOC_ID = "20270102000000-creat01";
const SETTINGS = { notebookId: NB_ID, notebookName: "人脉" } as ContactsSettings;

after(() => setKernelTransport(null));

function person(docId: string, name: string, patch: Partial<ContactSummary> = {}): ContactSummary {
    return {
        docId,
        itemId: `item-${docId}`,
        name,
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds: [],
        ...patch,
    };
}

function creatorPerson(index: number): ContactSummary {
    const seq = String(index).padStart(2, "0");
    return person(`20260101000000-crt${seq}aa`, `博主${seq}`, {
        entityKind: "creator",
        birthday: `1990-01-${String((index % 28) + 1).padStart(2, "0")}`,
        group: "信息源",
    });
}

function interactionStore(events: InteractionStore["events"]): InteractionStore {
    return { schemaVersion: 1, events, tombstones: [] };
}

test("T-P1-08：4 档信任等级（颜色语义 + 图标）与平台/等级归一化", () => {
    assert.deepEqual(
        CREATOR_TRUST_LEVELS.map((item) => [item.value, item.emoji, item.label, item.tone]),
        [
            ["core", "🛡️", "核心信任", "success"],
            ["recommended", "👍", "值得参考", "brand"],
            ["watch", "🔍", "持续观察", "warning"],
            ["avoid", "⛔", "避雷拉黑", "danger"],
        ],
    );
    assert.equal(normalizeCreatorTrustLevel("🛡️ 核心信任"), "core");
    assert.equal(normalizeCreatorTrustLevel("trusted"), "core");
    assert.equal(normalizeCreatorTrustLevel("值得参考"), "recommended");
    assert.equal(normalizeCreatorTrustLevel("observe"), "watch");
    assert.equal(normalizeCreatorTrustLevel("黑名单"), "watch");
    assert.equal(normalizeCreatorTrustLevel("blacklist"), "avoid");
    assert.equal(normalizeCreatorPlatform("B站"), "bilibili");
    assert.equal(normalizeCreatorPlatform("twitter.com"), "x");
    assert.equal(normalizeCreatorPlatform("unknown"), "other");
});

test("T-P1-08：主页 URL 规范化消去协议/移动端/尾斜杠/跟踪参数，twitter 归并 x.com，多平台账号去重", () => {
    assert.equal(normalizeCreatorUrl("https://www.Bilibili.com/@Creator-A/?spm_id_from=333&utm_source=x"), "bilibili.com/@Creator-A");
    assert.equal(normalizeCreatorUrl("http://m.bilibili.com/@Creator-A"), "bilibili.com/@Creator-A");
    assert.equal(normalizeCreatorUrl("https://twitter.com/creator_a?ref=home&b=2&a=1"), "x.com/creator_a?a=1&b=2");
    assert.equal(normalizeCreatorUrl("https://x.com/creator_a/"), "x.com/creator_a");
    assert.equal(normalizeCreatorUrl("example.com/blog/"), "example.com/blog");

    const record = normalizeCreatorTrustRecord({
        name: "博主甲",
        accounts: [
            { platform: "bilibili", url: "https://www.bilibili.com/@creator-a/?spm=1", handle: "@creator-a" },
            { platform: "bilibili", url: "https://m.bilibili.com/@creator-a", handle: "creator-a" },
            { platform: "x", url: "https://twitter.com/creator_a", handle: "@creator_a" },
            { platform: "x", url: "https://x.com/creator_a/" },
        ],
        domains: ["AI", "AI", " 财经 "],
        trustLevel: "core",
        verificationReminderEnabled: true,
    });
    assert.ok(record);
    assert.equal(record.entityKind, "creator");
    assert.equal(record.accounts.length, 2, "同平台同规范化 URL/账号必须去重");
    assert.deepEqual(record.domains, ["AI", "财经"]);
    assert.equal(record.accounts[0].normalizedUrl, "bilibili.com/@creator-a");
    assert.equal(record.accounts[1].platform, "x");

    const deduped = dedupeCreatorAccounts(record.accounts);
    assert.equal(deduped.length, 2);

    const store = normalizeCreatorTrustStore({
        schemaVersion: 1,
        records: [
            { id: "c1", name: "博主甲", accounts: [{ platform: "x", url: "https://x.com/shared" }], trustLevel: "core" },
        ],
    });
    const conflict = creatorAccountConflict(store, {
        id: "c2",
        accounts: normalizeCreatorTrustRecord({ id: "c2", name: "博主乙", accounts: [{ platform: "x", url: "https://twitter.com/shared?utm_source=20" }] })!.accounts,
    });
    assert.ok(conflict, "跨记录重复主页必须被识别");
    assert.equal(conflict?.record.name, "博主甲");

    // 同一人自己的账号不视为冲突
    const sameRecord = normalizeCreatorTrustRecord({ id: "c1", name: "博主甲", accounts: [{ platform: "x", url: "https://x.com/shared/" }] })!;
    assert.equal(creatorAccountConflict(store, sameRecord), null);
});

test("T-P1-08：50 位信任博主硬隔离——降温雷达/生日/久未联系/往来/温度分布/行动卡零泄漏", () => {
    const creators = Array.from({ length: 50 }, (_, i) => creatorPerson(i + 1));
    const real = person("20260101000000-real01a", "现实好友", { birthday: "1992-01-02", group: "朋友" });

    // 1) 降温雷达：50 位从未互动/长期未互动的博主不得进入；现实好友仍正常进入
    const radar = buildCoolingRadarItems({
        people: [...creators, real],
        nowTime: new Date(2027, 0, 2, 12, 0, 0).getTime(),
        defaultCadenceDays: 30,
    });
    assert.equal(radar.filter((item) => item.person.entityKind === "creator").length, 0);
    assert.deepEqual(radar.map((item) => item.person.docId), [real.docId]);

    // 2) 生日提醒：全部博主生日在 1 月也不得出现
    const birthdays = upcomingBirthdays([...creators, real], new Date(2027, 0, 1, 12, 0, 0));
    assert.equal(birthdays.filter((item) => item.person.entityKind === "creator").length, 0);
    assert.deepEqual(birthdays.map((item) => item.person.docId), [real.docId]);

    // 3) 久未联系 / 最近互动投影：博主被排除
    const store = interactionStore([]);
    const lastMap = lastInteractionByPerson(store, [...creators, real], new Date(2027, 0, 2));
    assert.equal(lastMap.size, 1);
    assert.ok(lastMap.has(real.docId));
    const stale = staleContacts(store, [...creators, real], 30, new Date(2027, 0, 2));
    assert.deepEqual(stale.map((item) => item.person.docId), [real.docId]);

    // 4) 人情往来：博主不进入人物名册映射（即使存在历史往来记录也不显示其姓名）
    const exchange = (id: string, personDocId: string): ExchangeRecord => ({
        id,
        personDocId,
        kind: "favor",
        direction: "receivable",
        description: "往来",
        currency: "CNY",
        occurredOn: "2026-12-01",
        dueOn: "",
        status: "open",
        settledOn: "",
        note: "",
        createdAt: 1,
        updatedAt: 2,
    });
    const summary = computeExchangesSummary(
        [exchange("ex-real", real.docId), exchange("ex-creator", creators[0].docId)],
        [...creators, real],
    );
    const realRecord = summary.records.find((item) => item.id === "ex-real");
    const creatorRecord = summary.records.find((item) => item.id === "ex-creator");
    assert.equal(realRecord?.personName, "现实好友");
    assert.equal(creatorRecord?.personName, "未命名联系人");

    // 5) 关系温度分布：total 仅统计现实人脉
    const dist = computeRelationshipHealthDistribution([...creators, real], {}, {}, 30, new Date(2027, 0, 2).getTime());
    assert.equal(dist.total, 1);
    assert.equal(dist.unknown.count, 1);
    assert.deepEqual(dist.unknown.itemIds, [real.itemId]);

    // 6) 行动卡：博主即使生日当天/从未联系/有跟进事项也不产生卡片
    const cards = buildActionCards(
        [
            ...creators.map((p) => ({
                person: p,
                birthdayDaysUntil: 0,
                birthdayDate: "2027-01-02",
                lastDaysAgo: undefined,
                staleThreshold: 30,
                followUps: [{ id: "fu-c", title: "跟进博主", dueDate: "2027-01-02" }],
            })),
            {
                person: real,
                birthdayDaysUntil: 0,
                birthdayDate: "2027-01-02",
                lastDaysAgo: undefined,
                staleThreshold: 30,
                followUps: [{ id: "fu-r", title: "跟进好友", dueDate: "2027-01-02" }],
            },
        ],
        "2027-01-02",
    );
    assert.equal(cards.filter((card) => card.person.entityKind === "creator" || card.person.docId.startsWith("20260101000000-crt")).length, 0);
    assert.equal(cards.some((card) => card.person.docId === real.docId), true);
});

test("T-P1-08：信任博主记录归一化、查重索引与查询（平台/账号/主页/名称）", () => {
    const store = normalizeCreatorTrustStore({
        schemaVersion: 1,
        records: [
            normalizeCreatorTrustRecord({
                id: "c-core",
                name: "核心博主",
                accounts: [
                    { platform: "bilibili", url: "https://www.bilibili.com/@core?spm=1", handle: "@core" },
                    { platform: "wechat", handle: "core_wx" },
                ],
                domains: ["AI"],
                trustLevel: "core",
                updatedAt: 10,
            }),
            normalizeCreatorTrustRecord({
                id: "c-watch",
                name: "观察博主",
                accounts: [{ platform: "zhihu", url: "https://zhihu.com/people/watch" }],
                domains: ["财经"],
                trustLevel: "watch",
                updatedAt: 20,
            }),
        ],
    });
    assert.ok(store.records.length === 2);

    assert.equal(lookupCreatorTrust(store, { platform: "bilibili", accountId: "https://m.bilibili.com/@core/?utm_source=share" })?.id, "c-core");
    assert.equal(lookupCreatorTrust(store, { platform: "bilibili", accountId: "@CORE" })?.id, "c-core");
    assert.equal(lookupCreatorTrust(store, { platform: "wechat", accountId: "@Core_WX" })?.id, "c-core");
    assert.equal(lookupCreatorTrust(store, { name: "观察博主" })?.id, "c-watch");
    assert.equal(lookupCreatorTrust(store, { platform: "zhihu", name: "观察博主" })?.id, "c-watch");
    assert.equal(lookupCreatorTrust(store, { platform: "douyin", accountId: "@core" }), null);
    assert.equal(lookupCreatorTrust(store, { name: "查无此人" }), null);
    assert.equal(lookupCreatorTrust(store, {}), null);

    const due = creatorIsDueForVerification({ lastVerifiedDate: "2026-10-01", verificationReminderEnabled: true }, new Date(2027, 0, 2));
    const fresh = creatorIsDueForVerification({ lastVerifiedDate: "2026-12-20", verificationReminderEnabled: true }, new Date(2027, 0, 2));
    const disabled = creatorIsDueForVerification({ lastVerifiedDate: "", verificationReminderEnabled: false }, new Date(2027, 0, 2));
    assert.equal(due, true);
    assert.equal(fresh, false);
    assert.equal(disabled, false);

    assert.throws(() => parseCreatorTrustStoreForWrite("{oops"), /合法 JSON/);
    assert.throws(() => parseCreatorTrustStoreForWrite({ schemaVersion: 1, records: "bad" }), /结构异常|records/);
});

test("T-P1-08：单博主纯 Markdown 渲染含证据时间线块引用、恰饭立场、代表作品与核验日期", () => {
    const record = normalizeCreatorTrustRecord({
        id: "c1",
        name: "博主甲",
        accounts: [{ platform: "bilibili", url: "https://www.bilibili.com/@a", handle: "@a" }],
        domains: ["AI", "投资"],
        trustLevel: "recommended",
        positioning: "长期跟踪 AI 产业",
        verificationTrail: [
            { id: "e1", date: "2026-12-01", summary: "连续 3 年可复核", blockRef: "((20261201000000-blockaa))", sourceUrl: "https://example.com/e" },
        ],
        sponsorshipNotes: "不接现金贷推广",
        representativeWorks: [{ id: "w1", title: "代表作", url: "https://example.com/w" }],
        lastVerifiedDate: "2026-12-01",
        verificationReminderEnabled: true,
        docId: DOC_ID,
        hpath: "/03-小驴人脉/信任博主/博主甲",
    });
    assert.ok(record);
    const md = renderCreatorTrustMarkdown(record);
    assert.match(md, /entityKind: creator/);
    assert.match(md, /👍 值得参考/);
    assert.match(md, /长期跟踪 AI 产业/);
    assert.match(md, /20261201000000-blockaa/, "证据时间线需保留思源块引用");
    assert.match(md, /不接现金贷推广/);
    assert.match(md, /https:\/\/example\.com\/w/);
    assert.match(md, /2026-12-01/);

    assert.match(creatorDocumentHPath({ notebookName: "人脉", rootPath: "/03-小驴人脉" }, "博主/甲"), new RegExp(`${CREATOR_DOC_FOLDER_TITLE}/博主_甲|博主／甲|博主`));
    assert.equal(creatorDocumentHPath({ notebookName: "人脉" }, "   ").includes(CREATOR_DOC_FOLDER_TITLE), true);
});

test("T-P1-08：服务层一人一文档保存/更新/查重/删除，独立 JSON + 90 天核验清单", async () => {
    const state = new Map<string, unknown>();
    const plugin = {
        data: {},
        async loadData(key: string) {
            return structuredClone(state.get(key) ?? null);
        },
        async saveData(key: string, value: unknown) {
            state.set(key, structuredClone(value));
        },
    } as unknown as Plugin;

    const calls: Array<{ route: string; body: Record<string, unknown> }> = [];
    let docSeq = 0;
    setKernelTransport({
        post: async (route, body) => {
            calls.push({ route, body });
            if (route === "/api/notebook/lsNotebooks") {
                return { code: 0, msg: "", data: { notebooks: [{ id: NB_ID, name: "人脉", encrypted: false }] } };
            }
            if (route === "/api/filetree/createDocWithMd") {
                docSeq += 1;
                return { code: 0, msg: "", data: docSeq === 1 ? DOC_ID : "20270102000000-creat02" };
            }
            return { code: 0, msg: "", data: null };
        },
    });

    const created = await saveCreatorTrustRecord(plugin, SETTINGS, {
        name: "可信博主甲",
        accounts: [{ platform: "bilibili", url: "https://www.bilibili.com/@a/?spm=1", handle: "@a" }],
        domains: ["AI", "财经"],
        trustLevel: "core",
        positioning: "长期跟踪 AI",
        verificationTrail: [{ id: "e1", date: "2026-12-01", summary: "连续 3 年可复核", blockRef: "20261201000000-blockaa", sourceUrl: "" }],
        sponsorshipNotes: "不接现金贷推广",
        representativeWorks: [{ id: "w1", title: "代表作", url: "https://example.com/w" }],
        lastVerifiedDate: "2026-10-01",
        verificationReminderEnabled: true,
    });
    assert.equal(created.created, true);
    assert.equal(created.record.docId, DOC_ID);
    assert.equal(created.record.entityKind, "creator");
    assert.equal(created.record.trustLevel, "core");
    assert.equal(calls.filter((c) => c.route === "/api/filetree/createDocWithMd").length, 1);
    const createCall = calls.find((c) => c.route === "/api/filetree/createDocWithMd")!;
    assert.equal(createCall.body.notebook, NB_ID);
    assert.match(String(createCall.body.path), /信任博主/);
    assert.match(String(createCall.body.markdown), /20261201000000-blockaa/);
    const attrCall = calls.find((c) => c.route === "/api/attr/setBlockAttrs")!;
    assert.deepEqual(attrCall.body.attrs, { [CREATOR_TRUST_ATTR]: "creator", [CREATOR_TRUST_ID_ATTR]: created.record.id });

    const raw = state.get(CREATOR_TRUST_STORAGE_KEY) as { schemaVersion: number; records: any[] };
    assert.equal(raw.schemaVersion, 1);
    assert.equal(raw.records.length, 1);

    // 更新：仍写回同一文档，不重复建文档
    const updated = await saveCreatorTrustRecord(plugin, SETTINGS, {
        ...created.record,
        trustLevel: "avoid",
        sponsorshipNotes: "已确认多次恰饭未标注",
    });
    assert.equal(updated.created, false);
    assert.equal(updated.record.docId, DOC_ID);
    assert.equal(updated.record.trustLevel, "avoid");
    assert.equal(calls.filter((c) => c.route === "/api/filetree/createDocWithMd").length, 1);
    const updateCall = calls.find((c) => c.route === "/api/block/updateBlock")!;
    assert.equal(updateCall.body.id, DOC_ID);
    assert.match(String(updateCall.body.data), /避雷拉黑/);
    assert.equal((state.get(CREATOR_TRUST_STORAGE_KEY) as any).records.length, 1);

    // 跨博主重复账号/规范化主页被拒绝
    await assert.rejects(
        () => saveCreatorTrustRecord(plugin, SETTINGS, {
            name: "另一位博主",
            accounts: [{ platform: "bilibili", url: "https://m.bilibili.com/@a?utm_source=dup" }],
        }),
        /已归属信任博主「可信博主甲」/,
    );
    assert.equal((state.get(CREATOR_TRUST_STORAGE_KEY) as any).records.length, 1);
    assert.equal(calls.filter((c) => c.route === "/api/filetree/createDocWithMd").length, 1);

    // 只读查询 & 90 天核验快照
    const queried = await queryCreatorTrust(plugin, { platform: "bilibili", accountId: "@A" });
    assert.equal(queried?.id, created.record.id);
    const snapshot = await loadCreatorTrustSnapshot(plugin, new Date(2027, 0, 2, 12, 0, 0));
    assert.equal(snapshot.records.length, 1);
    assert.deepEqual(snapshot.dueIds, [created.record.id], "2026-10-01 核验已超过 90 天");
    assert.equal(snapshot.dueCount, 1);

    // 名称必填/控制字符拒绝
    await assert.rejects(() => saveCreatorTrustRecord(plugin, SETTINGS, { name: "  " }), /博主名称为必填项/);
    await assert.rejects(() => saveCreatorTrustRecord(plugin, SETTINGS, { name: "换\n行" }), /控制字符/);

    // 删除仅移除索引，不删思源文档
    assert.equal(await deleteCreatorTrustRecord(plugin, "missing-id"), false);
    assert.equal(await deleteCreatorTrustRecord(plugin, created.record.id), true);
    assert.equal((state.get(CREATOR_TRUST_STORAGE_KEY) as any).records.length, 0);
    assert.equal(calls.some((c) => c.route === "/api/block/deleteBlock"), false);
});

test("T-P1-08：外部桥能力账本声明 lookupCreatorTrust / creators.read", () => {
    const bridgeSource = readFileSync(new URL("../src/domain/external-bridge.ts", import.meta.url), "utf8");
    assert.match(bridgeSource, /"lookupCreatorTrust"/);
    assert.match(bridgeSource, /"creators\.read"/);
    const docs = readFileSync(new URL("../docs/BRIDGE.md", import.meta.url), "utf8");
    assert.match(docs, /lookupCreatorTrust/);
    assert.match(docs, /creators\.read/);
});

test("T-P1-08：双语词典键对齐且组件无新增 <style>（CSS 0% 增长）", () => {
    const zh = JSON.parse(readFileSync(new URL("../public/i18n/zh-CN.json", import.meta.url), "utf8")) as Record<string, string>;
    const en = JSON.parse(readFileSync(new URL("../public/i18n/en.json", import.meta.url), "utf8")) as Record<string, string>;
    assert.equal(Object.keys(en).length, Object.keys(zh).length, "中英词典键总数一致");
    const creatorKeys = Object.keys(zh).filter((key) => /^(creator|viewport)/.test(key));
    assert.ok(creatorKeys.length >= 50, `信任博主词典键不足：${creatorKeys.length}`);
    for (const key of creatorKeys) {
        assert.ok(en[key] && en[key].trim(), `en 缺少 ${key}`);
        assert.ok(zh[key] && zh[key].trim(), `zh 缺少 ${key}`);
        assert.equal(/[\u4e00-\u9fff]/.test(en[key]), false, `en 含中文：${key}`);
    }
    const view = readFileSync(new URL("../src/components/CreatorTrustView.svelte", import.meta.url), "utf8");
    assert.equal(/<style[\s>]/.test(view), false, "CreatorTrustView 不得新增 <style> 块");
    assert.equal(/font-size:\s*(\d|1[01])px/.test(view), false, "不得出现小于 12px 的字号");
});
