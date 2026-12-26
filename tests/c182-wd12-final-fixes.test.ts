/**
 * topic#182 独立终审阻断修复回归（3 P1 + 3 P2）：
 * 1. QuickRecordDialog 部分成功重试透传真实 factRecorded/followUpRecorded，避免重复创建跟进；
 * 2. ActionReason 携带 anniversaryId，同人同日多条纪念日/亲属生日投影 UI 键唯一；
 * 3. SQLQueryCoalescer 单 waiter AbortSignal 只拒绝自己，整批/共享查询全部 abort 才中止底层 SQL；
 * 4. 数据主权体检排除已完成/缺失跟进误报并按 escapeMarkdown 比对亲属 note；
 * 5. 本地文档锁队列清理比较同一 Promise 引用，避免 Map 回退锁泄漏；
 * 6. org-service 合并 finally 刷新投影异常时保留任意前置主异常（含 scanOrganizations 抛错）。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildActionCards, type ActionPersonInput } from "../src/domain/action-list.ts";
import { SQLQueryCoalescer } from "../src/api/sql-coalescer.ts";
import { escapeMarkdown } from "../src/domain/format.ts";
import { profileSectionMarkdown } from "../src/domain/doc-section.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("终审 P1-1：速记部分成功重试透传 followUpRecorded/factRecorded 真实状态，文案口径一致", () => {
    const dialog = read("src/components/people/QuickRecordDialog.svelte");
    assert.match(dialog, /factRecorded: Boolean\(factRecorded\)/);
    assert.doesNotMatch(dialog, /factRecorded:\s*true/, "未勾选 saveAsFact 时不得硬编码 factRecorded: true");
    assert.match(
        dialog,
        /\.\.\.\(payload\.followUp \? \{ followUpRecorded: followUpDone \} : \{\}\)/,
        "persistFact 失败但 createFollowUp 已成功时必须回传 followUpRecorded: true，避免重试重复建跟进",
    );
    assert.match(dialog, /followUpPendingRetry: !followUpDone/, "要点失败分支必须显式清掉已完成的跟进待重试态");
    assert.match(dialog, /factPendingRetry: false,\s*followUpPendingRetry: true/, "跟进失败而要点已完成时应清掉要点待重试态");
    assert.match(dialog, /\.\.\.\(payload\.followUp \? \{ followUpRecorded: true, followUpPendingRetry: false \} : \{\}\)/);

    const composer = read("src/components/people/QuickRecordComposer.svelte");
    const retryFactMatches = composer.match(/interactionRecorded && saveAsFact && !factRecorded/g) ?? [];
    assert.equal(retryFactMatches.length, 2, "紧凑与完整模式「重试保存要点」文案应使用同一条件口径");
});

test("终审 P1-2：同一人同日多条纪念日 ActionReason 携带 anniversaryId 且 UI 键唯一", () => {
    const person = {
        docId: "20251226000000-doc0001",
        itemId: "item-1",
        name: "甲",
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds: [],
    } as ActionPersonInput["person"];
    const cards = buildActionCards([
        {
            person,
            followUps: [],
            anniversaries: [
                { id: "anniv-1", title: "相识纪念", daysUntil: 0, date: "2026-12-26" },
                { id: "anniv-2", title: "相识纪念", daysUntil: 0, date: "2026-12-26" },
            ],
        },
    ], "2026-12-26");
    assert.equal(cards.length, 1);
    assert.equal(cards[0].reasons.length, 2);
    assert.deepEqual(cards[0].reasons.map((reason) => reason.anniversaryId), ["anniv-1", "anniv-2"]);
    const keys = cards[0].reasons.map((reason) =>
        `${reason.kind}|${reason.followUpId ?? ""}|${reason.dueDate ?? ""}|${reason.label}|${reason.anniversaryId ?? ""}`
    );
    assert.equal(new Set(keys).size, 2, "同称谓同日双纪念日必须生成不同键");

    const dashboard = read("src/components/dashboard/DashboardView.svelte");
    assert.match(dashboard, /#each card\.reasons as reason \([^)]*reason\.anniversaryId \?\? ""/);
});

test("终审 P1-3：同一 ID 共享查询中单方 abort 只拒绝该 waiter，不中止底层 SQL", async () => {
    let sqlCalls = 0;
    let observedSignal: AbortSignal | undefined;
    let release!: (rows: any[]) => void;
    const coalescer = new SQLQueryCoalescer({
        timeoutMs: 5000,
        sqlExecutor: async (_stmt, options) => {
            sqlCalls += 1;
            observedSignal = options?.signal;
            return await new Promise<any[]>((resolve) => {
                release = resolve;
            });
        },
    });
    const controllerA = new AbortController();
    const controllerB = new AbortController();
    const pendingA = coalescer.queryBlockIal("doc-same", { signal: controllerA.signal });
    const pendingB = coalescer.queryBlockIal("doc-same", { signal: controllerB.signal });
    await tick();
    assert.equal(sqlCalls, 1, "同 ID 并发查询应合并为单条 SQL");
    assert.ok(observedSignal instanceof AbortSignal);
    assert.notEqual(observedSignal, controllerA.signal, "首个调用方信号不得直接绑定共享 SQL");

    controllerA.abort();
    await assert.rejects(pendingA, /SQLQueryCoalescer\] aborted|abort/i);
    assert.equal(observedSignal!.aborted, false, "B 仍活跃时底层 SQL 不得因 A 取消而中止");

    release([{ id: "doc-same", ial: "SHARED-IAL", content: "FULL" }]);
    assert.equal(await pendingB, "SHARED-IAL", "未取消的共享 waiter 应正常拿到结果");
    assert.equal(sqlCalls, 1);
});

test("终审 P1-3：同批不同 ID 单方 abort 不误取消其他条目，全部 abort 才中止底层 SQL", async () => {
    let sqlCalls = 0;
    let observedSignal: AbortSignal | undefined;
    let release!: (rows: any[]) => void;
    const coalescer = new SQLQueryCoalescer({
        timeoutMs: 5000,
        sqlExecutor: async (_stmt, options) => {
            sqlCalls += 1;
            observedSignal = options?.signal;
            return await new Promise<any[]>((resolve) => {
                release = resolve;
            });
        },
    });
    const controllerA = new AbortController();
    const controllerB = new AbortController();
    const pendingA = coalescer.queryBlockIal("doc-a", { signal: controllerA.signal });
    const pendingB = coalescer.queryBlockIal("doc-b", { signal: controllerB.signal });
    await tick();
    assert.equal(sqlCalls, 1, "不同 ID 微任务批合并为单条 SQL");
    assert.ok(observedSignal instanceof AbortSignal);

    controllerA.abort();
    await assert.rejects(pendingA, /SQLQueryCoalescer\] aborted|abort/i);
    assert.equal(observedSignal!.aborted, false, "同批仍有活跃条目时不得中止整批 SQL");

    release([{ id: "doc-a", ial: "A" }, { id: "doc-b", ial: "B" }]);
    assert.equal(await pendingB, "B", "未取消的同批条目应正常返回");
    assert.equal(sqlCalls, 1);
});

test("终审 P1-3：整批最后一个 waiter abort 时才中止底层 SQL 并全部拒绝", async () => {
    let observedSignal: AbortSignal | undefined;
    const coalescer = new SQLQueryCoalescer({
        timeoutMs: 5000,
        sqlExecutor: async (_stmt, options) => {
            observedSignal = options?.signal;
            return await new Promise<any[]>((_resolve, reject) => {
                options?.signal?.addEventListener("abort", () => reject(new Error("underlying aborted")), { once: true });
            });
        },
    });
    const controllerA = new AbortController();
    const controllerB = new AbortController();
    const pendingA = coalescer.queryBlockIal("doc-a", { signal: controllerA.signal });
    const pendingB = coalescer.queryBlockIal("doc-b", { signal: controllerB.signal });
    await tick();
    assert.ok(observedSignal instanceof AbortSignal);

    controllerA.abort();
    await assert.rejects(pendingA, /SQLQueryCoalescer\] aborted|abort/i);
    assert.equal(observedSignal!.aborted, false, "仅剩一个活跃 waiter 时不得中止底层 SQL");

    controllerB.abort();
    await assert.rejects(pendingB, /SQLQueryCoalescer\] aborted|abort/i);
    assert.equal(observedSignal!.aborted, true, "全部 waiter 均已 abort 才应中止底层 SQL");
});

test("终审 P2-4：数据主权体检排除已完成/缺失跟进的假阳性且按转义注释比对亲属 note", () => {
    const backfill = read("src/services/data-sovereignty-backfill.ts");
    assert.match(backfill, /import \{ escapeMarkdown \} from "\.\.\/domain\/format\.ts"/);
    assert.match(backfill, /item\.status === "open" && !item\.docBlockId && !item\.docMissing/);
    assert.match(backfill, /notes\.some\(\(n\) => !md\.includes\(escapeMarkdown\(n\)\)\)/);

    const note = "喜欢 *咖啡*_[甜] `测试`";
    const markdown = profileSectionMarkdown({ docId: "d1", name: "张三" } as any, {
        kinships: [{ id: "k1", personDocId: "d1", role: "child", name: "小美", relationLabel: "女儿", note, createdAt: 1 }],
    } as any);
    assert.ok(markdown.includes(escapeMarkdown(note)), "正文受控区块应写入与体检同源的转义 note");
    assert.equal(markdown.includes(note), false, "未转义的原始 note 不应直接匹配已转义正文");
});

test("终审 P2-5：本地文档锁队列清理比较同一个 Promise 引用，避免 Map 回退锁泄漏", () => {
    const seam = read("src/services/doc-section-seam.ts");
    assert.match(seam, /const queued = run\.then\(\(\) => undefined, \(\) => undefined\);/);
    assert.match(seam, /localDocLockQueues\.set\(docId, queued\);/);
    assert.match(seam, /if \(localDocLockQueues\.get\(docId\) === queued\) localDocLockQueues\.delete\(docId\);/);
    assert.doesNotMatch(seam, /settle\.catch/, "不得再保存新 Promise 导致清理比较恒为 false");
});
