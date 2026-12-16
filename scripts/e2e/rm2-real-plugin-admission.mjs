/*
 * RM2/C1 isolated REAL PLUGIN UI write-admission E2E.
 *
 * Boots a throwaway SiYuan 3.9 kernel and workspace under D:\tmp, installs the
 * built contacts plugin, drives the real desktop UI in headless Chrome, and
 * proves that every failed write admission emits ZERO content mutations:
 *   - locked 3.9 encrypted notebook
 *   - unlocked 3.9 encrypted notebook
 *   - unknown notebook identity
 *   - lsNotebooks read timeout
 *   - lsNotebooks read failure
 * A normal notebook must still create a contact, mirror, write block attrs and
 * bind an attribute-view row.
 *
 * Cleanup is mandatory in finally: browser -> kernel -> registry entry ->
 * run directory. The host ~/.config/siyuan/workspace.json is restored byte for
 * byte if the isolated kernel registered the throwaway workspace there.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import net from "node:net";

const PLUGIN_NAME = "siyuan-contacts";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const distDir = path.join(repoRoot, "dist");
const isolationBase = path.resolve("D:\\tmp");
const runID = randomUUID();
const runRoot = path.join(isolationBase, `contacts-rm2-ui-${runID}`);
const workspace = path.join(runRoot, "workspace");
const profile = path.join(runRoot, "profile");
const tempDir = path.join(runRoot, "temp");
const browserProfile = path.join(runRoot, "browser-profile");
const markerFile = ".contacts-rm2-isolated.json";
const workspaceMarker = { purpose: "contacts-rm2-real-plugin-admission", runID };
const forbiddenPorts = new Set([6806, 6807, 6808, 3727, 14680, 2727]);
const kernelCandidates = [
    "D:\\RJ\\SiYuan\\resources\\kernel\\SiYuan-Kernel.exe",
    "D:\\biji\\SiYuan\\resources\\kernel\\SiYuan-Kernel.exe",
    path.join(process.env.ProgramFiles || "C:\\Program Files", "SiYuan", "resources", "kernel", "SiYuan-Kernel.exe"),
];
const chromeCandidates = [
    process.env.RM2_CHROME_PATH,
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
    "/api/filetree/moveDocs",
    "/api/block/insertBlock",
    "/api/block/appendBlock",
    "/api/block/updateBlock",
    "/api/block/deleteBlock",
    "/api/block/updateTaskListItemMarker",
    "/api/attr/setBlockAttrs",
    "/api/av/addAttributeViewKey",
    "/api/av/removeAttributeViewBlocks",
    "/api/av/setAttributeViewBlockAttr",
    "/api/av/addAttributeViewBlocks",
    "/api/transactions",
]);

let child = null;
let browserContext = null;
let authToken = "";
let kernelLog = [];
let page = null;
let kernelBaseURL = "";
let injection = { mode: "none", notebookId: "" };
let mutationRequests = [];
let allRequests = [];
let pageErrors = [];
let consoleErrors = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    if (!kernel) throw new Error("没有找到可用于隔离检查的 SiYuan-Kernel.exe");
    if (!chromePath) throw new Error("没有找到可用于 headless 隔离检查的 Chrome");
    if (!fs.existsSync(path.join(distDir, "plugin.json"))) throw new Error("dist/plugin.json 不存在，请先 pnpm build");
    fs.mkdirSync(path.join(workspace, "data", "plugins"), { recursive: true });
    fs.mkdirSync(profile, { recursive: true });
    fs.mkdirSync(tempDir, { recursive: true });
    fs.mkdirSync(browserProfile, { recursive: true });
    fs.mkdirSync(path.join(profile, "AppData", "Roaming"), { recursive: true });
    fs.mkdirSync(path.join(profile, "AppData", "Local"), { recursive: true });
    fs.writeFileSync(path.join(workspace, markerFile), `${JSON.stringify(workspaceMarker)}\n`, { flag: "wx" });

    const pluginTarget = path.join(workspace, "data", "plugins", PLUGIN_NAME);
    fs.cpSync(distDir, pluginTarget, { recursive: true });
    const manifest = JSON.parse(fs.readFileSync(path.join(distDir, "plugin.json"), "utf8"));
    const petalsPath = path.join(workspace, "data", "storage", "petal", "petals.json");
    fs.mkdirSync(path.dirname(petalsPath), { recursive: true });
    fs.writeFileSync(petalsPath, JSON.stringify([{
        name: PLUGIN_NAME,
        displayName: manifest.displayName?.["zh-CN"] || manifest.displayName?.default || "小驴人脉",
        version: manifest.version || "2026.12.19.1",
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
    throw new Error("无法分配隔离内核端口");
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
    return baseURL;
}

function assertKernelAlive() {
    if (!child || child.exitCode !== null || child.signalCode !== null) throw new Error("隔离内核已退出");
}

async function post(baseURL, route, body = {}) {
    assertKernelAlive();
    const headers = { "Content-Type": "application/json" };
    if (authToken) headers.Authorization = `Token ${authToken}`;
    const response = await fetch(`${baseURL}${route}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
    });
    const text = await response.text();
    assertKernelAlive();
    return text ? JSON.parse(text) : {};
}

async function waitForBoot(baseURL) {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
        assertKernelAlive();
        const response = await post(baseURL, "/api/system/bootProgress").catch(() => null);
        if (response?.code === 0 && Number(response.data?.progress) >= 100) return;
        await sleep(300);
    }
    throw new Error(`隔离内核启动超时: ${kernelLog.slice(-12).join("").slice(-3000)}`);
}

function loadPlaywright() {
    const candidates = [
        process.env.RM2_PLAYWRIGHT_PACKAGE,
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
    throw new Error("找不到 Playwright；请设置 RM2_PLAYWRIGHT_PACKAGE 指向含 playwright 的 package.json");
}

async function waitUntil(predicate, label, timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            if (await predicate()) return;
        } catch {}
        await sleep(150);
    }
    throw new Error(`等待超时 [${timeoutMs}ms]: ${label}`);
}

function installRequestRecorder(targetPage) {
    targetPage.on("request", (request) => {
        if (request.method() !== "POST") return;
        let pathname = "";
        try { pathname = new URL(request.url()).pathname; } catch { return; }
        if (!pathname.startsWith("/api/")) return;
        allRequests.push(pathname);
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

async function installNotebookInjectionRouter(targetPage) {
    await targetPage.route("**/api/notebook/lsNotebooks", async (route) => {
        const mode = injection.mode;
        if (mode === "none") return route.continue();
        if (mode === "timeout") {
            await sleep(2600);
            return route.continue();
        }
        if (mode === "read-error") {
            return route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({ code: -1, msg: "RM2 隔离读异常", data: null }),
            });
        }
        let payload;
        try {
            payload = await (await route.fetch()).json();
        } catch {
            return route.continue();
        }
        const notebooks = payload?.data?.notebooks;
        if (!Array.isArray(notebooks)) return route.continue();
        if (mode === "locked" || mode === "unlocked") {
            for (const notebook of notebooks) {
                if (notebook?.id !== injection.notebookId) continue;
                notebook.encrypted = true;
                notebook.unlocked = mode === "unlocked";
                notebook.state = mode === "unlocked" ? "Unlocked" : "Locked";
                notebook.closed = mode === "locked";
            }
        } else if (mode === "missing") {
            payload.data.notebooks = notebooks.filter((notebook) => notebook?.id !== injection.notebookId);
        } else if (mode === "duplicate") {
            const hit = notebooks.filter((notebook) => notebook?.id === injection.notebookId);
            if (hit.length === 1) payload.data.notebooks = [...notebooks, { ...hit[0] }];
        }
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) });
    });
}

