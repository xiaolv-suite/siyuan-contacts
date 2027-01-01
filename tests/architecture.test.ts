/**
 * 架构守门测试（移植打卡库 boundaries 思想）：
 * - domain/ 必须是纯函数层：禁止 import svelte、siyuan、api/、data/、components/；
 * - api/ 与 data/ 等下层禁止 import components/ 与 svelte；
 * - 组件不得直接 fetch 内核端点（必须经 api/ 层）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const SRC = path.resolve(import.meta.dirname, "..", "src");

function listFiles(dir, ext) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...listFiles(full, ext));
        } else if (entry.name.endsWith(ext)) {
            out.push(full);
        }
    }
    return out;
}

function importsOf(file) {
    // `import type` 是编译期擦除的，不构成运行时依赖，从扫描中剔除（逐行过滤）
    const raw = fs.readFileSync(file, "utf8");
    const content = raw
        .split(/\r?\n/)
        .filter((line) => !line.trimStart().startsWith("import type "))
        .join("\n");
    const imports = [];
    const re = /(?:import|from)\s+["']([^"']+)["']/g;
    for (const match of content.matchAll(re)) {
        imports.push(match[1]);
    }
    return imports;
}

test("domain 层保持纯净（无 svelte / siyuan / 上层依赖）", () => {
    const domainDir = path.join(SRC, "domain");
    for (const file of listFiles(domainDir, ".ts")) {
        for (const imported of importsOf(file)) {
            const external = imported.startsWith("svelte") || imported.startsWith("siyuan") || imported.startsWith("@");
            // 农历唯一事实源由 sync-kit 投射在 src/libs/core/lv-lunar.ts；domain/lunar.ts 只做兼容再导出。
            const sharedCoreLunar = path.basename(file) === "lunar.ts" && imported === "../libs/core/lv-lunar.ts";
            // T-W2-16 Phase 2 ②：共享 IAL 纯函数原语由 sync-kit 投射在 src/libs/core/lv-ial.ts（零依赖纯函数）。
            const sharedIal = imported === "../libs/core/lv-ial.ts";
            // T-W3-13 四原语：有界日志裁剪与宿主只读探测由 sync-kit 投射在 src/libs/core/（零依赖纯函数）。
            const sharedBoundedLog = imported === "../libs/core/lv-bounded-log.ts";
            const sharedHostReadonly = imported === "../libs/core/lv-host-readonly.ts";
            // Wave5 兼容读门禁：持久化边界 schema 门禁由 sync-kit 投射至 src/libs/core/lv-boundary-schema.ts。
            const sharedBoundarySchema = imported === "../libs/core/lv-boundary-schema.ts";
            const upward = imported.startsWith("..") && !imported.startsWith("../domain") && !sharedCoreLunar && !sharedIal && !sharedBoundedLog && !sharedHostReadonly && !sharedBoundarySchema;
            assert.ok(
                !external && !upward,
                `${file} 违规依赖了 ${imported}；domain 层只允许相对引用自身`,
            );
        }
    }
});

test("domain 层运行时相对导入必须带 .ts 扩展名（node --test 直跑约束）", () => {
    const domainDir = path.join(SRC, "domain");
    for (const file of listFiles(domainDir, ".ts")) {
        for (const imported of importsOf(file)) {
            const isRelativeSelf = imported.startsWith("./") || imported.startsWith("../domain");
            const hasExtension = imported.endsWith(".ts");
            assert.ok(
                !isRelativeSelf || hasExtension,
                `${file} 的运行时导入 ${imported} 缺少 .ts 扩展名（type-only 导入不受限）`,
            );
        }
    }
});

test("api/data/domain/bridge/services 层不得依赖组件层、panels 或 svelte", () => {
    for (const dir of ["api", "data", "domain", "bridge"]) {
        for (const file of listFiles(path.join(SRC, dir), ".ts")) {
            for (const imported of importsOf(file)) {
                const forbidden =
                    imported.includes("components") ||
                    imported.includes("panels") ||
                    imported.startsWith("svelte") ||
                    imported.startsWith("siyuan") && dir === "domain";
                assert.ok(!forbidden, `${file} 违规依赖了 ${imported}`);
            }
        }
    }
    // services 层允许 siyuan（Plugin 类型）与 api/data/domain，但禁止组件与 panels
    for (const file of listFiles(path.join(SRC, "services"), ".ts")) {
        for (const imported of importsOf(file)) {
            const forbidden = imported.includes("components") || imported.includes("panels") || imported.startsWith("svelte");
            assert.ok(!forbidden, `${file} 违规依赖了 ${imported}`);
        }
    }
});

test("内核网络请求只能出现在 api/ 层", () => {
    const files = listFiles(SRC, ".ts").concat(listFiles(SRC, ".svelte"));
    for (const file of files) {
        // api/ 是内核交互的唯一边界；其它层不得直接调用宿主 fetch 或浏览器 fetch。
        if (path.relative(SRC, file).split(path.sep)[0] === "api") continue;
        const content = fs.readFileSync(file, "utf8");
        const importsKernelTransport = /\bimport\s*\{[^}]*\b(?:fetchPost|fetchSync)\b[^}]*\}\s*from\s*["']siyuan["']/.test(content);
        // 小驴生态共享标准库（由快门同步分发、严禁本地改动）：其唯一网络请求是外部
        // AI 网关端点（用户自配 endpoint，非思源内核路由），因此豁免裸 fetch 检查，
        // 但仍禁止导入内核传输函数。
        const rel = path.relative(SRC, file).replace(/\\/g, "/");
        // 小驴生态共享 kit 投影文件（唯一事实源同步，严禁本地改动）：
        // lv-notice-kit 的 AI 网关请求与 core/lv-kernel-readonly 的注入式只读传输（仅调用注入的 api.client.fetch）
        // 不属于本仓业务层直连内核；业务引用仍须经 api/ 适配器。
        const isSharedKit = rel === "libs/lv-notice-kit.ts" || rel === "libs/core/lv-kernel-readonly.ts";
        const directNetworkCall = !isSharedKit && /\b(?:fetch|fetchPost|fetchSync)\s*\(/.test(content);
        assert.ok(
            !directNetworkCall && !importsKernelTransport,
            `${file} 直接发网络请求或导入内核传输函数，内核交互必须经 api/ 层`,
        );
    }
});

test("插件自管 JSON 只能通过 data/storage.ts 访问宿主存储", () => {
    const storageFile = path.join(SRC, "data", "storage.ts");
    for (const file of listFiles(SRC, ".ts").concat(listFiles(SRC, ".svelte"))) {
        if (file === storageFile) continue;
        const content = fs.readFileSync(file, "utf8");
        // 仅拦截对宿主 Plugin 实例的直接调用，避免误报文档字符串和测试夹具。
        assert.ok(
            !/\b[A-Za-z_$][\w$]*\s*\.\s*(?:loadData|saveData)\s*\(/.test(content),
            `${file} 直接访问 loadData/saveData；插件自管 JSON 必须经 data/storage.ts`,
        );
    }
});

test("全 src 禁运行期动态 import（v0.4.0 事故防线：CJS 产物会拆出 require 相对 chunk，宿主 loader 加载即失败）", () => {
    for (const file of listFiles(SRC, ".ts").concat(listFiles(SRC, ".svelte"))) {
        const content = fs.readFileSync(file, "utf8");
        /* type 位置的 import("@/...") 是编译期擦除的类型引用，不受限；
           运行期动态 import 形如 await import(…) / = import(…) / => import(…) */
        const runtime = content
            .split(/\r?\n/)
            .filter((line) => !/^\s*(import type |\*\/)/.test(line))
            .join("\n");
        const dynamic = [...runtime.matchAll(/(?:await|=|=>)\s*import\s*\(/g)].map((match) => match.index);
        assert.ok(
            dynamic.length === 0,
            `${file} 含运行期动态 import（${dynamic.length} 处）——CJS 构建会拆出独立 chunk，宿主 require 无法解析相对路径导致插件加载失败；请改为静态导入`,
        );
    }
});

