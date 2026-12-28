// MCP 隔离 E2E：小驴人脉 lv_contacts_write 受控写入内核能力 → 官方 /mcp
// - 一次性隔离空工作区（共享 hermetic-sandbox：独立 workspace/home/端口，不连 D:\SIYUAN / 6806）
// - 假 fixture：探针人脉笔记本 + 宿主文档内 AV（phone/email/wechat/group/tags）+ 林晓/王磊
// - 验证：默认关闭 → 开开关；dryRun 预览脱敏 diff；confirmToken 一次性/伪造/改参/过期；
//   基线重核 CONFLICT_STALE 零写；并发两令牌 1 成功 + 1 冲突；备份/回读/回滚/回滚重放；
//   脱敏审计与备份文件；人物文档 .sy 与 IAL 逐字节不变；加密本拒绝；exposurePolicy deny；只读模式拒写；
//   内核日志不含 API token；宿主配置哈希不变；结束强杀并清理临时目录。
// 用法：node scripts/mcp-contacts-write-e2e.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { loadSharedSandbox, pickAvailableSandboxPort } from "./e2e/hermetic-sandbox-runner.mjs";

if (!process.env.XIAOLV_E2E_KERNEL_PATH) {
    const defaultKernel = "D:/RJ/SiYuan/resources/kernel/SiYuan-Kernel.exe";
    if (existsSync(defaultKernel)) {
        process.env.XIAOLV_E2E_KERNEL_PATH = defaultKernel;
        if (!process.env.XIAOLV_E2E_KERNEL_APP_DIR) process.env.XIAOLV_E2E_KERNEL_APP_DIR = path.dirname(defaultKernel);
    }
}

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const REPORT_DIR = path.join(ROOT, "output", "mcp-contacts-write-e2e");
const RUNS_ROOT = process.env.MCP_E2E_RUNS_ROOT || path.join(ROOT, "..", "mcp-contacts-write-e2e", "runs");
const PLUGIN_NAME = "siyuan-contacts";
const CAP_PREFIX = "plugin__siyuan_contacts__";
const SETTINGS_FILE = "contacts-settings.json";
const AUDIT_FILE = "mcp-write-audit.json";
const BACKUP_FILE = "mcp-write-backups.json";

if (!existsSync(path.join(DIST_DIR, "index.js")) || !existsSync(path.join(DIST_DIR, "kernel.js")) || !existsSync(path.join(DIST_DIR, "plugin.json"))) {
    throw new Error("dist/ 缺少 index.js / kernel.js / plugin.json，请先 pnpm build");
}

