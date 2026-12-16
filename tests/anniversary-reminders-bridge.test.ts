import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
    anniversaryRemindOffsets,
    normalizeRemindOffsets,
    nextAnniversary,
    validateAnniversary,
    type AnniversaryItem,
} from "../src/domain/anniversaries.ts";
import { lunarLeapMonth } from "../src/domain/lunar.ts";
import { buildContactEventsForIcs } from "../src/domain/ical-export.ts";
import { normalizeGiftIdeaStore } from "../src/domain/gift-ideas.ts";
import { normalizeExchangeStore } from "../src/domain/exchanges.ts";
import {
    normalizeCheckinAnniversary,
    pushOccasionsToCheckin,
    resetSessionSyncedOccasionKeys,
} from "../src/bridge/checkin.ts";
import type { ContactSummary } from "../src/domain/person.ts";

function person(patch: Partial<ContactSummary> = {}): ContactSummary {
    return {
        docId: "20260101000000-person1", itemId: "item-1", name: "张三", phone: "", email: "", wechat: "", website: "",
        birthday: "", isLunar: false, group: "", tags: [], relatedItemIds: [],
        ...patch,
    };
}

function anniversary(patch: Partial<AnniversaryItem> = {}): AnniversaryItem {
    return {
        id: "anniv-1", personDocId: "20260101000000-person1", title: "结婚纪念日", category: "wedding",
        date: "2026-06-18", isLunar: false, remindDaysBefore: 7, createdAt: 1, updatedAt: 1,
        ...patch,
    };
}

test("打卡推送归一：真实 AnniversaryItem 的 date/remindOffsets 正确映射为 month/day/最大提前档", () => {
    const normalized = normalizeCheckinAnniversary(anniversary({
        remindOffsets: [30, 14, 7, 1], remindDisabled: false,
    }));
    assert.ok(normalized);
    assert.equal(normalized.month, 6);
    assert.equal(normalized.day, 18);
    assert.equal(normalized.remindDays, 30);
    assert.equal(normalized.enabled, true);
    assert.equal(normalizeCheckinAnniversary(anniversary({ remindDisabled: true }))?.enabled, false);
    assert.equal(normalizeCheckinAnniversary({ id: "x", personDocId: "p", title: "t", date: "bad" }), null);

    // 旧测试形状继续兼容
    const legacy = normalizeCheckinAnniversary({ id: "old", personDocId: "p", title: "旧纪念日", month: 3, day: 8, remindBeforeDays: 5 } as any);
    assert.equal(legacy?.month, 3);
    assert.equal(legacy?.day, 8);
    assert.equal(legacy?.remindDays, 5);
});

test("打卡推送：现代 store 形状输出真实日期、多档提前量与农历闰月，静音不推送", async () => {
    resetSessionSyncedOccasionKeys();
    const calls: string[] = [];
    (globalThis as any).window = {
        siyuanCheckin: {
            protocol: 5,
            capabilities: ["occasions.read", "occasions.write"],
            queryOccasions: () => [],
            addOccasionQuick: async (text: string) => { calls.push(text); return { ok: true }; },
        },
    };
    const result = await pushOccasionsToCheckin({
        enabled: true,
        contacts: [person()],
        anniversaries: [
            anniversary({ remindOffsets: [30, 14, 7, 1] }),
            anniversary({ id: "anniv-2", title: "相识纪念", isLunar: true, lunarLeap: true, date: "2026-08-15", remindOffsets: [14, 7] }),
            anniversary({ id: "anniv-3", title: "已静音纪念日", remindDisabled: true }),
        ],
    });
    assert.equal(result.anniversariesPushed, 2);
    assert.equal(calls.length, 2);
    assert.match(calls[0], /每年 06-18 \(\(20260101000000-person1 '张三'\)\) 张三·结婚纪念日 提前30天提醒/);
    assert.match(calls[1], /农历闰8月15日/);
    assert.doesNotMatch(calls[1], /（闰月）/);
    assert.match(calls[1], /提前14天提醒/);
    assert.equal(calls.some((text) => text.includes("已静音纪念日")), false);
    delete (globalThis as any).window;
});

test("农历生日 fallback：使用 isLunar/birthday/lunarLeap，不再读旧 isLunarBirthday", async () => {
    resetSessionSyncedOccasionKeys();
    const calls: string[] = [];
    (globalThis as any).window = {
        siyuanCheckin: {
            protocol: 5,
            capabilities: ["occasions.write"],
            addOccasionQuick: async (text: string) => { calls.push(text); return { ok: true }; },
        },
    };
    const result = await pushOccasionsToCheckin({
        enabled: true,
        contacts: [person({ birthday: "1990-05-05", isLunar: true, lunarLeap: false })],
        anniversaries: [],
    });
    assert.equal(result.birthdaysSynced, 1);
    assert.match(calls[0], /农历5月5日/);
    assert.doesNotMatch(calls[0], /undefined/);
    delete (globalThis as any).window;
});

test("农历闰月生日推送使用打卡可解析的「农历闰M月D日」格式", async () => {
    resetSessionSyncedOccasionKeys();
    const calls: string[] = [];
    (globalThis as any).window = {
        siyuanCheckin: {
            protocol: 5,
            capabilities: ["occasions.write"],
            addOccasionQuick: async (text: string) => { calls.push(text); return { ok: true }; },
        },
    };
    const result = await pushOccasionsToCheckin({
        enabled: true,
        contacts: [person({ birthday: "1990-05-05", isLunar: true, lunarLeap: true })],
        anniversaries: [],
    });
    assert.equal(result.birthdaysSynced, 1);
    assert.match(calls[0], /农历闰5月5日/);
    assert.doesNotMatch(calls[0], /（闰月）/);
    delete (globalThis as any).window;
});