function clearRequests() {
    mutationRequests = [];
    allRequests = [];
}

function mutationRoutesOf(list = mutationRequests) {
    return [...new Set(list.map((item) => item.route))];
}

async function openPluginUi(targetPage, baseURL) {
    await targetPage.goto(`${baseURL}/stage/build/desktop/`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await targetPage.addStyleTag({ content: "#message, #tempMessage { pointer-events: none !important; }" });
    await targetPage.locator("#toolbar").first().waitFor({ state: "attached", timeout: 30_000 });
    await sleep(4000);
    const diagnostics = await targetPage.evaluate(() => ({
        plugins: (window.siyuan?.ws?.app?.plugins || []).map((plugin) => plugin?.name),
        hasWs: Boolean(window.siyuan?.ws),
        configLoaded: Boolean(window.siyuan?.config),
        petals: window.siyuan?.config?.system?.kernelVersion,
    }));
    console.log(`UI diagnostics ${JSON.stringify(diagnostics)}`);
    if (consoleErrors.length) console.log(`console errors: ${JSON.stringify(consoleErrors.slice(-8))}`);
    if (pageErrors.length) console.log(`page errors: ${JSON.stringify(pageErrors.slice(-8))}`);
    await waitUntil(() => targetPage.evaluate(() => Boolean(window.siyuan?.ws?.app?.plugins?.some((plugin) => plugin?.name === "siyuan-contacts"))), "插件实例加载", 45_000);

    const launchpad = targetPage.locator("#lvLaunchpadDesktopEntry, #toolbar [aria-label*=\"小驴罗盘\"]").first();
    await launchpad.waitFor({ state: "visible", timeout: 20_000 });
    await launchpad.click();
    const popover = targetPage.locator("#lv-desktop-launchpad-popover");
    await popover.waitFor({ state: "visible", timeout: 10_000 });
    const tile = popover.locator(".lv-pop-tile").filter({ hasText: "人脉" }).first();
    await tile.waitFor({ state: "visible", timeout: 8_000 });
    await tile.click();
    await targetPage.locator(".lvct-tab-root, .lvct-workbench").first().waitFor({ state: "attached", timeout: 25_000 });

    const wizard = targetPage.locator(".lvct-wizard").first();
    if (await wizard.count() > 0) {
        const cta = wizard.locator(".lvct-wizard__cta").first();
        await cta.waitFor({ state: "visible", timeout: 20_000 });
        await waitUntil(async () => !(await cta.isDisabled()), "向导初始化按钮可用", 30_000);
        await cta.click();
        const dash = targetPage.locator(".lvct-dash, .lvct-workbench__body").first();
        let entered = false;
        const deadline = Date.now() + 90_000;
        while (Date.now() < deadline) {
            if (await dash.isVisible().catch(() => false)) { entered = true; break; }
            const ctaText = await cta.innerText().catch(() => "");
            if (ctaText.includes("进入工作空间") && await cta.isVisible().catch(() => false)) {
                await cta.click().catch(() => {});
            }
            const error = wizard.locator(".lvct-wizard__error").first();
            if (await error.isVisible().catch(() => false)) {
                const text = (await error.innerText().catch(() => "")).trim();
                if (text && !text.includes("本人档案尚未确认") && !text.includes("初始化失败")) {
                    // keep waiting; transient status blocks are reported below by timeout
                }
                if (text.includes("初始化失败")) throw new Error(`向导初始化失败: ${text}`);
            }
            await sleep(400);
        }
        if (!entered) {
            const text = await wizard.innerText().catch(() => "");
            throw new Error(`向导完成后未进入工作台，界面文本: ${text.slice(0, 1200)}`);
        }
    }
    const appearanceOnboarding = targetPage.locator("section.onboarding.onboarding--appearance");
    if (await appearanceOnboarding.count() > 0) {
        const skip = appearanceOnboarding.getByText("跳过，开始使用", { exact: true }).first();
        if (await skip.isVisible().catch(() => false)) {
            await skip.click();
            await appearanceOnboarding.waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
        }
    }
    await targetPage.locator('[data-navigation-view="people"]').first().waitFor({ state: "visible", timeout: 20_000 });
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

async function createPersonViaUi(targetPage, name) {
    const peopleNav = targetPage.locator('[data-navigation-view="people"]').first();
    if (await peopleNav.isVisible().catch(() => false)) await peopleNav.click();
    const create = targetPage.locator(".lvct-people__create").first();
    await create.waitFor({ state: "visible", timeout: 15_000 });
    await create.click();
    const input = targetPage.locator("#lvct-contact-name").first();
    await input.waitFor({ state: "visible", timeout: 15_000 });
    await input.fill(name);
    const submit = targetPage.locator(".lvct-form__actions button.b3-button--primary").first();
    await submit.click();
    const error = targetPage.locator("#lvct-contact-error").first();
    const card = targetPage.locator(".lvct-person-card").filter({ hasText: name }).first();
    await Promise.race([
        error.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {}),
        card.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {}),
    ]);
    await sleep(400);
    if (await error.isVisible().catch(() => false)) {
        return { ok: false, error: (await error.innerText()).trim() };
    }
    if (await card.isVisible().catch(() => false)) {
        return { ok: true };
    }
    throw new Error(`新建联系人「${name}」既未成功也未显示错误`);
}

