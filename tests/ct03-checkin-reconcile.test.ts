/**
 * CT-03（代码审查清单 P1）：互动 / 跟进 → 小驴打卡的统一同步与对账。
 * - 打卡桥返回 false（超时/未就绪/被拒绝/结果未确认）或抛错/未安装时，记录进入持久化对账队列而非丢弃；
 * - 正常路径直接写入，不落队列；补写按同一 externalRef 幂等成功并清队列；
 * - facade、外部桥、完成跟进三条路径统一接线；撤销互动会清掉待补写条目。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
    CHECKIN_RECONCILE_STORAGE_KEY,
    flushPendingCheckinReconcile,
    listPendingCheckinReconcile,
    removePendingCheckinReconcile,
    syncCheckinEventWithReconcile,
} from "../src/services/checkin-reconcile.ts";
import { clearContactsBridgeCallerProof, initContactsBridgeCallerProof } from "../src/services/bridge-caller-proof.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const originalWindow = (globalThis as { window?: unknown }).window;

interface PendingShape {
    itemId: string;
    externalRef: string;
    value: number;
    note?: string;
    occurredAt: string;
    personDocId?: string;
    eventId?: string;
    queuedAt: string;
    attempts: number;
    lastError?: string;
}

function makeHarness() {
    const memory = new Map<string, unknown>();
    const plugin: any = {
        name: "siyuan-contacts",
        async loadData(key: string) { return memory.has(key) ? structuredClone(memory.get(key)) : null; },
        async saveData(key: string, value: unknown) { memory.set(key, structuredClone(value)); },
    };
    const calls: Array<Array<Record<string, any>>> = [];
    let behavior: (input: Array<Record<string, any>>) => Promise<unknown> = async () => [{ kind: "recorded", eventId: "evt-1" }];
    const checkinApi = () => ({
        protocol: "siyuan-checkin",
        version: "5.0.0",
        capabilities: ["events.record.batch"],
        whenReady: async () => true,
        recordEventsBatch: async (inputs: Array<Record<string, any>>) => {
            calls.push(structuredClone(inputs));
            return await behavior(inputs);
        },
    });
    (globalThis as any).window = {
        location: { origin: "http://localhost" },
        dispatchEvent: () => true,
        siyuan: { ws: { app: { plugins: [plugin] } } },
        siyuanCheckin: checkinApi(),
    };
    initContactsBridgeCallerProof(plugin);
    return {
        plugin,
        calls,
        memory,
        setBehavior(fn: (input: Array<Record<string, any>>) => Promise<unknown>) { behavior = fn; },
        removeCheckinBridge() { delete (globalThis as any).window.siyuanCheckin; },
        restoreCheckinBridge() { (globalThis as any).window.siyuanCheckin = checkinApi(); },
        pending(): PendingShape[] {
            const raw = memory.get(CHECKIN_RECONCILE_STORAGE_KEY) as { schemaVersion: number; pending: PendingShape[] } | undefined;
            return raw ? raw.pending : [];
        },
        cleanup() {
            clearContactsBridgeCallerProof(plugin);
            (globalThis as any).window = originalWindow;
        },
    };
}

test("CT-03：打卡桥返回 false → 互动留底进持久化对账队列，重试成功后按同一 externalRef 幂等补写并清队列", async () => {
    const h = makeHarness();
    try {
        h.setBehavior(async () => [{ kind: "failed" }]);
        const occurredMs = Date.parse("2026-12-20T02:00:00.000Z");
        const ok = await syncCheckinEventWithReconcile(h.plugin, {
            itemId: "chk-1",
            value: 1,
            externalRef: "contacts:20261220000000-person1:ev:20261220000000-event01",
            note: "与联系人互动：喝茶",
            occurredAt: occurredMs,
            personDocId: "20261220000000-person1",
            eventId: "20261220000000-event01",
        });
        assert.equal(ok, false, "打卡桥未确认时返回 false");
        const pending = h.pending();
        assert.equal(pending.length, 1, "失败记录必须入对账队列而非丢弃");
        assert.equal(pending[0].itemId, "chk-1");
        assert.equal(pending[0].externalRef, "contacts:20261220000000-person1:ev:20261220000000-event01");
        assert.equal(pending[0].value, 1);
        assert.equal(pending[0].note, "与联系人互动：喝茶");
        assert.equal(pending[0].occurredAt, "2026-12-20T02:00:00.000Z");
        assert.equal(pending[0].personDocId, "20261220000000-person1");
        assert.equal(pending[0].eventId, "20261220000000-event01");
        assert.equal(pending[0].attempts, 1);
        assert.ok(pending[0].queuedAt);
        assert.ok(pending[0].lastError, "记录失败原因摘要");
        assert.equal(h.calls.length, 1);
        assert.equal(h.calls[0][0].externalRef, pending[0].externalRef);
        assert.equal(h.calls[0][0].occurredAt, "2026-12-20T02:00:00.000Z");

        h.setBehavior(async () => [{ kind: "recorded", eventId: "evt-2" }]);
        const result = await flushPendingCheckinReconcile(h.plugin);
        assert.deepEqual(result, { attempted: 1, synced: 1, pending: 0 });
        assert.deepEqual(h.pending(), [], "补写成功后队列清空");
        assert.equal(h.calls.length, 2);
        assert.equal(h.calls[1][0].externalRef, pending[0].externalRef, "补写必须沿用原 externalRef 保持幂等");
        assert.equal(h.calls[1][0].itemId, "chk-1");
        assert.equal(h.calls[1][0].occurredAt, "2026-12-20T02:00:00.000Z", "补写沿用入队时冻结的发生时间");
        assert.deepEqual(await listPendingCheckinReconcile(h.plugin), []);
    } finally {
        h.cleanup();
    }
});

test("CT-03：打卡桥抛错或未安装 → 同样留底；持续失败时累加 attempts 且不丢条目", async () => {
    const h = makeHarness();
    try {
        h.setBehavior(async () => { throw new Error("checkin bridge timeout"); });
        const input = { itemId: "chk-1", externalRef: "contacts:20261220000000-person1:ev:ev-err", note: "与联系人互动跟进", occurredAt: Date.parse("2026-12-20T03:00:00.000Z"), personDocId: "20261220000000-person1" };
        assert.equal(await syncCheckinEventWithReconcile(h.plugin, input), false);
        const first = h.pending();
        assert.equal(first.length, 1);
        assert.equal(first[0].externalRef, input.externalRef);
        assert.equal(first[0].attempts, 1);
        const queuedAt = first[0].queuedAt;
        assert.ok(first[0].lastError);

        // 重试仍失败：保留原条目、attempts 累加、不重复入队
        const retry = await flushPendingCheckinReconcile(h.plugin);
        assert.deepEqual(retry, { attempted: 1, synced: 0, pending: 1 });
        const second = h.pending();
        assert.equal(second.length, 1);
        assert.equal(second[0].externalRef, input.externalRef);
        assert.equal(second[0].attempts, 2);
        assert.equal(second[0].queuedAt, queuedAt, "保留首次入队时间");
        assert.ok(second[0].lastError);

        // 打卡插件未安装（桥不存在）：也不能静默丢弃
        h.removeCheckinBridge();
        assert.equal(await syncCheckinEventWithReconcile(h.plugin, { ...input, externalRef: "contacts:20261220000000-person1:ev:ev-missing" }), false);
        const third = h.pending();
        assert.equal(third.length, 2, "未安装时同样入队留底");
        assert.ok(third.some((item) => item.externalRef === "contacts:20261220000000-person1:ev:ev-missing"));

        // 恢复桥后一次 flush 把两条都补写成功
        h.restoreCheckinBridge();
        h.setBehavior(async () => [{ kind: "recorded", eventId: "evt-3" }]);
        const healed = await flushPendingCheckinReconcile(h.plugin);
        assert.deepEqual(healed, { attempted: 2, synced: 2, pending: 0 });
        assert.deepEqual(h.pending(), []);
    } finally {
        h.cleanup();
    }
});

test("CT-03：正常路径仍直写；成功时清掉同 externalRef 的旧留底", async () => {
    const h = makeHarness();
    try {
        const externalRef = "contacts:20261220000000-person1:ev:ev-ok";
        const input = {
            itemId: "chk-1",
            value: 1,
            externalRef,
            note: "与联系人互动：电话沟通",
            occurredAt: Date.parse("2026-12-20T04:00:00.000Z"),
            personDocId: "20261220000000-person1",
            eventId: "ev-ok",
        };
        // 先制造一条同 ref 旧留底
        h.setBehavior(async () => [{ kind: "failed" }]);
        assert.equal(await syncCheckinEventWithReconcile(h.plugin, input), false);
        assert.equal(h.pending().length, 1);

        // 再成功一次（duplicate 也算已落账）：不新增队列项，并清掉旧留底
        h.setBehavior(async () => [{ kind: "duplicate", eventId: "evt-dup" }]);
        const callsBefore = h.calls.length;
        assert.equal(await syncCheckinEventWithReconcile(h.plugin, input), true);
        assert.equal(h.calls.length, callsBefore + 1);
        const payload = h.calls[h.calls.length - 1][0];
        assert.equal(payload.itemId, "chk-1");
        assert.equal(payload.value, 1);
        assert.equal(payload.externalRef, externalRef);
        assert.equal(payload.note, "与联系人互动：电话沟通");
        assert.equal(payload.occurredAt, "2026-12-20T04:00:00.000Z");
        assert.equal(payload.source, "api");
        assert.deepEqual(h.pending(), [], "成功后同 ref 旧留底被清理");

        // 全新记录且一次成功：队列保持为空
        h.setBehavior(async () => [{ kind: "recorded", eventId: "evt-ok" }]);
        assert.equal(await syncCheckinEventWithReconcile(h.plugin, { ...input, externalRef: "contacts:20261220000000-person1:ev:ev-ok2" }), true);
        assert.deepEqual(h.pending(), []);
    } finally {
        h.cleanup();
    }
});

test("CT-03：撤销互动按 externalRef 清掉待补写留底", async () => {
    const h = makeHarness();
    try {
        h.setBehavior(async () => [{ kind: "failed" }]);
        const externalRef = "contacts:20261220000000-person1:ev:ev-del";
        await syncCheckinEventWithReconcile(h.plugin, { itemId: "chk-1", externalRef, note: "与联系人互动跟进", occurredAt: Date.parse("2026-12-20T05:00:00.000Z"), personDocId: "20261220000000-person1" });
        assert.equal(h.pending().length, 1);
        assert.equal(await removePendingCheckinReconcile(h.plugin, externalRef), true);
        assert.deepEqual(h.pending(), []);
        assert.equal(await removePendingCheckinReconcile(h.plugin, externalRef), false, "已清理的 ref 再删返回 false");
    } finally {
        h.cleanup();
    }
});

test("CT-03：对账队列达到 200 上限时显式保留既有条目，不静默丢弃最旧项", async () => {
    const h = makeHarness();
    try {
        const pending = Array.from({ length: 200 }, (_, i) => ({
            itemId: "chk-1",
            externalRef: `contacts:old:${i}`,
            value: 1,
            occurredAt: "2026-12-20T00:00:00.000Z",
            queuedAt: "2026-12-20T00:00:00.000Z",
            attempts: 1,
        }));
        h.memory.set(CHECKIN_RECONCILE_STORAGE_KEY, { schemaVersion: 1, pending });
        h.setBehavior(async () => [{ kind: "failed" }]);
        const ok = await syncCheckinEventWithReconcile(h.plugin, {
            itemId: "chk-1",
            externalRef: "contacts:new:overflow",
            occurredAt: Date.parse("2026-12-20T01:00:00.000Z"),
            note: "溢出不能挤掉既有待补写",
            personDocId: "20261220000000-person1",
        });
        assert.equal(ok, false);
        const after = h.pending();
        assert.equal(after.length, 200, "超限必须保留原队列");
        assert.equal(after[0].externalRef, "contacts:old:0", "最旧条目不得被丢弃");
        assert.equal(after[199].externalRef, "contacts:old:199");
        assert.equal(after.some((item) => item.externalRef === "contacts:new:overflow"), false);
    } finally {
        h.cleanup();
    }
});

test("CT-03：flush 全程持锁，与并发撤回互斥", async () => {
    const h = makeHarness();
    try {
        const ref = "contacts:20261220000000-person1:ev:race";
        h.memory.set(CHECKIN_RECONCILE_STORAGE_KEY, {
            schemaVersion: 1,
            pending: [{
                itemId: "chk-1",
                externalRef: ref,
                value: 1,
                occurredAt: "2026-12-20T02:00:00.000Z",
                queuedAt: "2026-12-20T02:00:00.000Z",
                attempts: 0,
            }],
        });
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => { release = resolve; });
        let started: () => void = () => {};
        const onStart = new Promise<void>((resolve) => { started = resolve; });
        h.setBehavior(async () => {
            started();
            await gate;
            return [{ kind: "recorded", eventId: "evt-race" }];
        });
        const flushPromise = flushPendingCheckinReconcile(h.plugin);
        await onStart;
        let removeResolved = false;
        const removePromise = removePendingCheckinReconcile(h.plugin, ref).then((value) => {
            removeResolved = true;
            return value;
        });
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(removeResolved, false, "flush 持锁期间撤回必须排队等待");
        assert.equal(h.pending().length, 1, "flush 结束前队列不被并发撤回改写");
        release();
        const [result, removed] = await Promise.all([flushPromise, removePromise]);
        assert.deepEqual(result, { attempted: 1, synced: 1, pending: 0 });
        assert.equal(removed, false, "flush 已补写并清队，随后撤回读取到空队列");
        assert.deepEqual(h.pending(), []);
    } finally {
        h.cleanup();
    }
});

test("CT-03 接线：facade / 外部桥 / 完成跟进统一走对账服务，启动时补写，无静默吞错", () => {
    const bridge = read("src/bridge/external-bridge.ts");
    assert.ok(!bridge.includes("logCheckinEventSafely"), "外部桥不再直调并吞掉打卡失败");
    const recordStart = bridge.indexOf("record: async (personDocId");
    const recordEnd = bridge.indexOf("loadFacts:", recordStart);
    assert.ok(recordStart > 0 && recordEnd > recordStart);
    const bridgeRecord = bridge.slice(recordStart, recordEnd);
    assert.match(bridgeRecord, /syncCheckinEventWithReconcile\(plugin, \{/);
    // 2026-12-25：外部桥 ref 去掉 Date.now()，优先用互动事件 ID，退回外部传入 ref / 发生时间，保证幂等
    assert.match(bridgeRecord, /const eventId = res\.event\?\.id;/);
    assert.match(bridgeRecord, /externalRef: stableRef/);
    assert.ok(!bridgeRecord.includes("Date.now()"), "外部桥打卡 ref 不得再拼 Date.now() 时间戳");
    assert.ok(!bridgeRecord.includes(".catch(() => {})"), "外部桥记录路径不再静默吞错");

    const facade = read("src/services/contact-facade-methods.ts");
    assert.ok(!facade.includes("logCheckinEventSafely"), "facade 三条打卡写入统一收敛到对账服务");
    const recStart = facade.indexOf("async recordInteraction(");
    const recEnd = facade.indexOf("async setInteractionWriteTarget(", recStart);
    const record = facade.slice(recStart, recEnd);
    assert.match(record, /syncCheckinEventWithReconcile\(this, \{[\s\S]*?externalRef,[\s\S]*?occurredAt: options\?\.occurredAt,[\s\S]*?personDocId,/);
    assert.match(record, /const checkinWrite = syncCheckinEventWithReconcile\(this, \{/);
    assert.match(record, /if \(eventId\) rememberInteractionCheckinWrite\(this, eventId, checkinWrite\)/);

    const delStart = facade.indexOf("async deleteInteraction(");
    const delEnd = facade.indexOf("async amendInteraction(", delStart);
    const del = facade.slice(delStart, delEnd);
    const awaitAt = del.indexOf("await awaitInteractionCheckinWrite(this, eventId)");
    const removeAt = del.indexOf("await removePendingCheckinReconcile(this, revokeExternalRef)");
    const revokeAt = del.indexOf("await revokeCheckinEventForInteraction({");
    assert.ok(awaitAt > 0 && removeAt > awaitAt && revokeAt > removeAt, "撤销必须先等待在途写入、清待补写留底，再回滚打卡");

    const followStart = facade.indexOf("async setFollowUpStatus(");
    const followEnd = facade.indexOf("async snoozeFollowUp(", followStart);
    assert.match(facade.slice(followStart, followEnd), /syncCheckinEventWithReconcile\(this, \{/);

    const index = read("src/index.ts");
    assert.match(index, /flushPendingCheckinReconcile\(this\)/);
    const readyStart = index.indexOf("onLayoutReady()");
    const readyEnd = index.indexOf("async onunload()", readyStart);
    assert.match(index.slice(readyStart, readyEnd), /flushPendingCheckinReconcile\(this\)/);
});
