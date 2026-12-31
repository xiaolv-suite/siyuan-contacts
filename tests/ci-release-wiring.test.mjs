import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const packageJson = JSON.parse(read("package.json"));
const ci = read(".github/workflows/ci.yml");
const release = read(".github/workflows/release.yml");
const cjsSuite = read("tests/ecosystem-reliability.test.cjs");
const cjsShardDir = path.join(root, "tests", "ecosystem-reliability");
const cjsAllText = [
    cjsSuite,
    ...(fs.existsSync(cjsShardDir)
        ? fs.readdirSync(cjsShardDir)
            .filter((name) => name.endsWith(".cjs"))
            .sort()
            .map((name) => fs.readFileSync(path.join(cjsShardDir, name), "utf8"))
        : []),
].join("\n");

const stepBlock = (workflow, name) => {
    const marker = `- name: ${name}`;
    const start = workflow.indexOf(marker);
    assert.notEqual(start, -1, `工作流缺少 step：${name}`);
    const rest = workflow.slice(start + marker.length);
    const next = rest.search(/\n\s+- (?:name|uses|run):/);
    return next === -1 ? rest : rest.slice(0, next);
};

const jobBlock = (workflow, job) => {
    const marker = `\n  ${job}:\n`;
    const start = workflow.indexOf(marker);
    assert.notEqual(start, -1, `工作流缺少 job：${job}`);
    const rest = workflow.slice(start + 1);
    const next = rest.search(/\n  [a-zA-Z0-9_-]+:\n    runs-on:/);
    return next === -1 ? rest : rest.slice(0, next);
};

test("默认 pnpm test 显式覆盖独立 .cjs 生态可靠性用例", () => {
    assert.equal(packageJson.scripts.test, "run-s test:unit test:ecosystem:reliability");
    assert.match(packageJson.scripts["test:unit"], /tests\/\*\*\/\*\.test\.ts/);
    assert.match(packageJson.scripts["test:unit"], /tests\/\*\*\/\*\.test\.mjs/);
    assert.equal(packageJson.scripts["test:ecosystem:reliability"], "node scripts/run-ecosystem-tests.mjs");
    const topLevelCases = [...cjsAllText.matchAll(/^test\(/gm)].length;
    assert.equal(topLevelCases, 75, `生态可靠性用例应为 75 项，当前 ${topLevelCases} 项；变更时同步 CI/发布 step 文案`);
});

test("运行入口输出实际执行/通过/失败数量，失败时以非零码退出", () => {
    const runner = read("scripts/run-ecosystem-tests.mjs");
    assert.match(runner, /tests\/ecosystem-reliability\.test\.cjs/);
    assert.match(runner, /ECOSYSTEM_TESTS executed=\$\{executed\} passed=\$\{passed\} failed=\$\{failed\}/);
    assert.match(runner, /passed !== executed/);
});

test("CI 的 build 与 ui-regression 两个 job 都以阻塞步骤接入新增用例", () => {
    assert.match(ci, /uses:\s*xiaolv-suite\/\.github\/\.github\/workflows\/reusable-plugin-ci\.yml@main/);
    assert.doesNotMatch(ci, /report-only:\s*true/);
    assert.doesNotMatch(ci, /continue-on-error\s*:\s*true/);
    assert.match(ci, /test-command:\s*pnpm test:unit\s*$/m);
    assert.match(ci, /pnpm test:ecosystem:reliability/);
    assert.match(ci, /ui-regression-commands:[\s\S]*pnpm test:ui\s*$/m);
    assert.match(ci, /ui-regression-commands:[\s\S]*pnpm test:ui:mobile\s*$/m);
});

test("发布流程显式执行 .cjs 用例并在日志中打印实际执行数", () => {
    assert.match(release, /uses:\s*xiaolv-suite\/\.github\/\.github\/workflows\/reusable-plugin-release\.yml@main/);
    assert.doesNotMatch(release, /continue-on-error\s*:\s*true/);
    assert.doesNotMatch(release, /^concurrency:/m);
    assert.match(release, /verify-commands:\s*\|-[\s\S]*^\s+pnpm test:unit\s*$/m);
    assert.match(release, /verify-commands:\s*\|-[\s\S]*^\s+pnpm test:ecosystem:reliability\s*$/m);
});

test("release.yml plugin-name 使用仓 slug 而非中文显示名", () => {
    assert.match(release, /^      plugin-name:\s*siyuan-contacts\s*$/m);
    assert.doesNotMatch(release, /plugin-name:\s*小驴人脉/);
});