test("测试套件完整性守门：tests/ 目录下的全部测试文件必须在 package.json 的 test 脚本中覆盖（防静默遗漏）", () => {
    const pkgPath = path.resolve(import.meta.dirname, "..", "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    /* test 脚本可以拆成 run-s 子脚本（test:unit / test:ecosystem:reliability），
       这里递归展开一层层引用的 npm script，再按原有 glob/清单两种方式守门。 */
    const resolveTestScript = (name: string, seen = new Set<string>()): string => {
        if (seen.has(name)) return "";
        seen.add(name);
        const command = pkg.scripts?.[name] ?? "";
        const parts = command.split(/\s+/);
        if (parts[0] !== "run-s") return command;
        return parts.slice(1).map((child: string) => resolveTestScript(child, seen)).join(" ");
    };
    const testScript = resolveTestScript("test");

    const testsDir = path.resolve(import.meta.dirname, "..", "tests");
    const actualTestFiles = fs.readdirSync(testsDir)
        .filter((file) => /\.test\.(ts|mjs)$/.test(file))
        .map((file) => `tests/${file}`);

    const hasGlobCoverage = testScript.includes("tests/**/*.test.ts") && testScript.includes("tests/**/*.test.mjs");
    if (hasGlobCoverage) {
        assert.ok(actualTestFiles.length > 0, "tests 目录下应存在测试文件");
        return;
    }

    const registered = new Set(testScript.split(/\s+/).filter((item: string) => item.startsWith("tests/")));

    for (const testFile of actualTestFiles) {
        assert.ok(
            registered.has(testFile),
            `${testFile} 存在但未在 package.json 的 test 脚本中登记；请加入 "test" 清单以确保 CI 与单测全量运行`,
        );
    }

    assert.equal(
        registered.size,
        actualTestFiles.length,
        `package.json test 脚本登记的测试文件数（${registered.size}）与 tests/ 目录下实际文件数（${actualTestFiles.length}）不一致`,
    );
});

test("循环依赖守卫 · src/ 循环依赖数必须恒为 0 (S1 已切断全部 5 组 SCC / 6 条环)", () => {
    const rootDir = path.resolve(import.meta.dirname, "..");
    const cmd = process.platform === "win32" ? "cmd.exe" : "npx";
    const args = process.platform === "win32"
        ? ["/c", "npx", "madge", "--circular", "--extensions", "ts,js,svelte", "--json", "src/"]
        : ["madge", "--circular", "--extensions", "ts,js,svelte", "--json", "src/"];

    const res = spawnSync(cmd, args, {
        cwd: rootDir,
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
    });

    let cycles: string[][] = [];
    try {
        cycles = JSON.parse(res.stdout || "[]");
    } catch (err: any) {
        assert.fail(`解析 madge 输出失败: ${err?.message}\nstdout: ${res.stdout}\nstderr: ${res.stderr}`);
    }

    assert.equal(
        cycles.length,
        0,
        `检测到循环依赖！必须保持 0 环:\n${JSON.stringify(cycles, null, 2)}`,
    );
});

test("架构边界基线守卫 · vite.config.ts 严格锁定 codeSplitting: false 防崩溃红线", () => {
    const rootDir = path.resolve(import.meta.dirname, "..");
    const viteConfig = fs.readFileSync(path.join(rootDir, "vite.config.ts"), "utf-8");
    assert.match(viteConfig, /codeSplitting:\s*false/, "vite.config.ts 必须锁定 codeSplitting: false");
});

test("架构边界基线守卫 · src/index.ts 导出默认插件类并实现完整生命周期 (onload / onunload)", () => {
    const rootDir = path.resolve(import.meta.dirname, "..");
    const indexContent = fs.readFileSync(path.join(rootDir, "src", "index.ts"), "utf-8");
    assert.match(indexContent, /export\s+default\s+class\s+LvContactsPlugin\s+extends\s+Plugin/, "入口必须导出 LvContactsPlugin");
    assert.match(indexContent, /\bonload\s*\(\s*\)/, "插件必须实现 onload");
    assert.match(indexContent, /\bonunload\s*\(\s*\)/, "插件必须实现 onunload");
});

test("生态基建守护 · lv-kit 投射文件必须完整存在且不得私自修改/删除", () => {
    const rootDir = path.resolve(import.meta.dirname, "..");
    const noticeKit = path.join(rootDir, "src", "libs", "lv-notice-kit.ts");
    const uiKit = path.join(rootDir, "src", "libs", "ui", "lv-ui.ts");
    assert.ok(fs.existsSync(noticeKit), "src/libs/lv-notice-kit.ts 必须存在");
    assert.ok(fs.existsSync(uiKit), "src/libs/ui/lv-ui.ts 必须存在");
    assert.ok(fs.statSync(noticeKit).size > 1000, "lv-notice-kit.ts 文件过小");
    assert.ok(fs.statSync(uiKit).size > 1000, "lv-ui.ts 文件过小");
});

test("发布门禁守护 · check-release.mjs 白名单完整覆盖 public/lv-kit-*.js（含 lv-kit-reconcile.js）", () => {
    const rootDir = path.resolve(import.meta.dirname, "..");
    const scriptContent = fs.readFileSync(path.join(rootDir, "scripts", "check-release.mjs"), "utf-8");
    const match = scriptContent.match(/const\s+ALLOWED_LV_KIT_CHUNKS\s*=\s*\/([^/]+)\/([gimsuy]*);/);
    assert.ok(match, "scripts/check-release.mjs 必须声明 ALLOWED_LV_KIT_CHUNKS 正则");
    const allowRe = new RegExp(match[1], match[2]);

    const pubDir = path.join(rootDir, "public");
    const kitChunks = fs.readdirSync(pubDir).filter((f) => /^lv-kit-.*\.js$/.test(f)).sort();
    assert.ok(kitChunks.includes("lv-kit-reconcile.js"), "public/ 必须包含 v210 新增 lv-kit-reconcile.js");
    for (const chunk of kitChunks) {
        assert.match(chunk, allowRe, `check-release.mjs ALLOWED_LV_KIT_CHUNKS 遗漏合法分包: ${chunk}`);
    }
    assert.doesNotMatch("chunk-random.js", allowRe, "非白名单 js chunk 不得被放行");
    assert.doesNotMatch("lv-kit-unknown.js", allowRe, "未知 lv-kit chunk 不得被放行");
});

