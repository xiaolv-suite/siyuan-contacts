import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { assertTestPortAvailable, observeTestKernel, prepareIsolatedWorkspace } from "../e2e/kernel-safety.mjs";

/**
 * 隔离内核实证：/api/filetree/moveDocs 的可逆归档语义
 * - 目标父文档 path 的三种写法哪种被接受
 * - 移动后文档 ID / 属性 / 正文 / box / hpath 是否保留
 * - 移回原父目录（含根目录）是否可用
 * - 目标不存在时是否明确失败且不动原文档
 */
const workspace = path.join(os.tmpdir(), `SiYuan-Contacts-MoveDoc-Spike-${randomUUID()}`);
const host = "127.0.0.1";
const candidates = [
    "D:/biji/SiYuan/resources/kernel/SiYuan-Kernel.exe",
    "D:/RJ/SiYuan/resources/kernel/SiYuan-Kernel.exe",
    path.join(process.env.ProgramFiles || "C:/Program Files", "SiYuan/resources/kernel/SiYuan-Kernel.exe"),
];
const kernel = candidates.find((candidate) => fs.existsSync(candidate));
if (!kernel) throw new Error("未找到隔离测试内核");
const appDir = path.resolve(path.dirname(kernel), "..");
for (const required of ["stage", "appearance"]) {
    if (!fs.existsSync(path.join(appDir, required))) throw new Error(`app 缺少 ${required}`);
}
const port = await new Promise((resolvePort, rejectPort) => {
    const server = net.createServer();
    server.once("error", rejectPort);
    server.listen({ host, port: 0 }, () => {
        const assigned = server.address().port;
        server.close((error) => error ? rejectPort(error) : resolvePort(assigned));
    });
});
await assertTestPortAvailable(host, port);
prepareIsolatedWorkspace(workspace, "move-doc-spike.json", "lvct move doc spike");
const child = spawn(kernel, ["--workspace", workspace, "serve", "--wd", appDir, "--port", String(port)], {
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    env: { ...process.env, SIYUAN_WORKSPACE_PATH: workspace },
});
const assertRunning = observeTestKernel(child);
const lines = [];
for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => {
    lines.push(...String(chunk).split(/\r?\n/).filter(Boolean));
    if (lines.length > 300) lines.splice(0, lines.length - 300);
});
const results = { workspace, kernel, port, observations: [] };
let token = "";
async function request(route, body = {}) {
    assertRunning();
    const response = await fetch(`http://${host}:${port}${route}`, {
        method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Token ${token}` } : {}) },
        body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
    });
    assertRunning();
    return response.json();
}
async function requestChecked(route, body = {}) {
    const payload = await request(route, body);
    if (payload.code !== 0) throw new Error(`${route}: ${payload.msg}`);
    return payload.data;
}
async function docRow(docId) {
    await requestChecked("/api/sqlite/flushTransaction");
    const rows = await requestChecked("/api/query/sql", {
        stmt: `SELECT id, content, hpath, path, box FROM blocks WHERE type='d' AND id='${docId}'`,
    });
    if (rows.length !== 1) throw new Error(`文档 ${docId} 回读未核实`);
    return rows[0];
}
async function createDoc(notebook, docPath, markdown) {
    for (let attempt = 0; attempt < 12; attempt += 1) {
        const payload = await request("/api/filetree/createDocWithMd", { notebook, path: docPath, markdown });
        if (payload.code === 0) return payload.data;
        if (!/document metadata is not ready/i.test(String(payload.msg ?? "")) || attempt === 11) {
            throw new Error(`/api/filetree/createDocWithMd: ${payload.msg}`);
        }
        await request("/api/notebook/openNotebook", { notebook });
        await new Promise((resolveWait) => setTimeout(resolveWait, 300));
    }
    throw new Error("createDoc 重试耗尽");
}
function archivePath(docPath) {
    const normalized = String(docPath ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
    const parts = normalized.split("/").filter(Boolean);
    if (parts.length <= 1) return null;
    return `/${parts.slice(0, -1).join("/")}.sy`;
}
function record(name, ok, detail) {
    results.observations.push({ name, ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"} ${name} :: ${detail}`);
}
async function rawMove(fromPaths, toNotebook, toPath) {
    return request("/api/filetree/moveDocs", { fromPaths, toNotebook, toPath });
}
try {
    const deadline = Date.now() + 60000;
    while (true) {
        assertRunning();
        if (lines.some((line) => line.includes("lock workspace"))) throw new Error("本轮隔离工作区被占用");
        const configPath = path.join(workspace, "conf", "conf.json");
        if (fs.existsSync(configPath)) token = JSON.parse(fs.readFileSync(configPath, "utf8")).api?.token ?? "";
        const boot = await request("/api/system/bootProgress").catch(() => undefined);
        if (Number(boot?.data?.progress ?? boot?.progress) >= 100) break;
        if (Date.now() > deadline) throw new Error("隔离内核启动超时");
        await new Promise((resolveWait) => setTimeout(resolveWait, 500));
    }
    results.version = await requestChecked("/api/system/version");
    await requestChecked("/api/notebook/createNotebook", { name: "移动归档隔离验证" });
    const notebooks = await requestChecked("/api/notebook/lsNotebooks");
    const notebook = notebooks.notebooks.find((item) => item.name === "移动归档隔离验证");
    if (!notebook) throw new Error("未核实本轮笔记本");

    const archiveFolderId = await createDoc(notebook.id, "/已删除人脉", "# 已删除人脉\n\n");
    const archiveFolder = await docRow(archiveFolderId);
    results.archiveFolder = archiveFolder;

    const names = ["甲", "乙", "丙"];
    const sourceIds = [];
    for (const name of names) {
        const id = await createDoc(notebook.id, `/人物档案/${name}`, `# ${name}\n\n原正文\n`);
        await requestChecked("/api/attr/setBlockAttrs", {
            id, attrs: { "custom-lvct-test": `mark-${name}`, "custom-lvct-kind": "person" },
        });
        sourceIds.push(id);
    }

    const folderForms = [
        ["父文档 path（带 .sy）", archiveFolder.path],
        ["父文档 path（去 .sy）", archiveFolder.path.replace(/\.sy$/, "")],
        ["父文档 hpath", archiveFolder.hpath],
    ];
    const sourcePaths = [];
    for (let i = 0; i < folderForms.length; i += 1) {
        const [label, toPath] = folderForms[i];
        const id = sourceIds[i];
        const before = await docRow(id);
        sourcePaths.push(before.path);
        const payload = await rawMove([before.path], notebook.id, toPath);
        let after = before;
        let contentKept = false;
        let attrsKept = false;
        if (payload.code === 0) {
            after = await docRow(id);
            const attrs = await requestChecked("/api/attr/getBlockAttrs", { id });
            const childCount = await requestChecked("/api/query/sql", {
                stmt: `SELECT count(*) AS n FROM blocks WHERE root_id='${id}' AND type='p'`,
            });
            contentKept = Number(childCount[0]?.n ?? 0) >= 1;
            attrsKept = attrs["custom-lvct-test"] === `mark-${names[i]}` && attrs["custom-lvct-kind"] === "person";
        }
        record(`moveDocs 目标写法：${label}`, payload.code === 0
            ? after.box === notebook.id && after.hpath.startsWith("/已删除人脉/") && after.id === id && contentKept && attrsKept
            : true,
        `来源 path=${before.path} toPath=${toPath} code=${payload.code} msg="${payload.msg}" hpath=${after?.hpath ?? "?"} ID不变=${after?.id === id} 正文保留=${contentKept} 属性保留=${attrsKept}`);
    }
    results.sourcePaths = sourcePaths;

    // 用被接受的父文档 path 写法，把三人都归档
    for (let i = 1; i < sourceIds.length; i += 1) {
        const current = await docRow(sourceIds[i]);
        if (current.hpath.startsWith("/已删除人脉/")) continue;
        const payload = await rawMove([current.path], notebook.id, archiveFolder.path);
        const after = await docRow(sourceIds[i]);
        record(`moveDocs 归档：${names[i]}`, payload.code === 0 && after.hpath === `/已删除人脉/${names[i]}`,
            `toPath=${archiveFolder.path} code=${payload.code} hpath=${after.hpath}`);
    }

    // 移回原位置：父文档 path（带 .sy）与根目录 "/"
    const parentRows = await requestChecked("/api/query/sql", {
        stmt: `SELECT id, path, hpath FROM blocks WHERE type='d' AND hpath='/人物档案' LIMIT 1`,
    });
    const parent = parentRows[0];
    if (!parent) throw new Error("未核实 /人物档案 父文档");
    const restoreCases = [
        ["嵌套文档回原父文档 path（带 .sy）", sourceIds[0], names[0], parent.path, `/人物档案/${names[0]}`],
        ["嵌套文档回根目录 /", sourceIds[1], names[1], "/", `/${names[1]}`],
    ];
    for (const [label, id, name, toPath, expectedHPath] of restoreCases) {
        const current = await docRow(id);
        const payload = await rawMove([current.path], notebook.id, toPath);
        const restored = await docRow(id);
        record(`移回原位置：${label}`, payload.code === 0 && restored.hpath === expectedHPath && restored.id === id,
            `toPath=${toPath} code=${payload.code} msg="${payload.msg}" hpath=${restored.hpath}`);
    }

    // 根目录人物文档：归档后再移回 "/"，验证根级原路径可逆
    const rootDocId = await createDoc(notebook.id, "/根联系人", "# 根联系人\n\n根正文\n");
    const rootBefore = await docRow(rootDocId);
    const rootArchive = await rawMove([rootBefore.path], notebook.id, archiveFolder.path);
    const rootArchived = await docRow(rootDocId);
    const rootRestore = await rawMove([rootArchived.path], notebook.id, "/");
    const rootRestored = await docRow(rootDocId);
    record("根级文档归档后移回根目录", rootArchive.code === 0 && rootArchived.hpath === "/已删除人脉/根联系人"
        && rootRestore.code === 0 && rootRestored.hpath === "/根联系人" && rootRestored.path === rootBefore.path,
    `archive code=${rootArchive.code} hpath=${rootArchived.hpath} restore code=${rootRestore.code} hpath=${rootRestored.hpath} path回到原值=${rootRestored.path === rootBefore.path}`);

    // 同名碰撞 a：归档夹已有同标题文档，再移入同名人物文档
    const sameNameA = "同名归档甲";
    const sameExistingId = await createDoc(notebook.id, `/已删除人脉/${sameNameA}`, `# ${sameNameA}\n\n归档夹既有文档\n`);
    const sameIncomingId = await createDoc(notebook.id, `/人物档案/${sameNameA}`, `# ${sameNameA}\n\n待归档同名文档\n`);
    const sameIncomingBefore = await docRow(sameIncomingId);
    const sameMove = await rawMove([sameIncomingBefore.path], notebook.id, archiveFolder.path);
    const sameIncomingAfter = await docRow(sameIncomingId);
    const sameExistingAfter = await docRow(sameExistingId);
    const sameDirectChild = archivePath(sameIncomingAfter.path) === archiveFolder.path;
    record("同名归档：不覆盖既有文档、docId 不变、直接落在归档夹",
        sameMove.code === 0 && sameIncomingAfter.id === sameIncomingId
        && sameExistingAfter.id === sameExistingId && sameDirectChild,
        `code=${sameMove.code} 移入后 hpath=${sameIncomingAfter.hpath} path=${sameIncomingAfter.path} `
        + `直接子级=${sameDirectChild} 既有文档仍在=${sameExistingAfter.hpath}`);

    // 同名碰撞 b：恢复目标父文档下已有同标题文档
    const sameNameB = "同名恢复乙";
    const restoreSourceId = await createDoc(notebook.id, `/人物档案/${sameNameB}`, `# ${sameNameB}\n\n待恢复同名文档\n`);
    const restoreSourceBefore = await docRow(restoreSourceId);
    const archiveSameB = await rawMove([restoreSourceBefore.path], notebook.id, archiveFolder.path);
    const archivedSameB = await docRow(restoreSourceId);
    const occupiedId = await createDoc(notebook.id, `/人物档案/${sameNameB}`, `# ${sameNameB}\n\n占位同名文档\n`);
    const occupiedBefore = await docRow(occupiedId);
    const restoreSameB = await rawMove([archivedSameB.path], notebook.id, parent.path);
    const restoredSameB = await docRow(restoreSourceId);
    const occupiedAfter = await docRow(occupiedId);
    const restoredDirectChild = archivePath(restoredSameB.path) === parent.path;
    record("同名恢复：不覆盖占位文档、docId 不变、仍在原父文档下",
        archiveSameB.code === 0 && restoreSameB.code === 0 && restoredSameB.id === restoreSourceId
        && occupiedAfter.id === occupiedId && restoredDirectChild,
        `归档 code=${archiveSameB.code} 恢复 code=${restoreSameB.code} 恢复后 hpath=${restoredSameB.hpath} path=${restoredSameB.path} `
        + `直接子级=${restoredDirectChild} 占位文档仍在=${occupiedAfter.hpath} 占位 path 未变=${occupiedAfter.path === occupiedBefore.path}`);

    // 目标父目录不存在：必须失败且原文档完全不动
    const guardId = await createDoc(notebook.id, "/人物档案/守卫", "# 守卫\n\n守卫正文\n");
    const guardBefore = await docRow(guardId);
    const badMove = await rawMove([guardBefore.path], notebook.id, "/不存在的父目录");
    const guardAfter = await docRow(guardId);
    const guardContent = await requestChecked("/api/query/sql", {
        stmt: `SELECT count(*) AS n FROM blocks WHERE root_id='${guardId}' AND type='p'`,
    });
    record("moveDocs 目标不存在时失败且原文档不动", badMove.code !== 0
        && guardAfter.path === guardBefore.path && guardAfter.hpath === guardBefore.hpath && Number(guardContent[0]?.n ?? 0) >= 1,
    `code=${badMove.code} msg="${badMove.msg}" path不变=${guardAfter.path === guardBefore.path} 正文保留=${Number(guardContent[0]?.n ?? 0) >= 1}`);

    const missingMove = await rawMove(["/不存在-来源.sy"], notebook.id, archiveFolder.path);
    record("moveDocs 来源不存在时的响应（供重试保护）", true, `code=${missingMove.code} msg="${missingMove.msg}"`);

    const failures = results.observations.filter((item) => !item.ok);
    process.exitCode = failures.length > 0 ? 1 : 0;
    console.log(`\n== move doc spike 完成：${results.observations.length - failures.length}/${results.observations.length} 通过 ==`);
} catch (error) {
    results.error = error.message;
    results.kernelLogTail = lines.slice(-15);
    process.exitCode = 1;
} finally {
    fs.writeFileSync(path.join(import.meta.dirname, "move-doc-results.json"), JSON.stringify(results, null, 2) + "\n");
    await request("/api/system/exit", { force: true }).catch(() => {});
    if (child.exitCode === null && child.signalCode === null) child.kill();
}
