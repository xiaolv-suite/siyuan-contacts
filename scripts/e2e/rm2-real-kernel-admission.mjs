/*
 * RM2 isolated SiYuan 3.9 kernel probe.
 * It verifies the real lsNotebooks capability shape without connecting to or
 * modifying any user workspace. All writes are confined to a fresh workspace.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";

const isolationBase = path.resolve("D:\\tmp");
const runID = randomUUID();
const runRoot = path.join(isolationBase, `contacts-rm2-${runID}`);
const workspace = path.join(runRoot, "workspace");
const profile = path.join(runRoot, "profile");
const tempDir = path.join(runRoot, "temp");
const markerFile = ".contacts-rm2-isolated.json";
const workspaceMarker = { purpose: "contacts-rm2-real-kernel-check", runID };
const port = await reservePort();
const baseURL = `http://127.0.0.1:${port}`;
const kernelCandidates = [
    "D:\\biji\\SiYuan\\resources\\kernel\\SiYuan-Kernel.exe",
    "D:\\RJ\\SiYuan\\resources\\kernel\\SiYuan-Kernel.exe",
    path.join(process.env.ProgramFiles || "C:\\Program Files", "SiYuan", "resources", "kernel", "SiYuan-Kernel.exe"),
];
const kernel = kernelCandidates.find((candidate) => fs.existsSync(candidate));
if (!kernel) throw new Error("没有找到可用于隔离检查的 SiYuan-Kernel.exe");
const appDir = path.resolve(path.dirname(kernel), "..");
const hostProfile = process.env.USERPROFILE || process.env.HOME || "";
const hostWorkspaceRegistry = hostProfile ? path.join(hostProfile, ".config", "siyuan", "workspace.json") : "";
let child;
let authToken = "";
let kernelLog = [];

function canonical(target) {
    return path.resolve(target).replace(/[\\/]+$/, "").toLowerCase();
}

function assertOwnedPath(target) {
    const base = path.resolve(isolationBase);
    const full = path.resolve(target);
    const basePrefix = `${base}${path.sep}`;
    const blocked = [
        process.env.USERPROFILE || "C:\\Users\\Admin",
        "C:\\Users\\Admin",
        "C:\\Users",
        "C:\\Windows",
        "C:\\Program Files",
        "C:\\Program Files (x86)",
        path.parse(full).root,
    ].map(canonical);
    if (canonical(full) === canonical(base) || !canonical(full).startsWith(canonical(basePrefix))) {
        throw new Error(`拒绝操作隔离根目录之外的路径: ${full}`);
    }
    if (blocked.includes(canonical(full))) throw new Error(`拒绝操作受保护路径: ${full}`);
    const relative = path.relative(base, full);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error(`隔离目标越界: ${full}`);
    }
    if (fs.existsSync(full) && fs.lstatSync(full).isSymbolicLink()) throw new Error(`拒绝操作符号链接: ${full}`);
}

function prepare() {
    if (!fs.existsSync(isolationBase) || fs.lstatSync(isolationBase).isSymbolicLink()) {
        throw new Error(`隔离根不存在或为符号链接: ${isolationBase}`);
    }
    assertOwnedPath(runRoot);
    fs.mkdirSync(path.join(workspace, "data"), { recursive: true });
    fs.mkdirSync(profile, { recursive: true });
    fs.mkdirSync(tempDir, { recursive: true });
    fs.mkdirSync(path.join(profile, "AppData", "Roaming"), { recursive: true });
    fs.mkdirSync(path.join(profile, "AppData", "Local"), { recursive: true });
    fs.writeFileSync(path.join(workspace, markerFile), `${JSON.stringify(workspaceMarker)}\n`, { flag: "wx" });
}

async function reservePort() {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen({ host: "127.0.0.1", port: 0, exclusive: true }, resolve);
    });
    const address = server.address();
    const selected = typeof address === "object" && address ? address.port : 0;
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (!selected) throw new Error("无法分配隔离内核端口");
    return selected;
}

function startKernel() {
    const childEnv = {
        ...process.env,
        USERPROFILE: profile,
        HOME: profile,
        HOMEDRIVE: path.parse(profile).root.replace(/[\\/]$/, ""),
        HOMEPATH: profile.slice(path.parse(profile).root.length - 1),
        APPDATA: path.join(profile, "AppData", "Roaming"),
        LOCALAPPDATA: path.join(profile, "AppData", "Local"),
        TEMP: tempDir,
        TMP: tempDir,
        XDG_CONFIG_HOME: path.join(profile, ".config"),
        SIYUAN_WORKSPACE_PATH: workspace,
    };
    child = spawn(kernel, ["--workspace", workspace, "--home-dir", profile, "serve", "--wd", appDir, "--port", String(port), "--fixed-port=false"], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: childEnv,
    });
    for (const stream of [child.stdout, child.stderr]) {
        stream.on("data", (chunk) => {
            kernelLog.push(String(chunk));
            if (kernelLog.length > 300) kernelLog.shift();
        });
    }
}

function assertKernelAlive() {
    if (!child || child.exitCode !== null || child.signalCode !== null) throw new Error("隔离内核已退出");
}

async function post(route, body = {}) {
    assertKernelAlive();
    const headers = { "Content-Type": "application/json" };
    if (authToken) headers.Authorization = `Token ${authToken}`;
    const response = await fetch(`${baseURL}${route}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
    });
    const text = await response.text();
    assertKernelAlive();
    return text ? JSON.parse(text) : {};
}

async function waitForBoot() {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
        assertKernelAlive();
        const response = await post("/api/system/bootProgress").catch(() => null);
        if (response?.code === 0 && Number(response.data?.progress) >= 100) return;
        await new Promise((resolve) => setTimeout(resolve, 300));
    }
    throw new Error(`隔离内核启动超时: ${kernelLog.slice(-12).join("").slice(-3000)}`);
}

function cleanTemporaryRegistryEntry() {
    if (!hostWorkspaceRegistry || !fs.existsSync(hostWorkspaceRegistry)) return;
    const currentText = fs.readFileSync(hostWorkspaceRegistry, "utf8");
    let registry;
    try {
        registry = JSON.parse(currentText);
    } catch {
        throw new Error("宿主 workspace.json 解析失败，未做任何修改");
    }
    let changed = false;
    const isTarget = (value) => typeof value === "string" && canonical(value) === canonical(workspace);
    const visit = (node) => {
        if (Array.isArray(node)) {
            const kept = node.filter((item) => {
                const directMatch = item && typeof item === "object" && !Array.isArray(item)
                    ? Object.values(item).some(isTarget)
                    : isTarget(item);
                if (directMatch) changed = true;
                return !directMatch;
            });
            for (const item of kept) visit(item);
            return kept;
        }
        if (!node || typeof node !== "object") return node;
        for (const [key, value] of Object.entries(node)) {
            if (isTarget(value)) {
                delete node[key];
                changed = true;
            } else if (value && typeof value === "object") {
                node[key] = visit(value);
            }
        }
        return node;
    };
    const next = visit(registry);
    if (changed) fs.writeFileSync(hostWorkspaceRegistry, `${JSON.stringify(next, null, 2)}\n`, "utf8");
}

function removeOwnedRunRoot() {
    if (!fs.existsSync(runRoot)) return;
    assertOwnedPath(runRoot);
    const normalizedRoot = path.resolve(isolationBase);
    const normalizedTarget = path.resolve(runRoot);
    if (!normalizedTarget.toLowerCase().startsWith(`${normalizedRoot}${path.sep}`.toLowerCase())) {
        throw new Error(`拒绝清理隔离根之外的目录: ${normalizedTarget}`);
    }
    const dryRun = spawnSync("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference = 'Stop'; try { $fullPath = [IO.Path]::GetFullPath($env:RM2_TARGET); $allowedRoot = [IO.Path]::GetFullPath('D:\\tmp'); if ($fullPath -eq $allowedRoot -or -not $fullPath.StartsWith(($allowedRoot + [IO.Path]::DirectorySeparatorChar), [StringComparison]::OrdinalIgnoreCase)) { throw '目标越出隔离根' }; Remove-Item -LiteralPath $fullPath -Recurse -Force -WhatIf } catch { Write-Error $_; exit 1 }",
    ], { encoding: "utf8", env: { ...process.env, RM2_TARGET: normalizedTarget } });
    if (dryRun.status !== 0) throw new Error(`隔离目录清理预检失败: ${dryRun.stderr || dryRun.stdout}`);
    fs.rmSync(normalizedTarget, { recursive: true, force: false });
    console.log("PASS 隔离工作区清理完成，目标已做路径校验与 PowerShell -WhatIf 预检");
}

async function stopKernel() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const token = authToken;
    if (token) await post("/api/system/exit", { force: true }).catch(() => undefined);
    const exited = await Promise.race([
        new Promise((resolve) => child.once("exit", () => resolve(true))),
        new Promise((resolve) => setTimeout(() => resolve(false), 7000)),
    ]);
    if (!exited && child.pid) {
        spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        child.kill("SIGKILL");
    }
}

async function main() {
    try {
        prepare();
        startKernel();
        await waitForBoot();
        const confPath = path.join(workspace, "conf", "conf.json");
        const config = JSON.parse(fs.readFileSync(confPath, "utf8"));
        authToken = String(config.api?.token ?? config.accessAuthCode ?? "").trim();
        if (!authToken) throw new Error("隔离内核未生成 API token");

        const initial = await post("/api/notebook/lsNotebooks");
        if (initial.code !== 0 || !Array.isArray(initial.data?.notebooks)) throw new Error(`读取隔离笔记本失败: ${initial.msg || initial.code}`);
        const testName = `RM2隔离检查-${runID.slice(0, 8)}`;
        const created = await post("/api/notebook/createNotebook", { name: testName });
        if (created.code !== 0) throw new Error(`创建隔离测试笔记本失败: ${created.msg || created.code}`);
        const listed = await post("/api/notebook/lsNotebooks");
        if (listed.code !== 0 || !Array.isArray(listed.data?.notebooks)) throw new Error(`回读隔离笔记本失败: ${listed.msg || listed.code}`);
        const notebook = listed.data.notebooks.filter((item) => item?.name === testName);
        if (notebook.length !== 1) throw new Error("隔离测试笔记本未唯一回读");
        const entry = notebook[0];
        const kernelVersion = String(config.system?.kernelVersion ?? "unknown");
        const capability = {
            kernelVersion,
            encrypted: typeof entry.encrypted === "boolean" ? entry.encrypted : "missing",
            unlocked: typeof entry.unlocked === "boolean" ? entry.unlocked : "missing",
            state: typeof entry.state === "string" ? entry.state : "missing",
            closed: typeof entry.closed === "boolean" ? entry.closed : "missing",
        };
        console.log(`ISOLATED_KERNEL_CAPABILITY ${JSON.stringify(capability)}`);
        console.log("PASS 隔离 3.9 内核启动并创建/回读虚构测试笔记本");
    } finally {
        await stopKernel();
        cleanTemporaryRegistryEntry();
        removeOwnedRunRoot();
    }
}

main().catch((error) => {
    console.error(`RM2 real-kernel probe failed: ${error?.stack || error}`);
    process.exitCode = 1;
});
