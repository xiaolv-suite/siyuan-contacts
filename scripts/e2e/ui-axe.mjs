/**
 * W5-A2：contacts 隔离 axe 审计入口。
 * 复用 ui-smoke.mjs 的 Vite + Chrome raw CDP 隔离环境（不连接用户内核），
 * 通过 Page.addScriptToEvaluateOnNewDocument 注入 axe-core，在桌面 1280×900 与
 * 移动 390×844 的浅色/深色主题下扫描真实 Svelte 生产组件；critical/serious 必须为 0。
 */
import { createServer } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { spawn } from "node:child_process";
import { hostBaselinePlugin } from "./host-baseline.mjs";
import { readBrowserDebuggingPort, removeIsolatedBrowserProfile, stopIsolatedBrowser } from "./browser-cleanup.mjs";

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve("axe-core/axe.min.js");
const AXE_SOURCE = readFileSync(AXE_PATH, "utf8");
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);
const SCENARIO_COUNT = 5;
const PASS_TIMEOUT_MS = Number(process.env.LVCT_AXE_TIMEOUT_MS) || 120000;
const root = resolve(import.meta.dirname, "../..");
const browserPath = [
    process.env.LVCT_TEST_BROWSER,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe") : undefined,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
].find((candidate) => candidate && existsSync(candidate));
if (!browserPath) throw new Error("未找到 Chrome 浏览器（严禁使用 Edge），请用 LVCT_TEST_BROWSER 指定 Chrome/Chromium 路径");

const passes = [
    { name: "desktop-light", width: 1280, height: 900, mobile: false, theme: "light" },
    { name: "desktop-dark", width: 1280, height: 900, mobile: false, theme: "dark" },
    { name: "mobile-light", width: 390, height: 844, mobile: true, theme: "light" },
    { name: "mobile-dark", width: 390, height: 844, mobile: true, theme: "dark" },
];

async function waitForReport(call, pass) {
    const deadline = Date.now() + PASS_TIMEOUT_MS;
    await new Promise((resolveWait) => setTimeout(resolveWait, 300));
    while (Date.now() < deadline) {
        try {
            const reply = await call("Runtime.evaluate", {
                expression: "JSON.stringify(window.__axeReport || null)",
                returnByValue: true,
            });
            const value = reply.result?.value;
            if (typeof value === "string" && value !== "null") return JSON.parse(value);
        } catch {
            /* 新导航上下文尚未就绪时继续轮询 */
        }
        await new Promise((resolveWait) => setTimeout(resolveWait, 150));
    }
    throw new Error(`axe 审计超时：${pass.name}`);
}

