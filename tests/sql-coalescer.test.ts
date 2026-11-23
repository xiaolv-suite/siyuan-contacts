import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent("export function fetchPost(){}"),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

const { SQLQueryCoalescer } = await import("../src/api/sql-coalescer.ts");

test("SQLQueryCoalescer: 微任务批合并与真实查询次数计数断言", async () => {
    let sqlExecutionCount = 0;
    const executedStatements: string[] = [];

    const coalescer = new SQLQueryCoalescer({
        sqlExecutor: async (stmt: string) => {
            sqlExecutionCount += 1;
            executedStatements.push(stmt);
            return [
                { id: "doc-1", ial: 'custom-lvct-avatar="avatar1.png"', content: "Doc 1" },
                { id: "doc-2", ial: 'custom-lvct-avatar="avatar2.png"', content: "Doc 2" },
                { id: "doc-3", ial: 'custom-lvct-avatar="avatar3.png"', content: "Doc 3" },
            ];
        },
        timeoutMs: 1000,
        cacheTTL: 5000,
    });

    // 并发在同一微任务内发起 5 次查询（含重复查询）
    const p1 = coalescer.queryBlockIal("doc-1");
    const p2 = coalescer.queryBlockIal("doc-2");
    const p3 = coalescer.queryBlockIal("doc-3");
    const p4 = coalescer.queryBlockIal("doc-1"); // 重复
    const p5 = coalescer.queryBlockRecord("doc-2"); // 重复

    const [res1, res2, res3, res4, res5] = await Promise.all([p1, p2, p3, p4, p5]);

    // 断言 1：5 次调用被合并为恰好 1 次 SQL 执行
    assert.equal(sqlExecutionCount, 1);
    assert.match(executedStatements[0], /WHERE id IN \('doc-1','doc-2','doc-3'\)/);

    // 断言 2：各调用方均精准获取数据
    assert.equal(res1, 'custom-lvct-avatar="avatar1.png"');
    assert.equal(res2, 'custom-lvct-avatar="avatar2.png"');
    assert.equal(res3, 'custom-lvct-avatar="avatar3.png"');
    assert.equal(res4, 'custom-lvct-avatar="avatar1.png"');
    assert.equal(res5?.content, "Doc 2");

    // 断言 3：TTL 缓存期内后续查询直接命中内存，零 SQL 穿透
    const cachedRes = await coalescer.queryBlockIal("doc-1");
    assert.equal(cachedRes, 'custom-lvct-avatar="avatar1.png"');
    assert.equal(sqlExecutionCount, 1);
});

test("SQLQueryCoalescer: 单引号 SQL 转义防御", async () => {
    let capturedStmt = "";
    const coalescer = new SQLQueryCoalescer({
        sqlExecutor: async (stmt: string) => {
            capturedStmt = stmt;
            return [{ id: "doc'hack'test", ial: "safe-ial", content: "Safe" }];
        },
        timeoutMs: 1000,
    });

    const maliciousId = "doc'hack'test";
    const res = await coalescer.queryBlockIal(maliciousId);

    // 断言：单引号被转义为 ''，防止 SQL 注入
    assert.ok(capturedStmt.includes("'doc''hack''test'"));
    assert.equal(res, "safe-ial");
});

test("SQLQueryCoalescer: MAX_BATCH_SIZE=100 自动分批切片保护", async () => {
    let executionCount = 0;
    const batchSizes: number[] = [];

    const coalescer = new SQLQueryCoalescer({
        maxBatchSize: 100,
        sqlExecutor: async (stmt: string) => {
            executionCount += 1;
            // 提取 IN 列表中的 ID 数量
            const match = stmt.match(/WHERE id IN \(([^)]+)\)/);
            if (match) {
                const count = match[1].split(",").length;
                batchSizes.push(count);
            }
            return [];
        },
    });

    // 发起 235 个不同的文档查询
    const promises: Promise<string>[] = [];
    for (let i = 0; i < 235; i++) {
        promises.push(coalescer.queryBlockIal(`doc-${i}`));
    }

    await Promise.all(promises);

    // 断言：235 个查询应被切为 3 个批次：100, 100, 35
    assert.equal(executionCount, 3);
    assert.deepEqual(batchSizes, [100, 100, 35]);
});

test("SQLQueryCoalescer: 3000ms 超时熔断保护", async () => {
    const coalescer = new SQLQueryCoalescer({
        timeoutMs: 50, // 测试中设为 50ms 模拟快速熔断
        fallbackConcurrency: 2,
        sqlExecutor: async () => {
            // 挂起不返回，模拟慢 SQL
            await new Promise((resolve) => setTimeout(resolve, 300));
            return [];
        },
    });

    // 批量与逐项均超时，最终超时熔断报错
    await assert.rejects(
        async () => {
            await coalescer.queryBlockRecord("slow-doc-1");
        },
        /timed out/,
    );
});

test("SQLQueryCoalescer: 有界并发逐项降级（单项失败不拖垮同批其他查询）", async () => {
    let batchAttempted = false;
    const singleCalls: string[] = [];

    const coalescer = new SQLQueryCoalescer({
        fallbackConcurrency: 3,
        sqlExecutor: async (stmt: string) => {
            // 批量查询（含多个 ID）模拟抛出致命异常
            if (stmt.includes("WHERE id IN")) {
                batchAttempted = true;
                throw new Error("Simulated SQLite syntax/lock error on batch");
            }

            // 逐项单行降级
            if (stmt.includes("WHERE id = 'good-doc-1'")) {
                singleCalls.push("good-doc-1");
                return [{ id: "good-doc-1", ial: "ial-good-1", content: "Good 1" }];
            }
            if (stmt.includes("WHERE id = 'bad-doc-2'")) {
                singleCalls.push("bad-doc-2");
                throw new Error("Disk read I/O error on bad-doc-2");
            }
            if (stmt.includes("WHERE id = 'good-doc-3'")) {
                singleCalls.push("good-doc-3");
                return [{ id: "good-doc-3", ial: "ial-good-3", content: "Good 3" }];
            }
            return [];
        },
    });

    // 并发发起 3 个查询：good-doc-1, bad-doc-2 (会失败), good-doc-3
    const p1 = coalescer.queryBlockRecord("good-doc-1");
    const p2 = coalescer.queryBlockRecord("bad-doc-2");
    const p3 = coalescer.queryBlockRecord("good-doc-3");

    const [r1, r2, r3] = await Promise.allSettled([p1, p2, p3]);

    // 断言 1：首次执行了批量尝试
    assert.equal(batchAttempted, true);

    // 断言 2：逐项单行重试均被触发
    assert.ok(singleCalls.includes("good-doc-1"));
    assert.ok(singleCalls.includes("bad-doc-2"));
    assert.ok(singleCalls.includes("good-doc-3"));

    // 断言 3：good-doc-1 与 good-doc-3 正常成功解析
    assert.equal(r1.status, "fulfilled");
    if (r1.status === "fulfilled") {
        assert.equal(r1.value?.ial, "ial-good-1");
    }

    assert.equal(r3.status, "fulfilled");
    if (r3.status === "fulfilled") {
        assert.equal(r3.value?.ial, "ial-good-3");
    }

    // 断言 4：bad-doc-2 抛错被隔离，不拖垮 good-doc-1 与 good-doc-3
    assert.equal(r2.status, "rejected");
    if (r2.status === "rejected") {
        assert.match(r2.reason?.message, /Disk read I\/O error on bad-doc-2/);
    }
});
