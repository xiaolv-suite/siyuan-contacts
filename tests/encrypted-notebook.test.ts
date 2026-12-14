/**
 * 3.9 加密笔记本准入（人脉本期写集）：gate 纯逻辑 + 闪卡入口拒绝 + 读路径不受影响。
 * 内核用 registerHooks 注入的虚拟 siyuan 模块模拟，不连真实内核、不写用户数据。
 */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

interface KernelCall {
    route: string;
    body: Record<string, any>;
}

const kernelCalls: KernelCall[] = [];
let kernelHandler: (route: string, body: Record<string, any>) => any = () => ({ code: 0, msg: "", data: null });
const originalWindow = (globalThis as any).window;

function setKernelVersion(version: string): void {
    (globalThis as any).window = { siyuan: { ws: {}, config: { system: { kernelVersion: version } } } };
}

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return { url: "virtual:siyuan-encrypted-test", shortCircuit: true };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const parentDir = path.dirname(fileURLToPath(context.parentURL));
            const candidate = path.resolve(parentDir, specifier);
            if (!fs.existsSync(candidate) && fs.existsSync(`${candidate}.ts`)) {
                // 与 Node 自身解析出的 file: URL 保持一致，避免 POSIX 上同一模块被重复加载。
                return { url: pathToFileURL(`${candidate}.ts`).href, shortCircuit: true };
            }
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url === "virtual:siyuan-encrypted-test") {
            return {
                format: "module",
                shortCircuit: true,
                source: `
                    export class Plugin {}
                    export function fetchPost(route, body, cb, _headers, fail) {
                        Promise.resolve(globalThis.__lvctEncryptedKernel(route, body))
                            .then((res) => cb(res))
                            .catch((err) => cb({ code: -1, msg: err?.message || String(err), data: null }));
                    }
                    export async function fetchSyncPost(route, body) {
                        return await globalThis.__lvctEncryptedKernel(route, body);
                    }
                    export function showMessage() {}
                    export function openTab() {}
                    export class Dialog { constructor() {} destroy() {} }
                    export class Setting { constructor() {} addItem() {} }
                    export class Menu { addItem() {} open() {} }
                `,
            };
        }
        if (url.endsWith(".ts")) {
            const filePath = fileURLToPath(url);
            const source = fs.readFileSync(filePath, "utf8");
            const transpiled = ts.transpileModule(source, {
                compilerOptions: {
                    module: ts.ModuleKind.ESNext,
                    target: ts.ScriptTarget.ES2022,
                    moduleResolution: ts.ModuleResolutionKind.Bundler,
                    esModuleInterop: true,
                },
                fileName: filePath,
            });
            return { format: "module", shortCircuit: true, source: transpiled.outputText };
        }
        return nextLoad(url, context);
    },
});

(globalThis as any).__lvctEncryptedKernel = (route: string, body: Record<string, any> = {}) => {
    kernelCalls.push({ route, body });
    return kernelHandler(route, body);
};

const {
    createEncryptedNotebookGate,
    isEncryptedNotebook,
    isEncryptedNotebookError,
    contactEncryptedNotebooks,
    EncryptedNotebookError,
    notebookIDOfAssetPath,
    assertNotebookWritable,
    assertBlocksWritable,
} = await import("../src/services/encrypted-notebook.ts");
const { createPersonFlashcardsDoc } = await import("../src/services/flashcards.ts");
const { listNotebooks, toNotebookMeta } = await import("../src/api/client.ts");
const { createContact, assertContactWriteReady } = await import("../src/services/contacts.ts");
const { ensurePersonRequestDocument } = await import("../src/services/person-document.ts");
const { emptyDraft } = await import("../src/domain/person.ts");
const { FIELD_SPECS } = await import("../src/domain/fields.ts");
const { CONTACT_DRAFT_ATTR } = await import("../src/api/blocks.ts");

function resetKernel(handler: (route: string, body: Record<string, any>) => any): void {
    kernelCalls.length = 0;
    kernelHandler = handler;
    contactEncryptedNotebooks.invalidate();
    setKernelVersion("3.9.0");
}

