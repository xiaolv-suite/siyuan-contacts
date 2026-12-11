/**
 * 3.9 加密笔记本准入（人脉本期写集）：gate 纯逻辑 + 闪卡入口拒绝 + 读路径不受影响。
 * 内核用 registerHooks 注入的虚拟 siyuan 模块模拟，不连真实内核、不写用户数据。
 */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

interface KernelCall {
    route: string;
    body: Record<string, any>;
}

const kernelCalls: KernelCall[] = [];
let kernelHandler: (route: string, body: Record<string, any>) => any = () => ({ code: 0, msg: "", data: null });

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return { url: "virtual:siyuan-encrypted-test", shortCircuit: true };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const parentDir = path.dirname(fileURLToPath(context.parentURL));
            const candidate = path.resolve(parentDir, specifier);
            if (!fs.existsSync(candidate) && fs.existsSync(`${candidate}.ts`)) {
                return { url: new URL(`file:///${candidate.replace(/\\/g, "/")}.ts`).href, shortCircuit: true };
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
} = await import("../src/services/encrypted-notebook.ts");
const { createPersonFlashcardsDoc } = await import("../src/services/flashcards.ts");
const { listNotebooks, toNotebookMeta } = await import("../src/api/client.ts");

function resetKernel(handler: (route: string, body: Record<string, any>) => any): void {
    kernelCalls.length = 0;
    kernelHandler = handler;
    contactEncryptedNotebooks.invalidate();
}

const ENCRYPTED_ID = "20261101000000-box0001";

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
            return { code: 0, msg: "", data: { notebooks: [{ id: "box-normal", name: "工作" }] } };
        }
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
