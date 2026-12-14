/**
 * RM2/C1 production API regressions. The kernel is mocked at fetchPost so
 * each assertion can prove that failed admission emits zero mutation calls.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

type Call = { route: string; body: Record<string, unknown> };
const calls: Call[] = [];
let handler: (route: string, body: Record<string, unknown>) => unknown = () => ({ code: 0, msg: "", data: null });
const originalWindow = (globalThis as any).window;

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") return { url: "virtual:rm2-siyuan", shortCircuit: true };
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
            if (!fs.existsSync(candidate) && fs.existsSync(`${candidate}.ts`)) {
                return { url: pathToFileURL(`${candidate}.ts`).href, shortCircuit: true };
            }
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url === "virtual:rm2-siyuan") {
            return {
                format: "module",
                shortCircuit: true,
                source: `
                    export function fetchPost(route, body, callback, _headers, failure) {
                        Promise.resolve(globalThis.__rm2Kernel(route, body)).then(callback, failure);
                    }
                    export async function fetchSyncPost(route, body) {
                        return await globalThis.__rm2Kernel(route, body);
                    }
                `,
            };
        }
        if (url.endsWith(".ts")) {
            const file = fileURLToPath(url);
            return {
                format: "module",
                shortCircuit: true,
                source: ts.transpileModule(fs.readFileSync(file, "utf8"), {
                    compilerOptions: {
                        module: ts.ModuleKind.ESNext,
                        target: ts.ScriptTarget.ES2022,
                        moduleResolution: ts.ModuleResolutionKind.Bundler,
                    },
                    fileName: file,
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

(globalThis as any).__rm2Kernel = async (route: string, body: Record<string, unknown>) => {
    calls.push({ route, body });
    return handler(route, body);
};

const { createDocWithMd, kernelPost, ContactWriteAdmissionError, EncryptedNotebookError } = await import("../src/api/client.ts");
const { appendBlockMd, insertBlockAfterMd, setBlockAttrs } = await import("../src/api/blocks.ts");
const { addField, bindDocsAsRows, configureSelfRelationTwoWay } = await import("../src/api/av.ts");

const NORMAL = "20261101000000-box0002";
const ENCRYPTED = "20261101000000-box0001";
const DOC = "20261101000000-doc0001";
const BLOCK = "20261101000000-blk0001";
const HOST = "20261101000000-host001";
const DB = "20261101000000-db00001";
const AV = "20261101000000-av00001";
const ACCEPTED = (data: unknown = null) => ({ code: 0, msg: "", data });
const NOTEBOOKS = (entries: unknown[]) => ACCEPTED({ notebooks: entries });

function setVersion(version: string) {
    (globalThis as any).window = { siyuan: { ws: {}, config: { system: { kernelVersion: version } } } };
}

function reset(next: (route: string, body: Record<string, unknown>) => unknown) {
    calls.length = 0;
    handler = next;
}

function mutationCalls() {
    return calls.filter(({ route }) => ![
        "/api/notebook/lsNotebooks",
        "/api/query/sql",
        "/api/sqlite/flushTransaction",
    ].includes(route));
}

test.after(() => {
    Reflect.deleteProperty(globalThis, "__rm2Kernel");
    if (originalWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else (globalThis as any).window = originalWindow;
});

test("RM2 · 明确加密笔记本在建文前返回可读错误且零写请求", async () => {
    setVersion("3.9.0");
    reset((route) => route === "/api/notebook/lsNotebooks"
        ? NOTEBOOKS([{ id: ENCRYPTED, name: "隔离私密本", encrypted: true }])
        : ACCEPTED(DOC));

    await assert.rejects(createDocWithMd(ENCRYPTED, "/RM2-虚构样例", "# 虚构样例"), (error: unknown) => {
        assert.ok(error instanceof EncryptedNotebookError);
        assert.match((error as Error).message, /隔离私密本/);
        return true;
    });
    assert.deepEqual(mutationCalls(), []);
});

test("RM2 · 笔记本清单异常时 fail-closed，保留用户草稿且零建文", async () => {
    setVersion("3.9.0");
    reset((route) => route === "/api/notebook/lsNotebooks"
        ? { code: -1, msg: "isolated list failure", data: null }
        : ACCEPTED(DOC));

    await assert.rejects(createDocWithMd(NORMAL, "/RM2-未发出", "# 保留在调用方的虚构草稿"), ContactWriteAdmissionError);
    assert.equal(calls.filter(({ route }) => route === "/api/filetree/createDocWithMd").length, 0);
    assert.deepEqual(mutationCalls(), []);
});

test("RM2 · 宿主启动时尚无 websocket 也不能跳过写入准入", async () => {
    setVersion("3.9.0");
    delete (globalThis as any).window.siyuan.ws;
    reset((route) => route === "/api/notebook/lsNotebooks"
        ? { code: -1, msg: "isolated list unavailable during startup", data: null }
        : ACCEPTED(DOC));

    await assert.rejects(createDocWithMd(NORMAL, "/RM2-启动期", "# 保留的虚构草稿"), ContactWriteAdmissionError);
    assert.equal(calls.filter(({ route }) => route === "/api/filetree/createDocWithMd").length, 0);
    assert.deepEqual(mutationCalls(), []);
});

test("RM2 · 检查超时停止建文；显式重试可在普通本恢复后继续", async () => {
    setVersion("3.9.0");
    let unavailable = true;
    reset((route) => {
        if (route === "/api/notebook/lsNotebooks") {
            if (unavailable) return new Promise(() => {});
            return NOTEBOOKS([{ id: NORMAL, name: "普通本", encrypted: false }]);
        }
        if (route === "/api/filetree/createDocWithMd") return ACCEPTED(DOC);
        return ACCEPTED(null);
    });

    await assert.rejects(createDocWithMd(NORMAL, "/RM2-超时样例", "# 虚构草稿"), /检查.*超时|超时.*检查/i);
    assert.equal(calls.filter(({ route }) => route === "/api/filetree/createDocWithMd").length, 0);
    assert.deepEqual(mutationCalls(), []);

    unavailable = false;
    assert.equal(await createDocWithMd(NORMAL, "/RM2-超时样例", "# 虚构草稿"), DOC);
    assert.equal(calls.filter(({ route }) => route === "/api/filetree/createDocWithMd").length, 1);
});

test("RM2 · 3.9 未提供加密能力标记时视为目标未确认", async () => {
    setVersion("3.9.0");
    reset((route) => route === "/api/notebook/lsNotebooks"
        ? NOTEBOOKS([{ id: NORMAL, name: "缺少能力标记" }])
        : ACCEPTED(DOC));

    await assert.rejects(createDocWithMd(NORMAL, "/RM2-unknown", "# 草稿"), ContactWriteAdmissionError);
    assert.deepEqual(mutationCalls(), []);
});

test("RM2 · 3.8 缺少新能力字段时保留旧版写入兼容", async () => {
    setVersion("3.8.9");
    reset((route) => route === "/api/notebook/lsNotebooks"
        ? NOTEBOOKS([{ id: NORMAL, name: "旧版普通本" }])
        : route === "/api/filetree/createDocWithMd" ? ACCEPTED(DOC) : ACCEPTED(null));

    assert.equal(await createDocWithMd(NORMAL, "/RM2-38", "# 旧版兼容"), DOC);
    assert.equal(calls.filter(({ route }) => route === "/api/filetree/createDocWithMd").length, 1);
});

test("RM2 · 块归属查不到或查询异常时属性和追加写入均为零", async (t) => {
    setVersion("3.9.0");
    for (const [name, sqlResult] of [
        ["not-found", ACCEPTED([])],
        ["query-failed", { code: -1, msg: "isolated SQL failure", data: null }],
    ] as const) {
        await t.test(name, async () => {
            reset((route) => route === "/api/notebook/lsNotebooks"
                ? NOTEBOOKS([{ id: NORMAL, name: "普通本", encrypted: false }])
                : route === "/api/query/sql" ? sqlResult : ACCEPTED(null));
            await assert.rejects(setBlockAttrs(BLOCK, { "custom-lvct-test": "fictional" }), ContactWriteAdmissionError);
            await assert.rejects(appendBlockMd(DOC, "# 保留的虚构草稿"), ContactWriteAdmissionError);
            assert.deepEqual(mutationCalls(), []);
        });
    }
});

test("RM2 · 前置块不属于目标父块时停止插入", async () => {
    setVersion("3.9.0");
    reset((route, body) => {
        if (route === "/api/query/sql") {
            return ACCEPTED([
                { id: DOC, box: NORMAL, type: "d" },
                { id: BLOCK, box: NORMAL, type: "p", parent_id: HOST },
            ]);
        }
        return ACCEPTED(null);
    });

    await assert.rejects(insertBlockAfterMd(BLOCK, DOC, "# 保留的虚构草稿"), ContactWriteAdmissionError);
    assert.deepEqual(mutationCalls(), []);
});

test("RM2 · 未确认的直写 SQL 与新路由 fail-closed", async () => {
    setVersion("3.9.0");
    reset(() => ACCEPTED(null));

    await assert.rejects(kernelPost("/api/query/sql", { stmt: "UPDATE blocks SET content = 'x'" }), ContactWriteAdmissionError);
    await assert.rejects(kernelPost("/api/new/unreviewedWrite", {}), ContactWriteAdmissionError);
    assert.deepEqual(calls, []);
});

test("RM2 · 块归属已确认为加密本时拒绝属性写入", async () => {
    setVersion("3.9.0");
    reset((route, body) => {
        if (route === "/api/notebook/lsNotebooks") return NOTEBOOKS([{ id: ENCRYPTED, name: "隔离私密本", encrypted: true }]);
        if (route === "/api/query/sql" && String(body.stmt).includes("blocks")) {
            return ACCEPTED([{ id: BLOCK, box: ENCRYPTED, type: "p" }]);
        }
        return ACCEPTED(null);
    });

    await assert.rejects(setBlockAttrs(BLOCK, { "custom-lvct-test": "fictional" }), (error: unknown) => {
        assert.ok(error instanceof EncryptedNotebookError);
        assert.match((error as Error).message, /隔离私密本/);
        return true;
    });
    assert.deepEqual(mutationCalls(), []);
});

test("RM2 · AV 字段与双向关系在 carrier / notebook 未核实前零写入", async (t) => {
    setVersion("3.9.0");
    for (const [name, carrierRows] of [
        ["carrier-unknown", ACCEPTED([])],
        ["carrier-encrypted", ACCEPTED([{ id: DB, box: ENCRYPTED, type: "av", parent_id: HOST, markdown: `<div data-av-id="${AV}"></div>` }])],
    ] as const) {
        await t.test(name, async () => {
            reset((route, body) => {
                if (route === "/api/notebook/lsNotebooks") {
                    return NOTEBOOKS([{ id: ENCRYPTED, name: "隔离私密本", encrypted: true }]);
                }
                if (route === "/api/query/sql") {
                    if (String(body.stmt).includes(`id = '${HOST}'`)) {
                        return ACCEPTED([{ id: HOST, box: ENCRYPTED, type: "d" }]);
                    }
                    return carrierRows;
                }
                return ACCEPTED(null);
            });
            await assert.rejects(addField(AV, { type: "text" } as any, "虚构字段", "20261101000000-key0001"), /未核实|加密笔记本/);
            await assert.rejects(configureSelfRelationTwoWay(AV, "20261101000000-key0001", "20261101000000-key0002", "A", "B"), /未核实|加密笔记本/);
            assert.deepEqual(mutationCalls(), []);
        });
    }
});

test("RM2 · AV host 和载体确认普通本后允许字段与关系写入", async () => {
    setVersion("3.9.0");
    reset((route, body) => {
        if (route === "/api/notebook/lsNotebooks") {
            return NOTEBOOKS([{ id: NORMAL, name: "普通本", encrypted: false }]);
        }
        if (route === "/api/query/sql") {
            if (String(body.stmt).includes(`id = '${HOST}'`)) return ACCEPTED([{ id: HOST, box: NORMAL, type: "d" }]);
            return ACCEPTED([{ id: DB, box: NORMAL, type: "av", parent_id: HOST, markdown: `<div data-av-id="${AV}"></div>` }]);
        }
        return ACCEPTED(null);
    });

    await addField(AV, { type: "text" } as any, "虚构字段", "20261101000000-key0001");
    await configureSelfRelationTwoWay(AV, "20261101000000-key0001", "20261101000000-key0002", "A", "B");
    assert.equal(calls.filter(({ route }) => route === "/api/av/addAttributeViewKey").length, 1);
    assert.equal(calls.filter(({ route }) => route === "/api/transactions").length, 1);
});

test("RM2 · 属性视图绑定发现来源文档属于加密本时零绑定写入", async () => {
    setVersion("3.9.0");
    const SOURCE = "20261101000000-src0001";
    reset((route, body) => {
        if (route === "/api/notebook/lsNotebooks") {
            return NOTEBOOKS([
                { id: NORMAL, name: "普通本", encrypted: false },
                { id: ENCRYPTED, name: "隔离私密本", encrypted: true },
            ]);
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt);
            if (stmt.includes(`id = '${HOST}'`)) return ACCEPTED([{ id: HOST, box: NORMAL, type: "d" }]);
            if (stmt.includes(`'${SOURCE}'`)) return ACCEPTED([{ id: SOURCE, box: ENCRYPTED, type: "d" }]);
            return ACCEPTED([{ id: DB, box: NORMAL, type: "av", parent_id: HOST, markdown: `<div data-av-id="${AV}"></div>` }]);
        }
        return ACCEPTED(null);
    });

    await assert.rejects(bindDocsAsRows(AV, DB, [{ id: SOURCE, content: "虚构联系人" }]), EncryptedNotebookError);
    assert.deepEqual(mutationCalls(), []);
});
