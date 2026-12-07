/**
 * 小驴人脉 · Wave 0-B 共享隔离沙箱接入层
 *
 * 严格复用 D:\思源插件\scripts\e2e\shared\hermetic-sandbox.mjs 全部安全不变量，
 * 并在浏览器 PID 发现/登记/关闭与退出清理阶段强制 Fail-Closed：
 * 1. 仅允许自起并验证归属的隔离沙箱；
 * 2. 必须使用 CHROME_PATH + 沙箱 browserProfileDir 启动，绝不回退未知浏览器；
 * 3. 启动浏览器后必须以实际沙箱 profile 枚举并验证归属至少 1 个受管 chrome.exe PID（含无 --type= 的主进程）；
 *    若探针异常 / 0 PID / 归属校验失败，绝不执行 page.goto 导航、保留沙箱目录并抛出非零错误；
 * 4. 绝不吞掉 ctx.close() 失败；若关窗失败或释放未核验，置 browsersCleared = false、保留沙箱目录并抛出错误。
 */
import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:net";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const SHARED_SANDBOX_CANDIDATES = [
    process.env.XIAOLV_E2E_SHARED_SANDBOX,
    process.env.XIAOLV_E2E_ROOT
        ? path.join(process.env.XIAOLV_E2E_ROOT, "scripts", "e2e", "shared", "hermetic-sandbox.mjs")
        : null,
    path.join("D:\\思源插件", "scripts", "e2e", "shared", "hermetic-sandbox.mjs"),
].filter(Boolean).map((candidate) => path.resolve(candidate));
const SHARED_SANDBOX_PATH = SHARED_SANDBOX_CANDIDATES.find((candidate) => fs.existsSync(candidate))
    || SHARED_SANDBOX_CANDIDATES[0];
export async function loadSharedSandbox(sharedPath = SHARED_SANDBOX_PATH) {
    if (!fs.existsSync(sharedPath)) {
        throw new Error(`[SANDBOX-MISSING] Wave 0-B shared hermetic-sandbox.mjs not found: ${sharedPath}`);
    }
    return await import(pathToFileURL(sharedPath).href);
}

function createExternalSandboxRun({ shared, workspacePath, runId, port }) {
    if (!workspacePath || !path.isAbsolute(workspacePath) || !fs.existsSync(workspacePath)) {
        throw new Error("[SANDBOX-INJECTION-FAIL-CLOSED] External workspace must be an existing absolute directory");
    }
    const canonical = fs.realpathSync(workspacePath);
    if (canonical.toLowerCase() !== path.resolve(workspacePath).toLowerCase()) {
        throw new Error("[SANDBOX-INJECTION-FAIL-CLOSED] External workspace resolves through a reparse point");
    }
    const markerPath = path.join(canonical, ".xiaolv-sandbox.json");
    if (!fs.existsSync(markerPath) || fs.lstatSync(markerPath).isSymbolicLink()) {
        throw new Error("[SANDBOX-INJECTION-FAIL-CLOSED] Missing shared sandbox marker");
    }
    const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
    if (marker.marker !== "xiaolv-wave0-sandbox" || marker.runId !== runId || Number(marker.port) !== Number(port) ||
        String(marker.canonicalRealpath).toLowerCase() !== canonical.toLowerCase()) {
        throw new Error("[SANDBOX-INJECTION-FAIL-CLOSED] Shared sandbox marker mismatch");
    }
    shared.assertValidPort(Number(port));
    const homeDir = path.join(canonical, ".xiaolv-e2e-home");
    const tmpDir = path.join(canonical, ".xiaolv-e2e-tmp");
    const browserProfileDir = path.join(canonical, ".xiaolv-e2e-browser-profile");
    for (const dir of [homeDir, tmpDir, browserProfileDir]) fs.mkdirSync(dir, { recursive: true });
    return { runId, port: Number(port), runDir: canonical, canonicalRealpath: canonical, wsDir: canonical, homeDir, tmpDir, browserProfileDir, baseURL: `http://127.0.0.1:${port}`, external: true };
}

function isPortBindable(port) {
    return new Promise((resolve) => {
        const srv = createServer();
        srv.once("error", () => resolve(false));
        srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(true)));
    });
}