async function closePersonForm(targetPage) {
    const cancel = targetPage.locator(".lvct-form__actions .b3-button--cancel").first();
    if (await cancel.isVisible().catch(() => false)) await cancel.click();
    await sleep(300);
    const discard = targetPage.locator(".lvct-closeguard button[data-choice='discard']").last();
    if (await discard.isVisible().catch(() => false)) await discard.click();
    await waitUntil(async () => {
        const forms = await targetPage.locator(".lvct-form").count();
        const guards = await targetPage.locator(".lvct-closeguard").count();
        return forms === 0 && guards === 0;
    }, "新建联系人弹窗关闭", 10_000);
}

async function triggerMirror(targetPage, docId) {
    await targetPage.evaluate((id) => {
        const plugin = window.siyuan?.ws?.app?.plugins?.find((entry) => entry?.name === "siyuan-contacts");
        if (typeof plugin?.emitDataChanged === "function") {
            plugin.emitDataChanged({ topics: ["people"], docIds: [id] });
            return;
        }
        window.dispatchEvent(new CustomEvent("lvct-data-changed", {
            detail: { version: 1, sourceId: "rm2-e2e", revision: Date.now(), topics: ["people"], docIds: [id] },
        }));
    }, docId);
    await sleep(1800);
}

async function waitForMutation(predicate, label, timeoutMs = 12_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (mutationRequests.some(predicate)) return;
        await sleep(200);
    }
    throw new Error(`等待写请求超时: ${label}; 已见 ${JSON.stringify(mutationRoutesOf())}`);
}

