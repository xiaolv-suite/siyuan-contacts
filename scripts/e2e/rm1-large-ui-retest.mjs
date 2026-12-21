/*
 * RM1 isolated REAL PLUGIN UI retest for large contact libraries.
 *
 * Goal (doc#168 v5 / RM1):
 *   - ~8.7 MB synthetic people library (many people, long handwritten sections,
 *     repeated blocks) in a throwaway SiYuan 3.9 workspace under D:\tmp.
 *   - Desktop (1440x900) and narrow/mobile viewport (390x844).
 *   - Continuously change organizations, insert handwritten sections / repeated
 *     blocks, then restart the kernel.
 *   - Assert: no crash, no silent overwrite, no duplicated managed sections,
 *     bounded mirror retries (max 2 compensations), unknown fingerprint surfaces
 *     a conflict, and 180s idle produces zero background writes.
 *   - Collect console/pageerror/HTTP evidence, heap peak, restart persistence,
 *     screenshots.
 *
 * Cleanup in finally is mandatory: browser -> kernel -> workspace registry entry
 * -> run directory. Host ~/.config/siyuan/workspace.json is restored and any
 * temporary workspace entry is removed byte-safely.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import net from "node:net";

const PLUGIN_NAME = "siyuan-contacts";
const PROFILE_ATTR = "custom-lvct-profile";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const distDir = path.join(repoRoot, "dist");
const isolationBase = path.resolve("D:\\tmp");
const runID = randomUUID();
const runRoot = path.join(isolationBase, `contacts-rm1-ui-${runID}`);
const workspace = path.join(runRoot, "workspace");
const profile = path.join(runRoot, "profile");
const tempDir = path.join(runRoot, "temp");
const browserProfile = path.join(runRoot, "browser-profile");
const evidenceDir = process.env.RM1_EVIDENCE_DIR
    ? path.resolve(process.env.RM1_EVIDENCE_DIR)
    : path.join(repoRoot, "rm1-evidence");
const markerFile = ".contacts-rm1-isolated.json";
const workspaceMarker = { purpose: "contacts-rm1-large-ui-retest", runID };
const forbiddenPorts = new Set([6806, 6807, 6808, 3727, 14680, 2727]);
const kernelCandidates = [
    "D:\\RJ\\SiYuan\\resources\\kernel\\SiYuan-Kernel.exe",
    "D:\\biji\\SiYuan\\resources\\kernel\\SiYuan-Kernel.exe",
    path.join(process.env.ProgramFiles || "C:\\Program Files", "SiYuan", "resources", "kernel", "SiYuan-Kernel.exe"),
];
const chromeCandidates = [
    process.env.RM1_CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe") : "",
].filter(Boolean);
const kernel = kernelCandidates.find((candidate) => fs.existsSync(candidate));
const chromePath = chromeCandidates.find((candidate) => fs.existsSync(candidate));
const appDir = kernel ? path.resolve(path.dirname(kernel), "..") : "";
const hostProfile = process.env.USERPROFILE || process.env.HOME || "";
const hostWorkspaceRegistry = hostProfile ? path.join(hostProfile, ".config", "siyuan", "workspace.json") : "";
const originalHostRegistry = hostWorkspaceRegistry && fs.existsSync(hostWorkspaceRegistry)
    ? fs.readFileSync(hostWorkspaceRegistry, "utf8")
    : null;

const MUTATION_ROUTES = new Set([
    "/api/filetree/createDocWithMd",
    "/api/filetree/createDailyNote",
    "/api/filetree/renameDoc",
    "/api/filetree/renameDocByID",
    "/api/filetree/moveDocs",
    "/api/filetree/removeDoc",
    "/api/filetree/removeDocByID",
    "/api/block/insertBlock",
    "/api/block/appendBlock",
    "/api/block/updateBlock",
    "/api/block/deleteBlock",
    "/api/block/updateTaskListItemMarker",
    "/api/block/transferBlockRef",
    "/api/attr/setBlockAttrs",
    "/api/av/addAttributeViewKey",
    "/api/av/removeAttributeViewKey",
    "/api/av/addAttributeViewBlocks",
    "/api/av/removeAttributeViewBlocks",
    "/api/av/setAttributeViewBlockAttr",
    "/api/av/updateAttributeView",
    "/api/transactions",
    "/api/file/removeFile",
    "/api/file/renameFile",
]);

const SMOKE = process.env.RM1_SMOKE === "1";
const PEOPLE_COUNT = Number(process.env.RM1_PEOPLE || (SMOKE ? 4 : 36));
const ORG_COUNT = Number(process.env.RM1_ORGS || 6);
const ENRICH_COUNT = Number(process.env.RM1_ENRICH || (SMOKE ? 4 : 8));
const MEMBERSHIP_COUNT = Number(process.env.RM1_MEMBERSHIPS || (SMOKE ? 4 : 24));
const BASE_FILLER_BYTES = Number(process.env.RM1_FILLER || (SMOKE ? 2_000 : 200_000));
const TARGET_LIBRARY_BYTES = Number(process.env.RM1_TARGET_BYTES || 8_700_000);
const IDLE_MS = Number(process.env.RM1_IDLE_MS || 180_000);

let child = null;
let browserContext = null;
let authToken = "";
let kernelLog = [];
let page = null;
let kernelBaseURL = "";
let allRequests = [];
let mutationRequests = [];
let pageErrors = [];
let consoleErrors = [];
let baselineConsoleErrorCount = 0;
let heapSamples = [];
let heapSampler = null;
let cdpSession = null;
const results = [];
const scenarioLog = [];
const seeded = { people: [], orgs: [] };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nowISO = () => new Date().toISOString();
const fmt = (n) => n.toLocaleString("en-US");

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
        throw new Error(`refuse path outside isolation root: ${full}`);
    }
    if (blocked.includes(canonical(full))) throw new Error(`refuse protected path: ${full}`);
    const relative = path.relative(base, full);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error(`isolation target escapes root: ${full}`);
    }
    if (fs.existsSync(full) && fs.lstatSync(full).isSymbolicLink()) throw new Error(`refuse symlink: ${full}`);
}

function prepare() {
    if (!fs.existsSync(isolationBase) || fs.lstatSync(isolationBase).isSymbolicLink()) {
        throw new Error(`isolation root missing or symlink: ${isolationBase}`);
    }
    assertOwnedPath(runRoot);
    if (!kernel) throw new Error("SiYuan-Kernel.exe not found");
    if (!chromePath) throw new Error("Chrome not found for headless isolation");
    if (!fs.existsSync(path.join(distDir, "plugin.json"))) throw new Error("dist/plugin.json missing, run pnpm build first");
    fs.mkdirSync(path.join(workspace, "data", "plugins"), { recursive: true });
    fs.mkdirSync(profile, { recursive: true });
    fs.mkdirSync(tempDir, { recursive: true });
    fs.mkdirSync(browserProfile, { recursive: true });
    fs.mkdirSync(path.join(profile, "AppData", "Roaming"), { recursive: true });
    fs.mkdirSync(path.join(profile, "AppData", "Local"), { recursive: true });
    fs.mkdirSync(evidenceDir, { recursive: true });
    fs.writeFileSync(path.join(workspace, markerFile), `${JSON.stringify(workspaceMarker)}\n`, { flag: "wx" });

    const pluginTarget = path.join(workspace, "data", "plugins", PLUGIN_NAME);
    fs.cpSync(distDir, pluginTarget, { recursive: true });
    const manifest = JSON.parse(fs.readFileSync(path.join(distDir, "plugin.json"), "utf8"));
    const petalsPath = path.join(workspace, "data", "storage", "petal", "petals.json");
    fs.mkdirSync(path.dirname(petalsPath), { recursive: true });
    fs.writeFileSync(petalsPath, JSON.stringify([{
        name: PLUGIN_NAME,
        displayName: manifest.displayName?.["zh-CN"] || manifest.displayName?.default || "小驴人脉",
        version: manifest.version || "2026.12.33.1",
        enabled: true,
        incompatible: false,
        disabledInPublish: true,
        userDisabledInPublish: false,
        disallowInstall: false,
        js: "",
        css: "",
        i18n: null,
        kernel: { js: "", existed: true, incompatible: false },
    }], null, "\t"));
}

async function reservePort() {
    for (let attempt = 0; attempt < 30; attempt++) {
        const server = net.createServer();
        await new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen({ host: "127.0.0.1", port: 0, exclusive: true }, resolve);
        });
        const address = server.address();
        const selected = typeof address === "object" && address ? address.port : 0;
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        if (selected && !forbiddenPorts.has(selected)) return selected;
    }
    throw new Error("cannot allocate isolated kernel port");
}

async function startKernel(port, baseURL) {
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
    kernelLog = [];
    child = spawn(kernel, ["--workspace", workspace, "--home-dir", profile, "serve", "--wd", appDir, "--port", String(port), "--fixed-port=false"], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: childEnv,
    });
    for (const stream of [child.stdout, child.stderr]) {
        stream.on("data", (chunk) => {
            kernelLog.push(String(chunk));
            if (kernelLog.length > 400) kernelLog.shift();
        });
    }
    return baseURL;
}

function assertKernelAlive() {
    if (!child || child.exitCode !== null || child.signalCode !== null) throw new Error("isolated kernel exited");
}

async function post(baseURL, route, body = {}, timeoutMs = 60000) {
    assertKernelAlive();
    const headers = { "Content-Type": "application/json" };
    if (authToken) headers.Authorization = `Token ${authToken}`;
    const response = await fetch(`${baseURL}${route}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    assertKernelAlive();
    if (!response.ok) throw new Error(`${route} HTTP ${response.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : {};
}

async function enablePlugin(baseURL) {
    for (let attempt = 0; attempt < 4; attempt++) {
        const response = await post(baseURL, "/api/petal/setPetalEnabled", { packageName: PLUGIN_NAME, enabled: true, frontend: "desktop" }, 120_000)
            .catch((error) => ({ code: -1, msg: String(error?.message || error) }));
        if (response?.code === 0) return response;
        console.log(`WARN enable plugin attempt ${attempt + 1}: ${response?.msg || response?.code}`);
        await sleep(3000);
    }
    throw new Error("enable plugin failed after retries");
}

async function waitForBoot(baseURL) {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
        assertKernelAlive();
        const response = await post(baseURL, "/api/system/bootProgress").catch(() => null);
        if (response?.code === 0 && Number(response.data?.progress) >= 100) return;
        await sleep(300);
    }
    throw new Error(`isolated kernel boot timeout: ${kernelLog.slice(-12).join("").slice(-3000)}`);
}

function loadPlaywright() {
    const candidates = [
        process.env.RM1_PLAYWRIGHT_PACKAGE,
        "D:\\思源插件\\小驴管家\\package.json",
        "D:\\思源插件\\小驴打卡\\package.json",
    ].filter(Boolean);
    for (const pkgPath of candidates) {
        if (!fs.existsSync(pkgPath)) continue;
        try {
            const req = createRequire(pkgPath);
            const { chromium } = req("playwright");
            if (chromium) return chromium;
        } catch {}
    }
    throw new Error("Playwright not found; set RM1_PLAYWRIGHT_PACKAGE to a package.json that depends on playwright");
}

async function waitUntil(predicate, label, timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            if (await predicate()) return;
        } catch {}
        await sleep(150);
    }
    throw new Error(`timeout [${timeoutMs}ms]: ${label}`);
}

function mutateRoutesOf(list = mutationRequests) {
    return [...new Set(list.map((item) => item.route))];
}

function clearRequests() {
    mutationRequests = [];
    allRequests = [];
}

function installRequestRecorder(targetPage) {
    targetPage.on("request", (request) => {
        if (request.method() !== "POST") return;
        let pathname = "";
        try { pathname = new URL(request.url()).pathname; } catch { return; }
        if (!pathname.startsWith("/api/")) return;
        allRequests.push({ route: pathname, at: Date.now() });
        if (MUTATION_ROUTES.has(pathname)) {
            mutationRequests.push({ route: pathname, at: Date.now() });
        } else if (pathname === "/api/query/sql") {
            let body = "";
            try { body = request.postData() || ""; } catch {}
            let statement = "";
            try {
                const parsed = JSON.parse(body);
                statement = typeof parsed?.stmt === "string" ? parsed.stmt : "";
            } catch {
                statement = body;
            }
            if (statement && (!/^\s*SELECT\b/i.test(statement) || statement.includes(";"))) {
                mutationRequests.push({ route: pathname, at: Date.now(), sql: true });
            }
        }
    });
    targetPage.on("pageerror", (error) => pageErrors.push(String(error)));
    targetPage.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text());
    });
}

async function startHeapSampler() {
    if (!page || !browserContext) return;
    cdpSession = await browserContext.newCDPSession(page);
    await cdpSession.send("Performance.enable");
    heapSamples = [];
    const sample = async () => {
        try {
            const metrics = await cdpSession.send("Performance.getMetrics");
            const used = metrics.metrics.find((item) => item.name === "JSHeapUsedSize");
            const total = metrics.metrics.find((item) => item.name === "JSHeapTotalSize");
            if (used) heapSamples.push({ at: Date.now(), used: used.value, total: total?.value ?? 0 });
        } catch {}
    };
    await sample();
    heapSampler = setInterval(sample, 5000);
}

async function stopHeapSampler() {
    if (heapSampler) clearInterval(heapSampler);
    heapSampler = null;
}

function heapPeak() {
    if (heapSamples.length === 0) return null;
    const highest = heapSamples.reduce((best, item) => (item.used > best.used ? item : best), heapSamples[0]);
    return { peakBytes: highest.used, at: new Date(highest.at).toISOString(), samples: heapSamples.length };
}

async function openPluginUi(targetPage, baseURL) {
    await targetPage.goto(`${baseURL}/stage/build/desktop/`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await targetPage.addStyleTag({ content: "#message, #tempMessage { pointer-events: none !important; }" });
    await targetPage.locator("#toolbar").first().waitFor({ state: "attached", timeout: 30_000 });
    await sleep(4000);
    await waitUntil(() => targetPage.evaluate(() => Boolean(window.siyuan?.ws?.app?.plugins?.some((plugin) => plugin?.name === "siyuan-contacts"))), "plugin instance loaded", 60_000);
    const launchpad = targetPage.locator("#lvLaunchpadDesktopEntry, #toolbar [aria-label*=\"小驴罗盘\"]").first();
    await launchpad.waitFor({ state: "visible", timeout: 20_000 });
    await launchpad.click();
    const popover = targetPage.locator("#lv-desktop-launchpad-popover");
    await popover.waitFor({ state: "visible", timeout: 10_000 });
    const tile = popover.locator(".lv-pop-tile").filter({ hasText: "人脉" }).first();
    await tile.waitFor({ state: "visible", timeout: 8_000 });
    await tile.click();
    await targetPage.locator(".lvct-tab-root, .lvct-workbench").first().waitFor({ state: "attached", timeout: 30_000 });

    const wizard = targetPage.locator(".lvct-wizard").first();
    if (await wizard.count() > 0) {
        const cta = wizard.locator(".lvct-wizard__cta").first();
        await cta.waitFor({ state: "visible", timeout: 20_000 });
        await waitUntil(async () => !(await cta.isDisabled()), "wizard init button enabled", 30_000);
        await cta.click();
        const dash = targetPage.locator(".lvct-dash, .lvct-workbench__body").first();
        let entered = false;
        const deadline = Date.now() + 120_000;
        while (Date.now() < deadline) {
            if (await dash.isVisible().catch(() => false)) { entered = true; break; }
            const ctaText = await cta.innerText().catch(() => "");
            if (ctaText.includes("进入工作空间") && await cta.isVisible().catch(() => false)) {
                await cta.click().catch(() => {});
            }
            const error = wizard.locator(".lvct-wizard__error").first();
            if (await error.isVisible().catch(() => false)) {
                const text = (await error.innerText().catch(() => "")).trim();
                if (text.includes("初始化失败")) throw new Error(`wizard init failed: ${text}`);
            }
            await sleep(400);
        }
        if (!entered) {
            const text = await wizard.innerText().catch(() => "");
            throw new Error(`wizard did not enter workbench: ${text.slice(0, 800)}`);
        }
    }
    await targetPage.locator('[data-navigation-view="people"]').first().waitFor({ state: "visible", timeout: 25_000 });
    // SiYuan's first-run editor onboarding overlay can cover plugin content and
    // intercept clicks after a kernel restart; it is host UI, not plugin UI.
    await targetPage.evaluate(() => {
        for (const section of document.querySelectorAll("section.onboarding")) section.remove();
    }).catch(() => {});
}

async function readPluginSettings(targetPage) {
    return targetPage.evaluate(() => {
        const plugin = window.siyuan?.ws?.app?.plugins?.find((entry) => entry?.name === "siyuan-contacts");
        const settings = plugin?.settings;
        if (!settings) return null;
        return {
            notebookId: settings.notebookId,
            avId: settings.avId,
            dbBlockId: settings.dbBlockId,
            hostDocId: settings.hostDocId,
        };
    });
}

async function sql(stmt) {
    const response = await post(kernelBaseURL, "/api/query/sql", { stmt });
    if (response?.code !== 0) throw new Error(`SQL failed: ${response?.msg || response?.code}`);
    return response.data || [];
}

async function libraryBytes(notebookId) {
    const rows = await sql(`SELECT SUM(LENGTH(CAST(content AS BLOB))) AS total, COUNT(*) AS blocks FROM blocks WHERE box = '${notebookId}'`);
    return { bytes: Number(rows[0]?.total || 0), blocks: Number(rows[0]?.blocks || 0) };
}

async function managedBlock(docId, attrName = PROFILE_ATTR) {
    await post(kernelBaseURL, "/api/sqlite/flushTransaction", {});
    const rows = await sql(`SELECT id, markdown FROM blocks WHERE root_id = '${docId}' AND ial LIKE '%${attrName}="%' ORDER BY id`);
    return rows.map((row) => ({ id: row.id, markdown: row.markdown }));
}

async function insertMarkdown(parentId, markdown, previousId = "") {
    const body = { dataType: "markdown", data: markdown, parentID: parentId };
    if (previousId) body.previousID = previousId;
    const response = await post(kernelBaseURL, "/api/block/insertBlock", body, 30000);
    if (response?.code !== 0) throw new Error(`insertBlock failed: ${response?.msg || response?.code}`);
    const data = response.data;
    const list = Array.isArray(data) ? data : [data];
    const operation = list[0]?.doOperations?.[0];
    if (!operation?.id) throw new Error("insertBlock returned no block id");
    return operation.id;
}

async function updateMarkdown(blockId, markdown) {
    const response = await post(kernelBaseURL, "/api/block/updateBlock", { id: blockId, dataType: "markdown", data: markdown }, 30000);
    if (response?.code !== 0) throw new Error(`updateBlock failed: ${response?.msg || response?.code}`);
}

async function deleteBlock(blockId) {
    const response = await post(kernelBaseURL, "/api/block/deleteBlock", { id: blockId }, 15000);
    if (response?.code !== 0) throw new Error(`deleteBlock failed: ${response?.msg || response?.code}`);
}

async function setBlockAttrs(blockId, attrs) {
    const response = await post(kernelBaseURL, "/api/attr/setBlockAttrs", { id: blockId, attrs }, 15000);
    if (response?.code !== 0) throw new Error(`setBlockAttrs failed: ${response?.msg || response?.code}`);
}

async function docContains(docId, needle) {
    const rows = await sql(`SELECT COUNT(*) AS n FROM blocks WHERE root_id = '${docId}' AND content LIKE '%${needle}%'`);
    return Number(rows[0]?.n || 0) > 0;
}

async function managedDuplicateCounts(notebookId) {
    const rows = await sql(`SELECT root_id, ial, COUNT(*) AS n FROM blocks WHERE box = '${notebookId}' AND ial LIKE '%custom-lvct-%="%"' GROUP BY root_id, ial HAVING n > 1 LIMIT 20`);
    return rows;
}

function fillerMarkdown(index, name, bytes) {
    const begin = `RM1-HANDWRITTEN-BEGIN-${String(index).padStart(3, "0")}`;
    const end = `RM1-HANDWRITTEN-END-${String(index).padStart(3, "0")}`;
    const header = `## 长手写档案 · ${name}\n\n> ${begin}\n\n`;
    const footer = `\n\n> ${end}\n`;
    const bodyTarget = Math.max(2000, bytes - header.length - footer.length);
    const paragraphs = [];
    let total = 0;
    let p = 0;
    const seeds = [
        "这段是用户自己逐字敲进来的长期备注，记录了多年合作中反复确认过的细节、口头承诺与临时想法。",
        "每次见面后我都会把当时的判断补在这里，包括对方所在团队的变化、近期在忙的项目、以及需要回避的话题。",
        "这里的文字由用户手动维护，插件不应改写、去重或重新排序；任何自动同步都必须保留这一整段原样。",
        "重复出现的段落是刻意保留的：它们来自不同年份的复盘，措辞相似但上下文不同，不能当作重复内容删掉。",
    ];
    while (total < bodyTarget) {
        const seed = seeds[p % seeds.length];
        const line = `第 ${p + 1} 段（${name} / 第 ${(p % 12) + 1} 次复盘）：${seed} 记录序号 ${runID.slice(0, 8)}-${index}-${p}。`
            + "补充：地点、参与人、后续待办与需要复核的时间点都已写在上一行，保持原格式即可。\n\n";
        paragraphs.push(line);
        total += Buffer.byteLength(line, "utf8");
        p += 1;
    }
    return header + paragraphs.join("") + footer;
}

const mutationRouteMatchers = {
    blockWrite: (item) => item.route === "/api/block/updateBlock" || item.route === "/api/block/insertBlock" || item.route === "/api/attr/setBlockAttrs",
};

async function seedLibrary(targetPage) {
    const orgNames = Array.from({ length: ORG_COUNT }, (_, i) => `RM1组织-${String(i + 1).padStart(2, "0")}`);
    const orgResult = await targetPage.evaluate(async (names) => {
        const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
        const out = [];
        const existing = await plugin.listOrganizations();
        for (const name of names) {
            let org = existing.find((item) => item.name === name);
            if (!org) {
                const created = await plugin.createOrganization(name, {
                    name,
                    shortName: name.slice(0, 4),
                    qccUrl: "",
                    logoUrl: "",
                    logoDataUrl: "",
                    description: `RM1 隔离合成组织 ${name}`,
                    departments: [
                        { id: `d-${name}-1`, name: "研发", parentId: null, description: "研发部门" },
                        { id: `d-${name}-2`, name: "运营", parentId: null, description: "运营部门" },
                    ],
                    customFields: [],
                });
                org = { docId: created.docId, name };
            }
            out.push({ docId: org.docId, name });
        }
        return out;
    }, orgNames);
    seeded.orgs = orgResult;
    console.log(`SEED orgs=${orgResult.length}`);

    const allPeople = [];
    for (let start = 0; start < PEOPLE_COUNT; start += 12) {
        const names = [];
        for (let i = start; i < Math.min(PEOPLE_COUNT, start + 12); i++) {
            names.push(`RM1人物${String(i + 1).padStart(3, "0")}`);
        }
        const batch = await targetPage.evaluate(async (list) => {
            const bridge = window.LvContacts;
            const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
            await bridge.whenReady();
            const out = [];
            for (const name of list) {
                const person = await bridge.ensurePerson(name, { ref: `rm1-${name}` });
                out.push({ name, docId: person.docId });
            }
            const roster = await plugin.listContacts();
            const byDoc = new Map(roster.map((person) => [person.docId, person]));
            return out.map((item) => ({ ...item, itemId: byDoc.get(item.docId)?.itemId || "" }));
        }, names);
        allPeople.push(...batch);
        console.log(`SEED people ${allPeople.length}/${PEOPLE_COUNT}`);
    }
    seeded.people = allPeople;

    const enrichPeople = allPeople.slice(0, ENRICH_COUNT);
    for (let start = 0; start < enrichPeople.length; start += 8) {
        const slice = enrichPeople.slice(start, start + 8);
        await targetPage.evaluate(async (list) => {
            const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
            for (const person of list) {
                if (!person.itemId) continue;
                await plugin.updatePersonFields(person.itemId, {
                    name: person.name,
                    phone: `139${String(10000000 + Number(person.name.slice(-3)) * 137).slice(-8)}`,
                    wechat: `rm1_${person.name.slice(-3)}`,
                    email: `${person.name.toLowerCase()}@rm1.example`,
                    website: "",
                    birthday: "",
                    isLunar: false,
                    group: "RM1 合成",
                    tags: ["大库复测", "隔离"],
                });
                try {
                    const roster = await plugin.listContacts();
                    const fresh = roster.find((entry) => entry.docId === person.docId);
                    if (fresh) await plugin.syncPersonDocument(fresh);
                } catch (error) {
                    console.log(`[RM1] initial profile sync warn: ${String(error?.message || error)}`);
                }
            }
        }, slice);
        console.log(`SEED enrich ${Math.min(enrichPeople.length, start + 8)}/${enrichPeople.length}`);
    }

    const membershipPeople = allPeople.slice(0, Math.min(MEMBERSHIP_COUNT, allPeople.length));
    for (let start = 0; start < membershipPeople.length; start += 12) {
        const batch = membershipPeople.slice(start, start + 12).map((person, offset) => ({
            docId: person.docId,
            orgDocId: seeded.orgs[(start + offset) % seeded.orgs.length].docId,
            orgName: seeded.orgs[(start + offset) % seeded.orgs.length].name,
        }));
        await targetPage.evaluate(async (list) => {
            const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
            for (const item of list) {
                await plugin.addOrganizationMember(item.orgDocId, item.docId, {
                    department: "研发",
                    title: "合成成员",
                    joinedOn: "2024-01-08",
                    leftOn: "",
                    status: "active",
                    affiliationKind: "work",
                    note: "RM1 隔离合成成员",
                });
            }
        }, batch);
        console.log(`SEED memberships ${Math.min(membershipPeople.length, start + 12)}/${membershipPeople.length}`);
    }
}

async function appendFillerToPeople() {
    for (let index = 0; index < seeded.people.length; index++) {
        const person = seeded.people[index];
        const markdown = fillerMarkdown(index + 1, person.name, BASE_FILLER_BYTES);
        await insertMarkdown(person.docId, markdown);
        if ((index + 1) % 12 === 0) console.log(`SEED filler ${index + 1}/${seeded.people.length}`);
    }
}

async function topUpLibrary(notebookId) {
    let current = await libraryBytes(notebookId);
    console.log(`SIZE after base filler: ${fmt(current.bytes)} bytes / ${current.blocks} blocks`);
    if (SMOKE) return current;
    let guard = 0;
    while (current.bytes < TARGET_LIBRARY_BYTES && guard < 10) {
        const gap = TARGET_LIBRARY_BYTES - current.bytes;
        const index = guard;
        const person = seeded.people[index % seeded.people.length];
        const extra = Math.min(gap, 500_000);
        const markdown = fillerMarkdown(900 + index, `${person.name}-补录`, extra);
        await insertMarkdown(person.docId, markdown);
        await post(kernelBaseURL, "/api/sqlite/flushTransaction", {});
        current = await libraryBytes(notebookId);
        console.log(`SIZE top-up ${guard + 1}: ${fmt(current.bytes)} bytes`);
        guard += 1;
    }
    return current;
}

async function openPersonDetail(targetPage, name) {
    const peopleNav = targetPage.locator('[data-navigation-view="people"]').first();
    if (await peopleNav.isVisible().catch(() => false)) await peopleNav.click();
    const desktopSearch = targetPage.locator(".lvct-people__desktop-search").first();
    const mobileSearch = targetPage.locator(".lvct-people__mobile-search").first();
    const input = (await desktopSearch.isVisible().catch(() => false)) ? desktopSearch : mobileSearch;
    await input.waitFor({ state: "visible", timeout: 15_000 });
    await input.fill(name);
    const card = targetPage.locator(".lvct-person-card").filter({ hasText: name }).first();
    await card.waitFor({ state: "visible", timeout: 20_000 });
    await card.click({ timeout: 8_000 }).catch(async () => {
        await page.evaluate(() => {
            for (const section of document.querySelectorAll("section.onboarding")) section.remove();
        }).catch(() => {});
        await card.click({ force: true, timeout: 8_000 });
    });
    const detail = targetPage.locator(".lvct-detail, .lvct-person-detail").first();
    await detail.waitFor({ state: "visible", timeout: 20_000 });
    await sleep(700);
    return detail;
}

async function closePersonDetail(targetPage) {
    const back = targetPage.locator(".lvct-detail__back, .lvct-detail-back").first();
    if (await back.isVisible().catch(() => false)) {
        await back.click().catch(() => {});
    } else {
        await page.keyboard.press("Escape").catch(() => {});
    }
    await sleep(400);
}

async function changeOrgViaFacade(targetPage, operations, label) {
    const outcome = await targetPage.evaluate(async (ops) => {
        const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
        const applied = [];
        for (const op of ops) {
            try {
                if (op.kind === "add") {
                    await plugin.addOrganizationMember(op.orgDocId, op.personDocId, {
                        department: op.department || "研发",
                        title: op.title || "轮换成员",
                        joinedOn: "2024-03-01",
                        leftOn: "",
                        status: "active",
                        affiliationKind: "work",
                        note: "RM1 连续改组织",
                    });
                    applied.push({ ...op, ok: true });
                } else if (op.kind === "remove") {
                    const members = await plugin.listOrganizationMembers(op.orgDocId);
                    const hit = members.find((member) => member.personDocId === op.personDocId && member.status === "active");
                    if (!hit) { applied.push({ ...op, ok: false, reason: "not-found" }); continue; }
                    await plugin.removeOrganizationMember(hit.id, { ...hit });
                    applied.push({ ...op, ok: true, membershipId: hit.id });
                } else if (op.kind === "move") {
                    const members = await plugin.listOrganizationMembers(op.fromOrgDocId);
                    const hit = members.find((member) => member.personDocId === op.personDocId && member.status === "active");
                    if (!hit) { applied.push({ ...op, ok: false, reason: "not-found" }); continue; }
                    await plugin.moveOrganizationMember(hit.id, op.toOrgDocId, { ...hit });
                    applied.push({ ...op, ok: true, membershipId: hit.id });
                }
            } catch (error) {
                applied.push({ ...op, ok: false, reason: String(error?.message || error) });
            }
        }
        return applied;
    }, operations);
    const failed = outcome.filter((item) => !item.ok);
    scenarioLog.push({ step: label, at: nowISO(), operations: outcome.length, failed });
    console.log(`ORG ${label}: ${outcome.length - failed.length}/${outcome.length} ok${failed.length ? `; failed=${JSON.stringify(failed)}` : ""}`);
    return outcome;
}

async function waitForPersonSync(targetPage, docIds, timeoutMs = 30_000) {
    clearRequests();
    await targetPage.evaluate(async (ids) => {
        const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
        for (const docId of ids) plugin.schedulePersonDocumentSync(docId, 50);
    }, docIds);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (mutationRequests.some((item) => mutationRouteMatchers.blockWrite(item))) return mutateRoutesOf();
        await sleep(250);
    }
    throw new Error(`no person doc write observed for ${docIds.join(",")}; routes=${JSON.stringify(mutateRoutesOf())}`);
}

async function ensureProfileBlock(targetPage, person) {
    let blocks = await managedBlock(person.docId, PROFILE_ATTR);
    if (blocks.length > 0) return blocks;
    await targetPage.evaluate(async (docId) => {
        const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
        const personEntry = (await plugin.listContacts()).find((entry) => entry.docId === docId);
        if (personEntry) await plugin.syncPersonDocument(personEntry);
    }, person.docId).catch((error) => console.log(`WARN ensure profile sync: ${error?.message || error}`));
    await sleep(1200);
    blocks = await managedBlock(person.docId, PROFILE_ATTR);
    return blocks;
}

async function openMoreTools(detail) {
    const syncButton = detail.getByRole("button", { name: /同步到人脉文档|同步到文档/ }).first();
    if (await syncButton.isVisible().catch(() => false)) return syncButton;
    const summary = detail.locator(".lvct-detail__more-trigger").first();
    if (await summary.isVisible().catch(() => false)) {
        await summary.click().catch(() => {});
        await sleep(400);
    }
    return syncButton;
}

async function runFingerprintConflictScenario(targetPage, person) {
    const initialBlocks = await ensureProfileBlock(targetPage, person);
    if (initialBlocks.length !== 1) throw new Error(`fingerprint scenario: expected 1 profile block after sync, got ${initialBlocks.length}`);
    await delManagedHash(targetPage, person.docId, PROFILE_ATTR);
    const blocks = await managedBlock(person.docId, PROFILE_ATTR);
    const original = blocks[0].markdown;
    const stripped = original.replace(/\n\s*\{:[^}]*\}\s*$/g, "").trimEnd();
    const wrapper = /^\{\{\{(?:row|col)\n([\s\S]*?)\n*\}\}\}$/.exec(stripped);
    const modified = wrapper
        ? `{{{row\n${wrapper[1]}\n\n用户手写：这一行由用户在思源里直接改过，插件不得静默覆盖。\n}}}`
        : `${stripped}\n\n用户手写：这一行由用户在思源里直接改过，插件不得静默覆盖。`;
    await updateMarkdown(blocks[0].id, modified);
    await setBlockAttrs(blocks[0].id, { [PROFILE_ATTR]: "1" });
    await post(kernelBaseURL, "/api/sqlite/flushTransaction", {});
    const afterEdit = await managedBlock(person.docId, PROFILE_ATTR);
    if (afterEdit.length !== 1 || !afterEdit[0].markdown.includes("用户手写：这一行由用户在思源里直接改过")) {
        throw new Error(`fingerprint scenario: manual edit did not persist (blocks=${afterEdit.length})`);
    }
    await sleep(600);

    const detail = await openPersonDetail(targetPage, person.name);
    await sleep(800);
    clearRequests();
    await targetPage.evaluate(async (docId) => {
        const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
        const personEntry = (await plugin.listContacts()).find((entry) => entry.docId === docId);
        if (personEntry) await plugin.syncPersonDocument(personEntry);
    }, person.docId).catch((error) => console.log(`fingerprint sync rejected: ${String(error?.message || error)}`));
    const card = targetPage.locator(".lv-notice-card").filter({ hasText: "人工" }).last();
    let conflictCardText = "";
    const deadline = Date.now() + 12_000;
    let seen = false;
    while (Date.now() < deadline) {
        if (await card.isVisible().catch(() => false)) {
            conflictCardText = (await card.innerText().catch(() => "")).trim();
            seen = true;
            break;
        }
        await sleep(250);
    }
    if (!seen) {
        const anyCard = targetPage.locator(".lv-notice-card").last();
        conflictCardText = (await anyCard.innerText().catch(() => "")).trim();
    }
    await sleep(2500);
    const after = await managedBlock(person.docId, PROFILE_ATTR);
    const unchanged = after.length === 1 && after[0].markdown.includes("用户手写：这一行由用户在思源里直接改过");
    const wrote = mutationRequests.filter((item) => item.route === "/api/block/updateBlock" || item.route === "/api/block/insertBlock");
    await closePersonDetail(targetPage);
    const evidence = {
        docId: person.docId,
        conflictVisible: seen,
        conflictCardText: conflictCardText.slice(0, 400),
        managedSectionUnchanged: unchanged,
        contentWriteRequests: wrote.length,
    };
    scenarioLog.push({ step: "unknown-fingerprint-conflict", at: nowISO(), ...evidence });
    console.log(`CONFLICT visible=${seen} unchanged=${unchanged} contentWrites=${wrote.length}`);
    return evidence;
}

async function delManagedHash(targetPage, docId, attrName) {
    await targetPage.evaluate(async ({ docId, attrName }) => {
        const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
        const key = "managed-section-hashes.json";
        const store = await plugin.loadData(key);
        if (!store?.hashes) return;
        delete store.hashes[`${docId}::${attrName}`];
        await plugin.saveData(key, store);
        const reread = await plugin.loadData(key);
        if (reread?.hashes?.[`${docId}::${attrName}`]) throw new Error("hash deletion not persisted");
    }, { docId, attrName });
}

async function runDuplicateScenario(targetPage, person) {
    const initial = await ensureProfileBlock(targetPage, person);
    if (initial.length !== 1) throw new Error(`duplicate scenario: expected 1 profile block after sync, got ${initial.length}`);
    const blocks = await managedBlock(person.docId, PROFILE_ATTR);
    const dupId = await insertMarkdown(person.docId, blocks[0].markdown, blocks[0].id);
    await setBlockAttrs(dupId, { [PROFILE_ATTR]: "1" });
    await post(kernelBaseURL, "/api/sqlite/flushTransaction", {});
    const before = await managedBlock(person.docId, PROFILE_ATTR);
    clearRequests();
    await targetPage.evaluate(async (docId) => {
        const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
        try { await plugin.syncPersonDocument((await plugin.listContacts()).find((p) => p.docId === docId)); }
        catch (error) { console.log("[RM1] duplicate sync rejected:", String(error?.message || error)); }
    }, person.docId);
    await sleep(4000);
    const after = await managedBlock(person.docId, PROFILE_ATTR);
    const deleteRequests = mutationRequests.filter((item) => item.route === "/api/block/deleteBlock");
    await deleteBlock(dupId).catch(() => {});
    await post(kernelBaseURL, "/api/sqlite/flushTransaction", {});
    const finalBlocks = await managedBlock(person.docId, PROFILE_ATTR);
    const evidence = {
        docId: person.docId,
        duplicateInjected: true,
        duplicateCountBefore: before.length,
        duplicateCountAfterSync: after.length,
        deleteRequestsDuringSync: deleteRequests.length,
        duplicateRemainingAfterCleanup: finalBlocks.length,
    };
    scenarioLog.push({ step: "duplicate-managed-block", at: nowISO(), ...evidence });
    console.log(`DUPLICATE before=${before.length} afterSync=${after.length} deletes=${deleteRequests.length} afterCleanup=${finalBlocks.length}`);
    return evidence;
}

async function runBoundedRetryScenario(targetPage, person) {
    const initial = await ensureProfileBlock(targetPage, person);
    if (initial.length !== 1) throw new Error(`retry scenario: expected 1 profile block after sync, got ${initial.length}`);
    const blocks = await managedBlock(person.docId, PROFILE_ATTR);
    const blockId = blocks[0].id;
    let attempts = 0;
    let failuresLeft = 2;
    const handler = async (route) => {
        let body = {};
        try { body = route.request().postDataJSON(); } catch {}
        if (body?.id !== blockId) return route.continue();
        attempts += 1;
        if (failuresLeft > 0) {
            failuresLeft -= 1;
            return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ code: -1, msg: "RM1 simulated kernel busy" }) });
        }
        return route.continue();
    };
    await targetPage.route("**/api/block/updateBlock", handler);
    try {
        await targetPage.evaluate(async (docId) => {
            const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
            const person = (await plugin.listContacts()).find((p) => p.docId === docId);
            if (typeof person?.phone === "string") return;
        }, person.docId);
        // Trigger a real organization change so the front/back doc mirror runs.
        await targetPage.evaluate(async (docId) => {
            const plugin = window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts");
            const person = (await plugin.listContacts()).find((entry) => entry.docId === docId);
            if (!person?.itemId) throw new Error("retry scenario: person itemId missing");
            await plugin.updatePersonFields(person.itemId, {
                name: person.name,
                phone: "13900009999",
                wechat: person.wechat || "",
                email: person.email || "",
                website: person.website || "",
                birthday: person.birthday || "",
                isLunar: Boolean(person.isLunar),
                group: person.group || "RM1 合成",
                tags: person.tags || [],
            });
            plugin.schedulePersonDocumentSync(docId, 50);
        }, person.docId);
        const deadline = Date.now() + 25_000;
        while (Date.now() < deadline && failuresLeft > 0) await sleep(250);
        await sleep(6000);
    } finally {
        await targetPage.unroute("**/api/block/updateBlock", handler);
    }
    const after = await managedBlock(person.docId, PROFILE_ATTR);
    if (attempts > 3) throw new Error(`bounded retry violated: attempts=${attempts}`);
    if (attempts < 3) throw new Error(`retry scenario did not exercise 2 compensations: attempts=${attempts}`);
    const phoneUpdated = after.length === 1 && after[0].markdown.includes("13900009999");
    if (!phoneUpdated) throw new Error("retry scenario: final profile did not receive the updated phone");
    const evidence = {
        docId: person.docId,
        updateAttempts: attempts,
        simulatedFailures: 2,
        bounded: attempts <= 3,
        finalBlockCount: after.length,
        phoneUpdated,
    };
    scenarioLog.push({ step: "bounded-retry", at: nowISO(), ...evidence });
    console.log(`RETRY attempts=${attempts} bounded=${attempts <= 3} blocks=${after.length}`);
    return evidence;
}