test.after(() => {
    if (originalWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else (globalThis as any).window = originalWindow;
});

const ENCRYPTED_ID = "20261101000000-box0001";
const NORMAL_NB = "20261101000000-box0002";
const CONTACT_AV = "20261101000000-av00001";
const CONTACT_DB = "20261101000000-db00001";

function contactSettings(notebookId: string): any {
    return {
        notebookId,
        notebookName: "人脉",
        avId: CONTACT_AV,
        dbBlockId: CONTACT_DB,
        fieldMap: Object.fromEntries(FIELD_SPECS.map((field) => [field.key, field.key])),
    };
}

function avRenderOk() {
    return {
        code: 0,
        msg: "",
        data: {
            view: {
                columns: FIELD_SPECS.map((field) => ({ id: field.key, name: field.nameZh, type: field.type })),
                rows: [],
                rowCount: 0,
            },
        },
    };
}


test("加密判定：encrypted / unlocked / state 任一命中都视为加密本", () => {
    assert.equal(isEncryptedNotebook({ id: "a", encrypted: true }), true);
    assert.equal(isEncryptedNotebook({ id: "a", unlocked: true }), true);
    assert.equal(isEncryptedNotebook({ id: "a", state: "Locked" }), true);
    assert.equal(isEncryptedNotebook({ id: "a", state: "Unlocking" }), true);
    assert.equal(isEncryptedNotebook({ id: "a", state: "Normal" }), false);
    assert.equal(isEncryptedNotebook({ id: "a" }), false);
    assert.equal(isEncryptedNotebook(null), false);
});

test("lsNotebooks 原始条目归一化：只保留布尔/非空字符串形态", () => {
    assert.deepEqual(toNotebookMeta({ id: "nb", name: "工作" }), { id: "nb", name: "工作" });
    assert.deepEqual(toNotebookMeta({ id: "nb", name: "普通本", encrypted: false, unlocked: false }), {
        id: "nb", name: "普通本", encrypted: false, unlocked: false,
    });
    assert.deepEqual(
        toNotebookMeta({ id: "nb", name: "私密", closed: true, encrypted: true, unlocked: "yes", state: " Locked " }),
        { id: "nb", name: "私密", closed: true, encrypted: true, state: "Locked" },
    );
    assert.deepEqual(toNotebookMeta({ id: "nb", name: "私密", unlocked: true }), { id: "nb", name: "私密", unlocked: true });
});

test("gate：checkNotebook / checkBlocks 命中加密本、失败放行且不缓存坏结果", async () => {
    let listCalls = 0;
    let failNext = false;
    const gate = createEncryptedNotebookGate({
        listNotebooks: async () => {
            listCalls += 1;
            if (failNext) {
                failNext = false;
                throw new Error("lsNotebooks failed");
            }
            return [
                { id: "box-normal", name: "工作" },
                { id: ENCRYPTED_ID, name: "私密本", encrypted: true },
            ];
        },
        blockNotebooks: async (ids) => new Map(ids.map((id) => [id, id === "block-enc" ? ENCRYPTED_ID : "box-normal"])),
    });

    const normal = await gate.checkNotebook("box-normal");
    assert.equal(normal.ok, true);
    assert.equal(listCalls, 1, "第二次查询必须复用缓存");

    const blocked = await gate.checkNotebook(ENCRYPTED_ID);
    assert.equal(blocked.ok, false);
    assert.deepEqual(blocked.names, ["私密本"]);
    assert.equal(listCalls, 1);

    const blocks = await gate.checkBlocks(["block-normal", "block-enc", "block-enc"]);
    assert.equal(blocks.ok, false);
    assert.deepEqual(blocks.blockedBlockIDs, ["block-enc"]);
    assert.deepEqual(blocks.notebookIDs, [ENCRYPTED_ID]);

    // 读失败放行，且下一次入口会重新读（坏结果不缓存）
    gate.invalidate();
    failNext = true;
    const failOpen = await gate.checkNotebook(ENCRYPTED_ID);
    assert.equal(failOpen.ok, true);
    const retried = await gate.checkNotebook(ENCRYPTED_ID);
    assert.equal(retried.ok, false, "失败后下一次必须重新读取并恢复拦截");
    assert.equal(listCalls, 3);
});

test("gate：无任何加密本时块级判定不产生额外 SQL", async () => {
    let blockLookups = 0;
    const gate = createEncryptedNotebookGate({
        listNotebooks: async () => [{ id: "box-normal", name: "工作" }],
        blockNotebooks: async () => {
            blockLookups += 1;
            return new Map();
        },
    });
    assert.equal((await gate.checkBlocks(["b1", "b2"])).ok, true);
    assert.equal(blockLookups, 0);
});

test("资源路径 → 笔记本：仅识别 /<box>/assets/ 形态", () => {
    assert.equal(notebookIDOfAssetPath(`/${ENCRYPTED_ID}/assets/a.png`), ENCRYPTED_ID);
    assert.equal(notebookIDOfAssetPath("assets/a.png"), "");
    assert.equal(notebookIDOfAssetPath(`/data/${ENCRYPTED_ID}/assets/a.png`), "");
});

test("闪卡入口：加密本拒绝且不发 createDocWithMd", async () => {
    resetKernel((route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: ENCRYPTED_ID, name: "私密本", closed: false, encrypted: true }] } };
        }
        return { code: 0, msg: "", data: null };
    });

    const settings = { notebookId: ENCRYPTED_ID } as any;
    const person = { docId: "20261101000000-person1", itemId: "item-1", name: "张三", tags: [], relatedItemIds: [] } as any;

    await assert.rejects(
        () => createPersonFlashcardsDoc({} as any, settings, person, [], []),
        (error: unknown) => {
            assert.ok(isEncryptedNotebookError(error), "必须抛出 EncryptedNotebookError");
            assert.equal((error as any).notebookName, "私密本");
            assert.match((error as any).message, /加密笔记本/);
            return true;
        },
    );
    assert.equal(kernelCalls.some((call) => call.route === "/api/filetree/createDocWithMd"), false, "加密本不得写入任何文档");
    assert.equal(kernelCalls.some((call) => call.route === "/api/attr/setBlockAttrs"), false, "加密本不得写入闪卡属性");
});

