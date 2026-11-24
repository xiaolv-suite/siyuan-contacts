import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
    findChromePidsForProfile,
    launchVerifiedSandboxBrowser,
    runInVerifiedHermeticSandbox,
} from "../scripts/e2e/hermetic-sandbox-runner.mjs";

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

function createFakeSharedSandbox({
    chromePid = 44551,
    ownershipOk = true,
    ownershipPredicate = null,
    cleanupBrowserReleased = true,
    kernelInspectNullAfterStop = true,
    portFreeAfterStop = true,
} = {}) {
    let deleteCalls = 0;
    let kernelStopCalls = 0;
    const browserCleanupCalls = [];
    const emergencyCalls = [];

    const shared = {
        CHROME_PATH,
        assertValidPort(p) {
            if (!Number.isInteger(p) || p < 32000 || p > 32999) throw new Error(`Invalid port ${p}`);
        },
        getListeningPids() {
            return new Set();
        },
        captureHostConfigHashes() {
            return { workspaceJson: "ws-sha-fixed", portJson: "port-sha-fixed" };
        },
        assertHostUnchanged(before) {
            return { ok: true, before, after: before };
        },
        createSandboxRun({ runsRoot, runId, port }) {
            const root = runsRoot || fs.mkdtempSync(path.join(os.tmpdir(), "lvct-guard-test-"));
            const runDir = path.join(root, runId);
            const wsDir = path.join(runDir, "ws");
            const homeDir = path.join(runDir, "home");
            const tmpDir = path.join(runDir, "tmp");
            const browserProfileDir = path.join(runDir, "browser-profile");
            fs.mkdirSync(wsDir, { recursive: true });
            fs.mkdirSync(homeDir, { recursive: true });
            fs.mkdirSync(tmpDir, { recursive: true });
            fs.mkdirSync(browserProfileDir, { recursive: true });
            fs.writeFileSync(path.join(runDir, ".xiaolv-sandbox.json"), JSON.stringify({ runId, port }), "utf8");
            return { runId, port, runDir, wsDir, homeDir, tmpDir, browserProfileDir, baseURL: `http://127.0.0.1:${port}` };
        },
        async startIsolatedKernel({ run, onSpawn }) {
            const handle = { pid: 99100, port: run.port, expectedMarker: { kernelPid: 99100 } };
            onSpawn?.(handle);
            return handle;
        },
        inspectProcessIdentity(pid) {
            if (pid === 99100) {
                return kernelInspectNullAfterStop ? null : { pid: 99100 };
            }
            if (pid === chromePid || pid === 44552) {
                return {
                    pid,
                    name: "chrome.exe",
                    executablePath: CHROME_PATH,
                    creationTimeMs: 1700000000000,
                    commandLine: `"${CHROME_PATH}" --user-data-dir="mock"`,
                };
            }
            return null;
        },
        verifyBrowserProcessOwnership(proc) {
            if (typeof ownershipPredicate === "function") {
                return ownershipPredicate(proc);
            }
            return ownershipOk
                ? { owned: true, reason: "verified_chrome_profile_and_creation" }
                : { owned: false, reason: "browser_user_data_dir_mismatch:wrong-profile" };
        },
        async cleanupVerifiedBrowserPids(entries) {
            browserCleanupCalls.push([...entries]);
            return entries.map((e) => ({ pid: e.pid, released: cleanupBrowserReleased }));
        },
        async stopIsolatedKernel() {
            kernelStopCalls += 1;
            return { httpExitSent: true, probeError: null };
        },
        async waitForPortFree() {
            return portFreeAfterStop;
        },
        emergencyCleanupSandbox({ run, spawned, browserEntries }) {
            emergencyCalls.push({ runDir: run.runDir, port: run.port, spawnedPid: spawned?.pid, browserEntries: [...browserEntries] });
            const deleted = Boolean(run.runDir);
            if (deleted) {
                deleteCalls += 1;
                fs.rmSync(run.runDir, { recursive: true, force: true });
            }
            return { dirDeleted: deleted, preservedForDoctor: !deleted };
        },
        safeDeleteSandboxRun(run) {
            deleteCalls += 1;
            fs.rmSync(run.runDir, { recursive: true, force: true });
            return true;
        },
    };

    return {
        shared,
        stats: () => ({ deleteCalls, kernelStopCalls, browserCleanupCalls, emergencyCalls }),
    };
}