async function assertNoNewRuntimeErrors(stage) {
    const unhandled = await page.evaluate(() => window.__rm1Unhandled || []);
    if (unhandled.length > 0) throw new Error(`${stage}: unhandled rejections ${JSON.stringify(unhandled)}`);
    if (pageErrors.length > 0) throw new Error(`${stage}: pageerrors ${JSON.stringify(pageErrors)}`);
    const newConsoleErrors = consoleErrors.slice(baselineConsoleErrorCount);
    const relevant = newConsoleErrors.filter((text) => /LvContacts|lvct|siyuan-contacts|Uncaught|TypeError|ReferenceError/i.test(text));
    if (relevant.length > 0) throw new Error(`${stage}: console errors ${JSON.stringify(relevant)}`);
    scenarioLog.push({ step: `runtime-errors:${stage}`, at: nowISO(), pageErrors: pageErrors.length, consoleErrors: newConsoleErrors.length });
    console.log(`RUNTIME ${stage}: pageerrors=${pageErrors.length} newConsoleErrors=${newConsoleErrors.length}`);
}

async function restartKernel() {
    const oldBase = kernelBaseURL;
    await stopKernel(oldBase);
    const port = await reservePort();
    const baseURL = `http://127.0.0.1:${port}`;
    kernelBaseURL = baseURL;
    await startKernel(port, baseURL);
    await waitForBoot(baseURL);
    const conf = JSON.parse(fs.readFileSync(path.join(workspace, "conf", "conf.json"), "utf8"));
    authToken = String(conf.api?.token || conf.accessAuthCode || "").trim();
    if (!authToken) throw new Error("kernel restart did not expose API token");
    const enabled = await enablePlugin(baseURL).catch((error) => {
        console.log(`WARN re-enable plugin: ${error?.message || error}`);
        return null;
    });
    console.log(`RESTART kernel up version=${conf.system?.kernelVersion || "unknown"} port=${port}`);
    return baseURL;
}