async function triggerBlockAttrs(targetPage, docId) {
    return targetPage.evaluate(async (id) => {
        const plugin = window.siyuan?.ws?.app?.plugins?.find((entry) => entry?.name === "siyuan-contacts");
        try {
            if (typeof plugin?.savePersonAvatar !== "function") return "blocked:savePersonAvatar unavailable";
            await plugin.savePersonAvatar(id, "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==");
            return "ok";
        } catch (error) {
            return `blocked:${error?.message || error}`;
        }
    }, docId);
}

async function changePhoneViaKernel(avID, docID, phone) {
    const mapped = await post(kernelBaseURL, "/api/av/getAttributeViewItemIDsByBoundIDs", { avID, blockIDs: [docID] });
    if (mapped?.code !== 0) throw new Error(`读取 AV 行映射失败: ${mapped?.msg || mapped?.code}`);
    const data = mapped.data || {};
    let itemID = data.itemIDsByBoundBlockIDs?.[docID] ?? data[docID] ?? "";
    if (Array.isArray(itemID)) itemID = itemID[0] || "";
    if (!itemID) throw new Error("基线联系人 AV 行 ID 未核实");
    const av = await post(kernelBaseURL, "/api/av/getAttributeView", { id: avID });
    if (av?.code !== 0) throw new Error(`读取 AV 字段失败: ${av?.msg || av?.code}`);
    const keyValues = av.data?.av?.keyValues || [];
    const entry = keyValues.find((item) => item?.key?.type === "phone")
        || keyValues.find((item) => String(item?.key?.name || "").includes("电话"));
    const keyID = entry?.key?.id;
    if (!keyID) throw new Error("未找到电话字段 keyID");
    const written = await post(kernelBaseURL, "/api/av/setAttributeViewBlockAttr", {
        avID, keyID, itemID, value: { phone: { content: phone } },
    });
    if (written?.code !== 0) throw new Error(`修改电话失败: ${written?.msg || written?.code}`);
    return { itemID, keyID };
}

