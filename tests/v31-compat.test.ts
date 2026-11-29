import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
    detectCheckinBridge,
    detectCheckinBridgeCapabilities,
    pushOccasionsToCheckin,
    resetSessionSyncedOccasionKeys,
    revokeCheckinEventForInteraction,
} from "../src/bridge/checkin.ts";
import { DEFAULT_VIEW_PREFERENCES, normalizeViewPreferences } from "../src/domain/preferences.ts";
import { requestPersonNavigation, subscribePersonNavigation } from "../src/libs/data-events.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import type { AnniversaryItem } from "../src/domain/anniversaries.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function makeContact(docId: string, name: string, extra: Partial<ContactSummary> = {}): ContactSummary {
    return {
        docId,
        itemId: `item-${docId}`,
        name,
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: extra.birthday ?? "",
        isLunar: extra.isLunar ?? false,
        group: "",
        tags: [],
        relatedItemIds: [],
        ...extra,
    };
}

function makeAnniv(personDocId: string, id: string, title: string, month = 5, day = 20): AnniversaryItem {
    return {
        id,
        personDocId,
        title,
        kind: "custom",
        month,
        day,
        isLunar: false,
        remindBeforeDays: 7,
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
    };
}

test("v3.1-01: 能力探测与开关门禁——开关关闭或桥未就绪时零推送", async () => {
    const origWindow = (globalThis as any).window;
    try {
        resetSessionSyncedOccasionKeys();
        (globalThis as any).window = {};
        assert.equal(detectCheckinBridge().state, "unsupported");

        (globalThis as any).window = { siyuanCheckin: { protocol: 4 } };
        assert.equal(detectCheckinBridge().state, "pending");

        const addCalls: string[] = [];
        const syncBirthdaysCalls: number[] = [];
        (globalThis as any).window = {
            siyuanCheckin: {
                protocol: 5,
                version: "18.46.9",
                capabilities: ["occasions.read", "occasions.write", "events.record.batch"],
                hasCapability: (cap: string) => ["occasions.read", "occasions.write", "events.record.batch"].includes(cap),
                syncBirthdaysFromContacts: async () => {
                    syncBirthdaysCalls.push(1);
                    return { ok: true, count: 1 };
                },
                addOccasionQuick: async (text: string) => {
                    addCalls.push(text);
                    return { ok: true, occasion: { id: "occ-1", title: text } };
                },
                queryOccasions: () => [],
            },
        };

        const status = detectCheckinBridgeCapabilities();
        assert.equal(status.state, "ready");
        assert.equal(status.canSyncBirthdays, true);
        assert.equal(status.canWriteOccasions, true);
        assert.equal(status.canReadOccasions, true);

        // 负向验证：开关关闭时严禁推送
        const disabledRes = await pushOccasionsToCheckin({
            enabled: false,
            contacts: [makeContact("20261130010000-abcdef1", "张三", { birthday: "1995-03-15" })],
            anniversaries: [makeAnniv("20261130010000-abcdef1", "an-1", "相识纪念日")],
        });
        assert.equal(disabledRes.ok, false);
        assert.equal(disabledRes.skipped, "disabled");
        assert.equal(syncBirthdaysCalls.length, 0);
        assert.equal(addCalls.length, 0);
    } finally {
        (globalThis as any).window = origWindow;
    }
});

test("v3.1-02: 向小驴打卡幂等推送生日与纪念日事项（含跨轮去重防重）", async () => {
    const origWindow = (globalThis as any).window;
    try {
        resetSessionSyncedOccasionKeys();
        const pushedTexts: string[] = [];
        const existing: Array<{ id: string; title: string; contextBlockId: string }> = [
            { id: "occ-pre", title: "已有纪念日", contextBlockId: "20261130010000-abcdef2" },
        ];
        (globalThis as any).window = {
            siyuanCheckin: {
                protocol: 5,
                capabilities: ["occasions.read", "occasions.write"],
                queryOccasions: () => [...existing],
                addOccasionQuick: async (text: string) => {
                    pushedTexts.push(text);
                    const id = `occ-${pushedTexts.length}`;
                    existing.push({ id, title: text, contextBlockId: "20261130010000-abcdef2" });
                    return { ok: true, occasion: { id, title: text } };
                },
            },
        };

        const contacts = [
            makeContact("20261130010000-abcdef2", "李四", { birthday: "1992-08-08" }),
        ];
        const anniversaries = [
            makeAnniv("20261130010000-abcdef2", "an-dup", "已有纪念日", 6, 1),
            makeAnniv("20261130010000-abcdef2", "an-new", "结婚纪念日", 10, 1),
        ];

        const first = await pushOccasionsToCheckin({
            enabled: true,
            contacts,
            anniversaries,
            baseDateKey: "2026-11-30",
        });
        assert.equal(first.ok, true);
        assert.equal(first.birthdaysSynced, 1);
        assert.equal(first.anniversariesPushed, 1);
        assert.equal(pushedTexts.length, 2);
        assert.ok(pushedTexts[0].includes("08-08") && pushedTexts[0].includes("李四的生日"));
        assert.ok(pushedTexts[1].includes("10-01") && pushedTexts[1].includes("结婚纪念日"));

        // 二次重推同一批数据必须 100% 幂等去重，不再新增
        const second = await pushOccasionsToCheckin({
            enabled: true,
            contacts,
            anniversaries,
            baseDateKey: "2026-11-30",
        });
        assert.equal(second.ok, true);
        assert.equal(second.birthdaysSynced, 0);
        assert.equal(second.anniversariesPushed, 0);
        assert.equal(pushedTexts.length, 2);
    } finally {
        (globalThis as any).window = origWindow;
    }
});

