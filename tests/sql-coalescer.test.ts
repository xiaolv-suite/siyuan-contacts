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
                { id: "doc-1", ial: 'custom-lvct-avatar="avatar1.png"', content: "Doc 1", updated: "20261203105500", created: "20261201090000" },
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

    // 断言 4：queryBlocksMeta 复用缓存并返回 updated / created 元数据
    const metaMap = await coalescer.queryBlocksMeta(["doc-1", "doc-2"]);
    assert.equal(metaMap.get("doc-1")?.updated, "20261203105500");
    assert.equal(metaMap.get("doc-1")?.created, "20261201090000");
    assert.equal(metaMap.get("doc-2")?.updated, undefined);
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

test("SQLQueryCoalescer: MAX_BATCH_SIZE=64 自动分批切片保护", async () => {
    let executionCount = 0;
    const batchSizes: number[] = [];

    const coalescer = new SQLQueryCoalescer({
        sqlExecutor: async (stmt: string) => {
            executionCount += 1;
            assert.match(stmt, /LIMIT\s+\d+/i, "批查 SQL 必须带显式 LIMIT");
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

    // 断言：235 个查询应被切为 4 个批次：64, 64, 64, 43
    assert.equal(executionCount, 4);
    assert.deepEqual(batchSizes, [64, 64, 64, 43]);
});

test("SQLQueryCoalescer: 显式 maxBatchSize 超过 64 时钳制为 64", async () => {
    const batchSizes: number[] = [];
    const coalescer = new SQLQueryCoalescer({
        maxBatchSize: 100,
        sqlExecutor: async (stmt: string) => {
            const match = stmt.match(/WHERE id IN \(([^)]+)\)/);
            if (match) batchSizes.push(match[1].split(",").length);
            return [];
        },
    });
    await Promise.all(Array.from({ length: 130 }, (_, i) => coalescer.queryBlockIal(`doc-${i}`)));
    assert.deepEqual(batchSizes, [64, 64, 2]);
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

test("SQLQueryCoalescer: clearCache 隔离进行中旧批次代际，延迟旧响应绝不污染新请求或覆写缓存", async () => {
    let batchIndex = 0;
    const deferredBatches: Array<{ resolve: (rows: any[]) => void }> = [];

    const coalescer = new SQLQueryCoalescer({
        sqlExecutor: () => new Promise<any[]>((resolve) => {
            batchIndex += 1;
            deferredBatches.push({ resolve });
        }),
        timeoutMs: 1000,
        cacheTTL: 5000,
    });

    // 1. 发起旧代际查询并触发微任务 flush
    const stalePromise = coalescer.queryBlockRecord("doc-1");
    await Promise.resolve();
    assert.equal(batchIndex, 1);

    // 2. 在旧 SQL 尚未返回时清缓存并重新查询同一 ID
    coalescer.clearCache("doc-1");
    const freshPromise = coalescer.queryBlockRecord("doc-1");
    await Promise.resolve();
    assert.equal(batchIndex, 2);

    // 3. 旧 SQL 响应先到达（旧 updated 时间）
    deferredBatches[0].resolve([{ id: "doc-1", ial: 'custom-lvct-avatar="old.png"', content: "Old", updated: "20261201000000" }]);
    const staleResult = await stalePromise;
    assert.equal(staleResult?.updated, "20261201000000");

    // 4. 新 SQL 响应随后到达（新 updated 时间）——绝不能被旧批次提前消费或覆盖
    deferredBatches[1].resolve([{ id: "doc-1", ial: 'custom-lvct-avatar="new.png"', content: "New", updated: "20261203120000" }]);
    const freshResult = await freshPromise;
    assert.equal(freshResult?.updated, "20261203120000");

    // 5. 缓存中保留的是最新结果，不触发第 3 次 SQL
    const cached = await coalescer.queryBlockRecord("doc-1");
    assert.equal(cached?.updated, "20261203120000");
    assert.equal(batchIndex, 2);
});

test("SQLQueryCoalescer: 先 clearCache(id) 启动旧查询，再 clearCache() 全清后新查询绝不撞号；同代际在途请求直接复用", async () => {
    let sqlExecutionCount = 0;
    const deferredBatches: Array<{ resolve: (rows: any[]) => void }> = [];

    const coalescer = new SQLQueryCoalescer({
        sqlExecutor: () => new Promise<any[]>((resolve) => {
            sqlExecutionCount += 1;
            deferredBatches.push({ resolve });
        }),
        timeoutMs: 1000,
        cacheTTL: 5000,
    });

    // 1. 先按 ID 清缓存，再启动旧查询（epochKey = "0:1"）
    coalescer.clearCache("doc-1");
    const stalePromise = coalescer.queryBlockRecord("doc-1");
    await Promise.resolve();
    assert.equal(sqlExecutionCount, 1);

    // 2. 同 ID 同代际在首条 SQL 已飞行期间再次查询，必须复用同一在途 Promise，不再发第 2 条 SQL
    const reusedPromise = coalescer.queryBlockRecord("doc-1");
    await Promise.resolve();
    assert.equal(sqlExecutionCount, 1, "同 ID 同代际在途请求应直接复用，不发第 2 条 SQL");

    // 3. 再无参 clearCache() 并重新查询（复合键 "2:0" 绝不与 "0:1" 撞号）
    coalescer.clearCache();
    const freshPromise = coalescer.queryBlockRecord("doc-1");
    await Promise.resolve();
    assert.equal(sqlExecutionCount, 2);

    // 4. 旧 SQL 先返回 20260101000000：仅结算 stalePromise 与同代际 reusedPromise，绝不提前解析 freshPromise
    deferredBatches[0].resolve([{ id: "doc-1", ial: "old-ial", content: "Old", updated: "20260101000000" }]);
    const [staleVal, reusedVal] = await Promise.all([stalePromise, reusedPromise]);
    assert.equal(staleVal?.updated, "20260101000000");
    assert.equal(reusedVal?.updated, "20260101000000");

    // 5. 新 SQL 返回 20261203150000：freshPromise 拿到新版结果，缓存同步为新版
    deferredBatches[1].resolve([{ id: "doc-1", ial: "new-ial", content: "New", updated: "20261203150000" }]);
    const freshVal = await freshPromise;
    assert.equal(freshVal?.updated, "20261203150000");
    assert.equal((await coalescer.queryBlockRecord("doc-1"))?.updated, "20261203150000");
    assert.equal(sqlExecutionCount, 2);
});

test("SQLQueryCoalescer: 批查失败进入单条降级挂起期间，再查同 ID 同代际复用在途 Promise（不发第 3 条 SQL 且不被旧写覆回）", async () => {
    let sqlExecutionCount = 0;
    let resolveSingle!: (rows: any[]) => void;
    let markSingleStarted!: () => void;
    const singleStarted = new Promise<void>((resolve) => {
        markSingleStarted = resolve;
    });

    const coalescer = new SQLQueryCoalescer({
        sqlExecutor: (stmt: string) => {
            sqlExecutionCount += 1;
            if (stmt.includes("WHERE id IN")) {
                return Promise.reject(new Error("Simulated batch SQL failure"));
            }
            markSingleStarted();
            return new Promise<any[]>((resolve) => {
                resolveSingle = resolve;
            });
        },
        timeoutMs: 1000,
        cacheTTL: 5000,
    });

    // 1. 发起查询 → 批查失败 → 进入单条降级并挂起在 singleStmt await 上
    const firstPromise = coalescer.queryBlockRecord("doc-1");
    await singleStarted;
    assert.equal(sqlExecutionCount, 2, "批查 1 次 + 单条降级 1 次，共 2 条 SQL");

    // 2. 在单条降级挂起期间再查同 ID 同代际：必须复用现有在途 Promise，绝不发第 3 条 SQL
    const joinedPromise = coalescer.queryBlockRecord("doc-1");
    await Promise.resolve();
    assert.equal(sqlExecutionCount, 2, "单条降级期间同 ID 同代际查询不得发起第 3 条 SQL");

    // 3. 放行单条降级响应
    resolveSingle([{ id: "doc-1", ial: "degraded-ial", content: "Degraded", updated: "20261203160000" }]);
    const [r1, r2] = await Promise.all([firstPromise, joinedPromise]);
    assert.equal(r1?.updated, "20261203160000");
    assert.equal(r2?.updated, "20261203160000");
    assert.equal((await coalescer.queryBlockRecord("doc-1"))?.updated, "20261203160000");
    assert.equal(sqlExecutionCount, 2);
});

test("SQLQueryCoalescer: IAL 查询仅选必要列且不把 IAL 缓存冒充完整记录", async () => {
    const stmts: string[] = [];
    const coalescer = new SQLQueryCoalescer({
        sqlExecutor: async (stmt: string) => {
            stmts.push(stmt);
            if (stmt.includes("content")) {
                return [{ id: "doc-1", ial: "full-ial", content: "FULL-BODY", updated: "u1", created: "c1" }];
            }
            return [{ id: "doc-1", ial: "ial-only" }];
        },
        timeoutMs: 1000,
        cacheTTL: 5000,
    });

    assert.equal(await coalescer.queryBlockIal("doc-1"), "ial-only");
    assert.equal(stmts.length, 1);
    assert.ok(!stmts[0].includes("content"), "仅查 IAL 时不得拉取完整 content 列");
    assert.match(stmts[0], /SELECT id, ial FROM blocks/);

    const record = await coalescer.queryBlockRecord("doc-1");
    assert.equal(record?.content, "FULL-BODY");
    assert.equal(stmts.length, 2, "IAL 缓存不得冒充完整记录缓存");

    assert.equal(await coalescer.queryBlockIal("doc-1"), "full-ial");
    assert.equal(stmts.length, 2, "完整记录缓存应可回答后续 IAL 查询");
});

test("SQLQueryCoalescer: cacheMaxEntries 按 LRU 淘汰最久未访问条目", async () => {
    let calls = 0;
    const coalescer = new SQLQueryCoalescer({
        cacheTTL: 5000,
        cacheMaxEntries: 2,
        sqlExecutor: async (stmt: string) => {
            calls += 1;
            const ids = [...stmt.matchAll(/'([^']+)'/g)].map((match) => match[1]);
            return ids.map((id) => ({ id, ial: `ial-${id}`, content: `body-${id}` }));
        },
    });
    const [a, b] = await Promise.all([coalescer.queryBlockIal("a"), coalescer.queryBlockIal("b")]);
    assert.equal(a, "ial-a");
    assert.equal(b, "ial-b");
    assert.equal(calls, 1);
    // 命中 a 后刷新其 LRU 顺序，b 成为最旧条目
    assert.equal(await coalescer.queryBlockIal("a"), "ial-a");
    assert.equal(await coalescer.queryBlockIal("c"), "ial-c");
    assert.equal(calls, 2);
    assert.equal(await coalescer.queryBlockIal("a"), "ial-a");
    assert.equal(calls, 2, "刚访问过的 a 不应被 c 淘汰");
    assert.equal(await coalescer.queryBlockIal("b"), "ial-b");
    assert.equal(calls, 3, "最久未访问的 b 应已被淘汰并重新查询");
});

test("SQLQueryCoalescer: 单条降级使用收紧后的 fallbackTimeoutMs，不被慢锁表拖住", async () => {
    const coalescer = new SQLQueryCoalescer({
        timeoutMs: 5000,
        fallbackTimeoutMs: 30,
        fallbackConcurrency: 1,
        sqlExecutor: async (stmt: string) => {
            if (stmt.includes("WHERE id IN")) throw new Error("Simulated batch failure");
            await new Promise((resolve) => setTimeout(resolve, 400));
            return [];
        },
    });
    const started = Date.now();
    await assert.rejects(coalescer.queryBlockRecord("locked-doc"), /individual query timed out/);
    assert.ok(Date.now() - started < 250, "单条降级应按 fallbackTimeoutMs 快速超时");
});