async function triggerAttributeView(targetPage, name) {
    return targetPage.evaluate(async (candidate) => {
        try {
            await window.LvContacts.whenReady();
            const person = await window.LvContacts.ensurePerson(candidate, { ref: `rm2-e2e-${candidate}` });
            return `ok:${person?.docId || ""}`;
        } catch (error) {
            return `blocked:${error?.message || error}`;
        }
    }, name);
}

async function runFailureScenario(targetPage, settings, label, mode) {
    console.log(`\n[场景] ${label} (${mode})`);
    clearRequests();
    injection = { mode, notebookId: settings.notebookId };

    const before = mutationRequests.length;
    const formResult = await createPersonViaUi(targetPage, `RM2-${mode}-${Date.now() % 100000}`);
    const afterForm = mutationRequests.length;
    if (formResult.ok) throw new Error(`${label}: 新建联系人意外成功`);
    await closePersonForm(targetPage);

    await triggerMirror(targetPage, settings.baselineDocId);
    await triggerBlockAttrs(targetPage, settings.baselineDocId);
    await triggerAttributeView(targetPage, `RM2-Bridge-${mode}-${Date.now() % 100000}`);
    // 镜像失败后会按 1.5s / 3s 补偿重试；保持注入覆盖整个重试窗口，证明每次仍为零写入。
    await sleep(4600);

    const mutations = mutationRoutesOf();
    if (afterForm !== before || mutations.length > 0) {
        throw new Error(`${label}: 期望零写请求，实际 ${JSON.stringify(mutations)}`);
    }
    console.log(`  PASS 零写请求；表单错误=${JSON.stringify(formResult.error)}`);
    injection = { mode: "none", notebookId: settings.notebookId };
    return formResult.error;
}

function cleanTemporaryRegistryEntry() {
    if (!hostWorkspaceRegistry || !fs.existsSync(hostWorkspaceRegistry)) return;
    if (originalHostRegistry !== null) {
        const currentText = fs.readFileSync(hostWorkspaceRegistry, "utf8");
        if (currentText === originalHostRegistry) return;
    }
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
    let next;
    try {
        next = visit(registry);
    } catch {
        next = registry;
        changed = false;
    }
    if (changed) {
        fs.writeFileSync(hostWorkspaceRegistry, `${JSON.stringify(next, null, 2)}\n`, "utf8");
        console.log("清理 宿主 workspace.json 中隔离工作区条目");
    }
    if (originalHostRegistry !== null && !changed) {
        const afterText = fs.readFileSync(hostWorkspaceRegistry, "utf8");
        if (afterText !== originalHostRegistry) {
            fs.writeFileSync(hostWorkspaceRegistry, originalHostRegistry, "utf8");
            console.log("恢复 宿主 workspace.json 原始内容");
        }
    }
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
}

