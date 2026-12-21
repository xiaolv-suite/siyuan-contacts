import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const controls = read("src/style/_controls.scss");
const indexScss = read("src/index.scss");

function reducedControlsBlock(): string {
    const marker = "@media (prefers-reduced-motion: reduce)";
    const start = controls.indexOf(marker);
    assert.ok(start >= 0, "controls reduced block missing");
    const open = controls.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < controls.length; i += 1) {
        if (controls[i] === "{") depth += 1;
        else if (controls[i] === "}") {
            depth -= 1;
            if (depth === 0) return controls.slice(start, i + 1);
        }
    }
    throw new Error("unterminated controls reduced block");
}

test("topic#158 人脉 reduced-motion：控制层通用规则保留 opacity 过渡而非 .01ms 压平", () => {
    const block = reducedControlsBlock();
    assert.match(block, /animation:\s*none\s*!important;/);
    assert.match(block, /transition-property:\s*opacity\s*!important;/);
    assert.match(block, /scroll-behavior:\s*auto\s*!important;/);
    assert.doesNotMatch(block, /transition-duration:\s*var\(--lvct-dur-none\)\s*!important;/);
    assert.match(block, /\.lvct-dialog-mask,\s*\.lvct-dialog-panel\s*\{\s*animation:\s*none\s*!important;\s*\}/);
});

test("topic#158 人脉 reduced-motion：移除 index.scss 两个冗余 .01ms/transition:none 覆盖", () => {
    assert.doesNotMatch(indexScss, /transition-duration:\s*\.01ms\s*!important;/);
    assert.doesNotMatch(indexScss, /\.lvct-people__create,\s*\.lvct-person-card\s*\{\s*transition:\s*none;/);
    const compiled = sass.compile(path.join(ROOT, "src/index.scss"), { style: "expanded", quietDeps: true }).css;
    assert.match(compiled, /transition-property:\s*opacity\s*!important;/);
    assert.match(compiled, /@media \(prefers-reduced-motion: reduce\)/);
    assert.match(compiled, /:is\(\.lvct-tab-root, \.lvct-dialog-root,/);
});