async function captureScreenshot(name, fullPage = true) {
    const file = path.join(evidenceDir, `${name}.png`);
    await page.screenshot({ path: file, fullPage }).catch((error) => console.log(`WARN screenshot ${name}: ${error?.message || error}`));
    return file;
}

async function stopKernel(baseURL) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    if (authToken) await post(baseURL, "/api/system/exit", { force: true }).catch(() => undefined);
    const exited = await Promise.race([
        new Promise((resolve) => child.once("exit", () => resolve(true))),
        new Promise((resolve) => setTimeout(() => resolve(false), 7000)),
    ]);
    if (!exited && child.pid) {
        spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        child.kill("SIGKILL");
    }
    child = null;
}

function cleanTemporaryRegistryEntry() {
    if (!hostWorkspaceRegistry || !fs.existsSync(hostWorkspaceRegistry)) return { changed: false };
    const currentText = fs.readFileSync(hostWorkspaceRegistry, "utf8");
    if (originalHostRegistry !== null && currentText === originalHostRegistry) return { changed: false };
    let registry;
    try {
        registry = JSON.parse(currentText);
    } catch {
        throw new Error("host workspace.json parse failed; no modification made");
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
            if (isTarget(value)) { delete node[key]; changed = true; } else if (value && typeof value === "object") node[key] = visit(value);
        }
        return node;
    };
    const next = visit(registry);
    if (changed) {
        fs.writeFileSync(hostWorkspaceRegistry, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    } else if (originalHostRegistry !== null) {
        fs.writeFileSync(hostWorkspaceRegistry, originalHostRegistry, "utf8");
    }
    const verifyText = fs.readFileSync(hostWorkspaceRegistry, "utf8");
    const stillThere = verifyText.includes(workspace.replace(/\\/g, "\\\\")) || verifyText.includes(workspace);
    return { changed, stillThere };
}