test("漏登记反例 1：findChromePidsForProfile 在探针异常时 fail-closed 抛错，且准确匹配沙箱 profile 主进程 PID", () => {
    assert.throws(
        () =>
            findChromePidsForProfile("C:\\Temp\\sbx\\browser-profile", {
                execSyncFn: () => {
                    throw new Error("CIM unavailable");
                },
            }),
        /SANDBOX-BROWSER-PROBE-FAILED/,
    );

    const profile = "C:\\Temp\\sbx-1\\browser-profile";
    const fakeOutput = JSON.stringify([
        // 其他 profile 的 chrome 不得命中
        { pid: 1001, exe: CHROME_PATH, cmd: `"${CHROME_PATH}" --user-data-dir="C:\\Other\\profile"` },
        // 非 chrome.exe 不得命中
        { pid: 1002, exe: "C:\\Windows\\notepad.exe", cmd: `--user-data-dir="${profile}"` },
        // 主进程 + GPU 子进程应区分
        { pid: 2001, exe: CHROME_PATH, cmd: `"${CHROME_PATH}" --headless --user-data-dir="${profile}"` },
        { pid: 2002, exe: CHROME_PATH, cmd: `"${CHROME_PATH}" --type=gpu-process --user-data-dir="${profile}"` },
    ]);
    const res = findChromePidsForProfile(profile, {
        chromePath: CHROME_PATH,
        execSyncFn: () => fakeOutput,
    });
    assert.deepEqual(res.mainPids, [2001]);
    assert.deepEqual(res.allPids, [2001, 2002]);
});

test("漏登记反例 2：0 浏览器 PID 或归属校验拒绝时，绝不导航、保留沙箱目录并抛出非零错误", async () => {
    if (!fs.existsSync(CHROME_PATH)) return;
    const runsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lvct-ebg-zero-"));
    try {
        // 情况 A：返回 0 个 PID
        const { shared: sharedZero, stats: statsZero } = createFakeSharedSandbox();
        let navigated = false;
        let runDirZero = "";

        await assert.rejects(
            runInVerifiedHermeticSandbox(
                { port: 32511, runsRoot, runId: "case-zero-pid", shared: sharedZero, registerSignals: false },
                async ({ run, markBrowserLaunchStarted, markBrowserUnverified, registerBrowserPid }) => {
                    runDirZero = run.runDir;
                    await launchVerifiedSandboxBrowser({
                        run,
                        shared: sharedZero,
                        chromium: { launchPersistentContext: async () => ({ close: async () => {} }) },
                        markBrowserLaunchStarted,
                        markBrowserUnverified,
                        registerBrowserPid,
                        findPids: () => ({ allPids: [], mainPids: [] }),
                    });
                    navigated = true;
                },
            ),
            /SANDBOX-BROWSER-UNVERIFIED/,
        );

        assert.equal(navigated, false, "未验证浏览器 PID 严禁执行后续导航");
        assert.equal(statsZero().deleteCalls, 0, "未登记浏览器 PID 必须保留沙箱目录");
        assert.equal(fs.existsSync(runDirZero), true, "沙箱目录及标记文件必须完整保留");

        // 情况 B：有 PID 但 verifyBrowserProcessOwnership 拒绝（profile 不匹配）
        const { shared: sharedMismatch, stats: statsMismatch } = createFakeSharedSandbox({
            chromePid: 44551,
            ownershipOk: false,
        });
        let navigatedMismatch = false;
        let runDirMismatch = "";

        await assert.rejects(
            runInVerifiedHermeticSandbox(
                { port: 32512, runsRoot, runId: "case-mismatch-pid", shared: sharedMismatch, registerSignals: false },
                async ({ run, markBrowserLaunchStarted, markBrowserUnverified, registerBrowserPid }) => {
                    runDirMismatch = run.runDir;
                    await launchVerifiedSandboxBrowser({
                        run,
                        shared: sharedMismatch,
                        chromium: { launchPersistentContext: async () => ({ close: async () => {} }) },
                        markBrowserLaunchStarted,
                        markBrowserUnverified,
                        registerBrowserPid,
                        findPids: () => ({ allPids: [44551], mainPids: [44551] }),
                    });
                    navigatedMismatch = true;
                },
            ),
            /SANDBOX-BROWSER-UNVERIFIED/,
        );

        assert.equal(navigatedMismatch, false, "归属校验失败严禁导航");
        assert.equal(statsMismatch().deleteCalls, 0, "归属校验失败必须保留沙箱目录");
        assert.equal(fs.existsSync(runDirMismatch), true);
    } finally {
        fs.rmSync(runsRoot, { recursive: true, force: true });
    }
});

