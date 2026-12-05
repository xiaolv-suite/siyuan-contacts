/**
 * 2026-12-05 P1-2（msg#8891）回归：小驴人脉 900px 中宽（工作台 580px）。
 * 早先的 @container lvct-workbench (max-width: 760px) 会声明底栏导航为 4 等分
 * 网格，但同一文件中更靠后的基础层 .lvct-workbench__nav{display:flex;
 * flex-direction:column} 在级联上把它覆盖，导航竖排、底栏高约 301px。
 * 修正块必须晚于基础声明，并恢复横向 4 等分紧凑底栏，同时不碰 390 移动端。
 */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const SCSS_PATH = path.join(ROOT, "src", "index.scss");
const scss = fs.readFileSync(SCSS_PATH, "utf8");

test("中宽底栏导航修正块位于基础层之后（级联顺序）", () => {
    const base = scss.match(/\.lvct-workbench__nav\s*\{\s*display:\s*flex;\s*flex-direction:\s*column;\s*gap:/);
    assert.ok(base, "基础 .lvct-workbench__nav 纵向列声明必须存在");
    const fixIdx = scss.indexOf("2026-12-05 P1-2");
    assert.ok(fixIdx >= 0, "缺少中宽底栏导航修正块");
    assert.ok(fixIdx > base!.index!, "修正块必须位于基础导航声明之后，否则会被后置基础层覆盖");
});

test("修正块恢复横向 4 等分紧凑底栏并保护移动端", () => {
    const start = scss.indexOf("2026-12-05 P1-2");
    const block = scss.slice(start, start + 2600);
    assert.match(block, /@media \(min-width: 641px\)/, "修正块必须限定视口 ≥641px，避免影响 390 移动端");
    assert.match(block, /@container lvct-workbench \(max-width: 760px\)/, "修正块必须锚定工作台容器断点");
    assert.match(
        block,
        /\.lvct-workbench\[data-narrow="true"\]\s*\{[\s\S]*?\.lvct-workbench__nav\s*\{[\s\S]*?display:\s*grid;[\s\S]*?grid-template-columns:\s*repeat\(4,\s*minmax\(50px,\s*1fr\)\)/,
        "中宽兜底导航必须为 4 等分横向网格",
    );
    assert.match(block, /\.lvct-workbench__nav-item\s*\{[\s\S]*?flex-direction:\s*column;/, "底栏项图标在上文字在下");
    assert.match(block, /\.lvct-workbench__nav-text[\s\S]*?min-width:\s*24px;/, "底栏文字保留可测宽度，避免塌进图标盒");
    assert.doesNotMatch(block, /!important/, "修正块不应依赖 !important 压层级");
});

test("编译后修正声明晚于基础导航声明", () => {
    const { css } = sass.compile(SCSS_PATH, { style: "compressed" });
    const base = css.indexOf(".lvct-workbench__nav{display:flex;flex-direction:column;gap:");
    assert.ok(base >= 0, "编译产物缺少基础导航声明");
    const fix = css.lastIndexOf("@container lvct-workbench (max-width: 760px)");
    assert.ok(fix > base, "编译后修正容器查询必须晚于基础导航声明");
    const tail = css.slice(fix, fix + 900);
    assert.match(tail, /display:grid/, "编译后修正块必须输出 display:grid");
    assert.match(tail, /grid-template-columns:repeat\(4, minmax\(50px, 1fr\)\)/, "编译后修正块必须输出 4 等分网格");
});