test("闪卡入口：普通本照常创建并写 custom-riff-decks；读路径不受影响", async () => {
    resetKernel((route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: "box-normal", name: "工作", encrypted: false }] } };
        }
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [{ id: "20261210000001-card001", box: "box-normal", type: "d" }] };
        if (route === "/api/filetree/getIDsByHPath") return { code: 0, msg: "", data: [] };
        if (route === "/api/filetree/createDocWithMd") return { code: 0, msg: "", data: "20261210000001-card001" };
        return { code: 0, msg: "", data: null };
    });

    const settings = { notebookId: "box-normal" } as any;
    const person = { docId: "20261101000000-person1", itemId: "item-1", name: "李四", phone: "13800000000", tags: [], relatedItemIds: [] } as any;

    const result = await createPersonFlashcardsDoc({} as any, settings, person, [], []);
    assert.ok(result && result.docId, "普通本必须正常生成闪卡文档");
    const attrCall = kernelCalls.find((call) => call.route === "/api/attr/setBlockAttrs");
    assert.ok(attrCall, "必须写入闪卡属性");
    assert.equal(attrCall!.body.attrs["custom-riff-decks"], "人脉记忆");

    // 读路径保持可用：笔记本列表仍可正常返回加密标记
    const list = await listNotebooks();
    assert.equal(list.length, 1);
});

test("错误类型：EncryptedNotebookError 兜底文案包含笔记本名", () => {
    const error = new EncryptedNotebookError("私密本");
    assert.equal(error.name, "EncryptedNotebookError");
    assert.ok(error.message.includes("私密本"));
    assert.equal(new EncryptedNotebookError("").message.includes("「"), false);
});

test("写入口卫兵：普通本放行；加密本 fail-closed 且零写入", async () => {
    resetKernel((route, body) => {
        if (route === "/api/notebook/lsNotebooks") {
            return {
                code: 0,
                msg: "",
                data: {
                    notebooks: [
                        { id: "box-normal", name: "工作", encrypted: false },
                        { id: ENCRYPTED_ID, name: "私密本", encrypted: true },
                    ],
                },
            };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body?.stmt ?? "");
            const rows = [];
            if (stmt.includes("20261101000000-blknorm")) rows.push({ id: "20261101000000-blknorm", box: "box-normal", type: "p" });
            if (stmt.includes("20261101000000-blkenc0")) rows.push({ id: "20261101000000-blkenc0", box: ENCRYPTED_ID, type: "p" });
            return { code: 0, msg: "", data: rows };
        }
        return { code: 0, msg: "", data: null };
    });

    await assert.doesNotReject(() => assertNotebookWritable("box-normal"), "普通本必须放行");
    await assert.doesNotReject(() => assertBlocksWritable(["20261101000000-blknorm"]), "普通本块必须放行");

    await assert.rejects(
        () => assertNotebookWritable(ENCRYPTED_ID),
        (error: unknown) => {
            assert.ok(isEncryptedNotebookError(error));
            assert.equal((error as any).notebookName, "私密本");
            return true;
        },
    );
    await assert.rejects(
        () => assertBlocksWritable(["20261101000000-blkenc0"]),
        (error: unknown) => {
            assert.ok(isEncryptedNotebookError(error));
            assert.equal((error as any).notebookName, "私密本");
            return true;
        },
    );

    assert.equal(kernelCalls.some((call) => call.route === "/api/attr/setBlockAttrs"), false, "加密本不得发生任何属性写入");
    assert.equal(kernelCalls.some((call) => call.route === "/api/block/updateBlock"), false, "加密本不得发生任何块更新");
});

