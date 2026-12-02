#!/usr/bin/env node
/**
 * 离线人脉地图 (OfflineContactsMap) 隔离真核实机运行时验收脚本
 *
 * 复用全生态 Hermetic Sandbox (USERPROFILE/HOME 隔离 + 32000-32999 专池 + 宿主 SHA-256 零变校验)：
 * 1. 加载构建后的小驴人脉 dist/ 至全新隔离 SiYuan 内核；
 * 2. 通过罗盘弹射坞真实打开小驴人脉工作台并完成初始化向导；
 * 3. 在浅色与深色双主题下真实点击打开「城市与地图」及人脉页「地图」视图；
 * 4. 核验 chunks/offline-map.js HTTP 200、lvct-china-map-data.json HTTP 200、
 *    0 CSS 404、0 HTTP >= 400、0 console.error、0 pageerror、0 unhandledrejection，
 *    以及 SVG 省区轮廓、视角胶囊与抽屉真实可见与关闭切换零泄漏；
 * 5. 输出结构化 JSON 证据，强杀临时内核并清理全部沙箱目录。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  assertSelfStartedSandboxOnly,
  runInWave4ColoadSandbox,
  runWithVerifiedBrowserContext,
} from "../../../scripts/e2e/wave4-coload-runner.mjs";

assertSelfStartedSandboxOnly();

const CONTACTS_ROOT = path.resolve(import.meta.dirname, "..");
const DIST_DIR = path.join(CONTACTS_ROOT, "dist");

function installContactsPlugin(wsDir) {
  for (const reqFile of [
    "index.js",
    "index.css",
    "plugin.json",
    "chunks/offline-map.js",
    "lvct-china-map-data.json",
  ]) {
    const p = path.join(DIST_DIR, reqFile);
    if (!fs.existsSync(p)) {
      throw new Error(`[OFFLINE-MAP-E2E] Missing built asset: ${p}`);
    }
  }
  const destDir = path.join(wsDir, "data", "plugins", "siyuan-contacts");
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  fs.cpSync(DIST_DIR, destDir, { recursive: true, force: true });
}

function readAccessToken(wsDir) {
  try {
    const conf = JSON.parse(fs.readFileSync(path.join(wsDir, "conf", "conf.json"), "utf8"));
    return typeof conf.accessAuthCode === "string" ? conf.accessAuthCode : "";
  } catch {
    return "";
  }
}

function makeClient(baseURL, token) {
  const post = async (route, body = {}) => {
    const res = await fetch(`${baseURL}${route}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Token ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    const payload = text ? JSON.parse(text) : {};
    if (!res.ok && payload.code === undefined) {
      throw new Error(`${route} HTTP ${res.status}: ${text.slice(0, 160)}`);
    }
    return payload;
  };
  const postChecked = async (route, body = {}) => {
    let payload = await post(route, body);
    for (
      let i = 0;
      i < 30 && payload.code !== 0 && /not ready|indexing|Access is denied/i.test(String(payload.msg || ""));
      i++
    ) {
      await new Promise((r) => setTimeout(r, 250));
      payload = await post(route, body);
    }
    if (payload.code !== 0) {
      throw new Error(`${route} code=${payload.code} msg=${payload.msg || ""}`);
    }
    return payload.data;
  };
  return { post, postChecked };
}

async function main() {
  const runId = `contacts-offline-map-${Date.now()}-${process.pid}`;
  const { result, hostBefore, hostAfter } = await runInWave4ColoadSandbox(
    {
      runId,
      timeoutMs: 90000,
      prepareWorkspace: async (run) => {
        fs.mkdirSync(path.join(run.wsDir, "data"), { recursive: true });
        fs.mkdirSync(path.join(run.wsDir, "conf"), { recursive: true });
        installContactsPlugin(run.wsDir);
      },
    },
    async ({
      run,
      kernel,
      shared,
      markBrowserLaunchStarted,
      markBrowserRegistrationComplete,
      markBrowserUnverified,
      markBrowserCloseError,
      registerBrowserPid,
    }) => {
      const { chromium } = shared.loadPlaywright();
      const token = readAccessToken(run.wsDir);
      const client = makeClient(run.baseURL, token);

      const bootDeadline = Date.now() + 45000;
      while (Date.now() < bootDeadline) {
        const prog = await client.post("/api/system/bootProgress").catch(() => null);
        if (prog?.code === 0 && Number(prog?.data?.progress) >= 100) break;
        await new Promise((r) => setTimeout(r, 250));
      }

      await client.postChecked("/api/setting/setBazaar", { trust: true });
      await client.postChecked("/api/petal/setPetalEnabled", { packageName: "siyuan-contacts", enabled: true });
      const petals = await client.postChecked("/api/petal/loadPetals", { frontend: "desktop" });
      assert.ok((petals || []).some((x) => x.name === "siyuan-contacts"), "siyuan-contacts not loaded by kernel");

      const buckets = {
        consoleErrors: [],
        pageErrors: [],
        unhandledRejections: [],
        httpFailures: [],
        css404s: [],
        offlineMapChunkResponses: [],
        mapDataResponses: [],
      };

      const desktopURL = `${run.baseURL}/stage/build/desktop/${token ? `?token=${encodeURIComponent(token)}` : ""}`;

      return await runWithVerifiedBrowserContext(
        {
          chromium,
          run,
          chromePath: shared.CHROME_PATH,
          viewport: { width: 1440, height: 900 },
          serviceWorkers: "block",
          markBrowserLaunchStarted,
          markBrowserRegistrationComplete,
          markBrowserUnverified,
          markBrowserCloseError,
          registerBrowserPid,
        },
        async ({ ctx }) => {
          const page = await ctx.newPage();
          await page.addInitScript(() => {
            window.__offlineMapUnhandled = [];
            window.addEventListener("unhandledrejection", (ev) => {
              window.__offlineMapUnhandled.push(String(ev?.reason?.message || ev?.reason || "unhandledrejection"));
            });
          });
          page.on("console", (msg) => {
            if (msg.type() === "error") {
              const text = msg.text();
              const loc = msg.location()?.url || "";
              if (text === "Need remove unused code" && loc.includes("/stage/build/")) return;
              buckets.consoleErrors.push({ text, loc });
            }
          });
          page.on("pageerror", (err) => {
            buckets.pageErrors.push(String(err?.message || err));
          });
          page.on("response", (res) => {
            const url = res.url();
            const status = res.status();
            if (url.includes("chunks/offline-map.js")) {
              buckets.offlineMapChunkResponses.push({ status, url });
            }
            if (url.includes("lvct-china-map-data.json")) {
              buckets.mapDataResponses.push({ status, url });
            }
            if (status === 404 && /\.css(?:\?|$)/i.test(url)) {
              buckets.css404s.push({ status, url });
            }
            if (status >= 400 && !url.includes("favicon")) {
              buckets.httpFailures.push({ status, url });
            }
          });

          await page.goto(desktopURL, { waitUntil: "domcontentloaded" });
          await page.waitForFunction(
            () => (window.siyuan?.ws?.app?.plugins || []).some((p) => p?.name === "siyuan-contacts"),
            undefined,
            { timeout: 45000 },
          );
          await page.waitForTimeout(1200);

          // Dismiss changelog/defender noise if present
          await page.evaluate(() => {
            if (Array.isArray(window.siyuan?.dialogs)) {
              for (const d of [...window.siyuan.dialogs]) {
                const key = d?.element?.getAttribute?.("data-key") || "";
                if (key.includes("changelog")) {
                  d.destroy?.();
                  d.element?.remove?.();
                }
              }
            }
          });

          // Open Contacts via Compass unified entry (#lvLaunchpadDesktopEntry)
          await page.waitForSelector("#lvLaunchpadDesktopEntry", { state: "visible", timeout: 15000 });
          await page.locator("#lvLaunchpadDesktopEntry").click();
          await page.waitForSelector('#lv-desktop-launchpad-popover .lv-pop-tile[data-id="siyuan-contacts"]', {
            state: "visible",
            timeout: 10000,
          });
          await page.locator('#lv-desktop-launchpad-popover .lv-pop-tile[data-id="siyuan-contacts"]').click();

          // Wait for Contacts workbench or InitWizard
          await page.waitForSelector(".lvct-wizard, .lvct-workbench", { state: "visible", timeout: 15000 });
          if (await page.locator(".lvct-wizard").isVisible()) {
            const cta = page.locator(".lvct-wizard__cta");
            await page.waitForFunction(
              () => {
                const btn = document.querySelector(".lvct-wizard__cta");
                return Boolean(btn && !btn.disabled && (btn.textContent || "").includes("开始初始化"));
              },
              undefined,
              { timeout: 15000 },
            );
            await cta.click();
            await page.waitForSelector(".lvct-workbench", { state: "visible", timeout: 30000 });
          }
          await page.waitForTimeout(600);

          // Set Light theme explicitly & verify OfflineContactsMap via Dashboard "城市与地图"
          const confData = await client.postChecked("/api/system/getConf", {});
          const baseAppearance = confData?.conf?.appearance || confData?.appearance || {};
          await client.postChecked("/api/setting/setAppearance", {
            ...baseAppearance,
            mode: 0,
            modeOS: false,
            themeLight: baseAppearance.themeLight || "daylight",
          });
          await page.waitForTimeout(300);

          const moreToolsSummary = page.locator(".lvct-dash__more-tools summary");
          await moreToolsSummary.waitFor({ state: "visible", timeout: 15000 });
          await moreToolsSummary.click();
          const cityMapBtn = page.locator(".lvct-dash__more-tools-panel button", { hasText: "城市与地图" });
          await cityMapBtn.waitFor({ state: "visible", timeout: 8000 });
          await cityMapBtn.click();

          await page.waitForSelector(".lvct-offline-map .lvct-map-svg .lvct-map-province", {
            state: "visible",
            timeout: 15000,
          });
          await page.waitForTimeout(300);

          // Click perspective pill ("家庭与常住") to verify interactive capsule switching
          const residentTab = page.locator('.lvct-offline-map__perspectives [role="tab"]', { hasText: "家庭与常住" });
          await residentTab.click();
          await page.waitForTimeout(150);

          const lightCheck = await page.evaluate(() => {
            const root = document.querySelector(".lvct-offline-map");
            const svg = root?.querySelector(".lvct-map-svg");
            const provinces = root?.querySelectorAll(".lvct-map-province") || [];
            const pills = Array.from(root?.querySelectorAll(".lvct-offline-map__perspectives .lvct-offline-map__pill") || []);
            const activePill = pills.find((p) => p.getAttribute("aria-selected") === "true");
            const drawer = root?.querySelector(".lvct-offline-map__drawer");
            const svgRect = svg?.getBoundingClientRect();
            const rootRect = root?.getBoundingClientRect();
            return {
              themeMode: document.documentElement.getAttribute("data-theme-mode"),
              rootVisible: Boolean(rootRect && rootRect.width > 200 && rootRect.height > 200),
              svgVisible: Boolean(svgRect && svgRect.width > 150 && svgRect.height > 150),
              provinceCount: provinces.length,
              perspectivePillCount: pills.length,
              activePerspective: activePill?.textContent?.trim() || "",
              drawerVisible: Boolean(drawer && drawer.getBoundingClientRect().height > 50),
              svgBgColor: root ? getComputedStyle(root).backgroundColor : "",
            };
          });
          assert.equal(lightCheck.themeMode, "light", `Expected light theme, got ${lightCheck.themeMode}`);
          assert.equal(lightCheck.rootVisible, true, "Light mode: .lvct-offline-map must be visibly rendered");
          assert.equal(lightCheck.svgVisible, true, "Light mode: .lvct-map-svg must be visibly rendered");
          assert.ok(lightCheck.provinceCount >= 30, `Expected >= 30 provinces, got ${lightCheck.provinceCount}`);
          assert.equal(lightCheck.perspectivePillCount, 4, `Expected 4 perspective pills, got ${lightCheck.perspectivePillCount}`);
          assert.equal(lightCheck.activePerspective, "家庭与常住", "Perspective pill click must activate 家庭与常住");
          assert.equal(lightCheck.drawerVisible, true, "Light mode: drawer must be visible");

          // Switch to Dark theme while OfflineContactsMap is open
          await client.postChecked("/api/setting/setAppearance", {
            ...baseAppearance,
            mode: 1,
            modeOS: false,
            themeDark: baseAppearance.themeDark || "midnight",
          });
          await page.waitForTimeout(400);

          const darkCheck = await page.evaluate(() => {
            const root = document.querySelector(".lvct-offline-map");
            const svg = root?.querySelector(".lvct-map-svg");
            const provinces = root?.querySelectorAll(".lvct-map-province") || [];
            const pills = root?.querySelectorAll(".lvct-offline-map__perspectives .lvct-offline-map__pill") || [];
            const svgRect = svg?.getBoundingClientRect();
            const rootRect = root?.getBoundingClientRect();
            return {
              themeMode: document.documentElement.getAttribute("data-theme-mode"),
              rootVisible: Boolean(rootRect && rootRect.width > 200 && rootRect.height > 200),
              svgVisible: Boolean(svgRect && svgRect.width > 150 && svgRect.height > 150),
              provinceCount: provinces.length,
              perspectivePillCount: pills.length,
              svgBgColor: root ? getComputedStyle(root).backgroundColor : "",
            };
          });
          assert.equal(darkCheck.themeMode, "dark", `Expected dark theme, got ${darkCheck.themeMode}`);
          assert.equal(darkCheck.rootVisible, true, "Dark mode: .lvct-offline-map must remain visibly rendered");
          assert.equal(darkCheck.svgVisible, true, "Dark mode: .lvct-map-svg must remain visibly rendered");
          assert.ok(darkCheck.provinceCount >= 30, `Dark mode expected >= 30 provinces, got ${darkCheck.provinceCount}`);

          // Close RegionExplorerDialog and verify clean unmount (zero leak)
          await page.locator(".lvct-region-dialog").locator("..").locator("..").locator(".b3-dialog__close").first().click().catch(async () => {
            await page.keyboard.press("Escape");
          });
          await page.waitForTimeout(300);
          const afterCloseDialogCount = await page.locator(".lvct-offline-map").count();
          assert.equal(afterCloseDialogCount, 0, "Closing RegionExplorerDialog must cleanly unmount OfflineContactsMap");

          // Also verify PeopleView -> "地图" tab open & switch back to "卡片"
          await page.locator('.lvct-workbench__nav-item[data-navigation-view="people"]').click();
          await page.waitForSelector('.lvct-seg[aria-label="切换卡片/表格/地图"]', { state: "visible", timeout: 10000 });
          await page.locator('.lvct-seg[aria-label="切换卡片/表格/地图"] button', { hasText: "地图" }).click();
          await page.waitForSelector(".lvct-offline-map .lvct-map-svg .lvct-map-province", {
            state: "visible",
            timeout: 15000,
          });
          const peopleMapCheck = await page.evaluate(() => ({
            svgVisible: Boolean(document.querySelector(".lvct-offline-map .lvct-map-svg")?.getBoundingClientRect().width > 150),
            provinceCount: document.querySelectorAll(".lvct-offline-map .lvct-map-province").length,
          }));
          assert.equal(peopleMapCheck.svgVisible, true, "PeopleView map tab must render .lvct-map-svg");
          assert.ok(peopleMapCheck.provinceCount >= 30, "PeopleView map tab must render >= 30 provinces");

          await page.locator('.lvct-seg[aria-label="切换卡片/表格/地图"] button', { hasText: "卡片" }).click();
          await page.waitForTimeout(250);
          const afterSwitchBackCount = await page.locator(".lvct-offline-map").count();
          assert.equal(afterSwitchBackCount, 0, "Switching from 地图 back to 卡片 must cleanly unmount OfflineContactsMap");

          // Collect unhandled rejections
          const unhandled = await page.evaluate(() => window.__offlineMapUnhandled || []).catch(() => []);
          buckets.unhandledRejections.push(...unhandled);

          assert.ok(
            buckets.offlineMapChunkResponses.some((r) => r.status === 200),
            `chunks/offline-map.js must load with HTTP 200, got: ${JSON.stringify(buckets.offlineMapChunkResponses)}`,
          );
          assert.ok(
            buckets.mapDataResponses.some((r) => r.status === 200),
            `lvct-china-map-data.json must load with HTTP 200, got: ${JSON.stringify(buckets.mapDataResponses)}`,
          );
          assert.deepEqual(buckets.css404s, [], `CSS 404 detected: ${JSON.stringify(buckets.css404s)}`);
          assert.deepEqual(buckets.httpFailures, [], `HTTP >= 400 detected: ${JSON.stringify(buckets.httpFailures)}`);
          assert.deepEqual(buckets.consoleErrors, [], `console.error detected: ${JSON.stringify(buckets.consoleErrors)}`);
          assert.deepEqual(buckets.pageErrors, [], `pageerror detected: ${JSON.stringify(buckets.pageErrors)}`);
          assert.deepEqual(buckets.unhandledRejections, [], `unhandledrejection detected: ${JSON.stringify(buckets.unhandledRejections)}`);

          return {
            kernelVersion: kernel.version,
            offlineMapChunkResponses: buckets.offlineMapChunkResponses,
            mapDataResponses: buckets.mapDataResponses,
            css404Count: buckets.css404s.length,
            httpFailureCount: buckets.httpFailures.length,
            consoleErrorCount: buckets.consoleErrors.length,
            pageErrorCount: buckets.pageErrors.length,
            unhandledRejectionCount: buckets.unhandledRejections.length,
            lightCheck,
            darkCheck,
            peopleMapCheck,
            afterCloseDialogCount,
            afterSwitchBackCount,
          };
        },
      );
    },
  );

  const hostHashesUnchanged =
    hostBefore.workspaceJson === hostAfter.workspaceJson && hostBefore.portJson === hostAfter.portJson;
  assert.equal(hostHashesUnchanged, true, "Host workspace.json / port.json SHA-256 changed!");

  console.log(
    JSON.stringify(
      {
        pass: true,
        hostHashesUnchanged,
        ...result,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error("[OFFLINE-MAP-E2E-FAIL]", err);
  process.exit(1);
});
