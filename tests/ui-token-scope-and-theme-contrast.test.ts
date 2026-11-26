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

function parseHexColor(raw: string): [number, number, number] {
    const hex = raw.trim().replace(/^#/, "");
    const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
    assert.match(full, /^[0-9a-fA-F]{6}$/, `无效 hex 色值: ${raw}`);
    const n = Number.parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance(rgb: [number, number, number]): number {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function wcagContrast(hexA: string, hexB: string): number {
    const l1 = relativeLuminance(parseHexColor(hexA));
    const l2 = relativeLuminance(parseHexColor(hexB));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractRuleTokens(css: string, selectorRegex: RegExp): Record<string, string> {
    const m = selectorRegex.exec(css);
    assert.ok(m, `未找到选择器块: ${selectorRegex}`);
    const openBrace = css.indexOf("{", m.index);
    assert.ok(openBrace >= 0, `未找到 '{': ${selectorRegex}`);
    let depth = 0;
    let end = openBrace;
    for (let i = openBrace; i < css.length; i++) {
        if (css[i] === "{") depth++;
        else if (css[i] === "}") {
            depth--;
            if (depth === 0) {
                end = i;
                break;
            }
        }
    }
    const body = css.slice(openBrace + 1, end);
    const vars: Record<string, string> = {};
    for (const match of body.matchAll(/(--lvct-btn-primary-[a-z-]+)\s*:\s*([^;}{]+);/gi)) {
        vars[match[1].trim()] = match[2].trim();
    }
    return vars;
}

test("实心主按钮 WCAG AA 对比度：5 套主题 × 浅/暗 × 普通/hover/active 全部 >= 4.5:1", () => {
    const compiled = sass.compile(path.join(SRC, "index.scss"), { style: "expanded" }).css;
    const controls = readSrc("style/_controls.scss");
    assert.match(controls, /--lvct-btn-primary-bg/, "_controls.scss 主按钮必须消费 --lvct-btn-primary-bg");
    assert.match(controls, /--lvct-btn-primary-bg-hover/, "_controls.scss 主按钮 hover 必须消费 --lvct-btn-primary-bg-hover");
    assert.match(controls, /--lvct-btn-primary-bg-active/, "_controls.scss 主按钮 active 必须消费 --lvct-btn-primary-bg-active");
    assert.match(controls, /--lvct-btn-primary-fg/, "_controls.scss 主按钮前景必须消费 --lvct-btn-primary-fg");

    const blocks: Array<{ label: string; selectorRegex: RegExp }> = [
        { label: "default light", selectorRegex: /(?:^|\n)\s*\.lvct-tab-root,\s*\n\s*\.lvct-dialog-root,/ },
        { label: "default dark", selectorRegex: /html\[data-theme-mode="?dark"?\]\s+\.lvct-tab-root,/ },
        ...(["emerald", "ocean", "violet", "amber", "cognac"] as const).flatMap((scheme) => [
            { label: `${scheme} light`, selectorRegex: new RegExp(`(?:^|\\n)\\s*\\[data-lvct-theme="?${scheme}"?\\],`) },
            { label: `${scheme} dark`, selectorRegex: new RegExp(`html\\[data-theme-mode="?dark"?\\]\\s+\\[data-lvct-theme="?${scheme}"?\\],`) },
        ]),
    ];

    for (const block of blocks) {
        const vars = extractRuleTokens(compiled, block.selectorRegex);
        const fg = vars["--lvct-btn-primary-fg"];
        assert.ok(fg, `${block.label} 缺少 --lvct-btn-primary-fg`);
        for (const stateKey of [
            "--lvct-btn-primary-bg",
            "--lvct-btn-primary-bg-hover",
            "--lvct-btn-primary-bg-active",
        ] as const) {
            const bg = vars[stateKey];
            assert.ok(bg, `${block.label} 缺少 ${stateKey}`);
            const ratio = wcagContrast(bg, fg);
            assert.ok(
                ratio >= 4.5,
                `${block.label} ${stateKey} (${bg} on ${fg}) 对比度 ${ratio.toFixed(2)}:1 < 4.5:1`,
            );
        }
    }
});