test("人脉新建：锁定加密本零 createDocWithMd / 零 AV 渲染，返回可读加密本提示", async () => {
    resetKernel((route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return {
                code: 0,
                msg: "",
                data: {
                    notebooks: [{ id: ENCRYPTED_ID, name: "私密本", closed: true, encrypted: true }],
                },
            };
        }
        return { code: 0, msg: "", data: null };
    });

    await assert.rejects(
        () => createContact(contactSettings(ENCRYPTED_ID), { ...emptyDraft(), name: "边界走查-加密本人脉" }),
        (error: unknown) => {
            assert.ok(isEncryptedNotebookError(error), "加密本守卫必须直接返回共享加密本异常");
            assert.match((error as Error).message, /加密笔记本/);
            assert.match((error as Error).message, /普通笔记本/);
            assert.match((error as Error).message, /已加密\/锁定/);
            assert.match((error as Error).message, /私密本/);
            return true;
        },
    );

    const routes = kernelCalls.map((call) => call.route);
    assert.equal(routes.filter((route) => route === "/api/filetree/createDocWithMd").length, 0, "锁定加密本不得发生建文档写请求");
    assert.equal(routes.filter((route) => route === "/api/av/renderAttributeView").length, 0, "守卫必须早于 AV 渲染/绑定");
    assert.equal(routes.filter((route) => route === "/api/attr/setBlockAttrs").length, 0);
    assert.deepEqual([...new Set(routes)], ["/api/notebook/lsNotebooks"], "守卫命中后只允许读取笔记本清单");
});

test("人脉新建：普通本放行且只发一次 createDocWithMd", async () => {
    const createdDoc = "20261212000000-doc0001";
    const name = "普通本新人";
    let created = false;
    const createBodies: Array<Record<string, any>> = [];
    resetKernel((route, body) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: NORMAL_NB, name: "人脉", encrypted: false }] } };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body?.stmt ?? "");
            if (stmt.includes("SELECT DISTINCT root_id")) {
                return { code: 0, msg: "", data: created ? [{ root_id: createdDoc }] : [] };
            }
            if (stmt.includes("SELECT id, content FROM blocks")) {
                return { code: 0, msg: "", data: created ? [{ id: createdDoc, content: name }] : [] };
            }
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/filetree/createDocWithMd") {
            created = true;
            createBodies.push(body);
            return { code: 0, msg: "", data: createdDoc };
        }
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        return { code: 0, msg: "", data: null };
    });

    const docId = await ensurePersonRequestDocument(
        contactSettings(NORMAL_NB),
        { draft: { ...emptyDraft(), name } },
        CONTACT_DRAFT_ATTR,
    );
    assert.equal(docId, createdDoc);
    assert.equal(createBodies.length, 1, "普通本必须正常创建且只发一次");
    assert.equal(createBodies[0].notebook, NORMAL_NB);
    assert.match(String(createBodies[0].path), /普通本新人/);
});

test("人脉写入口 3.8 兼容，3.9 缺少加密状态或读取失败时 fail-closed", async () => {
    // 3.8 形态：lsNotebooks 无 encrypted/unlocked/state 字段 → 视为普通本
    resetKernel((route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: NORMAL_NB, name: "人脉" }] } };
        }
        if (route === "/api/av/renderAttributeView") return avRenderOk();
        return { code: 0, msg: "", data: null };
    });
    setKernelVersion("3.8.9");
    await assert.doesNotReject(() => assertContactWriteReady(contactSettings(NORMAL_NB)));

    // 3.9 缺少加密能力状态：不确定目标时停止写入
    resetKernel((route) => {
        if (route === "/api/notebook/lsNotebooks") {
            return { code: 0, msg: "", data: { notebooks: [{ id: NORMAL_NB, name: "人脉" }] } };
        }
        if (route === "/api/av/renderAttributeView") return avRenderOk();
        return { code: 0, msg: "", data: null };
    });
    await assert.rejects(() => assertContactWriteReady(contactSettings(NORMAL_NB)), /未能核实目标笔记本/);

    // 清单读取失败同样保持零写入并向调用方返回可读检查错误
    resetKernel((route) => {
        if (route === "/api/notebook/lsNotebooks") return { code: -1, msg: "lsNotebooks failed", data: null };
        if (route === "/api/av/renderAttributeView") return avRenderOk();
        return { code: 0, msg: "", data: null };
    });
    await assert.rejects(() => assertContactWriteReady(contactSettings(NORMAL_NB)), /未能核实目标笔记本/);

    assert.equal(kernelCalls.some((call) => call.route === "/api/filetree/createDocWithMd"), false);
});
