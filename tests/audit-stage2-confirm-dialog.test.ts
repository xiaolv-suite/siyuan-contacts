import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");
const source = readFileSync(path.join(SRC, "libs", "confirm-dialog.ts"), "utf8");

test("Stage2 安全边界：confirm-dialog 不得再回退 window.prompt / window.confirm", () => {
    assert.doesNotMatch(source, /window\.prompt\s*\(/);
    assert.doesNotMatch(source, /window\.confirm\s*\(/);
    // prompt 的最终降级必须是取消，而不是浏览器阻塞输入框
    const promptFn = source.match(/export function promptDialog\([\s\S]*?(?=\n\/\*\*|\nfunction confirmWithDialog)/)?.[0] ?? "";
    assert.ok(promptFn.length > 0, "缺少 promptDialog");
    assert.match(promptFn, /return Promise\.resolve\(null\);\s*\n}/);
});

test("Stage2 安全边界：确认框使用自建 DOM Dialog，默认焦点取消且支持 IME/ Esc", () => {
    assert.match(source, /function confirmWithDialog\(options: ConfirmDialogOptions\): Promise<boolean>/);
    assert.match(source, /if \(typeof Dialog !== "function"\) return Promise\.resolve\(false\)/);
    assert.match(source, /new Dialog\(\{/);
    assert.match(source, /escapeHtml\(options\.message\)/);
    assert.match(source, /setTimeout\(\(\) => cancelBtn\?\.focus\(\), 80\)/);
    const fallbackStart = source.indexOf("function confirmWithDialog");
    const fallbackEnd = source.indexOf("/**", fallbackStart + 10);
    const fallback = source.slice(fallbackStart, fallbackEnd > fallbackStart ? fallbackEnd : undefined);
    assert.ok(fallback.length > 0, "缺少 confirmWithDialog 实现");
    assert.match(fallback, /e\.isComposing \|\| e\.keyCode === 229/);
    assert.match(fallback, /e\.key === "Escape"[\s\S]*?finish\(false\)/);
    assert.match(fallback, /cancelBtn\?\.addEventListener\("click", \(\) => finish\(false\)\)/);
    assert.match(fallback, /okBtn\?\.addEventListener\("click", \(\) => finish\(true\)\)/);
});

test("Stage2 安全边界：siyuan.confirm 抛错时走安全 false，不再触碰浏览器原生确认", () => {
    const confirmFn = source.slice(source.indexOf("export function confirmDialog"));
    assert.ok(confirmFn.length > 0, "缺少 confirmDialog");
    assert.match(confirmFn, /catch \{\s*resolve\(false\);\s*\}/);
    assert.match(confirmFn, /return confirmWithDialog\(options\);/);
    assert.doesNotMatch(confirmFn, /window\.(prompt|confirm)/);
});
