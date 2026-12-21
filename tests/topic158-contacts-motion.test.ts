import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const SCSS = path.join(ROOT, "src", "index.scss");

function compiledCss(): string {
    return sass.compile(SCSS, { style: "expanded", quietDeps: true }).css;
}

function keyframeBody(css: string, name: string): string {
    const marker = `@keyframes ${name}`;
    const start = css.indexOf(marker);
    assert.ok(start >= 0, `缺少 ${marker}`);
    const open = css.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < css.length; i += 1) {
        if (css[i] === "{") depth += 1;
        else if (css[i] === "}") {
            depth -= 1;
            if (depth === 0) return css.slice(open + 1, i);
        }
    }
    throw new Error(`unterminated ${marker}`);
}

test("topic#158 人脉划词浮层与移动底部 sheet 的 keyframes 已定义且为轻量 transform/opacity", () => {
    const css = compiledCss();
    const scale = keyframeBody(css, "lvct-scale-in");
    const sheet = keyframeBody(css, "lvct-sheet-up");

    for (const [name, body, transformToken] of [
        ["lvct-scale-in", scale, "scale("],
        ["lvct-sheet-up", sheet, "translateY("],
    ] as const) {
        assert.match(body, /opacity:\s*0/, `${name} 应从 opacity 0 入场`);
        assert.match(body, /opacity:\s*1/, `${name} 应回到 opacity 1`);
        assert.ok(body.includes(transformToken), `${name} 应使用 ${transformToken} 轻量位移/缩放`);
    }
    assert.equal((css.match(/@keyframes lvct-scale-in/g) ?? []).length, 1);
    assert.equal((css.match(/@keyframes lvct-sheet-up/g) ?? []).length, 1);
});

test("topic#158 两处 animated 选择器引用对应 keyframes，且 reduced-motion 下禁用", () => {
    const css = compiledCss();
    assert.match(
        css,
        /\.lvct-selection-modal\s*\{[^}]*animation:\s*lvct-scale-in\s+0\.15s\s+var\(--lvct-ease\)/,
    );
    assert.match(
        css,
        /\.lvct-selection-modal--mobile\s*\{[^}]*animation:\s*lvct-sheet-up\s+0\.22s\s+var\(--lvct-ease\)/,
    );
    assert.match(
        css,
        /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.lvct-selection-modal,\s*\.lvct-selection-modal--mobile\s*\{\s*animation:\s*none\s*!important;/,
    );
    const source = fs.readFileSync(SCSS, "utf8");
    assert.match(source, /@keyframes lvct-scale-in\s*\{[\s\S]*?@keyframes lvct-sheet-up\s*\{/);
});