test("闰月回退：目标年无该闰月时按平月计算且 displayDate 不带闰", () => {
    const item = anniversary({
        date: "2025-06-15",
        isLunar: true,
        lunarLeap: true,
    });
    assert.deepEqual(validateAnniversary(item), []);
    const projection = nextAnniversary(item, new Date(2026, 0, 1));
    assert.ok(projection);
    assert.equal(projection.nextDate.getFullYear(), 2026);
    assert.equal(projection.nextDate.getMonth(), 6);
    assert.equal(projection.nextDate.getDate(), 28);
    assert.equal(projection.daysUntil, 208);
    assert.match(projection.displayDate, /六月十五/);
    assert.doesNotMatch(projection.displayDate, /闰/);
});

test("纪念日闰月：nextAnniversary 与 ICS 均按闰月展开", () => {
    let leapYear = 0;
    let leapMonth = 0;
    for (let year = 2026; year <= 2040; year += 1) {
        const month = lunarLeapMonth(year);
        if (month > 0) { leapYear = year; leapMonth = month; break; }
    }
    assert.ok(leapYear > 0 && leapMonth > 0, "测试年份区间应存在闰月");
    const item = anniversary({
        date: `${leapYear}-${String(leapMonth).padStart(2, "0")}-01`,
        isLunar: true,
        lunarLeap: true,
    });
    assert.deepEqual(validateAnniversary(item), []);
    const projection = nextAnniversary(item, new Date(leapYear, 0, 1));
    assert.ok(projection);
    assert.match(projection.displayDate, /闰/);
    const events = buildContactEventsForIcs(person(), [item], { includeBirthday: false, baseYear: leapYear, expandYears: 2 });
    assert.ok(events.length > 0);
    assert.ok(events.some((event) => event.summary.includes("闰月")));
});

test("多档偏移归一：排序去重、范围钳制并兼容旧单值", () => {
    assert.deepEqual(normalizeRemindOffsets([1, 30, 14, 30, 7, -1, 400]), [30, 14, 7, 1]);
    assert.equal(normalizeRemindOffsets("x"), undefined);
    assert.deepEqual(anniversaryRemindOffsets({ remindOffsets: [7, 30] }), [30, 7]);
    assert.deepEqual(anniversaryRemindOffsets({ remindDaysBefore: 5 }), [5]);
    assert.deepEqual(anniversaryRemindOffsets({}), [30, 14, 7, 1]);
    assert.ok(validateAnniversary(anniversary({ remindOffsets: [30, 30] })).some((error) => error.includes("不重复")));
    assert.ok(validateAnniversary(anniversary({ remindOffsets: [999] })).some((error) => error.includes("0 到 365")));
});

test("管家同步与批量：Hub 使用 nextDateKey，同步与提醒一屏卡承接批量同步与入口", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const hub = readFileSync(path.join(root, "src/components/dashboard/AnniversariesHubDialog.svelte"), "utf8");
    const card = readFileSync(path.join(root, "src/components/SyncRemindersCard.svelte"), "utf8");
    const facade = readFileSync(path.join(root, "src/services/contact-facade-methods.ts"), "utf8");
    assert.match(hub, /nextDateKey: toLocalDateKey\(proj\.nextDate\)/);
    assert.match(hub, /syncAnniversariesToHome\(item\.title, item\.nextDateKey\)/);
    assert.match(hub, /name="sync-reminders"/);
    assert.match(card, /runHomeSync/);
    assert.match(card, /批量同步管家/);
    assert.match(card, /syncUpcomingAnniversariesToHome\(90\)/);
    assert.match(facade, /async syncUpcomingAnniversariesToHome/);
    assert.match(facade, /toLocalDateKey\(projection\.nextDate\)/);
    const bridge = readFileSync(path.join(root, "src/bridge/external-bridge.ts"), "utf8");
    assert.match(bridge, /upcomingAnniversaries: async/);
    assert.match(bridge, /remindOffsets: anniversaryRemindOffsets\(item\)/);
    assert.match(bridge, /nextDateKey: toLocalDateKey\(projection!\.nextDate\)/);
});

test("二期预留字段：礼物点子与往来记录可携带 anniversaryId/forYear 且归一保留", () => {
    const store = normalizeGiftIdeaStore({
        schemaVersion: 1,
        ideas: {
            "20260101000000-person1": [{
                id: "gift-1", personDocId: "20260101000000-person1", type: "idea", status: "idea",
                title: "围巾", targetOccasion: "结婚纪念", anniversaryId: "anniv-1", forYear: 2026,
                createdAt: 1, updatedAt: 1,
            }],
        },
    });
    assert.equal(store.ideas["20260101000000-person1"][0].anniversaryId, "anniv-1");
    assert.equal(store.ideas["20260101000000-person1"][0].forYear, 2026);

    const exchanges = normalizeExchangeStore({
        schemaVersion: 1,
        records: [{
            id: "20260101000000-exch001", personDocId: "20260101000000-person1", kind: "item", direction: "payable",
            description: "送围巾", currency: "CNY", occurredOn: "2026-01-01", dueOn: "", status: "settled",
            settledOn: "2026-01-01", note: "", anniversaryId: "anniv-1", createdAt: 1, updatedAt: 1,
        }],
    });
    assert.equal(exchanges.records[0].anniversaryId, "anniv-1");
});