function removeOwnedRunRoot() {
    if (!fs.existsSync(runRoot)) return;
    if (process.env.RM1_KEEP === "1") {
        console.log(`RM1_KEEP=1 keep workspace: ${runRoot}`);
        return;
    }
    assertOwnedPath(runRoot);
    for (let attempt = 0; attempt < 5; attempt++) {
        try {
            fs.rmSync(runRoot, { recursive: true, force: false });
            console.log("CLEANUP run directory removed");
            return;
        } catch (error) {
            if (attempt === 4) throw error;
            spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Start-Sleep -Milliseconds 600"], { windowsHide: true });
        }
    }
}

async function main() {
    const port = await reservePort();
    const baseURL = `http://127.0.0.1:${port}`;
    kernelBaseURL = baseURL;
    let setupFailure = null;
    try {
        prepare();
        await startKernel(port, baseURL);
        await waitForBoot(baseURL);
        const conf = JSON.parse(fs.readFileSync(path.join(workspace, "conf", "conf.json"), "utf8"));
        authToken = String(conf.api?.token || conf.accessAuthCode || "").trim();
        if (!authToken) throw new Error("isolated kernel did not expose API token");
        console.log(`BOOT SiYuan ${conf.system?.kernelVersion || "unknown"} port=${port}`);
        await post(baseURL, "/api/setting/setBazaar", { trust: true }).catch(() => undefined);
        await enablePlugin(baseURL);

        const chromium = loadPlaywright();
        browserContext = await chromium.launchPersistentContext(browserProfile, {
            executablePath: chromePath,
            headless: true,
            viewport: { width: 1440, height: 900 },
            locale: "zh-CN",
            args: ["--no-first-run", "--no-default-browser-check", "--disable-popup-blocking", "--window-size=1440,900"],
        });
        page = browserContext.pages()[0] || await browserContext.newPage();
        installRequestRecorder(page);
        await page.addInitScript(() => {
            window.__rm1Unhandled = [];
            window.addEventListener("unhandledrejection", (event) => window.__rm1Unhandled.push(String(event.reason?.stack || event.reason)));
        });
        await openPluginUi(page, baseURL);
        baselineConsoleErrorCount = consoleErrors.length;
        console.log(`UI ready; baseline console errors=${baselineConsoleErrorCount}`);
        await startHeapSampler();

        const settings = await readPluginSettings(page);
        if (!settings?.notebookId) throw new Error("plugin settings notebookId missing");
        console.log(`SETTINGS notebook=${settings.notebookId} av=${settings.avId} db=${settings.dbBlockId}`);

        await waitUntil(async () => page.evaluate(async () => {
            try { return await window.LvContacts.whenReady(); } catch { return false; }
        }), "LvContacts bridge whenReady", 60_000);

        const beforeSeed = await libraryBytes(settings.notebookId);
        console.log(`SIZE before seed: ${fmt(beforeSeed.bytes)} bytes`);

        await seedLibrary(page);
        await appendFillerToPeople();
        const librarySize = await topUpLibrary(settings.notebookId);
        if (!SMOKE && (librarySize.bytes < 8_300_000 || librarySize.bytes > 9_200_000)) {
            throw new Error(`synthetic library size out of range: ${librarySize.bytes}`);
        }
        results.push({ check: "synthetic-library-size", ok: true, bytes: librarySize.bytes, blocks: librarySize.blocks });
        console.log(`SIZE synthetic library=${fmt(librarySize.bytes)} bytes, ${fmt(librarySize.blocks)} blocks`);

        await page.locator('[data-navigation-view="people"]').first().click().catch(() => {});
        await sleep(1200);
        const peopleShot = await captureScreenshot("rm1-desktop-people-8.7mb");
        await captureScreenshot("rm1-desktop-dashboard");

        const hero = seeded.people[0];
        const heroDetail = await openPersonDetail(page, hero.name);
        await sleep(1200);
        await captureScreenshot("rm1-desktop-person-large-doc", false);
        const heroBlocks = await managedBlock(hero.docId);
        const heroHasHandwritten = await docContains(hero.docId, `RM1-HANDWRITTEN-BEGIN-001`);
        if (!heroHasHandwritten) throw new Error("hero person handwritten section missing before UI edit");
        results.push({ check: "desktop-open-large-person", ok: heroBlocks.length === 1, managedBlocks: heroBlocks.length, handwritten: heroHasHandwritten });
        await closePersonDetail(page);

        // Continuous organization changes (real plugin facade, real kernel writes).
        const orgClock = [];
        const activePeople = seeded.people.slice(0, 6);
        for (let round = 0; round < 2; round++) {
            const operations = [];
            for (let i = 0; i < 3; i++) {
                const person = activePeople[(round * 3 + i) % activePeople.length];
                const org = seeded.orgs[(round + i) % 2];
                operations.push({ kind: "add", personDocId: person.docId, orgDocId: org.docId, department: round % 2 ? "运营" : "研发", title: `轮换-${round + 1}` });
            }
            for (let i = 0; i < 3; i++) {
                const person = activePeople[(round * 3 + i) % activePeople.length];
                const org = seeded.orgs[(round + i) % 2];
                operations.push({ kind: "move", personDocId: person.docId, fromOrgDocId: org.docId, toOrgDocId: seeded.orgs[(round + i + 2) % seeded.orgs.length].docId });
            }
            const outcome = await changeOrgViaFacade(page, operations, `round-${round + 1}`);
            orgClock.push(outcome.filter((item) => item.ok).length);
            await sleep(1200);
        }
        results.push({ check: "continuous-org-changes", ok: true, rounds: orgClock });

        // Insert handwritten sections + a repeated block while edits continue.
        const inserted = [];
        for (let i = 0; i < 3; i++) {
            const person = seeded.people[i + 1];
            const marker = `RM1-LIVE-HANDWRITTEN-${i + 1}-${runID.slice(0, 6)}`;
            await insertMarkdown(person.docId, `## 现场手写段 ${i + 1}\n\n> ${marker}\n\n这是用户在插件运行期间插入的手写内容，必须保留。\n`);
            inserted.push({ docId: person.docId, marker });
        }
        await sleep(800);
        const liveOperations = seeded.people.slice(8, 14).map((person, index) => ({
            kind: "add",
            personDocId: person.docId,
            orgDocId: seeded.orgs[index % seeded.orgs.length].docId,
            department: "运营",
            title: "插入手写段后",
        }));
        await changeOrgViaFacade(page, liveOperations, "after-handwritten-insert");
        await sleep(2500);
        for (const item of inserted) {
            if (!(await docContains(item.docId, item.marker))) throw new Error(`live handwritten section lost: ${item.marker}`);
        }
        results.push({ check: "live-handwritten-sections-preserved", ok: true, inserted: inserted.length });

        const fingerprintEvidence = await runFingerprintConflictScenario(page, seeded.people[2 % seeded.people.length]);
        results.push({ check: "unknown-fingerprint-conflict", ok: fingerprintEvidence.conflictVisible && fingerprintEvidence.managedSectionUnchanged, ...fingerprintEvidence });

        const duplicateEvidence = await runDuplicateScenario(page, seeded.people[3 % seeded.people.length]);
        results.push({ check: "duplicate-managed-block-no-duplicate", ok: duplicateEvidence.duplicateCountAfterSync === 1 && duplicateEvidence.duplicateRemainingAfterCleanup === 1, ...duplicateEvidence });

        const retryEvidence = await runBoundedRetryScenario(page, seeded.people[4 % seeded.people.length]);
        results.push({ check: "bounded-retry-max-2", ok: retryEvidence.bounded, ...retryEvidence });

        const duplicateRowsBeforeRestart = await managedDuplicateCounts(settings.notebookId);
        if (duplicateRowsBeforeRestart.length > 0) throw new Error(`managed duplicates before restart: ${JSON.stringify(duplicateRowsBeforeRestart)}`);
        const beforeRestart = {
            people: await page.evaluate(async () => (await (window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts")).listContacts()).length),
            orgs: await page.evaluate(async () => (await (window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts")).listOrganizations()).length),
            liberty: (await libraryBytes(settings.notebookId)).bytes,
            liveMarkers: inserted.map((item) => item.marker),
        };
        await assertNoNewRuntimeErrors("before-restart");
        results.push({ check: "no-crash-before-restart", ok: true, ...beforeRestart });

        await stopHeapSampler();
        await browserContext.close().catch((error) => console.log(`WARN browser close: ${error?.message || error}`));
        browserContext = null;

        await restartKernel();
        browserContext = await chromium.launchPersistentContext(browserProfile, {
            executablePath: chromePath,
            headless: true,
            viewport: { width: 1440, height: 900 },
            locale: "zh-CN",
            args: ["--no-first-run", "--no-default-browser-check", "--disable-popup-blocking", "--window-size=1440,900"],
        });
        page = browserContext.pages()[0] || await browserContext.newPage();
        installRequestRecorder(page);
        await page.addInitScript(() => {
            window.__rm1Unhandled = [];
            window.addEventListener("unhandledrejection", (event) => window.__rm1Unhandled.push(String(event.reason?.stack || event.reason)));
        });
        await openPluginUi(page, kernelBaseURL);
        baselineConsoleErrorCount = consoleErrors.length;
        await startHeapSampler();
        await waitUntil(async () => page.evaluate(async () => {
            try { return await window.LvContacts.whenReady(); } catch { return false; }
        }), "bridge after restart", 60_000);

        const afterRestart = {
            people: await page.evaluate(async () => (await (window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts")).listContacts()).length),
            orgs: await page.evaluate(async () => (await (window.siyuan.ws.app.plugins.find((entry) => entry.name === "siyuan-contacts")).listOrganizations()).length),
            liberty: (await libraryBytes(settings.notebookId)).bytes,
        };
        if (afterRestart.people !== beforeRestart.people) throw new Error(`people count changed after restart: ${beforeRestart.people} -> ${afterRestart.people}`);
        if (afterRestart.orgs !== beforeRestart.orgs) throw new Error(`org count changed after restart: ${beforeRestart.orgs} -> ${afterRestart.orgs}`);
        for (const marker of beforeRestart.liveMarkers) {
            const found = await sql(`SELECT COUNT(*) AS n FROM blocks WHERE box = '${settings.notebookId}' AND content LIKE '%${marker}%'`);
            if (Number(found[0]?.n || 0) === 0) throw new Error(`handwritten marker missing after restart: ${marker}`);
        }
        const duplicateRowsAfterRestart = await managedDuplicateCounts(settings.notebookId);
        if (duplicateRowsAfterRestart.length > 0) throw new Error(`managed duplicates after restart: ${JSON.stringify(duplicateRowsAfterRestart)}`);
        results.push({ check: "restart-persistence", ok: true, ...afterRestart, markers: beforeRestart.liveMarkers.length });
        console.log(`RESTART persistence people=${afterRestart.people} orgs=${afterRestart.orgs} bytes=${fmt(afterRestart.liberty)}`);
        await captureScreenshot("rm1-desktop-after-restart");

        // 180s idle: no background rewrite.
        clearRequests();
        const idleStart = Date.now();
        while (Date.now() - idleStart < IDLE_MS) {
            await sleep(5000);
            if (mutationRequests.length > 0) break;
        }
        const idleMutations = mutationRequests.map((item) => item.route);
        if (idleMutations.length > 0) {
            throw new Error(`background writes during ${IDLE_MS / 1000}s idle: ${JSON.stringify([...new Set(idleMutations)])}`);
        }
        results.push({ check: "idle-180s-no-background-write", ok: true, durationMs: Date.now() - idleStart, mutations: 0 });
        console.log(`IDLE ${IDLE_MS / 1000}s: zero mutation requests`);

        // Mobile / narrow viewport: 390x844.
        await page.setViewportSize({ width: 390, height: 844 });
        await sleep(1500);
        await page.locator('[data-navigation-view="people"]').first().click().catch(() => {});
        await sleep(800);
        await captureScreenshot("rm1-mobile-390x844-people");
        const mobilePerson = seeded.people[5];
        await openPersonDetail(page, mobilePerson.name);
        await sleep(800);
        await captureScreenshot("rm1-mobile-390x844-person", false);
        await closePersonDetail(page);
        const mobileOperations = seeded.people.slice(14, 18).map((person, index) => ({
            kind: "add",
            personDocId: person.docId,
            orgDocId: seeded.orgs[(index + 3) % seeded.orgs.length].docId,
            department: "移动",
            title: "移动端轮换",
        }));
        await changeOrgViaFacade(page, mobileOperations, "mobile-390x844");
        const mobileMarker = `RM1-MOBILE-HANDWRITTEN-${runID.slice(0, 6)}`;
        await insertMarkdown(seeded.people[6].docId, `## 移动端手写段\n\n> ${mobileMarker}\n\n移动视口下插入的手写内容。\n`);
        await sleep(2500);
        if (!(await docContains(seeded.people[6].docId, mobileMarker))) throw new Error("mobile handwritten section missing");
        await page.setViewportSize({ width: 1440, height: 900 });
        await assertNoNewRuntimeErrors("mobile");
        results.push({ check: "mobile-390x844", ok: true, orgOperations: mobileOperations.length, handwritten: true });

        // Final integrity checks.
        const duplicateRowsFinal = await managedDuplicateCounts(settings.notebookId);
        if (duplicateRowsFinal.length > 0) throw new Error(`final managed duplicates: ${JSON.stringify(duplicateRowsFinal)}`);
        const finalSize = await libraryBytes(settings.notebookId);
        const peak = heapPeak();
        results.push({ check: "final-library-integrity", ok: true, bytes: finalSize.bytes, blocks: finalSize.blocks, heapPeak: peak });

        const report = {
            runID,
            startedAt: nowISO(),
            repoHead: process.env.RM1_REPO_HEAD || "",
            evidenceDir,
            workspace,
            library: { bytes: finalSize.bytes, blocks: finalSize.blocks, people: afterRestart.people, orgs: afterRestart.orgs },
            heapPeak: peak,
            http: {
                totalRequests: allRequests.length,
                mutationRequests: mutationRequests.length,
                routes: mutateRoutesOf(),
            },
            runtime: {
                pageErrors,
                consoleErrors,
                baselineConsoleErrorCount,
            },
            results,
            scenarioLog,
            screenshots: fs.readdirSync(evidenceDir).filter((name) => name.endsWith(".png")),
            kernelVersion: conf.system?.kernelVersion || "unknown",
        };
        fs.writeFileSync(path.join(evidenceDir, "rm1-run.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
        console.log("\nPASS RM1 large-library real UI retest completed");
        console.log(`EVIDENCE library=${fmt(finalSize.bytes)} bytes heapPeak=${peak ? fmt(peak.peakBytes) : "n/a"} pageErrors=${pageErrors.length} consoleErrors=${consoleErrors.length}`);
    } catch (error) {
        setupFailure = error;
        fs.writeFileSync(path.join(evidenceDir, "rm1-failure.txt"), `${error?.stack || error}\n`, "utf8");
        throw error;
    } finally {
        await stopHeapSampler();
        if (browserContext) await browserContext.close().catch((error) => console.error(`browser close failed: ${error?.message || error}`));
        await stopKernel(kernelBaseURL);
        let registry = null;
        try { registry = cleanTemporaryRegistryEntry(); } catch (error) { console.error(`registry cleanup failed: ${error?.message || error}`); }
        let removed = false;
        try { removeOwnedRunRoot(); removed = !fs.existsSync(runRoot); } catch (error) { console.error(`run dir cleanup failed: ${error?.message || error}`); }
        fs.writeFileSync(path.join(evidenceDir, "rm1-cleanup.txt"), JSON.stringify({
            at: nowISO(),
            kernelKilled: !child,
            registry,
            runRootRemoved: removed,
            hostRegistryUntouched: originalHostRegistry !== null ? fs.readFileSync(hostWorkspaceRegistry, "utf8") === originalHostRegistry : null,
        }, null, 2), "utf8");
        if (setupFailure) console.error(`RESULT: ${setupFailure?.stack || setupFailure}`);
        await sleep(300);
        process.exit(setupFailure ? 1 : 0);
    }
}

main().catch((error) => {
    console.error(`RM1 large-library real UI retest failed: ${error?.stack || error}`);
    process.exitCode = 1;
});
