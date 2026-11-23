/**
 * 小驴人脉（siyuan-contacts）隔离式全真实思源浏览器 E2E 验收脚本
 * 
 * 符合 channel/live-acceptance 与 step 124 终放行契约：
 * 1) 桌面 0 态纯 Playwright 真点小驴罗盘与「人脉」磁贴打开工作台，测向导初始化/新建联系人/保存回读与组织视图切换；
 * 2) 390×844 访问原生移动前端 /stage/build/mobile/ 验证移动端全屏面板可见；
 * 3) 经真实思源内核 /api/setting/setAppearance 执行深浅双色主题切换，核验背景色变化；
 * 4) 全程三类错误（pageErrors, unhandledRejections, consoleErrors）严格为 0。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const PLUGIN_NAME = "siyuan-contacts";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = path.join(ROOT, "dist");
const ARTIFACT_DIR = path.join(ROOT, "output", "e2e-isolated");
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

function resolveKernel() {
    const candidates = [
        "D:\\RJ\\SiYuan\\resources\\kernel\\SiYuan-Kernel.exe",
        "D:\\biji\\SiYuan\\resources\\kernel\\SiYuan-Kernel.exe",
        path.join(process.env.ProgramFiles || "C:\\Program Files", "SiYuan", "resources", "kernel", "SiYuan-Kernel.exe"),
    ];
    const kernel = candidates.find((c) => fs.existsSync(c));
    if (!kernel) throw new Error("未找到本地 SiYuan-Kernel.exe");
    const appDir = path.resolve(path.dirname(kernel), "..");
    return { kernel, appDir };
}

const FORBIDDEN_PORTS = new Set([6806, 43919]);

async function choosePort() {
    const port = await new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.once("error", reject);
        srv.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
            const p = srv.address().port;
            srv.close((err) => (err ? reject(err) : resolve(p)));
        });
    });
    if (FORBIDDEN_PORTS.has(port)) return choosePort();
    return port;
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(predicate, label, timeoutMs = 60000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            if (await predicate()) return;
        } catch {}
        await pause(150);
    }
    throw new Error(`等待超时 [${timeoutMs}ms]: ${label}`);
}

async function main() {
    console.log("🚀 [E2E Isolated] 启动小驴人脉隔离式全真实浏览器端到端走查...");

    const { kernel, appDir } = resolveKernel();
    const port = await choosePort();
    const baseURL = `http://127.0.0.1:${port}`;
    const workspace = path.join(os.tmpdir(), `siyuan-contacts-e2e-${randomUUID()}`);
    fs.mkdirSync(path.join(workspace, "data"), { recursive: true });
    fs.mkdirSync(path.join(workspace, "conf"), { recursive: true });

    // 复制构建产物至插件目录
    const pluginTarget = path.join(workspace, "data", "plugins", PLUGIN_NAME);
    fs.mkdirSync(path.dirname(pluginTarget), { recursive: true });
    fs.cpSync(DIST, pluginTarget, { recursive: true });

    // 预写入 petals.json 确保内核启动即识别并激活插件
    const manifest = JSON.parse(fs.readFileSync(path.join(DIST, "plugin.json"), "utf8"));
    const petalsPath = path.join(workspace, "data", "storage", "petal", "petals.json");
    const petals = [
        {
            name: PLUGIN_NAME,
            displayName: manifest.displayName?.["zh-CN"] || manifest.displayName?.default || "小驴人脉",
            version: manifest.version || "0.7.14",
            enabled: true,
            incompatible: false,
            disabledInPublish: true,
            userDisabledInPublish: false,
            disallowInstall: false,
            js: "",
            css: "",
            i18n: null,
            kernel: { js: "", existed: true, incompatible: false },
        },
    ];
    fs.mkdirSync(path.dirname(petalsPath), { recursive: true });
    fs.writeFileSync(petalsPath, JSON.stringify(petals, null, "\t"));

    let kernelProc = null;
    let browser = null;
    let token = "";

    async function kernelApi(route, body = {}) {
        const res = await fetch(`${baseURL}${route}`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Token ${token}` } : {}),
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
        });
        return res.json();
    }

    try {
        // 1. 拉起隔离思源内核
        console.log(`📦 [1/4] 启动隔离内核 (端口: ${port}, 工作区: ${workspace})...`);
        kernelProc = spawn(kernel, [
            "--workspace", workspace,
            "serve",
            "--wd", appDir,
            "--port", String(port),
            "--lang", "zh_CN",
        ], {
            stdio: "ignore",
            windowsHide: true,
            env: { ...process.env, SIYUAN_WORKSPACE_PATH: workspace },
        });

        await waitUntil(async () => {
            const boot = await fetch(`${baseURL}/api/system/bootProgress`, { method: "POST" })
                .then((r) => r.json())
                .catch(() => null);
            return Boolean(boot?.code === 0 && boot.data?.progress >= 100);
        }, "等待内核完全启动并加载就绪", 60000);

        const confPath = path.join(workspace, "conf", "conf.json");
        await waitUntil(() => fs.existsSync(confPath), "读取 conf.json", 10000);
        const conf = JSON.parse(fs.readFileSync(confPath, "utf8"));
        token = conf.api?.token || conf.accessAuthCode || "";
        console.log(`🔑 内核已就绪，Token: ${token.slice(0, 6)}...`);

        // 设置集市信任并激活插件（包含 desktop 与 mobile 前端）
        await kernelApi("/api/setting/setBazaar", { trust: true });
        await kernelApi("/api/petal/setPetalEnabled", { packageName: PLUGIN_NAME, enabled: true, frontend: "desktop" });
        await kernelApi("/api/petal/setPetalEnabled", { packageName: PLUGIN_NAME, enabled: true, frontend: "mobile" });

        // 2. 加载 Playwright 并启动 Chromium
        console.log("🌐 [2/4] 启动真实 Chromium 浏览器并连接桌面端...");
        const pwModuleUrl = pathToFileURL("D:/思源插件/小驴管家/node_modules/playwright/index.mjs").href;
        const { chromium } = await import(pwModuleUrl);

        browser = await chromium.launch({
            channel: "chrome",
            headless: true,
        }).catch(() => chromium.launch({ headless: true }));

        const ctx = await browser.newContext({
            viewport: { width: 1440, height: 900 },
            locale: "zh-CN",
        });

        const pageErrors = [];
        const consoleErrors = [];

        const page = await ctx.newPage();

        await page.addInitScript(() => {
            window.__unhandledRejections = [];
            window.addEventListener("unhandledrejection", (event) => {
                window.__unhandledRejections.push(String(event.reason?.stack || event.reason?.message || event.reason));
            });
        });

        page.on("pageerror", (e) => pageErrors.push(`[desktop-pageerror] ${String(e)}`));
        page.on("console", (msg) => {
            if (msg.type() === "error") {
                const text = msg.text();
                if (!text.includes("bazaar") && !text.includes("favicon") && !text.includes("checkUpdate") && !text.includes("net::ERR")) {
                    consoleErrors.push(`[desktop-console] ${text}`);
                }
            }
        });

        const desktopUrl = `${baseURL}/stage/build/desktop/`;
        await page.goto(desktopUrl, { waitUntil: "domcontentloaded", timeout: 35000 });
        await page.addStyleTag({ content: "#message, #tempMessage { pointer-events: none !important; }" });

        // 等待思源主工具栏与插件加载完成
        await page.locator("#toolbar").first().waitFor({ state: "attached", timeout: 25000 });
        await pause(2000);
        const diag = await page.evaluate(() => {
            return {
                hasLvContacts: Boolean(window.LvContacts),
                hasSiyuan: Boolean(window.siyuan),
                siyuanKeys: window.siyuan ? Object.keys(window.siyuan) : [],
                plugins: window.siyuan?.ws?.app?.plugins?.map(p => p.name) || [],
                topbar: Boolean(document.querySelector("#toolbar")),
            };
        });
        console.log("Browser diagnostics:", diag);

        await waitUntil(async () => {
            return page.evaluate(() => {
                return Boolean(window.LvContacts && (window.LvContacts.protocol === 2 || window.LvContacts.protocol === 1));
            });
        }, "等待 siyuan-contacts 插件加载完成", 30000);

        // -------------------------------------------------------------
        // Step 1: 桌面0态纯 Playwright 真点罗盘与「人脉」磁贴开工作台
        // -------------------------------------------------------------
        console.log("📍 [3/4] 执行 Step 1: 桌面0态纯 Playwright 真点罗盘与「人脉」磁贴打开工作台...");

        // 验证初始0态下工作台未打开
        const initialWorkbenchCount = await page.locator(".lvct-tab-root, .lvct-workbench").count();
        assert.equal(initialWorkbenchCount, 0, "桌面初始0态下工作台页签必须未打开 (count === 0)");

        // 真实点击思源顶栏的小驴罗盘入口
        const launchpadBtn = page.locator('#lvLaunchpadDesktopEntry, #toolbar [aria-label*="小驴罗盘"]').first();
        await launchpadBtn.waitFor({ state: "visible", timeout: 15000 });
        await launchpadBtn.click();

        // 等待罗盘浮层弹出并定位「人脉」磁贴
        const popover = page.locator('#lv-desktop-launchpad-popover');
        await popover.waitFor({ state: "visible", timeout: 10000 });
        const contactsTile = popover.locator('.lv-pop-tile').filter({ hasText: "人脉" }).first();
        await contactsTile.waitFor({ state: "visible", timeout: 5000 });
        await contactsTile.click();

        // 验证点击罗盘后工作台成功打开挂载
        const workbenchLoc = page.locator('.lvct-tab-root, .lvct-workbench').first();
        await workbenchLoc.waitFor({ state: "attached", timeout: 20000 });
        assert.ok((await page.locator('.lvct-tab-root, .lvct-workbench').count()) >= 1, "点击小驴罗盘人脉磁贴后工作台必须成功挂载打开");
        await page.screenshot({ path: path.join(ARTIFACT_DIR, "01-launchpad-opened-workbench.png") });

        // 处理向导初始化（全新空库进入向导）
        const hasWizard = await page.evaluate(() => Boolean(document.querySelector(".lvct-wizard")));
        if (hasWizard) {
            console.log("  📝 检测到向导初始化界面，执行一键快速初始化...");
            const ctaBtn = page.locator('.lvct-wizard__cta').first();
            await ctaBtn.waitFor({ state: "visible", timeout: 10000 });
            await ctaBtn.click();
            await page.locator('.lvct-dash, .lvct-workbench__body').first().waitFor({ state: "visible", timeout: 20000 });
        }

        // 测试新建联系人流程
        console.log("  👤 测试新建联系人与保存回读...");
        const peopleNav = page.locator('[data-navigation-view="people"]').first();
        await peopleNav.waitFor({ state: "visible", timeout: 10000 });
        await peopleNav.click();

        const createPersonBtn = page.locator('.lvct-people__create').first();
        await createPersonBtn.waitFor({ state: "visible", timeout: 10000 });
        await createPersonBtn.click();

        const nameInput = page.locator('.lvct-form input[placeholder*="姓名"], .lvct-form input[type="text"]').first();
        await nameInput.waitFor({ state: "visible", timeout: 10000 });
        await nameInput.fill("王浩然");

        const phoneInput = page.locator('.lvct-form input[type="tel"]').first();
        if (await phoneInput.count() > 0) {
            await phoneInput.fill("13800138000");
        }

        const savePersonBtn = page.locator('.lvct-form__actions button.b3-button--primary').first();
        await savePersonBtn.waitFor({ state: "visible", timeout: 5000 });
        await savePersonBtn.click();

        // 验证卡片出现在名册并回读
        const personCard = page.locator('.lvct-person-card').filter({ hasText: "王浩然" }).first();
        await personCard.waitFor({ state: "visible", timeout: 15000 });
        assert.ok(await personCard.isVisible(), "新建的联系人「王浩然」必须在名册卡片中真实呈现");
        await page.screenshot({ path: path.join(ARTIFACT_DIR, "02-created-person-card.png") });

        // 测试组织视图切换
        console.log("  🏢 测试组织视图切换与加载...");
        const orgsNav = page.locator('[data-navigation-view="orgs"]').first();
        await orgsNav.waitFor({ state: "visible", timeout: 10000 });
        await orgsNav.click();

        const orgsView = page.locator('.lvct-orgs-view').first();
        await orgsView.waitFor({ state: "visible", timeout: 15000 });
        assert.ok(await orgsView.isVisible(), "切换组织视图后 .lvct-orgs-view 必须真实呈现");
        await page.screenshot({ path: path.join(ARTIFACT_DIR, "03-orgs-view.png") });

        // -------------------------------------------------------------
        // Step 2: 390×844 原生 /stage/build/mobile/ 可见
        // -------------------------------------------------------------
        console.log("📱 [3/4] 执行 Step 2: 390×844 原生移动前端 (/stage/build/mobile/) 验证...");

        const mobilePage = await ctx.newPage();
        await mobilePage.setViewportSize({ width: 390, height: 844 });
        await mobilePage.addInitScript(() => {
            window.__unhandledRejections = [];
            window.addEventListener("unhandledrejection", (event) => {
                window.__unhandledRejections.push(String(event.reason?.stack || event.reason?.message || event.reason));
            });
        });
        mobilePage.on("pageerror", (e) => pageErrors.push(`[mobile-pageerror] ${String(e)}`));
        mobilePage.on("console", (msg) => {
            if (msg.type() === "error") {
                const text = msg.text();
                if (!text.includes("bazaar") && !text.includes("favicon") && !text.includes("checkUpdate") && !text.includes("net::ERR")) {
                    consoleErrors.push(`[mobile-console] ${text}`);
                }
            }
        });

        const mobileUrl = `${baseURL}/stage/build/mobile/`;
        await mobilePage.goto(mobileUrl, { waitUntil: "domcontentloaded", timeout: 35000 });
        await mobilePage.addStyleTag({ content: "#message, #tempMessage { pointer-events: none !important; }" });

        // 等待移动端插件就绪
        await pause(2000);
        const mobileDiag = await mobilePage.evaluate(() => {
            return {
                hasLvContacts: Boolean(window.LvContacts),
                plugins: window.siyuan?.ws?.app?.plugins?.map((p) => p.name) || [],
                hasMobileTopBar: Boolean(document.querySelector("#toolbar, #mobileTopBar, #barPlugins")),
                siyuanMobile: Boolean(window.siyuan?.mobile),
            };
        });
        console.log("  📱 Mobile diagnostics:", mobileDiag);

        await waitUntil(async () => {
            return mobilePage.evaluate(() => {
                return Boolean(window.LvContacts);
            });
        }, "移动端插件加载就绪", 30000);

        const isMobileMode = await mobilePage.evaluate(() => {
            const p = window.siyuan?.ws?.app?.plugins?.find((x) => x.name === "siyuan-contacts");
            return Boolean(p?.isMobile);
        });
        assert.ok(isMobileMode, "原生移动前端下插件必须激活 isMobile===true 移动端分支");

        // 在移动端打开工作台面板
        await mobilePage.evaluate(() => {
            const p = window.siyuan?.ws?.app?.plugins?.find((x) => x.name === "siyuan-contacts");
            p?.openWorkbench?.();
        });

        const mobilePanel = mobilePage.locator(".lvct-mobile-dialog, .lvct-dialog, .lvct-workbench").first();
        await mobilePanel.waitFor({ state: "visible", timeout: 15000 });
        const mobileBox = await mobilePanel.boundingBox();
        assert.ok(
            mobileBox && mobileBox.width > 0 && mobileBox.height > 0,
            `390×844 原生移动端下工作台必须真实可见且尺寸有界 (width=${mobileBox?.width}, height=${mobileBox?.height})`,
        );
        await mobilePage.screenshot({ path: path.join(ARTIFACT_DIR, "04-mobile-workbench.png") });

        const mobileUnhandled = await mobilePage.evaluate(() => window.__unhandledRejections || []);
        assert.equal(mobileUnhandled.length, 0, `移动端未处理 Promise 拒绝必须为 0: ${JSON.stringify(mobileUnhandled)}`);
        await mobilePage.close();

        // -------------------------------------------------------------
        // Step 3: 真实 setAppearance 深浅切双背景变化
        // -------------------------------------------------------------
        console.log("🎨 [3/4] 执行 Step 3: 真实 setAppearance 深浅双色主题切换与背景变化...");

        // 切至深色主题 (mode: 1)
        await kernelApi("/api/setting/setAppearance", { mode: 1, modeOS: false });
        await waitUntil(async () => {
            return page.evaluate(() => {
                return document.body.classList.contains("b3-theme-dark") ||
                       document.body.classList.contains("body--dark") ||
                       document.documentElement.getAttribute("data-theme-mode") === "dark" ||
                       document.documentElement.classList.contains("dark");
            });
        }, "等待切换至深色主题", 15000);
        await pause(800);

        const darkBodyBg = await page.evaluate(() => window.getComputedStyle(document.body).backgroundColor);
        await page.screenshot({ path: path.join(ARTIFACT_DIR, "05-theme-dark.png") });

        // 切至浅色主题 (mode: 0)
        await kernelApi("/api/setting/setAppearance", { mode: 0, modeOS: false });
        await waitUntil(async () => {
            return page.evaluate(() => {
                return !document.body.classList.contains("b3-theme-dark") &&
                       !document.body.classList.contains("body--dark") &&
                       (document.documentElement.getAttribute("data-theme-mode") === "light" ||
                        !document.documentElement.classList.contains("dark"));
            });
        }, "等待切换至浅色主题", 15000);
        await pause(800);

        const lightBodyBg = await page.evaluate(() => window.getComputedStyle(document.body).backgroundColor);
        await page.screenshot({ path: path.join(ARTIFACT_DIR, "06-theme-light.png") });

        assert.notEqual(darkBodyBg, lightBodyBg, `深色模式背景 (${darkBodyBg}) 与浅色模式背景 (${lightBodyBg}) 必须发生真实变化`);
        console.log(`  🌈 主题切换验证通过: 深色背景 = ${darkBodyBg}, 浅色背景 = ${lightBodyBg}`);

        // -------------------------------------------------------------
        // 检查三类错误全量归零
        // -------------------------------------------------------------
        console.log("🔍 [4/4] 校验三类全局运行时错误是否全量归零...");
        const desktopUnhandled = await page.evaluate(() => window.__unhandledRejections || []);

        assert.equal(pageErrors.length, 0, `真实桌面运行期 pageerror 必须为 0: ${JSON.stringify(pageErrors)}`);
        assert.equal(desktopUnhandled.length, 0, `真实桌面运行期 unhandledrejection 必须为 0: ${JSON.stringify(desktopUnhandled)}`);
        assert.equal(consoleErrors.length, 0, `真实桌面运行期 console.error 必须为 0: ${JSON.stringify(consoleErrors)}`);

        console.log("\n✅ [E2E Isolated] 全部 3 项硬核走查 100% 通过！");
        console.log(`  📸 截图保存目录: ${ARTIFACT_DIR}`);
    } finally {
        if (browser) {
            try { await browser.close(); } catch {}
        }
        if (kernelProc) {
            try {
                await kernelApi("/api/system/exit", { force: true }).catch(() => null);
                kernelProc.kill("SIGKILL");
            } catch {}
        }
        try { fs.rmSync(workspace, { recursive: true, force: true }); } catch {}
    }
}

main().catch((err) => {
    console.error("\n❌ [E2E Isolated] 测试失败:", err);
    process.exit(1);
});
