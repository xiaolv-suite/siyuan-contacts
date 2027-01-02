import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildCareerTimeline, formatCareerDuration } from "../src/domain/career-timeline.ts";
import { summarizeExchangeReciprocity, reciprocityStatusLabel } from "../src/domain/exchange-reciprocity.ts";
import type { ExchangeRecord } from "../src/domain/exchanges.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function exchange(overrides: Partial<ExchangeRecord>): ExchangeRecord {
    return {
        id: "20260101000000-aaaaaaa",
        personDocId: "20260101000000-bbbbbbb",
        kind: "item",
        direction: "receivable",
        description: "茶叶",
        currency: "CNY",
        occurredOn: "2026-01-01",
        dueOn: "",
        status: "open",
        settledOn: "",
        note: "",
        createdAt: 1,
        updatedAt: 1,
        ...overrides,
    };
}

test("T-P2-07 履历时间轴：合并正式与轻量单位、过滤学校家庭、当前优先并按日期倒序", () => {
    const entries = buildCareerTimeline([
        {
            id: "m-former",
            orgName: "老东家科技",
            affiliationKind: "work",
            department: "研发部",
            title: "工程师",
            joinedOn: "2018-01-01",
            leftOn: "2021-12-31",
            status: "former",
        },
        {
            id: "m-edu",
            orgName: "某大学",
            affiliationKind: "education",
            joinedOn: "2014-09-01",
            leftOn: "2018-06-30",
            status: "former",
        },
        {
            id: "m-current",
            orgName: "现公司",
            affiliationKind: "work",
            department: "产品部",
            title: "负责人",
            joinedOn: "2022-03-01",
            status: "active",
        },
        {
            id: "m-nodate",
            orgName: "早期公司",
            affiliationKind: "unspecified",
            status: "former",
        },
    ], [
        { id: "lw-1", company: "轻量公司", kind: "work", title: "顾问" },
        { id: "lw-2", company: "家庭", kind: "family" },
    ], "2027-01-01");

    assert.deepEqual(entries.map((entry) => entry.orgName), ["现公司", "老东家科技", "早期公司", "轻量公司"]);
    assert.equal(entries[0].current, true);
    assert.equal(entries[0].periodLabel, "2022-03-01 – 至今");
    assert.equal(entries[0].durationLabel, "4年10个月");
    assert.equal(entries[1].durationLabel, "3年11个月");
    assert.equal(entries[1].current, false);
    assert.equal(entries[3].source, "lightweight");
    assert.equal(entries[3].periodLabel, "开始时间未知");
    assert.equal(formatCareerDuration("2026-01-31", "2026-02-01", "2027-01-01"), "不足1个月");
    assert.equal(formatCareerDuration("", "", "2027-01-01"), "");
});

test("T-P2-07 履历时间轴：移除的当前归属不再标记当前", () => {
    const entries = buildCareerTimeline([{
        id: "m-removed",
        orgName: "已移除组织",
        affiliationKind: "work",
        joinedOn: "2024-01-01",
        status: "active",
        removed: true,
    }], [], "2027-01-01");
    assert.equal(entries[0].current, false);
    assert.equal(entries[0].periodLabel, "2024-01-01");
});

test("T-P2-07 礼尚平衡：排除取消记录，按待办方向判断平衡态势", () => {
    const balanced = summarizeExchangeReciprocity([
        exchange({ id: "20260101000000-0000001", direction: "receivable", status: "open" }),
        exchange({ id: "20260101000000-0000002", direction: "receivable", status: "settled", settledOn: "2026-02-01" }),
        exchange({ id: "20260101000000-0000003", direction: "payable", status: "open", kind: "favor" }),
        exchange({ id: "20260101000000-0000004", direction: "payable", status: "cancelled" }),
    ]);
    assert.equal(balanced.activeCount, 3);
    assert.equal(balanced.settledCount, 1);
    assert.equal(balanced.openCount, 2);
    assert.equal(balanced.cancelledCount, 1);
    assert.equal(balanced.openReceivableCount, 1);
    assert.equal(balanced.openPayableCount, 1);
    assert.equal(balanced.openNet, 0);
    assert.equal(balanced.receivableCount, 2);
    assert.equal(balanced.payableCount, 1);
    assert.equal(balanced.byKind.favor.payable, 1);
    assert.equal(balanced.status, "balanced");
    assert.equal(reciprocityStatusLabel(balanced.status), "礼尚平衡");
});

test("T-P2-07 礼尚平衡：待收待还倾斜与已结清/空态", () => {
    const receivable = summarizeExchangeReciprocity([
        exchange({ id: "20260101000000-0000011", direction: "receivable", status: "open" }),
        exchange({ id: "20260101000000-0000012", direction: "receivable", status: "open" }),
        exchange({ id: "20260101000000-0000013", direction: "payable", status: "open" }),
    ]);
    assert.equal(receivable.status, "receivable_pending");

    const payable = summarizeExchangeReciprocity([
        exchange({ id: "20260101000000-0000021", direction: "payable", status: "open" }),
        exchange({ id: "20260101000000-0000022", direction: "payable", status: "open" }),
        exchange({ id: "20260101000000-0000023", direction: "receivable", status: "open" }),
    ]);
    assert.equal(payable.status, "payable_pending");

    const settled = summarizeExchangeReciprocity([
        exchange({ id: "20260101000000-0000031", status: "settled", settledOn: "2026-02-01" }),
    ]);
    assert.equal(settled.status, "settled");

    const empty = summarizeExchangeReciprocity([
        exchange({ id: "20260101000000-0000041", status: "cancelled" }),
    ]);
    assert.equal(empty.status, "empty");
    assert.equal(empty.activeCount, 0);
});

test("T-P2-07 详情接线：履历时间轴与礼尚平衡已挂载", () => {
    const detail = fs.readFileSync(path.join(ROOT, "src/components/people/PersonDetail.svelte"), "utf8");
    assert.match(detail, /<LazyContactsLowFreq name="c" props=\{\{ memberships: orgMemberships, lightweight: lightweightOrgs/);

    const career = fs.readFileSync(path.join(ROOT, "src/components/people/PersonCareerTimeline.svelte"), "utf8");
    assert.match(career, /buildCareerTimeline\(memberships, lightweight, today\)/);
    assert.match(career, /data-testid="career-timeline"/);

    const ledger = fs.readFileSync(path.join(ROOT, "src/components/people/ExchangeLedger.svelte"), "utf8");
    assert.match(ledger, /<LazyContactsLowFreq name="g" props=\{\{ records, i18n \}\}/);

    const balance = fs.readFileSync(path.join(ROOT, "src/components/people/ExchangeReciprocityBalance.svelte"), "utf8");
    assert.match(balance, /summarizeExchangeReciprocity\(records\)/);
    assert.match(balance, /data-testid="exchange-reciprocity"/);
    assert.match(balance, /exchangeReciprocityTitle", "礼尚平衡"/);
});