test("v3.1-03: 撤销互动同步——能力探测撤销接口 + 事件广播 + 失败隔离", async () => {
    const origWindow = (globalThis as any).window;
    try {
        const undoneRefs: string[] = [];
        const events: any[] = [];
        (globalThis as any).CustomEvent = class {
            type: string;
            detail: any;
            constructor(type: string, init: any) {
                this.type = type;
                this.detail = init?.detail;
            }
        };
        (globalThis as any).window = {
            dispatchEvent: (ev: any) => {
                events.push(ev);
                return true;
            },
            siyuanCheckin: {
                protocol: 5,
                undoEventByExternalRef: async (ref: string) => {
                    undoneRefs.push(ref);
                    return true;
                },
            },
        };

        const res = await revokeCheckinEventForInteraction({
            itemId: "chk-1",
            externalRef: "contacts:20261130010000-abcdef3:ev:ev-9",
            eventId: "ev-9",
            personDocId: "20261130010000-abcdef3",
        });
        assert.equal(res.revoked, true);
        assert.equal(res.via, "bridge");
        assert.deepEqual(undoneRefs, ["contacts:20261130010000-abcdef3:ev:ev-9"]);
        assert.equal(events.length, 1);
        assert.equal(events[0].type, "xiaolv:contacts:interaction-deleted");

        // 负向验证：打卡桥抛出异常时不阻断本地撤销
        (globalThis as any).window.siyuanCheckin = {
            protocol: 5,
            undoEventByExternalRef: async () => {
                throw new Error("checkin unavailable");
            },
        };
        const degraded = await revokeCheckinEventForInteraction({
            itemId: "chk-1",
            externalRef: "contacts:doc:ev:2",
            eventId: "2",
            personDocId: "doc",
        });
        assert.equal(degraded.via, "event");
    } finally {
        (globalThis as any).window = origWindow;
    }
});

test("v3.1-04: 冷启跟进提醒跳转走 requestPersonNavigation 队列，清静默吞错且偏好开关归一化正确", () => {
    const origWindow = (globalThis as any).window;
    try {
        (globalThis as any).CustomEvent = class {
            type: string;
            detail: any;
            constructor(type: string, init: any) {
                this.type = type;
                this.detail = init?.detail;
            }
        };
        const listeners = new Map<string, Set<Function>>();
        (globalThis as any).window = {
            dispatchEvent: (ev: any) => {
                listeners.get(ev.type)?.forEach((fn) => fn(ev));
                return true;
            },
            addEventListener: (t: string, fn: Function) => {
                if (!listeners.has(t)) listeners.set(t, new Set());
                listeners.get(t)!.add(fn);
            },
            removeEventListener: (t: string, fn: Function) => {
                listeners.get(t)?.delete(fn);
            },
        };

        // 冷启前先入队，工作台后挂载时必须立刻消费
        const owner = {};
        const docId = "20261130010000-abcdef4";
        requestPersonNavigation(owner, { docId, source: "document" });

        const delivered: string[] = [];
        const dispose = subscribePersonNavigation(owner, (req) => {
            delivered.push(req.docId);
        });
        assert.deepEqual(delivered, [docId]);
        dispose();

        // 验证 contact-facade-methods.ts 源码不再手写 lvct-workbench-person 绕过冷启队列
        const facadeSrc = fs.readFileSync(path.join(ROOT, "src/services/contact-facade-methods.ts"), "utf8");
        assert.ok(!facadeSrc.includes('new CustomEvent("lvct-workbench-person"'));
        assert.ok(facadeSrc.includes("requestPersonNavigation("));

        // 偏好开关默认 true，显式 false 保留
        assert.equal(DEFAULT_VIEW_PREFERENCES.syncOccasionsToCheckin, true);
        assert.equal(normalizeViewPreferences({}).syncOccasionsToCheckin, true);
        assert.equal(normalizeViewPreferences({ syncOccasionsToCheckin: false }).syncOccasionsToCheckin, false);
    } finally {
        (globalThis as any).window = origWindow;
    }
});

test("v3.1-05: icon.png <= 20KB 且 README 生态矩阵已修正", () => {
    const iconSize = fs.statSync(path.join(ROOT, "icon.png")).size;
    assert.ok(iconSize <= 20 * 1024, `icon.png too large: ${iconSize}`);

    const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
    assert.ok(!readme.includes("代码片段工作室、零卡死安全剪贴板历史与一键记事沙盒"));
    assert.ok(readme.includes("原生块常用语与模板资产库"));
});
