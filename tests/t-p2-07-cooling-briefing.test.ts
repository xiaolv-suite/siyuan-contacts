import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import type { CoolingContactItem } from "../src/domain/cooling-radar.ts";
import { isDismissed } from "../src/domain/reminder-dismissals.ts";
import { buildBriefingInputFromDossier } from "../src/domain/briefing-dossier-input.ts";
import type { ContactPreMeetingDossier } from "../src/domain/pre-meeting-hub.ts";
import { buildBriefingMarkdown } from "../src/domain/briefing-export.ts";
import type { ContactSummary } from "../src/domain/person.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function makeContact(docId: string, name: string): ContactSummary {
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
        group: "朋友",
        tags: [],
        relatedItemIds: [],
    };
}

function makeItem(docId: string, name: string): CoolingContactItem {
    return {
        person: makeContact(docId, name),
        health: { level: "cold", score: 0, elapsedDays: 100, cadenceDays: 30, overdue: true, overdueDays: 70 },
        isStarred: false,
        urgencyScore: 120,
        primaryOrgAndTitle: "某公司 · 总监",
        lastInteractionDate: "2026-01-01",
        cadenceDays: 30,
        overdueDays: 70,
    };
}

test("T-P2-07 暂缓持久：stale 暂缓在 until 当天/长期生效，过期或生日暂缓不误隐藏", () => {
    const items = [makeItem("20260101000000-aaaaaaa", "甲"), makeItem("20260101000000-bbbbbbb", "乙"), makeItem("20260101000000-ccccccc", "丙"), makeItem("20260101000000-ddddddd", "丁")];
    const dismissals = [
        { personDocId: "20260101000000-aaaaaaa", kind: "stale" as const, until: "2027-01-09" },
        { personDocId: "20260101000000-bbbbbbb", kind: "stale" as const, until: "2027-01-01" },
        { personDocId: "20260101000000-ccccccc", kind: "stale" as const, until: "2026-12-31" },
        { personDocId: "20260101000000-ccccccc", kind: "birthday" as const, until: "2099-01-01" },
        { personDocId: "20260101000000-ddddddd", kind: "stale" as const, until: "" },
    ];
    const visible = items.filter((i) => !isDismissed(dismissals, i.person.docId, "stale", "2027-01-02"));
    assert.deepEqual(visible.map((i) => i.person.name), ["乙", "丙"]);
});

test("T-P2-07 简报：由完整会前档案组装，包含谈资/承诺/往来/禁忌而非空数组", () => {
    const person = makeContact("20260101000000-aaaaaaa", "甲");
    const dossier: ContactPreMeetingDossier = {
        person,
        taboos: [{ content: "不吃辣", isTaboo: true, category: "taboos" } as any],
        normalPreferences: [{ content: "喜欢龙井", isTaboo: false, category: "preferences" } as any],
        pendingPromises: [{ direction: "i_promised", title: "寄资料", detail: "尽调材料", promisedOn: "2027-01-01", dueOn: "2027-01-05", status: "pending" } as any],
        topics: [{ text: "新工厂进展" } as any],
        openExchanges: [{ kind: "item", direction: "payable", description: "送茶叶", currency: "CNY", occurredOn: "2027-01-01", status: "open" } as any],
        lastMetSummary: "上月峰会短暂交流",
        hasUrgentAlerts: true,
    };
    const input = buildBriefingInputFromDossier(dossier, "2027-01-02 10:00");
    assert.equal(input.person.docId, person.docId);
    assert.equal(input.topics?.length, 1);
    assert.equal(input.promises?.length, 1);
    assert.equal(input.exchanges?.length, 1);
    assert.equal(input.socialPreferences?.length, 2);
    assert.equal(input.timeline.length, 1);
    const md = buildBriefingMarkdown(input);
    assert.match(md, /新工厂进展/);
    assert.match(md, /寄资料/);
    assert.match(md, /送茶叶/);
    assert.match(md, /不吃辣/);
    assert.match(md, /上月峰会短暂交流/);
});

test("T-P2-07 接线：降温雷达读取持久暂缓，简报走完整档案", () => {
    const svc = fs.readFileSync(path.join(ROOT, "src/services/cooling-radar.ts"), "utf8");
    assert.match(svc, /loadReminderDismissalsStrict/);
    assert.match(svc, /allItems\.filter\(\(item\) => !isDismissed\(dismissals, item\.person\.docId, "stale", today\)\)/);
    const dlg = fs.readFileSync(path.join(ROOT, "src/components/dashboard/CoolingRadarDialog.svelte"), "utf8");
    assert.match(dlg, /loadAllPreMeetingDossiers/);
    assert.match(dlg, /buildBriefingInputFromDossier\(dossier, generatedAt, 3\)/);
});