test("漏登记反例 3：ctx.close() 抛出异常时绝不吞错，保留沙箱目录并抛出失败", async () => {
    if (!fs.existsSync(CHROME_PATH)) return;
    const runsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lvct-ebg-close-"));
    try {
        const { shared, stats } = createFakeSharedSandbox({ chromePid: 44551, ownershipOk: true });
        let capturedRunDir = "";

        await assert.rejects(
            runInVerifiedHermeticSandbox(
                { port: 32513, runsRoot, runId: "case-close-fail", shared, registerSignals: false },
                async ({
                    run,
                    markBrowserLaunchStarted,
                    markBrowserUnverified,
                    markBrowserCloseError,
                    registerBrowserPid,
                }) => {
                    capturedRunDir = run.runDir;
                    const { ctx } = await launchVerifiedSandboxBrowser({
                        run,
                        shared,
                        chromium: {
                            launchPersistentContext: async () => ({
                                close: async () => {
                                    throw new Error("模拟 Chrome close 超时失败");
                                },
                            }),
                        },
                        markBrowserLaunchStarted,
                        markBrowserUnverified,
                        registerBrowserPid,
                        findPids: () => ({ allPids: [44551], mainPids: [44551] }),
                    });
                    try {
                        await ctx.close();
                    } catch (closeErr) {
                        markBrowserCloseError(closeErr);
                        throw closeErr;
                    }
                },
            ),
            /模拟 Chrome close 超时失败/,
        );

        assert.equal(stats().deleteCalls, 0, "ctx.close() 失败时严禁删除沙箱目录");
        assert.equal(fs.existsSync(capturedRunDir), true, "ctx.close() 失败必须保留沙箱目录供排查");
    } finally {
        fs.rmSync(runsRoot, { recursive: true, force: true });
    }
});

test("正例：唯一受管浏览器 PID 登记并校验归属且关窗、清核、端口释放全核验后安全删除沙箱", async () => {
    if (!fs.existsSync(CHROME_PATH)) return;
    const runsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lvct-ebg-ok-"));
    try {
        const { shared, stats } = createFakeSharedSandbox({ chromePid: 44551, ownershipOk: true });
        let navigated = false;
        let capturedRunDir = "";

        const res = await runInVerifiedHermeticSandbox(
            { port: 32514, runsRoot, runId: "case-verified-ok", shared, registerSignals: false },
            async ({
                run,
                markBrowserLaunchStarted,
                markBrowserRegistrationComplete,
                markBrowserUnverified,
                markBrowserCloseError,
                registerBrowserPid,
            }) => {
                capturedRunDir = run.runDir;
                const { ctx, mainPid } = await launchVerifiedSandboxBrowser({
                    run,
                    shared,
                    chromium: {
                        launchPersistentContext: async () => ({
                            close: async () => {},
                        }),
                    },
                    markBrowserLaunchStarted,
                    markBrowserRegistrationComplete,
                    markBrowserUnverified,
                    registerBrowserPid,
                    findPids: () => ({ allPids: [44551], mainPids: [44551] }),
                });
                assert.equal(mainPid, 44551);
                navigated = true;
                try {
                    await ctx.close();
                } catch (closeErr) {
                    markBrowserCloseError(closeErr);
                    throw closeErr;
                }
                return "ok";
            },
        );

        assert.equal(res.result, "ok");
        assert.equal(navigated, true);
        assert.equal(stats().deleteCalls, 1);
        assert.equal(fs.existsSync(capturedRunDir), false);
    } finally {
        fs.rmSync(runsRoot, { recursive: true, force: true });
    }
});

