"use strict";
// GH5：人脉仓库用原生 CDP 记录中文字体实际命中（fc-list/fc-match + 浏览器 platform font）
// 与 390×844 截图。CI/发版任务都显式安装 Noto CJK；缺字体时本脚本非零退出。
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawn, execFileSync} = require("node:child_process");

const OUT = process.env.GH5_FONT_EVIDENCE_DIR
    || path.join(process.env.RUNNER_TEMP || os.tmpdir(), "gh5-font-evidence");
const CJK_FONT_RE = /(Noto (Sans|Serif) (CJK|SC|TC|JP|KR)|Source Han|WenQuanYi|YaHei|PingFang|SimSun|SimHei|Heiti|Droid Sans Fallback|Hiragino Sans GB)/i;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readFontconfigEvidence() {
    if (process.platform !== "linux") return {available: false, reason: `platform=${process.platform}`};
    try {
        const families = execFileSync("fc-list", [":lang=zh-cn", "family"], {encoding: "utf8"})
            .split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const match = execFileSync("fc-match", ["-f", "%{family}\n%{file}\n", "sans-serif:lang=zh-cn"], {encoding: "utf8"})
            .split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        return {available: true, families: [...new Set(families)], matchFamily: match[0] || "", matchFile: match[1] || ""};
    } catch (error) {
        return {available: false, reason: String(error && error.message || error)};
    }
}

function resolveChrome() {
    const candidates = [
        process.env.LVCT_TEST_BROWSER,
        process.env.CHROME_PATH,
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe") : "",
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].filter(Boolean);
    const chrome = candidates.find((candidate) => fs.existsSync(candidate));
    if (!chrome) throw new Error("未找到 Chrome/Chromium，请用 LVCT_TEST_BROWSER 指定");
    return chrome;
}

