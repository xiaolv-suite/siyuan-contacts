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
    const topLevelCases = [...cjsSuite.matchAll(/^test\(/gm)].length;
    assert.equal(topLevelCases, 75, `生态可靠性用例应为 75 项，当前 ${topLevelCases} 项；变更时同步 CI/发布 step 文案`);
});

test("运行入口输出实际执行/通过/失败数量，失败时以非零码退出", () => {
    const runner = read("scripts/run-ecosystem-tests.mjs");
    assert.match(runner, /tests\/ecosystem-reliability\.test\.cjs/);
    assert.match(runner, /ECOSYSTEM_TESTS executed=\$\{executed\} passed=\$\{passed\} failed=\$\{failed\}/);
    assert.match(runner, /passed !== executed/);
});

test("CI 的 build 与 ui-regression 两个 job 都以阻塞步骤接入新增用例", () => {
    const buildJob = jobBlock(ci, "build");
    const ecosystemStep = stepBlock(buildJob, "Ecosystem reliability tests (.cjs, blocking)");
    assert.match(ecosystemStep, /run: pnpm test:ecosystem:reliability/);
    assert.doesNotMatch(ecosystemStep, /continue-on-error/);
    const unitStep = stepBlock(buildJob, "Unit tests (ts/mjs)");
    assert.match(unitStep, /run: pnpm test:unit/);

    assert.match(ci, /name: Desktop \+ mobile UI regression \(blocking\)/);
    const uiJob = jobBlock(ci, "ui-regression");
    assert.doesNotMatch(uiJob, /continue-on-error\s*:\s*true/);
    const mobileStep = stepBlock(uiJob, "Mobile viewport UI regression (blocking)");
    assert.match(mobileStep, /run: pnpm test:ui:mobile/);
    assert.doesNotMatch(mobileStep, /continue-on-error/);
    const desktopStep = stepBlock(uiJob, "Desktop UI regression (blocking)");
    assert.match(desktopStep, /run: pnpm test:ui/);
});

test("发布流程显式执行 .cjs 用例并在日志中打印实际执行数", () => {
    const ecosystemStep = stepBlock(release, "Ecosystem reliability tests (.cjs)");
    assert.match(ecosystemStep, /run: pnpm test:ecosystem:reliability/);
    assert.doesNotMatch(ecosystemStep, /continue-on-error/);
    const unitStep = stepBlock(release, "Unit tests (ts/mjs)");
    assert.match(unitStep, /run: pnpm test:unit/);
});
