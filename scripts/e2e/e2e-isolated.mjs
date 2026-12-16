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
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    loadSharedSandbox,
    launchVerifiedSandboxBrowser,
    runInVerifiedHermeticSandbox,
} from "./hermetic-sandbox-runner.mjs";

const PLUGIN_NAME = "siyuan-contacts";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = path.join(ROOT, "dist");
const ARTIFACT_DIR = path.join(ROOT, "output", "e2e-isolated");
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

function resolveExternalInjection(expectedPluginId) {
    const names = ["XIAOLV_E2E_WORKSPACE", "XIAOLV_E2E_PORT", "XIAOLV_E2E_RUN_ID", "XIAOLV_E2E_PLUGIN_ID", "XIAOLV_E2E_TOKEN"];
    const supplied = names.some((name) => process.env[name]);
    if (process.env.XIAOLV_E2E_EXTERNAL !== "1") {
        if (supplied) throw new Error("[E2E-INJECTION-FAIL-CLOSED] Partial shared E2E injection is not allowed");
        return null;
    }
    const workspace = process.env.XIAOLV_E2E_WORKSPACE;
    const port = Number(process.env.XIAOLV_E2E_PORT);
    const runId = process.env.XIAOLV_E2E_RUN_ID;
    const pluginId = process.env.XIAOLV_E2E_PLUGIN_ID;
    const token = process.env.XIAOLV_E2E_TOKEN || "";
    if (!workspace || !path.isAbsolute(workspace) || !Number.isInteger(port) || port < 1024 || port > 65535 ||
        !runId || !/^[A-Za-z0-9._-]+$/.test(runId) || pluginId !== expectedPluginId || !token) {
        throw new Error("[E2E-INJECTION-FAIL-CLOSED] Invalid shared workspace/port/run identity");
    }
    const markerPath = path.join(workspace, ".xiaolv-sandbox.json");
    if (!fs.existsSync(workspace) || fs.lstatSync(workspace).isSymbolicLink() ||
        !fs.existsSync(markerPath) || fs.lstatSync(markerPath).isSymbolicLink()) {
        throw new Error("[E2E-INJECTION-FAIL-CLOSED] Shared workspace or safety marker is missing/redirected");
    }
    const canonical = fs.realpathSync(workspace);
    const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
    if (marker?.marker !== "xiaolv-wave0-sandbox" || marker?.pluginId !== expectedPluginId ||
        marker?.runId !== runId || Number(marker?.port) !== port ||
        path.resolve(marker?.canonicalRealpath || "").toLowerCase() !== canonical.toLowerCase()) {
        throw new Error("[E2E-INJECTION-FAIL-CLOSED] Shared workspace marker identity mismatch");
    }
    return { workspace: canonical, port, runId, token, runsRoot: path.join(canonical, ".subruns") };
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

async function prepareContactsWorkspace(run) {
    const workspace = run.wsDir;
    const pluginTarget = path.join(workspace, "data", "plugins", PLUGIN_NAME);
    fs.mkdirSync(path.dirname(pluginTarget), { recursive: true });
    fs.cpSync(DIST, pluginTarget, { recursive: true });

    const manifest = JSON.parse(fs.readFileSync(path.join(DIST, "plugin.json"), "utf8"));
    const petalsPath = path.join(workspace, "data", "storage", "petal", "petals.json");
    const petals = [
        {
            name: PLUGIN_NAME,
            displayName: manifest.displayName?.["zh-CN"] || manifest.displayName?.default || "小驴人脉",
            version: manifest.version || "2026.12.1",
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
}

async function main() {
    console.log("🚀 [E2E Isolated] 启动小驴人脉隔离式全真实浏览器端到端走查 (hermetic-sandbox-runner)...");

    const shared = await loadSharedSandbox();
    const injection = resolveExternalInjection(PLUGIN_NAME);
    shared.assertValidPort(injection?.port ?? 32000);
    const hostSnapshotBefore = shared.captureHostConfigHashes();
    console.log("🔒 [Isolation] 宿主配置基线 SHA-256:", {
        workspaceSha: hostSnapshotBefore.workspaceJson,
        portSha: hostSnapshotBefore.portJson,
    });

    const { hostAfter } = await runInVerifiedHermeticSandbox(
        {
            ...(injection ? { workspacePath: injection.workspace, port: injection.port, runId: injection.runId } : {}),
            ...(!injection ? { runId: `contacts-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` } : {}),
            timeoutMs: 60000,
            prepareWorkspace: prepareContactsWorkspace,
            shared,
        },
        async ({
            run,
            kernel,
            markBrowserLaunchStarted,
            markBrowserRegistrationComplete,
            markBrowserUnverified,
            markBrowserCloseError,
            registerBrowserPid,
        }) => {
            const baseURL = run.baseURL;
            const workspace = run.wsDir;
            let token = "";
            let ctx = null;
            let bodyFailed = false;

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
                console.log(`📦 [1/4] ${run.external ? "编排器沙箱已附着" : "沙箱已就绪并独占核验"} (pid=${kernel?.pid ?? "external"}, port=${run.port}, ws=${workspace})...`);

                await waitUntil(async () => {
                    const boot = await fetch(`${baseURL}/api/system/bootProgress`, { method: "POST" })
                        .then((r) => r.json())
                        .catch(() => null);
                    return Boolean(boot?.code === 0 && boot.data?.progress >= 100);
                }, "等待内核完全启动并加载就绪", 60000);

                const confPath = path.join(workspace, "conf", "conf.json");
                await waitUntil(() => fs.existsSync(confPath), "读取 conf.json", 10000);
                const conf = JSON.parse(fs.readFileSync(confPath, "utf8"));
                token = injection?.token || conf.api?.token || conf.accessAuthCode || "";
                console.log(`🔑 ${run.external ? "编排器思源内核" : "隔离思源内核"}已就绪，认证配置完成`);

                await kernelApi("/api/setting/setBazaar", { trust: true });
                await kernelApi("/api/petal/setPetalEnabled", { packageName: PLUGIN_NAME, enabled: true, frontend: "desktop" });
                await kernelApi("/api/petal/setPetalEnabled", { packageName: PLUGIN_NAME, enabled: true, frontend: "mobile" });

                // 2. 加载 Playwright 并以 CHROME_PATH + 沙箱 browserProfileDir 启动，必须取得唯一受管主 PID 后才允许导航
                console.log("🌐 [2/4] 启动真实 Chrome 并校验沙箱 profile 唯一受管浏览器 PID...");
                const { chromium } = shared.loadPlaywright();

                const launched = await launchVerifiedSandboxBrowser({
                    run,
                    shared,
                    chromium,
                    viewport: { width: 1440, height: 900 },
                    locale: "zh-CN",
                    markBrowserLaunchStarted,
                    markBrowserRegistrationComplete,
                    markBrowserUnverified,
                    registerBrowserPid,
                });
                ctx = launched.ctx;
                console.log(`🛡️ 受管 Chrome PID 已核验并登记: mainPid=${launched.mainPid}, all=${JSON.stringify(launched.allPids)}`);

        const pageErrors = [];
        const consoleErrors = [];
        const failedResponses = [];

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
        page.on("response", (res) => {
            if (res.status() >= 400) {
                const url = res.url();
                if (!url.includes("bazaar") && !url.includes("favicon") && !url.includes("checkUpdate")) {
                    failedResponses.push(`[desktop-http-${res.status()}] ${url}`);
                }
            }
        });

        const desktopUrl = `${baseURL}/stage/build/desktop/`;
        await page.goto(desktopUrl, { waitUntil: "domcontentloaded", timeout: 35000 });
        await page.addStyleTag({ content: "#message, #tempMessage, #message *, #tempMessage * { pointer-events: none !important; }" });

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

        // 先在插件工作台打开前关闭思源首次启动外观引导，避免宿主引导被插件全屏面板覆盖后 Playwright 点击被拦截。
        const earlyHostOnboarding = page.locator("section.onboarding.onboarding--appearance");
        if (await earlyHostOnboarding.count() > 0) {
            const earlySkip = earlyHostOnboarding.getByText("跳过，开始使用", { exact: true }).first();
            if (await earlySkip.isVisible().catch(() => false)) {
                console.log("  🧭 预先关闭思源首次启动外观引导，继续隔离插件验收...");
                await earlySkip.evaluate((el) => el.click());
                await earlyHostOnboarding.waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
            }
        }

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

        // 全新隔离内核可能还显示思源自身的首次启动外观引导；只关闭该已识别的 host overlay，避免其遮挡后续真实点击。
        const hostAppearanceOnboarding = page.locator('section.onboarding.onboarding--appearance');
        if (await hostAppearanceOnboarding.count() > 0) {
            const skipHostOnboarding = hostAppearanceOnboarding.getByText("跳过，开始使用", { exact: true }).first();
            if (await skipHostOnboarding.isVisible().catch(() => false)) {
                console.log("  🧭 关闭思源首次启动外观引导，继续隔离插件验收...");
                await skipHostOnboarding.click();
                await hostAppearanceOnboarding.waitFor({ state: "detached", timeout: 10000 });
            }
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
        console.log("  🏢 测试组织视图切换、建组织、加成员与三路防自递归校验...");
        const orgsNav = page.locator('[data-navigation-view="orgs"]').first();
        await orgsNav.waitFor({ state: "visible", timeout: 10000 });
        await orgsNav.click();

        const orgsView = page.locator('.lvct-orgs-view').first();
        await orgsView.waitFor({ state: "visible", timeout: 15000 });
        assert.ok(await orgsView.isVisible(), "切换组织视图后 .lvct-orgs-view 必须真实呈现");

        // 1. 在真实隔离思源中新建组织
        const ORG_NAME = "金雨茂物测试机构";
        const createOrgBtn = orgsView.locator('button.b3-button--primary').filter({ hasText: "新建组织" }).first();
        await createOrgBtn.waitFor({ state: "visible", timeout: 10000 });
        await createOrgBtn.click();

        const orgNameInput = page.locator('#lvct-org-name').first();
        await orgNameInput.waitFor({ state: "visible", timeout: 10000 });
        await orgNameInput.fill(ORG_NAME);

        const submitOrgBtn = page.locator('.lvct-org-profile-editor__footer button.b3-button--primary').first();
        await submitOrgBtn.click();

        const createdOrgCard = orgsView.locator('.lvct-orgs-view__card').filter({ hasText: ORG_NAME }).first();
        await createdOrgCard.waitFor({ state: "visible", timeout: 15000 });
        await createdOrgCard.click();

        // 2. 打开「组织管理弹窗」，真实添加「王浩然」为成员并校验「成员列表」
        const manageOrgBtn = createdOrgCard.locator('button').filter({ hasText: "管理" }).first();
        await manageOrgBtn.click();

        const orgManager = page.locator('.lvct-org-manager').first();
        await orgManager.waitFor({ state: "visible", timeout: 15000 });
        await orgManager.locator('.lvct-org-manager__members').first().waitFor({ state: "visible", timeout: 15000 });

        // 等待组织列表与成员初始加载完成后，再检查是否需要展开添加面板（0 成员时默认自动展开）
        await waitUntil(async () => {
            const text = await orgManager.innerText().catch(() => "");
            const hasSettledState = text.includes("暂无成员") || (await orgManager.locator('.lvct-org-manager__member-list').count()) > 0 || text.includes("成员读取失败");
            return hasSettledState && !text.includes("正在加载成员") && !text.includes("正在读取联系人名册");
        }, "等待组织管理弹窗成员区与名册加载完成", 20000);

        const earlyOrgManagerText = await orgManager.innerText();
        assert.equal(earlyOrgManagerText.includes("Maximum call stack size exceeded"), false, "组织管理弹窗初始加载严禁出现 Maximum call stack size exceeded");
        assert.equal(earlyOrgManagerText.includes("成员读取失败"), false, "组织管理弹窗初始加载严禁出现成员读取失败");

        const addMemberForm = orgManager.locator('.lvct-org-manager__add').first();
        if (!(await addMemberForm.isVisible())) {
            await orgManager.locator('.lvct-org-manager__add-toggle').first().click();
            await addMemberForm.waitFor({ state: "visible", timeout: 10000 });
        }

        const memberPickerBtn = addMemberForm.locator('button[aria-label="选择要添加的联系人"]').first();
        await memberPickerBtn.waitFor({ state: "visible", timeout: 15000 });
        await memberPickerBtn.click();

        const pickerOption = page.locator('.lvct-picker__option').filter({ hasText: "王浩然" }).first();
        await pickerOption.waitFor({ state: "visible", timeout: 10000 });
        await pickerOption.click();

        await addMemberForm.locator('input[aria-label="部门"]').fill("投研部");
        await addMemberForm.locator('input[aria-label="职位"]').fill("投资总监");
        await addMemberForm.locator('button').filter({ hasText: /^添加成员$/ }).first().click();

        const orgManagerList = orgManager.locator('.lvct-org-manager__member-list').first();
        await orgManagerList.waitFor({ state: "visible", timeout: 15000 });
        await waitUntil(async () => {
            const text = await orgManagerList.innerText().catch(() => "");
            return text.includes("王浩然");
        }, "组织管理弹窗成员列表渲染出 王浩然", 15000);

        const orgManagerText = await orgManager.innerText();
        assert.equal(orgManagerText.includes("Maximum call stack size exceeded"), false, "组织管理弹窗严禁出现 Maximum call stack size exceeded");
        assert.equal(orgManagerText.includes("成员读取失败"), false, "组织管理弹窗严禁出现成员读取失败");
        assert.ok(orgManagerText.includes("王浩然") && orgManagerText.includes("投研部") && orgManagerText.includes("投资总监"),
            "组织管理弹窗成员列表必须真实渲染出 王浩然 · 投研部 · 投资总监");
        await page.screenshot({ path: path.join(ARTIFACT_DIR, "03b-org-manager-members.png") });

        // 关闭组织管理弹窗
        await orgManager.locator('.lvct-org-manager__footer button').filter({ hasText: "关闭" }).first().click();
        await orgManager.waitFor({ state: "detached", timeout: 10000 });

        // 3. 校验「组织页 -> 组织人脉全貌」
        await orgsView.locator('.lvct-orgs-view__card').filter({ hasText: ORG_NAME }).first().click();
        const cockpit = orgsView.locator('.lvct-orgs-cockpit').first();
        await cockpit.waitFor({ state: "visible", timeout: 15000 });
        await waitUntil(async () => {
            const text = await cockpit.innerText().catch(() => "");
            return text.includes("王浩然") && !text.includes("正在加载组织成员架构");
        }, "组织页「组织人脉全貌」渲染出 王浩然", 15000);

        const cockpitText = await cockpit.innerText();
        assert.equal(cockpitText.includes("Maximum call stack size exceeded"), false, "组织人脉全貌严禁出现 Maximum call stack size exceeded");
        assert.equal(cockpitText.includes("成员读取失败"), false, "组织人脉全貌严禁出现成员读取失败");
        assert.equal(cockpitText.includes("共 0 名成员"), false, "组织人脉全貌严禁降级显示共 0 名成员");
        assert.ok(cockpitText.includes("共 1 名成员") && cockpitText.includes("王浩然"),
            "组织人脉全貌必须真实显示 共 1 名成员 及 王浩然");
        await page.screenshot({ path: path.join(ARTIFACT_DIR, "03-orgs-view.png") });

        // 4. 校验「人物详情 -> 4 页签分流与 65/35 概览」
        await peopleNav.click();
        const detailTrigger = page.locator('button[aria-label="查看 王浩然 的详情"]').first();
        await detailTrigger.waitFor({ state: "visible", timeout: 10000 });
        await detailTrigger.click();

        const personDetail = page.locator('.lvct-detail').first();
        await personDetail.waitFor({ state: "visible", timeout: 15000 });

        // 4a. 校验概览 65/35 分栏与 3 个一级页签
        const tabCheck = await personDetail.evaluate((el) => ({
            tabs: [...el.querySelectorAll('[role="tab"]')].map((t) => t.id),
            hasSplit: Boolean(el.querySelector(".lvct-detail__overview-split")),
            hasMain: Boolean(el.querySelector(".lvct-detail__overview-main")),
            hasRail: Boolean(el.querySelector(".lvct-detail__overview-rail")),
        }));
        assert.deepEqual(
            tabCheck.tabs,
            ["lvct-detail-tab-overview", "lvct-detail-tab-activity", "lvct-detail-tab-records"],
            `人物详情必须呈 3 个一级页签: ${JSON.stringify(tabCheck.tabs)}`,
        );
        assert.ok(tabCheck.hasSplit && tabCheck.hasMain && tabCheck.hasRail, "概览必须包含 65/35 主次分栏");

        // 切至「完整档案」页签校验组织归属与深度资料
        await personDetail.locator("#lvct-detail-tab-records").click();
        const orgSection = personDetail.locator('section.lvct-detail__section').filter({ hasText: "组织归属" }).first();
        await orgSection.waitFor({ state: "visible", timeout: 10000 });
        await waitUntil(async () => {
            const text = await orgSection.innerText().catch(() => "");
            return !text.includes("正在加载成员") && text.includes(ORG_NAME);
        }, "人物详情「组织归属」渲染出机构名称", 15000);

        const orgSectionText = await orgSection.innerText();
        assert.equal(orgSectionText.includes("Maximum call stack size exceeded"), false, "人物详情组织归属严禁出现 Maximum call stack size exceeded");
        assert.equal(orgSectionText.includes("组织归属读取失败"), false, "人物详情组织归属严禁出现读取失败提示");
        assert.ok(orgSectionText.includes(ORG_NAME) && orgSectionText.includes("投研部") && orgSectionText.includes("投资总监"),
            "人物详情组织归属必须真实渲染出 金雨茂物测试机构 · 投研部 · 投资总监");
        await orgSection.scrollIntoViewIfNeeded();
        await pause(150);
        await page.screenshot({ path: path.join(ARTIFACT_DIR, "03c-person-detail-org-memberships.png") });

        // 4b. 在「完整档案」页签校验深度资料受控展开 + 省市区三级联动 + 协作项目落盘思源文档
        console.log("  🧭 校验完整档案页签、深度资料默认展开、省市区三级联动与协作项目落盘...");
        const advOpen = await personDetail.evaluate((el) => Boolean(el.querySelector("details.lvct-detail__advanced")?.hasAttribute("open")));
        assert.ok(advOpen, "人物详情「深度资料与文档资产」首次打开必须默认展开");

        // 操作省市区三级联动选择器：常住地选 四川省 -> 成都市 -> 高新区；籍贯选 四川省 -> 泸州市
        const editLocBtn = personDetail.locator('button').filter({ hasText: "编辑地区" }).first();
        if (await editLocBtn.isVisible().catch(() => false)) {
            await editLocBtn.scrollIntoViewIfNeeded();
            await editLocBtn.click();
        } else {
            const enableLocations = personDetail.locator('.lvct-detail__enable-bar button.b3-chip').filter({ hasText: "常住地与籍贯" }).first();
            await enableLocations.waitFor({ state: "visible", timeout: 10000 });
            await enableLocations.click();
            await personDetail.locator(".lvct-detail__locations-editor").waitFor({ state: "visible", timeout: 10000 });
        }
        const pickRegionOption = async (label, level, optionName) => {
            const trigger = personDetail.locator(`button[aria-label="${label} - ${level}"]`);
            await trigger.click();
            const listbox = page.locator(`[role="listbox"][aria-label="${label} - ${level}"]`);
            await listbox.waitFor({ state: "visible", timeout: 5000 });
            await listbox.getByRole("option", { name: optionName, exact: true }).first().click();
        };
        const residentLabel = "常住地（同城匹配依据）";
        const hometownLabel = "籍贯 / 老家（用于同乡人脉）";
        await pickRegionOption(residentLabel, "省/直辖市", "四川省");
        await pickRegionOption(residentLabel, "城市", "成都市");
        await pickRegionOption(residentLabel, "区/县", "高新区");
        await pickRegionOption(hometownLabel, "省/直辖市", "四川省");
        await pickRegionOption(hometownLabel, "城市", "泸州市");
        const saveLocBtn = personDetail.locator('.lvct-detail__locations-editor button').filter({ hasText: "保存地区" }).first();
        await saveLocBtn.scrollIntoViewIfNeeded();
        await saveLocBtn.click();
        let lastLocBoxText = "";
        try {
            await waitUntil(async () => {
                const locText = await personDetail.locator('.lvct-detail__locations-box').innerText().catch(() => "");
                lastLocBoxText = locText;
                return locText.includes("四川省 · 成都市 · 高新区") && locText.includes("四川省 · 泸州市");
            }, "常住地与籍贯省市区三级联动保存并回显", 15000);
        } catch (err) {
            throw new Error(`${err.message}\n[LocationsBoxText]\n${lastLocBoxText}`);
        }
        // 核验头部城市定位显示成都而非四川或泸州
        const headerText = await personDetail.locator('.lvct-detail__header').innerText();
        assert.ok(headerText.includes("成都") && !headerText.includes("泸州"), `同城城市标签应精确为成都（非籍贯泸州）: ${headerText}`);

        // Phase 2A 真机路径：在完整档案添加虚构地址，验证地址默认折叠、用户确认前不外跳，确认后只外发单条地址。
        const TEST_ADDRESS = "虚构验收地址·成都市测试路 0 号";
        const commSection = personDetail.locator(".lvct-detail__comm-section").first();
        await commSection.waitFor({ state: "visible", timeout: 10000 });
        const addChannelBtn = commSection.locator("button").filter({ hasText: "添加条目" }).first();
        await addChannelBtn.scrollIntoViewIfNeeded();
        await addChannelBtn.click();
        const channelForm = commSection.locator(".lvct-channel-form-card").first();
        await channelForm.waitFor({ state: "visible", timeout: 5000 });
        await channelForm.locator(".lvct-channel-type-btn").filter({ hasText: "地址" }).first().click();
        const channelInputs = channelForm.locator(".lvct-channel-form__row input[type='text']");
        await channelInputs.nth(0).fill("工作地址");
        await channelInputs.nth(1).fill(TEST_ADDRESS);
        await channelForm.locator("button").filter({ hasText: "确认添加" }).click();
        await waitUntil(async () => (await commSection.innerText().catch(() => "")).includes(TEST_ADDRESS), "虚构工作地址保存并回显", 15000);

        await personDetail.locator("#lvct-detail-tab-overview").click();
        // UI-12：地址与位置默认折叠进 details，先展开再断言地址隐藏/显示流程。
        const addressDetails = personDetail.locator("details.lvct-org-add-details").filter({ hasText: "地址与位置" }).first();
        if (await addressDetails.count()) {
            const addressDetailsOpen = await addressDetails.evaluate((el) => el.hasAttribute("open")).catch(() => false);
            if (!addressDetailsOpen) await addressDetails.locator("summary").first().click();
            await addressDetails.locator(".lvct-detail__contact-row--address").first().waitFor({ state: "visible", timeout: 5000 });
        }
        const addressRow = personDetail.locator(".lvct-detail__contact-row--address").filter({ hasText: "工作地址" }).first();
        await addressRow.waitFor({ state: "visible", timeout: 10000 });
        assert.equal((await addressRow.innerText()).includes(TEST_ADDRESS), false, "地址默认折叠时不应显示原文");
        const addressReveal = addressRow.locator(".lvct-detail__address-reveal").first();
        assert.equal(await addressReveal.getAttribute("aria-expanded"), "false");
        await addressReveal.click();
        const revealedAddress = addressRow.locator(".lvct-detail__address-value").first();
        await revealedAddress.waitFor({ state: "visible", timeout: 3000 });
        assert.equal((await revealedAddress.innerText()).trim(), TEST_ADDRESS);

        // 用本地 window.open spy 截获确认后的目标，断言只含单条地址；绝不真实打开外部站点。
        await page.evaluate(() => {
            window.__amapOpenCalls = [];
            window.open = (url, target, features) => {
                window.__amapOpenCalls.push({ url: String(url), target: String(target || ""), features: String(features || "") });
                return null;
            };
        });
        await personDetail.locator(".lvct-detail__address-foot .lvct-detail__address-amap").click();
        const amapDialog = page.locator(".lvct-address-confirm").first();
        await amapDialog.waitFor({ state: "visible", timeout: 5000 });
        assert.equal(await page.evaluate(() => window.__amapOpenCalls.length), 0, "弹出确认框前不得外跳");
        await amapDialog.locator("button").filter({ hasText: "确认并在高德打开" }).click();
        await waitUntil(() => page.evaluate(() => window.__amapOpenCalls.length === 1), "用户确认后恰好生成一次高德外跳", 3000);
        const amapCalls = await page.evaluate(() => window.__amapOpenCalls);
        const amapUrl = new URL(amapCalls[0].url);
        assert.equal(amapUrl.origin, "https://uri.amap.com");
        assert.equal(amapUrl.pathname, "/search");
        assert.equal(amapUrl.searchParams.get("keyword"), TEST_ADDRESS);
        assert.equal(amapCalls[0].url.includes("13800138000"), false, "高德关键词不含电话");
        assert.equal(amapCalls[0].url.includes("王浩然"), false, "高德关键词不含联系人姓名");
        await page.screenshot({ path: path.join(ARTIFACT_DIR, "03d-address-confirmation.png") });


        // 切回「完整档案」页签并展开空的「人情行程」组，按需启用协作项目后验证落盘。
        await personDetail.locator("#lvct-detail-tab-records").click();
        const socialGroup = personDetail.locator("#lvct-rec-social");
        if (!(await socialGroup.locator(".lvct-detail__group-body").isVisible().catch(() => false))) {
            await socialGroup.locator("summary").click();
        }
        // 在「往来与档案」新增协作项目并验证落盘至思源 .sy 文档
        const projInput = personDetail.locator('input[aria-label="项目或主题名称"]').first();
        if (!(await projInput.isVisible().catch(() => false))) {
            const enableProjects = personDetail.locator('.lvct-detail__enable-bar button.b3-chip').filter({ hasText: "协作项目" }).last();
            await enableProjects.waitFor({ state: "visible", timeout: 10000 });
            await enableProjects.click();
            await projInput.waitFor({ state: "visible", timeout: 10000 });
        }
        await projInput.scrollIntoViewIfNeeded();
        await projInput.fill("Wave3 协同验证项目");
        await personDetail.locator('input[placeholder="角色分工（可选）"]').fill("核心负责人");
        await personDetail.locator('.lvct-detail__projects button').filter({ hasText: "添加项目" }).click();
        await waitUntil(async () => {
            const sqlRes = await kernelApi("/api/query/sql", {
                stmt: "SELECT id, markdown FROM blocks WHERE ial LIKE '%custom-lv-projects-section%' LIMIT 5",
            }).catch(() => null);
            const inSql = Array.isArray(sqlRes?.data) && sqlRes.data.some((row) => String(row.markdown || "").includes("Wave3 协同验证项目"));
            const projText = await personDetail.locator('.lvct-detail__projects').innerText().catch(() => "");
            return inSql && projText.includes("Wave3 协同验证项目");
        }, "协作项目落盘至思源文档 custom-lv-projects-section", 15000);

        // 等待 emitDataChanged / 宿主防抖 onDataChanged 触发的异步重读全部收敛（防 PersonFieldsEditor 等子守卫在读取态阻断关闭）
        await pause(500);
        await waitUntil(async () => {
            const state = await page.evaluate(() => {
                const detail = document.querySelector(".lvct-detail");
                if (!detail) return { ok: false };
                const busy = Boolean(detail.querySelector('[aria-busy="true"]'));
                const txt = detail.textContent || "";
                const loadingText = txt.includes("正在加载成员") || txt.includes("正在读取个人备注") || txt.includes("正在读取补充资料");
                return { ok: !busy && !loadingText };
            }).catch(() => ({ ok: false }));
            return state.ok;
        }, "等待人物详情及其全部子区块刷新闲置", 15000);

        // 精确点击包含 .lvct-detail 的弹窗关闭钮（严禁误点其他底层弹窗），并诊断拒关原因
        const detailDialogPanels = page.locator('.lvct-dialog-panel:has(.lvct-detail)');
        assert.equal(await detailDialogPanels.count(), 1, "应存在唯一包含人物详情的 .lvct-dialog-panel");
        const detailCloseBtn = detailDialogPanels.first().locator('.lvct-dialog-panel__close').first();
        await detailCloseBtn.waitFor({ state: "visible", timeout: 5000 });
        // 思源底部 snackbar 可能临时盖住视觉点击区域；直接触发关闭钮自身 click 事件，避免误点宿主提示。
        await detailCloseBtn.evaluate((el) => el.click());
        try {
            await personDetail.waitFor({ state: "detached", timeout: 10000 });
        } catch (closeWaitErr) {
            const diag = await page.evaluate(() => ({
                dialogPanels: [...document.querySelectorAll(".lvct-dialog-panel")].map((el) => ({
                    title: el.querySelector(".lvct-dialog-panel__title")?.textContent ?? "",
                    hasDetail: Boolean(el.querySelector(".lvct-detail")),
                })),
                busyEls: [...document.querySelectorAll('.lvct-detail [aria-busy="true"]')].map((el) => el.className),
                alerts: [...document.querySelectorAll('[role="alert"], [role="alertdialog"], .lvct-confirm')].map((el) => el.textContent?.slice(0, 120)),
            })).catch(() => ({}));
            throw new Error(`${closeWaitErr.message}\n[DetailCloseDiag]\n${JSON.stringify(diag, null, 2)}`);
        }

        // 详情已在上方关闭；验证离线地图只暴露城市定位，不渲染完整地址。
        await page.locator(".lvct-people__viewtoggle .lvct-seg__item").filter({ hasText: "地图" }).click();
        const offlineMap = page.locator(".lvct-offline-map").first();
        await offlineMap.waitFor({ state: "visible", timeout: 15000 });
        assert.equal((await offlineMap.innerText()).includes(TEST_ADDRESS), false, "离线地图视图不得显示详细街道地址");
        // P0/P1 真宿主走查：四视角/三级隐私/角色图层存在且默认关；在线底图开启前零脚本注入、未配 Key 只开本机设置面板。
        const mapOnlineState = await page.evaluate(() => ({
            perspectiveButtons: document.querySelectorAll(".lvct-offline-map [role='group'][aria-label*='地图位置视角'] button").length,
            privacyButtons: document.querySelectorAll(".lvct-offline-map [role='group'][aria-label*='显示级别'] button").length,
            roleButtons: document.querySelectorAll(".lvct-offline-map [role='group'][aria-label*='角色图层'] button").length,
            onlineTogglePressed: document.querySelector(".lvct-offline-map__online-toggle")?.getAttribute("aria-pressed"),
            onlineLayers: document.querySelectorAll(".lvct-amap-online").length,
            amapScripts: [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src") || "").filter((src) => /amap\.com/i.test(src)),
            securityConfig: typeof window._AMapSecurityConfig,
            noteText: document.querySelector(".lvct-offline-map__online-note")?.textContent || "",
        }));
        assert.equal(mapOnlineState.perspectiveButtons, 4, "离线地图必须有 4 个视角按钮");
        assert.equal(mapOnlineState.privacyButtons, 3, "离线地图必须有 3 个隐私显示级别按钮");
        assert.equal(mapOnlineState.roleButtons, 4, "离线地图必须有 4 个角色叠加图层按钮");
        assert.equal(mapOnlineState.onlineTogglePressed, "false", "高德在线底图默认关闭");
        assert.equal(mapOnlineState.onlineLayers, 0, "默认不在线渲染高德地图覆盖层");
        assert.deepEqual(mapOnlineState.amapScripts, [], "未开启在线底图前不得预加载任何高德脚本");
        assert.equal(mapOnlineState.securityConfig, "undefined", "未开启在线底图前不得设置高德安全密钥配置");
        assert.ok(mapOnlineState.noteText.includes("默认关闭") && mapOnlineState.noteText.includes("联网") && mapOnlineState.noteText.includes("高德授权"), "在线底图默认关闭/联网/授权提示必须可见");
        await offlineMap.locator(".lvct-offline-map__online-toggle").click();
        await offlineMap.locator(".lvct-offline-map__online-panel").waitFor({ state: "visible", timeout: 5000 });
        const keyPanelState = await page.evaluate(() => ({
            inputTypes: [...document.querySelectorAll(".lvct-offline-map__online-input")].map((i) => i.getAttribute("type")),
            amapScripts: [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src") || "").filter((src) => /amap\.com/i.test(src)),
            onlineLayers: document.querySelectorAll(".lvct-amap-online").length,
        }));
        assert.deepEqual(keyPanelState.inputTypes, ["password", "password"], "未配置 Key 点击开启应显示本机 Key/安全密钥输入框");
        assert.deepEqual(keyPanelState.amapScripts, [], "未保存 Key 前不得注入高德 Loader 脚本");
        assert.equal(keyPanelState.onlineLayers, 0, "未保存 Key 前不得渲染在线地图层");
        await offlineMap.locator(".lvct-offline-map__online-panel button").filter({ hasText: "取消" }).click();
        await page.screenshot({ path: path.join(ARTIFACT_DIR, "03e-offline-map-address-redacted.png") });
        // 5. 逐一点击其余顶层页签与设置子页签
        console.log("  🧭 走查其余工作台页签（首页/关系图谱/设置全子页签）...");
        await page.locator('[data-navigation-view="home"]').first().click();
        await page.locator('.lvct-dash').first().waitFor({ state: "visible", timeout: 10000 });
        const homeText = await page.locator('.lvct-workbench').first().innerText();
        assert.equal(homeText.includes("Maximum call stack size exceeded"), false, "首页严禁出现 Maximum call stack size exceeded");

        await page.locator('[data-navigation-view="graph"]').first().click();
        await page.locator('.lvct-graph-view').first().waitFor({ state: "visible", timeout: 10000 });
        const graphText = await page.locator('.lvct-workbench').first().innerText();
        assert.equal(graphText.includes("Maximum call stack size exceeded"), false, "关系图谱严禁出现 Maximum call stack size exceeded");

        await page.locator('.lvct-workbench__sidebar-footer button').first().click();
        const settingsTabs = page.locator('.lvct-workbench [role="tab"]');
        await settingsTabs.first().waitFor({ state: "visible", timeout: 10000 });
        const tabCount = await settingsTabs.count();
        for (let i = 0; i < tabCount; i++) {
            await settingsTabs.nth(i).click();
            await pause(150);
            const stText = await page.locator('.lvct-workbench').first().innerText();
            assert.equal(stText.includes("Maximum call stack size exceeded"), false, `设置子页签 ${i} 严禁出现栈溢出`);
            if (stText.includes("老数据一键迁入「一人一档」")) {
                await page.locator('[data-testid="one-doc-migration-panel"] button').filter({ hasText: "预检待迁数据" }).click();
                await waitUntil(async () => {
                    const txt = await page.locator('.lvct-workbench').first().innerText().catch(() => "");
                    return txt.includes("预检完成");
                }, "一人一档迁移 Dry-Run 预检完成", 15000);
                await page.locator('[data-testid="one-doc-migration-panel"] button').filter({ hasText: "一键迁入一人一档" }).click();
                let lastMigrationSnippet = "";
                try {
                    await waitUntil(async () => {
                        const txt = await page.locator('.lvct-workbench').first().innerText().catch(() => "");
                        const idx = txt.indexOf("老数据一键迁入");
                        lastMigrationSnippet = idx >= 0 ? txt.slice(idx, idx + 500) : txt.slice(0, 300);
                        return txt.includes("迁移完成");
                    }, "一人一档一键平滑迁移完成", 20000);
                } catch (e) {
                    const blocksDump = await kernelApi("/api/query/sql", {
                        stmt: "SELECT id, type, markdown, ial FROM blocks WHERE ial LIKE '%custom-lv%' LIMIT 20",
                    }).catch(() => null);
                    throw new Error(`${e.message}\n[OneDocPanelText]\n${lastMigrationSnippet}\n[BlocksDump]\n${JSON.stringify(blocksDump?.data ?? [], null, 2)}`);
                }
                // 再次点击验证幂等重跑
                await page.locator('[data-testid="one-doc-migration-panel"] button').filter({ hasText: "一键迁入一人一档" }).click();
                await waitUntil(async () => {
                    const txt = await page.locator('.lvct-workbench').first().innerText().catch(() => "");
                    return txt.includes("跳过已同步");
                }, "一人一档幂等重跑验证", 15000);
            }
        }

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
                if (!text.includes("bazaar") && !text.includes("favicon") && !text.includes("checkUpdate") && !text.includes("net::ERR") && !text.includes("Need remove unused code")) {
                    consoleErrors.push(`[mobile-console] ${text}`);
                }
            }
        });

        mobilePage.on("response", (res) => {
            if (res.status() >= 400) {
                const url = res.url();
                if (!url.includes("bazaar") && !url.includes("favicon") && !url.includes("checkUpdate")) {
                    failedResponses.push(`[mobile-http-${res.status()}] ${url}`);
                }
            }
        });

        const mobileUrl = `${baseURL}/stage/build/mobile/`;
        await mobilePage.goto(mobileUrl, { waitUntil: "domcontentloaded", timeout: 35000 });
        await mobilePage.addStyleTag({ content: "#message, #tempMessage, #message *, #tempMessage * { pointer-events: none !important; }" });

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
            // 移动端可能记住了上次的「联系人」视图；显式走「首页」路径后再校验 KPI 统计卡
            p?.openWorkbench?.("home");
        });

        const mobilePanel = mobilePage.locator(".lvct-mobile-dialog, .lvct-dialog, .lvct-workbench").first();
        await mobilePanel.waitFor({ state: "visible", timeout: 15000 });
        await mobilePage.locator(".lvct-mobile-dialog .lvct-workbench, .lvct-mobile-dialog .lvct-wizard, .lvct-workbench").first().waitFor({ state: "visible", timeout: 15000 });
        await pause(300);
        const mobileBox = await mobilePanel.boundingBox();
        assert.ok(
            mobileBox && mobileBox.width > 0 && mobileBox.height > 0,
            `390×844 原生移动端下工作台必须真实可见且尺寸有界 (width=${mobileBox?.width}, height=${mobileBox?.height})`,
        );
        const mobileOverflow = await mobilePage.evaluate(() => ({
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
        }));
        assert.ok(
            mobileOverflow.docScrollWidth <= 390,
            `390×844 原生移动端不得发生横向溢出 (scrollWidth=${mobileOverflow.docScrollWidth})`,
        );

        // 移动端按当前设计不渲染桌面 KPI 统计卡，校验顶部栏不物理遮挡移动端首个快捷内容区
        const topbarLocator = mobilePage.locator(".lvct-workbench__header").first();
        await topbarLocator.waitFor({ state: "visible", timeout: 15000 });
        const mobileContentLocator = mobilePage.locator(".lvct-dash__mobile-quick-grid").first();
        await mobileContentLocator.waitFor({ state: "visible", timeout: 15000 });

        const topbarBox = await topbarLocator.boundingBox();
        const contentBox = await mobileContentLocator.boundingBox();
        assert.ok(topbarBox && contentBox, "移动端 390×844 必须能获取顶栏与首个内容区的 boundingBox");
        const topbarBottom = topbarBox.y + topbarBox.height;
        assert.ok(
            topbarBottom <= contentBox.y,
            `移动端 390×844 下顶栏不得物理遮挡首个内容区 (topbar.bottom=${topbarBottom}, content.top=${contentBox.y})`,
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
        assert.equal(failedResponses.length, 0, `真实运行期 HTTP>=400 响应必须为 0: ${JSON.stringify(failedResponses)}`);

        console.log("\n✅ [E2E Isolated] 全部走查与 Wave 3 新功能实机链路 100% 通过！");
        console.log(`  📸 截图保存目录: ${ARTIFACT_DIR}`);
            } catch (err) {
                bodyFailed = true;
                throw err;
            } finally {
                if (ctx) {
                    try {
                        await ctx.close();
                    } catch (closeErr) {
                        markBrowserCloseError(closeErr);
                        if (!bodyFailed) throw closeErr;
                    }
                }
            }
        }
    );

    assert.equal(hostAfter.workspaceJson, hostSnapshotBefore.workspaceJson, "宿主 workspace.json SHA-256 必须零变");
    assert.equal(hostAfter.portJson, hostSnapshotBefore.portJson, "宿主 port.json SHA-256 必须零变");
    console.log("🔒 [Isolation] 实测前后宿主 workspace.json & port.json SHA-256 100% 零变！");
}

main().catch((err) => {
    console.error("\n❌ [E2E Isolated] 测试失败:", err);
    process.exit(1);
});