const fixture = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
html,body{margin:0;height:100%;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.sheet{box-sizing:border-box;width:390px;min-height:844px;padding:20px 16px;background:#fff}
h1{margin:0 0 6px;font-size:17px;line-height:1.35}
p{margin:0 0 14px;font-size:12px;line-height:1.6;color:#475569}
.card{display:flex;align-items:flex-start;gap:8px;margin:0 0 10px;padding:10px 12px;border:1px solid #e2e8f0;border-radius:12px}
.dot{flex:0 0 19px;width:19px;height:19px;border-radius:999px;background:#2563eb;color:#fff;font-size:11px;line-height:19px;text-align:center}
.title{font-size:13px;line-height:1.4}
.desc{font-size:12px;line-height:1.5;color:#64748b}
button{width:100%;height:44px;border:0;border-radius:10px;background:#2563eb;color:#fff;font-size:14px}
</style></head><body><main class="sheet">
<h1>人脉设置</h1>
<p id="zh-probe">中文命中测试：联系人、组织、成员、关系图谱。字体必须真实渲染，不能用跳过掩盖。</p>
<div class="card"><span class="dot">1</span><div><div class="title">第 1 步标题</div><div class="desc">这里是两行说明文字，用于验证手机端快捷行仍能完整显示且高度压到 56 像素。</div></div></div>
<div class="card"><span class="dot">2</span><div><div class="title">第 2 步标题</div><div class="desc">这里是两行说明文字，用于验证手机端快捷行仍能完整显示且高度压到 56 像素。</div></div></div>
<div class="card"><span class="dot">3</span><div><div class="title">第 3 步标题</div><div class="desc">这里是两行说明文字，用于验证手机端快捷行仍能完整显示且高度压到 56 像素。</div></div></div>
<button type="button">保存联系人</button>
</main></body></html>`;

function connect(wsUrl) {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(wsUrl);
        const pending = new Map();
        let seq = 0;
        socket.addEventListener("open", () => resolve({
            send(method, params = {}) {
                return new Promise((resolveSend, rejectSend) => {
                    const id = ++seq;
                    const timer = setTimeout(() => { pending.delete(id); rejectSend(new Error(`CDP timeout: ${method}`)); }, 20000);
                    pending.set(id, (msg) => {
                        clearTimeout(timer);
                        msg.error ? rejectSend(new Error(JSON.stringify(msg.error))) : resolveSend(msg.result);
                    });
                    socket.send(JSON.stringify({id, method, params}));
                });
            },
            close() { try { socket.close(); } catch (_) {} },
        }), {once: true});
        socket.addEventListener("error", (event) => reject(new Error(`CDP socket error: ${event.message || "unknown"}`)), {once: true});
        socket.addEventListener("message", (event) => {
            const msg = JSON.parse(String(event.data));
            if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
        });
    });
}

async function waitForDevtoolsPort(profileDir) {
    const portFile = path.join(profileDir, "DevToolsActivePort");
    for (let attempt = 0; attempt < 150; attempt += 1) {
        if (fs.existsSync(portFile)) {
            const port = Number(fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0].trim());
            if (Number.isInteger(port) && port > 0) return port;
        }
        await delay(100);
    }
    throw new Error("Chrome DevToolsActivePort 未在 15 秒内出现");
}

(async () => {
    fs.mkdirSync(OUT, {recursive: true});
    const fontconfig = readFontconfigEvidence();
    const chrome = resolveChrome();
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "gh5-font-"));
    const child = spawn(chrome, [
        "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-gpu",
        "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0",
        `--user-data-dir=${profile}`, "about:blank",
    ], {stdio: "ignore", windowsHide: true});

    let client;
    try {
        const port = await waitForDevtoolsPort(profile);
        const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
        const target = targets.find((item) => item.type === "page");
        if (!target) throw new Error("未找到 Chrome 页面目标");
        client = await connect(target.webSocketDebuggerUrl);

        await client.send("Page.enable");
        await client.send("Runtime.enable");
        await client.send("DOM.enable");
        await client.send("CSS.enable");
        await client.send("Emulation.setDeviceMetricsOverride", {width: 390, height: 844, deviceScaleFactor: 2, mobile: true});
        await client.send("Page.navigate", {url: "data:text/html;charset=utf-8," + encodeURIComponent(fixture)});
        for (let attempt = 0; attempt < 100; attempt += 1) {
            const state = await client.send("Runtime.evaluate", {expression: "document.readyState + ':' + Boolean(document.querySelector('#zh-probe'))", returnByValue: true});
            if (state.result && state.result.value === "complete:true") break;
            await delay(100);
        }

        const {root} = await client.send("DOM.getDocument");
        const {nodeId} = await client.send("DOM.querySelector", {nodeId: root.nodeId, selector: "#zh-probe"});
        if (!nodeId) throw new Error("未找到字体探针节点 #zh-probe");
        const {fonts: platformFonts} = await client.send("CSS.getPlatformFontsForNode", {nodeId});
        const metricsResult = await client.send("Runtime.evaluate", {
            expression: `(() => {
                const h = (selector) => { const el = document.querySelector(selector); return el ? Math.round(el.getBoundingClientRect().height) : null; };
                const probe = document.querySelector('#zh-probe');
                return {
                    quickstartItemHeights: [...document.querySelectorAll('.card')].map((el) => Math.round(el.getBoundingClientRect().height)),
                    buttonHeight: h('button'),
                    horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                    computedFontFamily: probe ? getComputedStyle(probe).fontFamily : null,
                };
            })()`,
            returnByValue: true,
        });
        const metrics = metricsResult.result.value;
        const shot = await client.send("Page.captureScreenshot", {format: "png", captureBeyondViewport: true});
        const screenshot = path.join(OUT, "zh-cn-390x844.png");
        fs.writeFileSync(screenshot, Buffer.from(shot.data, "base64"));

        const cjkHits = (platformFonts || []).filter((font) => font.glyphCount > 0 && CJK_FONT_RE.test(font.familyName));
        const fontconfigOk = process.platform !== "linux" || (fontconfig.available && fontconfig.families.length > 0);
        const ok = cjkHits.length > 0 && fontconfigOk;
        const evidence = {
            generatedAt: new Date().toISOString(),
            platform: process.platform,
            arch: process.arch,
            launchedWith: chrome,
            fontconfig,
            computedFontFamily: metrics.computedFontFamily,
            platformFonts,
            cjkHits,
            quickstartItemHeights: metrics.quickstartItemHeights,
            buttonHeight: metrics.buttonHeight,
            horizontalOverflow: metrics.horizontalOverflow,
            screenshot,
            ok,
            failure: ok ? null : "未检测到真实 CJK 字体命中（platform font 或 fc-list 为空）",
        };
        fs.writeFileSync(path.join(OUT, "font-evidence.json"), JSON.stringify(evidence, null, 2));
        console.log(JSON.stringify(evidence, null, 2));
        if (!ok) process.exitCode = 1;
    } finally {
        client?.close();
        try { child.kill(); } catch (_) {}
        await delay(300);
        try { fs.rmSync(profile, {recursive: true, force: true}); } catch (_) {}
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