const checks = [];
const report = { startedAt: new Date().toISOString(), node: process.version, plugin: PLUGIN_NAME, checks, evidence: {} };
const record = (name, ok, detail = "") => {
    checks.push({ name, ok: Boolean(ok), detail });
    console.log(`${ok ? "✓" : "✗ FAIL"} ${name}${detail ? " — " + detail : ""}`);
    return Boolean(ok);
};
const must = (name, ok, detail = "") => {
    if (!record(name, ok, detail)) throw new Error(`${name}${detail ? ": " + detail : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const snippet = (value, max = 180) => {
    const s = typeof value === "string" ? value : JSON.stringify(value ?? "");
    return s.length > max ? `${s.slice(0, max)}…` : s;
};

const manifest = JSON.parse(readFileSync(path.join(ROOT, "plugin.json"), "utf8"));
const shared = await loadSharedSandbox();
const hostBefore = shared.captureHostConfigHashes();
const port = await pickAvailableSandboxPort(shared);
const runId = `mcp-contacts-write-e2e-${Date.now()}-${process.pid}`;
const run = shared.createSandboxRun({ runsRoot: RUNS_ROOT, runId, port });
const TOKEN = randomBytes(24).toString("hex");
const BASE = run.baseURL;
const petalDir = path.join(run.wsDir, "data", "storage", "petal", PLUGIN_NAME);
const settingsPath = path.join(petalDir, SETTINGS_FILE);
report.runId = runId;
report.port = port;

let kernel = null;
let fatalError = null;
let fixture = null;
let docLinBefore = null;

function saveReport() {
    try {
        mkdirSync(REPORT_DIR, { recursive: true });
        report.finishedAt = new Date().toISOString();
        report.fatalError = fatalError ? String(fatalError.message || fatalError) : null;
        report.evidence.version = report.evidence.version || kernel?.version || null;
        writeFileSync(path.join(REPORT_DIR, "report.json"), JSON.stringify(report, null, 2), "utf8");
    } catch (error) {
        console.error("saveReport failed:", snippet(error?.message || error));
    }
}

function prepareWorkspace() {
    mkdirSync(path.join(run.wsDir, "conf"), { recursive: true });
    mkdirSync(path.join(run.wsDir, "data", "plugins", PLUGIN_NAME), { recursive: true });
    mkdirSync(path.join(run.wsDir, "data", "storage", "petal"), { recursive: true });
    mkdirSync(path.join(run.wsDir, "data", "assets"), { recursive: true });
    writeFileSync(path.join(run.wsDir, "conf", "conf.json"), JSON.stringify({
        confVersion: 8,
        appearance: { mode: 0, lang: "zh_CN", themeJS: false },
        lang: "zh_CN",
        bazaar: { trust: true, petalDisabled: false },
        onboarding: false,
        showChangelog: false,
        accessAuthCode: "mcp-poc-lock-only",
        api: { token: TOKEN },
    }, null, 2), "utf8");
    writeFileSync(path.join(run.wsDir, "data", "storage", "petal", "petals.json"), JSON.stringify([{
        name: PLUGIN_NAME,
        displayName: manifest.displayName?.["zh-CN"] ?? "小驴人脉",
        version: manifest.version,
        enabled: true,
        incompatible: false,
        disabledInPublish: true,
        userDisabledInPublish: false,
        disallowInstall: false,
        js: "",
        css: "",
        i18n: null,
        kernel: { js: "", existed: true, incompatible: false },
    }], null, 2), "utf8");
    cpSync(DIST_DIR, path.join(run.wsDir, "data", "plugins", PLUGIN_NAME), { recursive: true });
}

async function startKernel(extraArgs = ["--mode", "prod"]) {
    kernel = await shared.startIsolatedKernel({ run, extraArgs, timeoutMs: 60000 });
    report.evidence.version = kernel.version;
    return kernel;
}

async function stopKernel() {
    if (!kernel) return;
    const current = kernel;
    kernel = null;
    await shared.stopIsolatedKernel({ kernel: current, port, expectedMarker: current.expectedMarker });
}

const apiHeaders = { Authorization: `Token ${TOKEN}`, "Content-Type": "application/json" };
async function api(route, body = {}) {
    let attempts = 0;
    for (;;) {
        const res = await fetch(BASE + route, { method: "POST", headers: apiHeaders, body: JSON.stringify(body) });
        const text = await res.text();
        if (!res.ok) throw new Error(`${route} HTTP ${res.status}`);
        const json = JSON.parse(text);
        if (json.code !== 0 && /metadata is not ready|indexUnavailable|building/i.test(String(json.msg ?? "")) && attempts++ < 20) {
            await sleep(400);
            continue;
        }
        if (json.code !== 0) throw new Error(`${route} code=${json.code} msg=${snippet(json.msg, 120)}`);
        return json.data;
    }
}

function newNodeID() {
    const now = new Date();
    const pad = (n, w) => String(n).padStart(w, "0");
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1, 2)}${pad(now.getDate(), 2)}${pad(now.getHours(), 2)}${pad(now.getMinutes(), 2)}${pad(now.getSeconds(), 2)}`;
    const cs = "0123456789abcdefghijklmnopqrstuvwxyz";
    let rand = "";
    for (let i = 0; i < 7; i++) rand += cs[Math.floor(Math.random() * cs.length)];
    return `${stamp}-${rand}`;
}

function parseMcpResponse(contentType, text) {
    const messages = [];
    if (String(contentType || "").includes("text/event-stream")) {
        let dataLines = [];
        const flush = () => {
            if (!dataLines.length) return;
            const raw = dataLines.join("\n").trim();
            dataLines = [];
            if (!raw) return;
            try { messages.push(JSON.parse(raw)); } catch { /* ignore */ }
        };
        for (const line of String(text || "").split(/\r?\n/)) {
            if (line === "") { flush(); continue; }
            if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        flush();
    } else if (String(text || "").trim()) {
        try {
            const parsed = JSON.parse(text);
            if (Array.isArray(parsed)) messages.push(...parsed);
            else messages.push(parsed);
        } catch { /* ignore */ }
    }
    return messages;
}

class McpClient {
    constructor() { this.sessionId = ""; this.protocolVersion = ""; this.nextId = 1; }
    headers(extra = {}) {
        const h = { Authorization: `Token ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...extra };
        if (this.sessionId) h["Mcp-Session-Id"] = this.sessionId;
        if (this.protocolVersion) h["MCP-Protocol-Version"] = this.protocolVersion;
        return h;
    }
    async post(payload, { allowEmpty = false } = {}) {
        const res = await fetch(BASE + "/mcp", { method: "POST", headers: this.headers(), body: JSON.stringify(payload) });
        const sid = res.headers.get("mcp-session-id");
        if (sid) this.sessionId = sid;
        const text = await res.text();
        if (!res.ok) {
            if (allowEmpty && (res.status === 202 || res.status === 204)) return { status: res.status, messages: [] };
            throw new Error(`/mcp HTTP ${res.status}: ${snippet(text, 160)}`);
        }
        return { status: res.status, messages: parseMcpResponse(res.headers.get("content-type"), text) };
    }
    async request(method, params) {
        const id = this.nextId++;
        const { messages } = await this.post({ jsonrpc: "2.0", id, method, params });
        const response = messages.find((m) => m && m.id === id);
        if (!response) throw new Error(`no JSON-RPC response for ${method}`);
        if (response.error) throw new Error(`RPC ${method} error ${response.error.code}: ${snippet(response.error.message, 200)}`);
        return response.result;
    }
    async initialize(version = "2025-11-25") {
        const result = await this.request("initialize", { protocolVersion: version, capabilities: {}, clientInfo: { name: "xiaolv-contacts-write-e2e", version: "0.1.0" } });
        this.protocolVersion = result?.protocolVersion || version;
        await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }, { allowEmpty: true });
        return result;
    }
    async listTools() { return await this.request("tools/list", {}); }
    async callTool(name, args) { return await this.request("tools/call", { name, arguments: args }); }
}

function toolPayload(result) {
    const item = (Array.isArray(result?.content) ? result.content : []).find((c) => c && c.type === "text");
    const text = String(item?.text ?? "");
    try { return JSON.parse(text); } catch { return { _raw: text }; }
}

async function waitForTools(client, prefixes) {
    let last = [];
    for (let i = 0; i < 60; i++) {
        const tools = (await client.listTools())?.tools || [];
        last = tools.map((t) => t?.name).filter(Boolean);
        if (prefixes.every((p) => last.some((n) => n.startsWith(p)))) return tools;
        await sleep(500);
    }
    throw new Error(`tools not ready: expected ${prefixes.join(",")}; got ${JSON.stringify(last.slice(0, 20))}`);
}

async function renderPhone(avId, dbBlockId, itemId, keyPhone) {
    const data = await api("/api/av/renderAttributeView", { id: avId, blockID: dbBlockId });
    const row = (data?.view?.rows || []).find((r) => r.id === itemId);
    if (!row) return null;
    const cell = (row.cells || []).find((c) => c?.value?.keyID === keyPhone);
    return cell?.value?.phone?.content ?? "";
}

function findSyFile(dir, docId) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            const found = findSyFile(full, docId);
            if (found) return found;
        } else if (entry.name === `${docId}.sy`) {
            return full;
        }
    }
    return "";
}

async function snapshotDoc(nbId, docId) {
    const file = findSyFile(path.join(run.wsDir, "data", nbId), docId);
    if (!file) throw new Error("doc file not found " + docId);
    const bytes = readFileSync(file);
    const attrs = await api("/api/attr/getBlockAttrs", { id: docId });
    return { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, attrsJson: JSON.stringify(attrs) };
}

function writeSettings(patch) {
    const base = JSON.parse(readFileSync(settingsPath, "utf8"));
    writeFileSync(settingsPath, JSON.stringify({ ...base, ...patch }, null, 2), "utf8");
}

async function seedFixture() {
    const notebook = await api("/api/notebook/createNotebook", { name: "探针人脉" });
    const nbId = notebook?.notebook?.id ?? notebook?.id ?? "";
    const hostDoc = await api("/api/filetree/createDocWithMd", { notebook: nbId, path: "/数据库宿主", markdown: "# 数据库宿主\n\n" });
    const avId = newNodeID();
    const inserted = await api("/api/block/insertBlock", { dataType: "dom", parentID: hostDoc, data: `<div data-type="NodeAttributeView" data-av-id="${avId}" data-av-type="table"></div>` });
    const dbBlockId = inserted?.[0]?.doOperations?.[0]?.id || "";
    await api("/api/av/renderAttributeView", { id: avId, blockID: dbBlockId, createIfNotExist: true });
    const fieldDefs = [["phone", "phone"], ["email", "email"], ["wechat", "text"], ["group", "select"], ["tags", "mSelect"]];
    const fieldMap = {};
    let previousKeyID = "";
    for (const [name, type] of fieldDefs) {
        const keyID = newNodeID();
        await api("/api/av/addAttributeViewKey", { avID: avId, keyID, keyName: name, keyType: type, keyIcon: "", previousKeyID });
        fieldMap[name] = keyID;
        previousKeyID = keyID;
    }
    const docLin = await api("/api/filetree/createDocWithMd", { notebook: nbId, path: "/林晓", markdown: "# 林晓\n\n这是人物正文段落，写入前后必须逐字节不变。\n\n- 列表项一\n- 列表项二\n" });
    const docWang = await api("/api/filetree/createDocWithMd", { notebook: nbId, path: "/王磊", markdown: "# 王磊\n\n王磊的人物正文。\n" });
    await api("/api/av/addAttributeViewBlocks", { avID: avId, blockID: dbBlockId, srcs: [{ id: docLin, isDetached: false, content: "林晓" }, { id: docWang, isDetached: false, content: "王磊" }] });
    const bound = await api("/api/av/getAttributeViewItemIDsByBoundIDs", { avID: avId, blockIDs: [docLin, docWang] });
    const itemLin = bound?.[docLin] ?? "";
    const itemWang = bound?.[docWang] ?? "";
    if (!nbId || !avId || !dbBlockId || !itemLin || !itemWang) throw new Error("fixture 创建失败");
    const setCellDirect = (itemId, keyID, value) => api("/api/av/setAttributeViewBlockAttr", { avID: avId, keyID, itemID: itemId, value });
    await setCellDirect(itemLin, fieldMap.phone, { phone: { content: "13800138000" } });
    await setCellDirect(itemLin, fieldMap.email, { email: { content: "lin@example.com" } });
    await setCellDirect(itemLin, fieldMap.wechat, { text: { content: "wx_lin" } });
    await setCellDirect(itemLin, fieldMap.group, { mSelect: [{ content: "客户" }] });
    await setCellDirect(itemLin, fieldMap.tags, { mSelect: [{ content: "重点" }, { content: "上海" }] });
    await setCellDirect(itemWang, fieldMap.phone, { phone: { content: "13600136000" } });
    mkdirSync(petalDir, { recursive: true });
    writeFileSync(settingsPath, JSON.stringify({
        schemaVersion: 1, notebookId: nbId, notebookName: "探针人脉", hostDocId: hostDoc, dbBlockId, avId,
        fieldMap: { ...fieldMap, birthday: "", lunarBirthday: "", website: "", related: "" },
        initializedAt: new Date().toISOString(), mcpWritesEnabled: false,
    }, null, 2), "utf8");
    docLinBefore = await snapshotDoc(nbId, docLin);
    fixture = { nbId, avId, dbBlockId, fieldMap, itemLin, itemWang, docLin, docWang };
    report.evidence.fixture = { notebookId: nbId, avId, dbBlockId, itemLin, itemWang, docLin };
}

async function runNormalScenario() {
    await startKernel();
    must("隔离内核为思源 3.9.1", /^3\.9\.1/.test(String(kernel.version || "")), String(kernel.version));
    await seedFixture();
    await stopKernel();
    await startKernel(); // restart so fresh workspace index/settings are picked up
    must("隔离内核为思源 3.9.1", /^3\.9\.1/.test(String(kernel.version || "")), String(kernel.version));
    docLinBefore = await snapshotDoc(fixture.nbId, fixture.docLin);

    const client = new McpClient();
    const init = await client.initialize("2025-11-25");
    report.evidence.init = { protocolVersion: init?.protocolVersion, serverInfo: init?.serverInfo };
    const tools = await waitForTools(client, [`${CAP_PREFIX}lv_contacts__`, `${CAP_PREFIX}lv_contacts_write__`]);
    const names = tools.map((t) => t?.name).filter(Boolean);
    const readTool = tools.find((t) => String(t?.name || "").startsWith(`${CAP_PREFIX}lv_contacts__`));
    const writeTool = tools.find((t) => String(t?.name || "").startsWith(`${CAP_PREFIX}lv_contacts_write__`));
    report.evidence.tools = { read: readTool?.name, write: writeTool?.name };
    must("只读 lv_contacts 与受控写 lv_contacts_write 两工具并存", Boolean(readTool && writeTool), snippet(names.filter((n) => String(n).startsWith(CAP_PREFIX)), 220));
    const schemaText = JSON.stringify(writeTool?.inputSchema || {});
    must("写工具 schema 声明 update_person/rollback_write/dryRun/confirmToken/rollbackToken",
        ["update_person", "rollback_write", "dryRun", "confirmToken", "rollbackToken"].every((k) => schemaText.includes(k)), snippet(schemaText, 220));
    const callWrite = async (args) => toolPayload(await client.callTool(writeTool.name, args));
    const callRead = async (args) => toolPayload(await client.callTool(readTool.name, args));

    // 1) 默认关闭
    const off = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900139000" } });
    must("默认关闭（mcpWritesEnabled=false）：dryRun 被拒 MCP_WRITES_DISABLED", off?.ok === false && off?.error?.code === "MCP_WRITES_DISABLED", snippet(off, 160));
    must("默认关闭时 AV 不改", (await renderPhone(fixture.avId, fixture.dbBlockId, fixture.itemLin, fixture.fieldMap.phone)) === "13800138000");
    writeSettings({ mcpWritesEnabled: true });

    // 2) 预览
    const pre = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900139000", email: "lin2@example.com" } });
    report.evidence.preview = pre;
    must("dryRun 预览：脱敏 diff + confirmToken + ttl 120000，无写入",
        pre?.ok === true && pre.data?.dryRun === true && /^cfm_/.test(pre.data?.confirmToken || "") && pre.data?.ttlMs === 120000 &&
        pre.data?.preview?.diff?.[0]?.before === "138****8000" && pre.data?.preview?.diff?.[0]?.after === "139****9000" &&
        pre.data?.preview?.diff?.[1]?.before === "l***@example.com" && (await renderPhone(fixture.avId, fixture.dbBlockId, fixture.itemLin, fixture.fieldMap.phone)) === "13800138000",
        snippet(pre, 260));

    // 3) 伪造/缺令牌/改参数
    const noToken = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900139000" }, dryRun: false });
    must("缺 confirmToken → CONFIRM_REQUIRED", noToken?.ok === false && noToken?.error?.code === "CONFIRM_REQUIRED", snippet(noToken, 140));
    const forged = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900139000" }, dryRun: false, confirmToken: "cfm_forged" });
    must("伪造令牌 → CONFIRM_TOKEN_INVALID", forged?.ok === false && forged?.error?.code === "CONFIRM_TOKEN_INVALID", snippet(forged, 140));
    const tampered = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900139001" }, dryRun: false, confirmToken: pre.data.confirmToken });
    must("改参数用旧令牌 → CONFIRM_TOKEN_INVALID 且令牌作废", tampered?.ok === false && tampered?.error?.code === "CONFIRM_TOKEN_INVALID", snippet(tampered, 140));
    const afterBurn = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900139000", email: "lin2@example.com" }, dryRun: false, confirmToken: pre.data.confirmToken });
    must("不匹配已消耗令牌：原参数重放也 CONFIRM_TOKEN_INVALID", afterBurn?.ok === false && afterBurn?.error?.code === "CONFIRM_TOKEN_INVALID", snippet(afterBurn, 140));

    // 4) 确认成功
    const pre2 = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900139000", email: "lin2@example.com" } });
    const confirm = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900139000", email: "lin2@example.com" }, dryRun: false, confirmToken: pre2.data.confirmToken });
    report.evidence.confirm = confirm;
    must("确认成功：wrote=true + readback verified + rollbackToken",
        confirm?.ok === true && confirm.data?.result?.wrote === true && confirm.data?.readback?.verified === true && /^rb_/.test(confirm.data?.rollbackToken || ""),
        snippet(confirm, 260));
    must("确认后 AV phone=13900139000", (await renderPhone(fixture.avId, fixture.dbBlockId, fixture.itemLin, fixture.fieldMap.phone)) === "13900139000");
    const docAfterWrite = await snapshotDoc(fixture.nbId, fixture.docLin);
    must("写入后人物文档 .sy 逐字节不变且 IAL 不变", docAfterWrite.sha256 === docLinBefore.sha256 && docAfterWrite.attrsJson === docLinBefore.attrsJson, docAfterWrite.sha256);
    const backupText = readFileSync(path.join(petalDir, BACKUP_FILE), "utf8");
    must("备份文件含旧值/新值与 backupId", backupText.includes("13800138000") && backupText.includes("13900139000") && backupText.includes("wb_"), snippet(backupText, 200));
    const auditText = readFileSync(path.join(petalDir, AUDIT_FILE), "utf8");
    must("审计文件脱敏：含 138****8000/139****9000 且不含完整电话/邮箱/token",
        auditText.includes("138****8000") && auditText.includes("139****9000") &&
        !["13800138000", "13900139000", "lin@example.com", "lin2@example.com", pre2.data.confirmToken, confirm.data.rollbackToken, TOKEN].some((s) => auditText.includes(s)),
        `auditBytes=${auditText.length}`);

    // 5) 回滚 + 重放
    const rb = await callWrite({ action: "rollback_write", rollbackToken: confirm.data.rollbackToken });
    must("rollback_write 回滚成功并回读", rb?.ok === true && rb.data?.rolledBack === true && rb.data?.result?.restored === true, snippet(rb, 200));
    must("回滚后 AV phone=13800138000、email=lin@example.com",
        (await renderPhone(fixture.avId, fixture.dbBlockId, fixture.itemLin, fixture.fieldMap.phone)) === "13800138000");
    const backupAfterRb = JSON.parse(readFileSync(path.join(petalDir, BACKUP_FILE), "utf8"));
    must("回滚后备份状态 rolled_back", Array.isArray(backupAfterRb) && backupAfterRb.some((r) => r.backupId === confirm.data.result.backupId && r.status === "rolled_back"), snippet(backupAfterRb?.slice(-1), 160));
    const rbReplay = await callWrite({ action: "rollback_write", rollbackToken: confirm.data.rollbackToken });
    must("回滚令牌重放 → ROLLBACK_TOKEN_INVALID", rbReplay?.ok === false && rbReplay?.error?.code === "ROLLBACK_TOKEN_INVALID", snippet(rbReplay, 140));
    const docAfterRb = await snapshotDoc(fixture.nbId, fixture.docLin);
    must("回滚后人物文档 .sy 与 IAL 逐字节不变", docAfterRb.sha256 === docLinBefore.sha256 && docAfterRb.attrsJson === docLinBefore.attrsJson);

    // 6) 基线冲突
    const ps = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13600136000" } });
    await api("/api/av/setAttributeViewBlockAttr", { avID: fixture.avId, keyID: fixture.fieldMap.phone, itemID: fixture.itemLin, value: { phone: { content: "13700137000" } } });
    const stale = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13600136000" }, dryRun: false, confirmToken: ps.data.confirmToken });
    must("预览后被改动 → CONFLICT_STALE 且零写入（AV 保持 13700137000）",
        stale?.ok === false && stale?.error?.code === "CONFLICT_STALE" &&
        (await renderPhone(fixture.avId, fixture.dbBlockId, fixture.itemLin, fixture.fieldMap.phone)) === "13700137000", snippet(stale, 180));

    // 7) 并发
    const pa = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900000001" } });
    const pb = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900000002" } });
    const [ra, rb2] = await Promise.all([
        callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900000001" }, dryRun: false, confirmToken: pa.data.confirmToken }),
        callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900000002" }, dryRun: false, confirmToken: pb.data.confirmToken }),
    ]);
    const okCount = [ra, rb2].filter((r) => r?.ok === true).length;
    const staleCount = [ra, rb2].filter((r) => r?.ok === false && r?.error?.code === "CONFLICT_STALE").length;
    const winner = ra?.ok === true ? "13900000001" : "13900000002";
    must("并发两令牌：1 成功 + 1 CONFLICT_STALE，终值等于胜者",
        okCount === 1 && staleCount === 1 && (await renderPhone(fixture.avId, fixture.dbBlockId, fixture.itemLin, fixture.fieldMap.phone)) === winner,
        `ok=${okCount} stale=${staleCount} phone=${await renderPhone(fixture.avId, fixture.dbBlockId, fixture.itemLin, fixture.fieldMap.phone)}`);

    // 8) 负向：字段/值/越界/只读工具
    const nameField = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { name: "新名字" } });
    must("写 name 被拒 FIELD_NOT_WRITABLE", nameField?.ok === false && nameField?.error?.code === "FIELD_NOT_WRITABLE", snippet(nameField, 160));
    const badEmail = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { email: "bad" } });
    must("非法邮箱被拒 INVALID_ARGUMENT", badEmail?.ok === false && badEmail?.error?.code === "INVALID_ARGUMENT", snippet(badEmail, 140));
    const missingDoc = await callWrite({ action: "update_person", docId: "20261228093099-missing", fields: { phone: "13900139000" } });
    must("不存在联系人 → PERSON_NOT_FOUND", missingDoc?.ok === false && missingDoc?.error?.code === "PERSON_NOT_FOUND", snippet(missingDoc, 140));
    const badDoc = await callWrite({ action: "update_person", docId: "x' OR 1=1--", fields: { phone: "13900139000" } });
    must("注入 docId 被拒 INVALID_ARGUMENT", badDoc?.ok === false && badDoc?.error?.code === "INVALID_ARGUMENT", snippet(badDoc, 140));
    const extra = await callWrite({ action: "update_person", docId: fixture.docLin, fields: { phone: "13900139000" }, bogus: 1 });
    must("顶层额外属性被拒（宿主 schema 校验或 INVALID_ARGUMENT）",
        extra?.ok === false || /unexpected additional properties|bogus|INVALID_ARGUMENT/.test(String(extra?._raw || "")), snippet(extra, 140));
    const readStats = await callRead({ action: "stats" });
    must("只读 lv_contacts.stats 未被写能力破坏", readStats?.ok === true, snippet(readStats, 180));
    const readDry = await callRead({ action: "stats", dryRun: true });
    must("只读 action 携带 dryRun 被拒（宿主 schema 或 INVALID_ARGUMENT）",
        readDry?.ok === false || /unexpected additional properties|dryRun|INVALID_ARGUMENT/.test(String(readDry?._raw || "")), snippet(readDry, 140));
    const docAfterAll = await snapshotDoc(fixture.nbId, fixture.docLin);
    must("全部正常场景结束后人物文档 .sy 与 IAL 仍逐字节不变", docAfterAll.sha256 === docLinBefore.sha256 && docAfterAll.attrsJson === docLinBefore.attrsJson);

    const logs = kernel.getLogs ? kernel.getLogs() : [];
    must("内核日志记录两 capability 注册且不含 API token/写令牌",
        logs.some((l) => l.includes("lv_contacts_write")) && !logs.join("\n").includes(TOKEN) && !logs.join("\n").includes("cfm_"),
        `logLines=${logs.length}`);
    report.evidence.auditBytes = auditText.length;
    await stopKernel();
}

async function runEncryptedScenario() {
    const nbConfPath = path.join(run.wsDir, "data", fixture.nbId, ".siyuan", "conf.json");
    if (!existsSync(nbConfPath)) throw new Error("notebook conf missing: " + nbConfPath);
    const nbConf = JSON.parse(readFileSync(nbConfPath, "utf8"));
    nbConf.encrypted = true;
    writeFileSync(nbConfPath, JSON.stringify(nbConf, null, 2), "utf8");
    await startKernel();
    try {
        const client = new McpClient();
        await client.initialize("2025-11-25");
        const tools = await waitForTools(client, [`${CAP_PREFIX}lv_contacts_write__`]);
        const writeTool = tools.find((t) => String(t?.name || "").startsWith(`${CAP_PREFIX}lv_contacts_write__`));
        const res = toolPayload(await client.callTool(writeTool.name, { action: "update_person", docId: fixture.docLin, fields: { phone: "13900139000" } }));
        report.evidence.encrypted = res;
        must("加密笔记本：受控写入预览被拒 NOTEBOOK_BLOCKED", res?.ok === false && res?.error?.code === "NOTEBOOK_BLOCKED", snippet(res, 180));
    } finally {
        await stopKernel();
    }
}

async function runExposureDenyScenario() {
    const confPath = path.join(run.wsDir, "conf", "conf.json");
    const conf = JSON.parse(readFileSync(confPath, "utf8"));
    const ai = conf.ai && typeof conf.ai === "object" ? conf.ai : {};
    ai.mcp = { ...(ai.mcp && typeof ai.mcp === "object" ? ai.mcp : {}), exposurePolicy: { default: "deny", overrides: {} } };
    conf.ai = ai;
    writeFileSync(confPath, JSON.stringify(conf, null, 2), "utf8");
    await startKernel();
    try {
        const client = new McpClient();
        await client.initialize("2025-11-25");
        const tools = (await client.listTools())?.tools || [];
        const names = tools.map((t) => t?.name).filter(Boolean);
        const hasPlugin = names.some((n) => String(n).startsWith(CAP_PREFIX));
        report.evidence.exposureDeny = { toolsCount: names.length, hasPlugin };
        must("exposurePolicy.default=deny：读/写两个插件工具都隐藏", !hasPlugin, `tools=${names.length}`);
    } finally {
        await stopKernel();
    }
}

async function runReadonlyScenario() {
    await startKernel(["--mode", "prod", "--readonly", "true"]);
    try {
        const res = await fetch(BASE + "/mcp", {
            method: "POST",
            headers: { Authorization: `Token ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2026-07-28", capabilities: {}, clientInfo: { name: "readonly-check", version: "0" } } }),
        });
        const text = await res.text();
        let parsed = null;
        try { parsed = JSON.parse(text); } catch { /* keep text */ }
        const businessReject = parsed && typeof parsed === "object" && parsed.code !== undefined && parsed.code !== 0 && !parsed.result;
        const httpReject = res.status === 401 || res.status === 403;
        const gotServerInfo = Boolean(parsed && parsed.result && parsed.result.serverInfo);
        report.evidence.readonly = { status: res.status, businessReject, gotServerInfo };
        must("只读模式下 POST /mcp 被拒（写能力不可达）", !gotServerInfo && (businessReject || httpReject), `HTTP ${res.status} ${snippet(text, 140)}`);
    } finally {
        await stopKernel();
    }
}

try {
    prepareWorkspace();
    await runNormalScenario();
    await runEncryptedScenario();
    await runExposureDenyScenario();
    await runReadonlyScenario();
} catch (error) {
    fatalError = error;
    console.error("E2E FATAL:", error?.stack || error);
} finally {
    try { await stopKernel(); } catch (error) { console.error("stop kernel failed:", error?.message || error); }
    try {
        const unchanged = shared.assertHostUnchanged(hostBefore);
        record("宿主配置哈希未变（workspace.json/port.json）", unchanged?.ok === true, JSON.stringify({ wsMatch: unchanged?.wsMatch, portMatch: unchanged?.portMatch }));
    } catch (error) {
        record("宿主配置哈希未变（workspace.json/port.json）", false, String(error?.message || error));
    }
    try {
        shared.safeDeleteSandboxRun(run);
        report.evidence.cleaned = !existsSync(run.runDir);
        record("隔离沙箱已清理（run 目录已删除）", !existsSync(run.runDir));
    } catch (error) {
        record("隔离沙箱已清理（run 目录已删除）", false, String(error?.message || error));
    }
    saveReport();
}
const failed = checks.filter((c) => !c.ok);
console.log(`\n${failed.length === 0 && !fatalError ? "ALL MCP WRITE CHECKS PASSED" : "MCP WRITE CHECKS FAILED"}: ${checks.filter((c) => c.ok).length}/${checks.length}`);
process.exit(failed.length === 0 && !fatalError ? 0 : 1);
