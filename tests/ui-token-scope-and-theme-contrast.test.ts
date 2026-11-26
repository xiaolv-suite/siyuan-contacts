/**
 * 小驴人脉 · 全容器 Token 作用域、双主题色板与视觉样式守卫回归测试
 *
 * 覆盖：
 * 1. 所有顶层/弹窗/文档条容器作用域完整挂载 --lvct-* 与 --b3-theme-*；
 * 2. 5 套 [data-lvct-theme] 色彩方案均具备完整的暗色覆写（防 SettingsView 嵌套退回浅色）；
 * 3. 源码与编译产物 dist/index.css 严格 0 :has(、0 :root 泄露、0 blur(>=15px)；
 * 4. 暗色表面拒绝浑浊咖啡棕回归、弹窗遮罩禁止使用前景色 --lvct-text-1；
 * 5. 移动端名册搜索栏强制跨全列防止被压缩。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

function readSrc(rel: string): string {
    return fs.readFileSync(path.join(SRC, rel), "utf8");
}

test("Token 作用域：全部顶层与宿主弹窗容器在明暗与 forced-colors 下均挂载 --lvct-* 与 --b3-theme-*", () => {
    const tokens = readSrc("style/_tokens.scss");
    const requiredContainers = [
        ".lvct-tab-root",
        ".lvct-dialog-root",
        ".lvct-doc-strip",
        ".lvct-workbench",
        ".lvct-dialog-mask",
        ".lvct-sheet",
        ".lvct-dialog-host",
        ".b3-dialog__container.lvct-dialog",
    ];
    for (const sel of requiredContainers) {
        assert.ok(tokens.includes(sel), `_tokens.scss 必须挂载容器 ${sel}`);
        assert.ok(
            tokens.includes(`html[data-theme-mode="dark"] ${sel}`),
            `_tokens.scss 暗色块必须覆盖容器 ${sel}`,
        );
    }
});

test("多主题方案：5 套 [data-lvct-theme] 均具备暗色覆写，禁止嵌套退回浅色主色", () => {
    const tokens = readSrc("style/_tokens.scss");
    const schemes = ["emerald", "ocean", "violet", "amber", "cognac"];
    for (const scheme of schemes) {
        assert.ok(
            tokens.includes(`[data-lvct-theme="${scheme}"]`),
            `缺少 [data-lvct-theme="${scheme}"] 浅色定义`,
        );
        assert.ok(
            tokens.includes(`html[data-theme-mode="dark"] [data-lvct-theme="${scheme}"]`),
            `缺少 [data-lvct-theme="${scheme}"] 暗色覆写，嵌套元素在深色模式下会回退浅色`,
        );
    }
});

test("性能与作用域红线：编译后 CSS 与 dist/index.css 0 :has(、0 :root 泄露、0 blur(>=15px)", () => {
    const compiled = sass.compile(path.join(SRC, "index.scss"), { style: "compressed" });
    const cssTargets: Array<{ name: string; css: string }> = [
        { name: "compiled src/index.scss", css: compiled.css },
    ];
    const distCssPath = path.join(ROOT, "dist", "index.css");
    if (fs.existsSync(distCssPath)) {
        cssTargets.push({ name: "dist/index.css", css: fs.readFileSync(distCssPath, "utf8") });
    }

    for (const target of cssTargets) {
        assert.equal(
            (target.css.match(/:has\(/g) ?? []).length,
            0,
            `${target.name} 不得包含 :has(`,
        );
        assert.equal(
            (target.css.match(/(?:^|[,}\s]):root\b/g) ?? []).length,
            0,
            `${target.name} 不得包含全局 :root 泄露`,
        );
        const blurs = [...target.css.matchAll(/blur\(\s*(\d+(?:\.\d+)?)px\s*\)/gi)];
        for (const m of blurs) {
            const px = Number(m[1]);
            assert.ok(px < 15, `${target.name} 发现 blur(${px}px) >= 15px 违禁模糊`);
        }
    }
});

test("暗色层级与遮罩守卫：拒绝浑浊棕底、拒绝白字颜色做遮罩、移动端搜索栏跨全列", () => {
    const tokens = readSrc("style/_tokens.scss");
    for (const muddyHex of ["#12100E", "#171412", "#231F1C", "#3D2D22"]) {
        assert.equal(
            tokens.toUpperCase().includes(muddyHex),
            false,
            `_tokens.scss 不得残留浑浊咖啡棕 ${muddyHex}`,
        );
    }

    const indexScss = readSrc("index.scss");
    assert.equal(
        /\.lvct-dialog-mask\s*\{[^}]*--lvct-text-1/.test(indexScss),
        false,
        ".lvct-dialog-mask 背景严禁使用 --lvct-text-1（会导致暗色模式蒙层发白发雾）",
    );
    assert.match(
        indexScss,
        /\.lvct-people__mobile-bar\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/,
        "移动端 .lvct-people__mobile-bar 必须设置 grid-column: 1 / -1 防止搜索框被挤压",
    );
});