export async function pickAvailableSandboxPort(shared) {
    const raw = process.env.TEST_ISOLATED_PORT ? Number(process.env.TEST_ISOLATED_PORT) : null;
    if (raw !== null) {
        shared.assertValidPort(raw);
        if (shared.getListeningPids(raw).size > 0) {
            throw new Error(`[SANDBOX-PORT-OCCUPIED] 指定端口 ${raw} 已被占用，拒绝启动`);
        }
        if (!(await isPortBindable(raw))) {
            throw new Error(`[SANDBOX-PORT-OCCUPIED] 指定端口 ${raw} 不可绑定，拒绝启动`);
        }
        return raw;
    }
    for (let attempt = 0; attempt < 60; attempt++) {
        const port = 32000 + Math.floor(Math.random() * 1000);
        try {
            shared.assertValidPort(port);
        } catch {
            continue;
        }
        if (shared.getListeningPids(port).size > 0) continue;
        if (await isPortBindable(port)) return port;
    }
    throw new Error("[SANDBOX-PORT] 无法在 32000–32999 分配空闲隔离端口");
}

/**
 * 枚举与沙箱 browserProfileDir 精确匹配的受管 chrome.exe PID（fail-closed：探针异常立即抛错）
 */
export function findChromePidsForProfile(
    browserProfileDir,
    {
        chromePath = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        execSyncFn = execFileSync,
    } = {},
) {
    if (!browserProfileDir) {
        throw new Error("[SANDBOX-BROWSER-PROBE-FAILED] Missing browserProfileDir");
    }
    const normTarget = path.resolve(browserProfileDir).toLowerCase().replace(/\\/g, "/");
    const normChrome = path.resolve(chromePath).toLowerCase().replace(/\\/g, "/");
    const cmd = `Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" -ErrorAction Stop | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; exe = [string]$_.ExecutablePath; cmd = [string]$_.CommandLine } } | ConvertTo-Json -Compress`;
    let out = "";
    try {
        out = execSyncFn("pwsh", ["-NoProfile", "-Command", cmd], {
            encoding: "utf8",
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
        }).trim();
    } catch (err) {
        throw new Error(`[SANDBOX-BROWSER-PROBE-FAILED] Cannot enumerate chrome.exe processes: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!out) return [];
    let parsed;
    try {
        parsed = JSON.parse(out);
    } catch (err) {
        throw new Error(`[SANDBOX-BROWSER-PROBE-FAILED] Invalid JSON from chrome process probe: ${err instanceof Error ? err.message : String(err)}`);
    }
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const allPids = [];
    const mainPids = [];
    for (const item of list) {
        const actualExe = item?.exe ? path.resolve(String(item.exe)).toLowerCase().replace(/\\/g, "/") : "";
        if (!actualExe || actualExe !== normChrome) continue;
        const rawCmd = String(item?.cmd || "");
        const m = rawCmd.match(/(?:^|\s)--user-data-dir=(?:"([^"]+)"|(\S+))/i);
        const actualProfile = m ? path.resolve(m[1] || m[2] || "").toLowerCase().replace(/\\/g, "/") : "";
        if (actualProfile && actualProfile === normTarget && Number.isInteger(item?.pid) && item.pid > 0) {
            allPids.push(item.pid);
            if (!/(?:^|\s)--type=/i.test(rawCmd)) {
                mainPids.push(item.pid);
            }
        }
    }
    return { allPids, mainPids };
}

/**
 * 启动并严格校验沙箱浏览器进程归属；未证明唯一主进程 PID 前禁止继续导航！
 */
export async function launchVerifiedSandboxBrowser({
    run,
    shared,
    chromium,
    viewport = { width: 1440, height: 900 },
    locale = "zh-CN",
    markBrowserLaunchStarted,
    markBrowserRegistrationComplete,
    markBrowserUnverified,
    registerBrowserPid,
    findPids = (profileDir) => findChromePidsForProfile(profileDir, { chromePath: shared.CHROME_PATH }),
}) {
    if (!fs.existsSync(shared.CHROME_PATH)) {
        const reason = `missing_chrome_exe:${shared.CHROME_PATH}`;
        markBrowserUnverified(reason);
        throw new Error(`[SANDBOX-BROWSER-UNVERIFIED] ${reason}`);
    }

    markBrowserLaunchStarted();
    const ctx = await chromium.launchPersistentContext(run.browserProfileDir, {
        executablePath: shared.CHROME_PATH,
        headless: true,
        viewport,
        locale,
        args: [
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-popup-blocking",
            `--window-size=${viewport.width},${viewport.height}`,
        ],
    });

    let found;
    try {
        found = findPids(run.browserProfileDir);
    } catch (err) {
        markBrowserUnverified(err instanceof Error ? err.message : String(err));
        throw err;
    }

    const allPids = Array.isArray(found) ? found : (found?.allPids ?? []);
    const mainPids = Array.isArray(found) ? found : (found?.mainPids ?? []);

    if (allPids.length === 0 || mainPids.length !== 1) {
        const reason = `browser_main_pid_unverified:all=${JSON.stringify(allPids)},main=${JSON.stringify(mainPids)}`;
        markBrowserUnverified(reason);
        throw new Error(`[SANDBOX-BROWSER-UNVERIFIED] ${reason}`);
    }

    for (const pid of allPids) {
        registerBrowserPid(pid);
    }
    markBrowserRegistrationComplete?.();

    return { ctx, mainPid: mainPids[0], allPids };
}

function readSandboxMarkerSafe(run) {
    try {
        if (!run?.runDir) return null;
        const markerPath = path.join(run.runDir, ".xiaolv-sandbox.json");
        if (!fs.existsSync(markerPath)) return null;
        return JSON.parse(fs.readFileSync(markerPath, "utf8"));
    } catch {
        return null;
    }
}

export function performEmergencyCleanup({
    shared,
    run,
    spawned = null,
    browserEntries = [],
    browserLaunchStarted = false,
    browserRegistrationComplete = false,
    browserUnverifiedReason = null,
    browserCloseError = null,
    releaseWaitMs = 2000,
}) {
    const browserStateUncertain = Boolean(
        (browserLaunchStarted && (!browserRegistrationComplete || !Array.isArray(browserEntries) || browserEntries.length === 0))
        || browserUnverifiedReason
        || browserCloseError,
    );

    if (!browserStateUncertain) {
        return shared.emergencyCleanupSandbox({ run: run.external ? { ...run, runDir: "" } : run, spawned, browserEntries, releaseWaitMs });
    }

    const markerFallback = spawned ? (spawned.expectedMarker || readSandboxMarkerSafe(run)) : null;
    const safeSpawned = spawned ? { ...spawned, expectedMarker: markerFallback } : null;
    // 传 runDir: "" 阻止共享 emergencyCleanupSandbox 删除目录与 marker，同时保留 run.port 与 run.browserProfileDir 用于清退已核验归属的进程
    const noDeleteRun = { ...run, runDir: "" };
    const res = shared.emergencyCleanupSandbox({
        run: noDeleteRun,
        spawned: safeSpawned,
        browserEntries,
        releaseWaitMs,
    });
    return {
        ...res,
        browsersCleared: false,
        dirDeleted: false,
        preservedForDoctor: true,
        preserveReason: browserUnverifiedReason
            || browserCloseError
            || (!browserRegistrationComplete ? "browser_pid_registration_incomplete" : "browser_launch_started_without_verified_pids"),
    };
}

export async function runInVerifiedHermeticSandbox({
    port,
    workspacePath = "",
    runId = `lvct-${Date.now()}-${process.pid}`,
    runsRoot,
    timeoutMs = 60000,
    prepareWorkspace = null,
    releaseWaitMs = 2000,
    shared: injectedShared = null,
    registerSignals = true,
    onEmergencyCleanup = null,
    exitFn = (code) => process.exit(code),
}, fn) {
    const shared = injectedShared ?? await loadSharedSandbox();
    const chosenPort = port ?? await pickAvailableSandboxPort(shared);
    shared.assertValidPort(chosenPort);

    const hostBefore = shared.captureHostConfigHashes();
    const run = workspacePath
        ? createExternalSandboxRun({ shared, workspacePath, runId, port: chosenPort })
        : shared.createSandboxRun({
            ...(runsRoot ? { runsRoot } : {}),
            runId,
            port: chosenPort,
        });

    let spawned = null;
    let kernel = null;
    let bodyThrew = false;
    const browserEntries = [];
    let browserLaunchStarted = false;
    let browserRegistrationComplete = false;
    let browserUnverifiedReason = null;
    let browserCloseError = null;
    const cleanupErrors = [];
    let dirDeleted = false;

    const emergencyCleanup = () => {
        try {
            const out = performEmergencyCleanup({
                shared,
                run,
                spawned,
                browserEntries,
                browserLaunchStarted,
                browserRegistrationComplete,
                browserUnverifiedReason,
                browserCloseError,
                releaseWaitMs,
            });
            onEmergencyCleanup?.(out);
            return out;
        } catch {
            const fallback = { dirDeleted: false, preservedForDoctor: true };
            onEmergencyCleanup?.(fallback);
            return fallback;
        }
    };

    const onSigInt = () => {
        emergencyCleanup();
        exitFn(130);
    };
    const onSigBreak = () => {
        emergencyCleanup();
        exitFn(131);
    };
    const onSigTerm = () => {
        emergencyCleanup();
        exitFn(143);
    };
    const onUncaught = (err) => {
        emergencyCleanup();
        throw err;
    };
    const onUnhandled = (reason) => {
        emergencyCleanup();
        throw reason instanceof Error ? reason : new Error(String(reason));
    };

    if (registerSignals) {
        process.once("SIGINT", onSigInt);
        process.once("SIGBREAK", onSigBreak);
        process.once("SIGTERM", onSigTerm);
        process.once("uncaughtException", onUncaught);
        process.once("unhandledRejection", onUnhandled);
    }

    try {
        if (typeof prepareWorkspace === "function") {
            await prepareWorkspace(run);
        }

        if (!run.external) {
            kernel = await shared.startIsolatedKernel({
                run,
                timeoutMs,
                onSpawn: (info) => {
                    spawned = info;
                },
            });
        }

        const markBrowserLaunchStarted = () => {
            browserLaunchStarted = true;
            browserRegistrationComplete = false;
        };
        const markBrowserRegistrationComplete = () => {
            browserRegistrationComplete = true;
        };
        const markBrowserUnverified = (reason) => {
            browserUnverifiedReason = String(reason || "browser_unverified");
            browserRegistrationComplete = false;
        };
        const markBrowserCloseError = (err) => {
            browserCloseError = err instanceof Error ? err.message : String(err || "browser_close_failed");
        };

        const registerBrowserPid = (p) => {
            if (!Number.isInteger(p) || p < 1) {
                browserUnverifiedReason = `invalid_browser_pid:${String(p)}`;
                browserRegistrationComplete = false;
                throw new Error(`[SANDBOX-BROWSER-UNVERIFIED] ${browserUnverifiedReason}`);
            }
            let proc = null;
            try {
                proc = shared.inspectProcessIdentity(p);
            } catch (err) {
                browserUnverifiedReason = `browser_inspect_failed:${err instanceof Error ? err.message : String(err)}`;
                browserRegistrationComplete = false;
                throw err;
            }
            const own = shared.verifyBrowserProcessOwnership(proc, run, proc?.creationTimeMs);
            if (!own.owned) {
                browserUnverifiedReason = `browser_ownership_failed:${own.reason}`;
                browserRegistrationComplete = false;
                throw new Error(`[SANDBOX-BROWSER-UNVERIFIED] ${browserUnverifiedReason}`);
            }
            if (!browserEntries.some((b) => b.pid === p)) {
                browserEntries.push({ pid: p, createdAtMs: proc.creationTimeMs });
            }
        };

        const result = await fn({
            run,
            kernel,
            shared,
            hostBefore,
            markBrowserLaunchStarted,
            markBrowserRegistrationComplete,
            markBrowserUnverified,
            markBrowserCloseError,
            registerBrowserPid,
        });

        return {
            result,
            run,
            hostBefore,
            hostAfter: shared.captureHostConfigHashes(),
        };
    } catch (err) {
        bodyThrew = true;
        throw err;
    } finally {
        if (registerSignals) {
            process.removeListener("SIGINT", onSigInt);
            process.removeListener("SIGBREAK", onSigBreak);
            process.removeListener("SIGTERM", onSigTerm);
            process.removeListener("uncaughtException", onUncaught);
            process.removeListener("unhandledRejection", onUnhandled);
        }

        let browsersCleared = false;
        try {
            const browserResults = await shared.cleanupVerifiedBrowserPids(browserEntries, run, { releaseWaitMs });
            const allReleased = browserResults.every((r) => r.released === true);
            if (!allReleased) {
                const stuck = browserResults.filter((r) => !r.released);
                cleanupErrors.push(
                    new Error(`[SANDBOX-CLEANUP-UNVERIFIED] Browser cleanup incomplete: ${JSON.stringify(stuck)}`),
                );
            }
            if (browserLaunchStarted) {
                if (browserEntries.length === 0) {
                    cleanupErrors.push(
                        new Error(`[SANDBOX-CLEANUP-UNVERIFIED] Browser launch started but 0 verified PIDs registered (${browserUnverifiedReason || "unverified"})`),
                    );
                } else if (browserUnverifiedReason) {
                    cleanupErrors.push(
                        new Error(`[SANDBOX-CLEANUP-UNVERIFIED] Browser verification failed: ${browserUnverifiedReason}`),
                    );
                } else if (browserCloseError) {
                    cleanupErrors.push(
                        new Error(`[SANDBOX-CLEANUP-UNVERIFIED] Browser context close failed: ${browserCloseError}`),
                    );
                }
                browsersCleared = Boolean(
                    browserEntries.length > 0
                    && browserRegistrationComplete
                    && !browserUnverifiedReason
                    && !browserCloseError
                    && allReleased,
                );
            } else {
                browsersCleared = Boolean(
                    browserEntries.length === 0
                    && !browserUnverifiedReason
                    && !browserCloseError
                    && allReleased,
                );
            }
        } catch (e) {
            browsersCleared = false;
            cleanupErrors.push(e);
        }

        let kernelCleared = false;
        const kernelHandle = kernel || spawned;
        if (run.external) {
            kernelCleared = true;
        } else if (!kernelHandle) {
            kernelCleared = true;
        } else {
            let stopInfo = {
                httpExitSent: false,
                skippedExitedChild: false,
                skippedUnverifiedBarePid: false,
                skippedOnPreKillReverify: false,
                probeError: null,
            };
            try {
                stopInfo = await shared.stopIsolatedKernel({
                    kernel: kernelHandle,
                    port: run.port,
                    expectedMarker: kernelHandle.expectedMarker || null,
                });
                if (stopInfo?.probeError) {
                    cleanupErrors.push(new Error(stopInfo.probeError));
                }
            } catch (e) {
                cleanupErrors.push(e);
            }

            let kernelProcGone = false;
            const kPid = kernelHandle.pid || kernelHandle.child?.pid;
            if (kPid) {
                const deadline = Date.now() + releaseWaitMs;
                let lastProbeErr = null;
                while (true) {
                    try {
                        const proc = shared.inspectProcessIdentity(kPid);
                        lastProbeErr = null;
                        if (proc === null) {
                            kernelProcGone = true;
                            break;
                        }
                    } catch (e) {
                        lastProbeErr = e instanceof Error ? e.message : String(e);
                    }
                    if (Date.now() >= deadline) {
                        cleanupErrors.push(
                            new Error(
                                lastProbeErr
                                    ? `[SANDBOX-CLEANUP-UNVERIFIED] Post-stop kernel inspect failed for PID ${kPid}: ${lastProbeErr}`
                                    : `[SANDBOX-CLEANUP-UNVERIFIED] Kernel PID ${kPid} still present after stop`,
                            ),
                        );
                        break;
                    }
                    await new Promise((r) => setTimeout(r, 100));
                }
            } else {
                kernelProcGone = true;
            }

            let portFree = false;
            try {
                portFree = await shared.waitForPortFree(run.port, 5000);
                if (!portFree) {
                    cleanupErrors.push(new Error(`[SANDBOX-CLEANUP-UNVERIFIED] Port ${run.port} still listening after stop`));
                }
            } catch (e) {
                portFree = false;
                cleanupErrors.push(e);
            }

            kernelCleared = Boolean(
                kernelProcGone
                && portFree
                && !stopInfo?.probeError
                && !stopInfo?.skippedUnverifiedBarePid
                && !stopInfo?.skippedOnPreKillReverify,
            );
        }

        if (browsersCleared && kernelCleared) {
            try {
                dirDeleted = run.external ? true : shared.safeDeleteSandboxRun(run);
            } catch (e) {
                dirDeleted = false;
                cleanupErrors.push(e);
            }
        } else {
            dirDeleted = false;
            cleanupErrors.push(
                new Error(
                    `[SANDBOX-CLEANUP-PRESERVED] Preserving sandbox ${run.runDir} for doctor recovery (browsersCleared=${browsersCleared}, kernelCleared=${kernelCleared})`,
                ),
            );
        }

        const hostCheck = shared.assertHostUnchanged(hostBefore);
        if (!hostCheck.ok) {
            throw new Error(`[HOST-POLLUTION] Host config changed! ${JSON.stringify(hostCheck)}`);
        }
        if (cleanupErrors.length > 0 && !bodyThrew && dirDeleted === false && kernelHandle !== null) {
            throw cleanupErrors[0];
        }
    }
}