test("漏登记反例 4（真实信号路径）：SIGINT 发生在浏览器已启动但尚未登记 PID 窗口，紧急清理保留带标记沙箱目录且仅清退已核验内核", async () => {
    const runsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lvct-ebg-sigint-unreg-"));
    try {
        const { shared, stats } = createFakeSharedSandbox({ chromePid: 44551, ownershipOk: true });
        let emergencyOut = null;
        let exitCode = null;
        let capturedRunDir = "";

        await assert.rejects(
            runInVerifiedHermeticSandbox(
                {
                    port: 32515,
                    runsRoot,
                    runId: "case-sigint-before-reg",
                    shared,
                    registerSignals: true,
                    onEmergencyCleanup: (out) => { emergencyOut = out; },
                    exitFn: (code) => { exitCode = code; },
                },
                async ({ run, markBrowserLaunchStarted }) => {
                    capturedRunDir = run.runDir;
                    markBrowserLaunchStarted();
                    // 模拟在浏览器已启动、PID 尚未登记完成的窗口收到真实 SIGINT 信号
                    process.emit("SIGINT");
                },
            ),
            /SANDBOX-CLEANUP-UNVERIFIED/,
        );

        assert.equal(exitCode, 130, "SIGINT 紧急退场必须以 130 退出");
        assert.equal(emergencyOut?.dirDeleted, false, "未核验浏览器 PID 时紧急清理严禁删目录");
        assert.equal(emergencyOut?.preservedForDoctor, true);
        assert.equal(stats().emergencyCalls.length, 1);
        assert.equal(stats().emergencyCalls[0].runDir, "", "传给共享 emergencyCleanupSandbox 的 runDir 必须置空防误删");
        assert.equal(stats().emergencyCalls[0].spawnedPid, 99100, "已核验内核 PID 仍必须传给共享紧急清退");
        assert.equal(fs.existsSync(capturedRunDir), true, "沙箱目录必须保留");
        assert.equal(fs.existsSync(path.join(capturedRunDir, ".xiaolv-sandbox.json")), true, "沙箱标记文件必须保留");
    } finally {
        fs.rmSync(runsRoot, { recursive: true, force: true });
    }
});

test("漏登记反例 5（真实信号路径）：部分浏览器 PID 登记后遇归属拒绝窗口触发 SIGTERM，仅清退已核验部分 PID 与内核并保留沙箱目录", async () => {
    const runsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lvct-ebg-sigterm-partial-"));
    try {
        const { shared, stats } = createFakeSharedSandbox({
            chromePid: 44551,
            ownershipPredicate: (proc) => {
                if (proc?.pid === 44551) return { owned: true, reason: "verified" };
                return { owned: false, reason: "browser_user_data_dir_mismatch:wrong-profile" };
            },
        });
        let emergencyOut = null;
        let exitCode = null;
        let capturedRunDir = "";

        await assert.rejects(
            runInVerifiedHermeticSandbox(
                {
                    port: 32516,
                    runsRoot,
                    runId: "case-sigterm-partial-reg",
                    shared,
                    registerSignals: true,
                    onEmergencyCleanup: (out) => { emergencyOut = out; },
                    exitFn: (code) => { exitCode = code; },
                },
                async ({ run, markBrowserLaunchStarted, registerBrowserPid }) => {
                    capturedRunDir = run.runDir;
                    markBrowserLaunchStarted();
                    registerBrowserPid(44551);
                    try {
                        registerBrowserPid(44552); // 第二进程归属拒绝
                    } catch (err) {
                        process.emit("SIGTERM");
                        throw err;
                    }
                },
            ),
            /SANDBOX-BROWSER-UNVERIFIED/,
        );

        assert.equal(exitCode, 143, "SIGTERM 紧急退场必须以 143 退出");
        assert.equal(emergencyOut?.dirDeleted, false, "部分登记后归属拒绝窗口的紧急清理严禁删目录");
        assert.equal(emergencyOut?.preservedForDoctor, true);
        assert.equal(stats().emergencyCalls.length, 1);
        assert.equal(stats().emergencyCalls[0].runDir, "", "必须保留沙箱目录供 doctor 回收");
        assert.deepEqual(stats().emergencyCalls[0].browserEntries.map((b) => b.pid), [44551], "紧急清理只允许清退已核验归属的 PID 44551");
        assert.equal(fs.existsSync(capturedRunDir), true);
        assert.equal(fs.existsSync(path.join(capturedRunDir, ".xiaolv-sandbox.json")), true);
    } finally {
        fs.rmSync(runsRoot, { recursive: true, force: true });
    }
});
