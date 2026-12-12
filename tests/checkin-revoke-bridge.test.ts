import assert from "node:assert/strict";
import test from "node:test";
import {
    detectCheckinBridgeCapabilities,
    revokeCheckinEventForInteraction,
} from "../src/bridge/checkin.ts";

const originalWindow = (globalThis as { window?: unknown }).window;
const originalCustomEvent = (globalThis as { CustomEvent?: unknown }).CustomEvent;

function installCheckinWindow(api: Record<string, unknown>): string[] {
    const dispatched: string[] = [];
    (globalThis as any).CustomEvent = class {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
            this.type = type;
            this.detail = init?.detail;
        }
    };
    (globalThis as any).window = {
        dispatchEvent: (event: { type: string }) => {
            dispatched.push(event.type);
            return true;
        },
        siyuanCheckin: {
            protocol: 5,
            capabilities: ["events.record.batch", "events.delete.externalRef"],
            ...api,
        },
    };
    return dispatched;
}

function restoreWindow(): void {
    (globalThis as any).window = originalWindow;
    (globalThis as any).CustomEvent = originalCustomEvent;
}

function revokeParams() {
    return {
        itemId: "chk-1",
        externalRef: "contacts:doc-1:ev:ev-1",
        eventId: "ev-1",
        personDocId: "doc-1",
    };
}

test("checkin revoke: 优先调用 v5 复数接口并带 itemId，deleted>0 才算成功", async () => {
    try {
        const pluralCalls: Array<{ externalRef: string; options?: { itemId?: string } }> = [];
        let singularCalls = 0;
        installCheckinWindow({
            deleteEventsByExternalRef: async (externalRef: string, options?: { itemId?: string }) => {
                pluralCalls.push({ externalRef, options });
                return { ok: true, deleted: 1, eventIds: ["ev-1"] };
            },
            deleteEventByExternalRef: async () => {
                singularCalls += 1;
                return true;
            },
        });

        const capabilities = detectCheckinBridgeCapabilities();
        assert.equal(capabilities.canUndoEvents, true, "复数撤销桥必须被能力探测识别");

        const result = await revokeCheckinEventForInteraction(revokeParams());
        assert.equal(result.revoked, true);
        assert.equal(result.via, "bridge");
        assert.deepEqual(pluralCalls, [{
            externalRef: "contacts:doc-1:ev:ev-1",
            options: { itemId: "chk-1" },
        }]);
        assert.equal(singularCalls, 0, "复数接口存在时不得回落到单数接口");
    } finally {
        restoreWindow();
    }
});

test("checkin revoke: 复数接口 ok:true 但 deleted:0 不报成功，也不误调单数接口", async () => {
    try {
        let singularCalls = 0;
        installCheckinWindow({
            deleteEventsByExternalRef: async () => ({ ok: true, deleted: 0, eventIds: [] }),
            deleteEventByExternalRef: async () => {
                singularCalls += 1;
                return true;
            },
        });

        const result = await revokeCheckinEventForInteraction(revokeParams());
        assert.equal(result.revoked, false, "deleted:0 表示没有实际撤销任何事件");
        assert.equal(result.via, "event");
        assert.equal(singularCalls, 0, "失败结果不得用单数接口兜底冒充成功");
    } finally {
        restoreWindow();
    }
});

test("checkin revoke: 复数接口 ok:false / deleted 非正数均不报成功", async () => {
    try {
        for (const payload of [
            { ok: false, deleted: 2, eventIds: ["ev-1"] },
            { ok: true, deleted: false, eventIds: [] },
        ]) {
            installCheckinWindow({
                deleteEventsByExternalRef: async () => payload,
            });
            const result = await revokeCheckinEventForInteraction(revokeParams());
            assert.equal(result.revoked, false, `不得把 ${JSON.stringify(payload)} 判为成功`);
            assert.equal(result.via, "event");
        }
    } finally {
        restoreWindow();
    }
});

test("checkin revoke: 单数兼容只在明确返回 true 时成功", async () => {
    try {
        installCheckinWindow({
            deleteEventByExternalRef: async () => true,
        });
        const ok = await revokeCheckinEventForInteraction(revokeParams());
        assert.equal(ok.revoked, true);
        assert.equal(ok.via, "bridge");

        installCheckinWindow({
            deleteEventByExternalRef: async () => false,
        });
        const failed = await revokeCheckinEventForInteraction(revokeParams());
        assert.equal(failed.revoked, false);
        assert.equal(failed.via, "event", "失败时只派发通知，不冒充已撤销");
    } finally {
        restoreWindow();
    }
});

test("checkin revoke: 无桥时只派发通知且不声称成功", async () => {
    try {
        const dispatched = installCheckinWindow({});
        delete (globalThis as any).window.siyuanCheckin;
        const result = await revokeCheckinEventForInteraction(revokeParams());
        assert.equal(result.revoked, false);
        assert.equal(result.via, "event");
        assert.deepEqual(dispatched, ["xiaolv:contacts:interaction-deleted"]);
    } finally {
        restoreWindow();
    }
});