async function runAxeAudit() {
    const profile = mkdtempSync(join(tmpdir(), "lvct-ui-"));
    const server = await createServer({
        configFile: false, root, publicDir: false,
        cacheDir: join(profile, "vite-cache"),
        resolve: { alias: { siyuan: resolve(root, "scripts/e2e/ui/siyuan-mock.js") } },
        plugins: [svelte(), hostBaselinePlugin()],
        server: {
            host: "127.0.0.1",
            port: Number(process.env.LVCT_E2E_PORT || 0),
            strictPort: Number(process.env.LVCT_E2E_PORT) > 0,
            open: false,
            hmr: false,
        },
    });
    let browser;
    let debuggerSocket;
    let requestBrowserClose;
    let blockedScenarios = 0;
    let scannedScenarios = 0;
    let fatal = false;
    try {
        await server.listen();
        const address = server.httpServer.address();
        console.log(`axe 审计隔离临时目录：${profile}`);
        browser = spawn(browserPath, [
            "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-extensions",
            "--no-sandbox", "--disable-dev-shm-usage",
            "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
        ], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
        let chromeStartupError = "";
        browser.stderr?.on("data", (chunk) => { chromeStartupError += chunk.toString(); });
        let debugPort;
        for (let attempt = 0; attempt < 100; attempt += 1) {
            debugPort = readBrowserDebuggingPort(profile);
            if (debugPort) break;
            await new Promise((resolveWait) => setTimeout(resolveWait, 100));
        }
        if (!debugPort) throw new Error("浏览器调试端口未启动" + (chromeStartupError ? `：${chromeStartupError.slice(0, 300)}` : ""));
        const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((response) => response.json());
        const page = targets.find((target) => target.type === "page");
        if (!page) throw new Error("未找到隔离测试页面");
        debuggerSocket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolveOpen, rejectOpen) => {
            debuggerSocket.addEventListener("open", resolveOpen, { once: true });
            debuggerSocket.addEventListener("error", rejectOpen, { once: true });
        });
        let nextId = 0;
        const pending = new Map();
        const browserConsole = [];
        debuggerSocket.addEventListener("message", ({ data }) => {
            const reply = JSON.parse(data);
            if (reply.method === "Runtime.exceptionThrown") {
                browserConsole.push("EXCEPTION " + JSON.stringify(reply.params.exceptionDetails).slice(0, 300));
                return;
            }
            if (reply.method === "Runtime.consoleAPICalled") {
                browserConsole.push(reply.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" "));
                return;
            }
            const complete = pending.get(reply.id);
            if (complete) { pending.delete(reply.id); complete(reply); }
        });
        const call = (method, params = {}) => new Promise((resolveCall, rejectCall) => {
            const id = ++nextId;
            pending.set(id, (reply) => reply.error ? rejectCall(new Error(reply.error.message)) : resolveCall(reply.result));
            debuggerSocket.send(JSON.stringify({ id, method, params }));
        });
        requestBrowserClose = () => call("Browser.close");
        await call("Runtime.enable");
        await call("Page.enable");
        await call("Page.addScriptToEvaluateOnNewDocument", { source: AXE_SOURCE });
        for (const pass of passes) {
            await call("Emulation.setDeviceMetricsOverride", {
                width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: pass.mobile,
            });
            await call("Page.navigate", {
                url: `http://127.0.0.1:${address.port}/scripts/e2e/ui/axe.html?theme=${pass.theme}&mobile=${pass.mobile ? "1" : "0"}`,
            });
            const report = await waitForReport(call, pass);
            if (report.fatal) {
                fatal = true;
                console.log(`[${pass.name}] FAIL 审计页面异常：${report.fatal}`);
                continue;
            }
            if (!Array.isArray(report.scenarios) || report.scenarios.length !== SCENARIO_COUNT) {
                fatal = true;
                console.log(`[${pass.name}] FAIL 场景数量不符：${report.scenarios?.length ?? "?"} / ${SCENARIO_COUNT}`);
                continue;
            }
            console.log(`[${pass.name}] ${report.width}×${report.height} theme=${report.theme} scenarios=${report.scenarios.length}`);
            for (const scenario of report.scenarios) {
                const blocking = scenario.violations.filter((violation) => BLOCKING_IMPACTS.has(violation.impact));
                const nonBlocking = scenario.violations.filter((violation) => !BLOCKING_IMPACTS.has(violation.impact));
                scannedScenarios += 1;
                if (blocking.length === 0) {
                    console.log(`  PASS ${scenario.name}: critical/serious=0 (non-blocking ${nonBlocking.length})`);
                    continue;
                }
                blockedScenarios += 1;
                console.log(`  FAIL ${scenario.name}: critical/serious=${blocking.length} (non-blocking ${nonBlocking.length})`);
                for (const violation of blocking) {
                    console.log(`    [axe:${violation.impact}] ${violation.id}: ${violation.help} (${violation.nodes.length} node(s))`);
                    for (const node of violation.nodes.slice(0, 4)) {
                        console.log(`      target: ${node.target}`);
                        console.log(`      html: ${node.html.slice(0, 200)}`);
                    }
                }
            }
        }
        const expected = passes.length * SCENARIO_COUNT;
        console.log(`axe-core audit: ${blockedScenarios} blocked scenario(s), ${scannedScenarios}/${expected} scenarios scanned (critical/serious must be 0)`);
        if (blockedScenarios > 0 || scannedScenarios !== expected) {
            if (browserConsole.length > 0) {
                console.log("--- 浏览器 console 尾部 ---");
                console.log(browserConsole.slice(-20).join("\n"));
            }
            process.exitCode = 1;
        }
        if (fatal) process.exitCode = 1;
    } finally {
        let browserStopped = false;
        try {
            await stopIsolatedBrowser(browser, { requestClose: requestBrowserClose });
            browserStopped = true;
        } catch (error) {
            console.error("隔离浏览器停止失败，保留本轮临时目录：", profile, error);
            process.exitCode = 1;
        } finally {
            debuggerSocket?.close();
        }
        try {
            if (profile && browserStopped) await removeIsolatedBrowserProfile(profile);
        } catch (error) {
            console.error("隔离浏览器临时目录清理失败：", profile, error);
            process.exitCode = 1;
        } finally {
            await server.close();
        }
    }
}

await runAxeAudit();