function removeOwnedRunRoot() {
    if (!fs.existsSync(runRoot)) return;
    if (process.env.RM2_KEEP === "1") {
        console.log(`RM2_KEEP=1 保留隔离工作区: ${runRoot}`);
        return;
    }
    assertOwnedPath(runRoot);
    const normalizedTarget = path.resolve(runRoot);
    const dryRun = spawnSync("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference = 'Stop'; try { $fullPath = [IO.Path]::GetFullPath($env:RM2_TARGET); $allowedRoot = [IO.Path]::GetFullPath('D:\\tmp'); if ($fullPath -eq $allowedRoot -or -not $fullPath.StartsWith(($allowedRoot + [IO.Path]::DirectorySeparatorChar), [StringComparison]::OrdinalIgnoreCase)) { throw '目标越出隔离根' }; Remove-Item -LiteralPath $fullPath -Recurse -Force -WhatIf } catch { Write-Error $_; exit 1 }",
    ], { encoding: "utf8", env: { ...process.env, RM2_TARGET: normalizedTarget } });
    if (dryRun.status !== 0) throw new Error(`隔离目录清理预检失败: ${dryRun.stderr || dryRun.stdout}`);
    for (let attempt = 0; attempt < 5; attempt++) {
        try {
            fs.rmSync(normalizedTarget, { recursive: true, force: false });
            break;
        } catch (error) {
            if (attempt === 4) throw error;
            spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Start-Sleep -Milliseconds 500"], { windowsHide: true });
        }
    }
    console.log("PASS 隔离工作区清理完成，目标已做路径校验与 PowerShell -WhatIf 预检");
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
        if (!authToken) throw new Error("隔离内核未生成 API token");
        console.log(`PASS 隔离 3.9 内核启动 version=${conf.system?.kernelVersion || "unknown"} port=${port}`);
        await post(baseURL, "/api/setting/setBazaar", { trust: true }).catch(() => undefined);
        const enabled = await post(baseURL, "/api/petal/setPetalEnabled", { packageName: PLUGIN_NAME, enabled: true, frontend: "desktop" });
        if (enabled?.code !== 0) throw new Error(`隔离内核启用插件失败: ${enabled?.msg || enabled?.code}`);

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
        await installNotebookInjectionRouter(page);
        await page.addInitScript(() => {
            window.__rm2Unhandled = [];
            window.addEventListener("unhandledrejection", (event) => window.__rm2Unhandled.push(String(event.reason?.stack || event.reason)));
        });
        await openPluginUi(page, baseURL);
        console.log("PASS 真实插件 UI 加载并完成初始化");

        const settings = await readPluginSettings(page);
        if (!settings?.notebookId) throw new Error("未能读取插件设置的 notebookId");
        console.log(`插件锚点 notebook=${settings.notebookId} av=${settings.avId} db=${settings.dbBlockId}`);

        await waitUntil(async () => page.evaluate(async () => {
            try { return await window.LvContacts.whenReady(); } catch { return false; }
        }), "LvContacts bridge whenReady", 30_000);

        clearRequests();
        const baselineName = `RM2基线-${runID.slice(0, 6)}`;
        const baseline = await createPersonViaUi(page, baselineName);
        if (!baseline.ok) throw new Error(`普通本基线联系人创建失败: ${baseline.error}`);
        const baselineDocId = await page.evaluate(async (name) => {
            try {
                const people = await window.LvContacts.searchPeople(name);
                return people?.[0]?.docId || "";
            } catch { return ""; }
        }, baselineName);
        if (!baselineDocId) throw new Error("基线联系人 docId 未核实");
        settings.baselineDocId = baselineDocId;
        const baselineMutations = mutationRoutesOf();
        if (!baselineMutations.includes("/api/filetree/createDocWithMd")) {
            throw new Error(`普通本基线未观察到建文请求: ${JSON.stringify(baselineMutations)}`);
        }
        const baselineAv = baselineMutations.includes("/api/av/addAttributeViewBlocks") || baselineMutations.includes("/api/transactions");
        if (!baselineAv) throw new Error(`普通本基线未观察到属性视图写入: ${JSON.stringify(baselineMutations)}`);
        console.log(`PASS 普通本确认后可写 baselineDoc=${baselineDocId} routes=${JSON.stringify(baselineMutations)}`);

        clearRequests();
        await changePhoneViaKernel(settings.avId, baselineDocId, `139${String(Date.now()).slice(-8)}`);
        await sleep(400);
        clearRequests();
        await triggerMirror(page, baselineDocId);
        await waitForMutation((item) => ["/api/block/insertBlock", "/api/block/updateBlock", "/api/attr/setBlockAttrs"].includes(item.route),
            "普通本镜像块写入");
        console.log(`PASS 普通本镜像可写 routes=${JSON.stringify(mutationRoutesOf())}`);

        clearRequests();
        const blockAttrsResult = await triggerBlockAttrs(page, baselineDocId);
        await waitForMutation((item) => item.route === "/api/attr/setBlockAttrs", "普通本块属性写入");
        console.log(`PASS 普通本块属性可写 result=${blockAttrsResult} routes=${JSON.stringify(mutationRoutesOf())}`);

        clearRequests();
        const avResult = await triggerAttributeView(page, `RM2-Bridge-OK-${runID.slice(0, 6)}`);
        const avMutations = mutationRoutesOf();
        if (!avMutations.some((route) => route.startsWith("/api/av/") || route === "/api/transactions")) {
            throw new Error(`普通本属性视图未观察到写请求 result=${avResult} routes=${JSON.stringify(avMutations)}`);
        }
        console.log(`PASS 普通本属性视图可写 result=${avResult} routes=${JSON.stringify(avMutations)}`);

        const evidence = [];
        evidence.push(await runFailureScenario(page, settings, "3.9 锁定加密本", "locked"));
        evidence.push(await runFailureScenario(page, settings, "3.9 已解锁加密本", "unlocked"));
        evidence.push(await runFailureScenario(page, settings, "目标笔记本身份不明", "missing"));
        evidence.push(await runFailureScenario(page, settings, "目标笔记本身份重复", "duplicate"));
        evidence.push(await runFailureScenario(page, settings, "笔记本清单检查超时", "timeout"));
        evidence.push(await runFailureScenario(page, settings, "笔记本清单读异常", "read-error"));

        const unhandled = await page.evaluate(() => window.__rm2Unhandled || []);
        if (unhandled.length > 0) throw new Error(`页面存在未处理 Promise 拒绝: ${JSON.stringify(unhandled)}`);
        if (pageErrors.length > 0) throw new Error(`页面存在未捕获异常: ${JSON.stringify(pageErrors)}`);

        console.log("\nPASS RM2 真实插件 UI 隔离写前准入 E2E 全部通过");
        console.log(`EVIDENCE 场景错误文案: ${JSON.stringify(evidence)}`);
    } catch (error) {
        setupFailure = error;
        throw error;
    } finally {
        if (browserContext) {
            await browserContext.close().catch((error) => console.error(`浏览器关闭失败: ${error?.message || error}`));
        }
        await stopKernel(baseURL);
        try { cleanTemporaryRegistryEntry(); } catch (error) { console.error(`宿主 registry 清理失败: ${error?.message || error}`); }
        try { removeOwnedRunRoot(); } catch (error) { console.error(`隔离目录清理失败: ${error?.message || error}`); }
        if (setupFailure) console.error(`总结: ${setupFailure?.stack || setupFailure}`);
    }
}

main().catch((error) => {
    console.error(`RM2 real plugin UI admission E2E failed: ${error?.stack || error}`);
    process.exitCode = 1;
});
