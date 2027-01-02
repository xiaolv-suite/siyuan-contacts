// T-P1-12（人脉）：
// 1. 插件字族/字号跟随思源宿主（--b3-font-family / --b3-font-family-code / --b3-font-size），
//    16px 默认字号下视觉与历史像素完全一致，宿主调大字号（如 20px）时命名梯级按比例缩放。
// 2. 顶栏 ≥4 图标自动收敛引导复用 lv-kit 共享能力：本仓库只注册 launchpad 入口，
//    自动提示（≥3 项欢迎卡 / ≥2 项活跃收敛）由 lv-notice-kit + lv-kit-compass 统一触发。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const readJson = (rel) => JSON.parse(read(rel));

const TOKENS = read("src/style/_tokens.scss");

function walk(dir, exts, out = []) {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = path.posix.join(dir, entry.name);
        if (entry.isDirectory()) walk(rel, exts, out);
        else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(rel);
    }
    return out;
}

test("T-P1-12 人脉：根字族优先宿主 --b3-font-family / --b3-font-family-code，应用声明无静态字族字面量", () => {
    assert.match(
        TOKENS,
        /--lvct-font-family:\s*var\(--b3-font-family,\s*Inter,\s*"PingFang SC",\s*"Microsoft YaHei",\s*ui-sans-serif,\s*sans-serif\);/,
        "根字族必须把宿主 --b3-font-family 放在首位，保留 16px 家族回退",
    );
    assert.doesNotMatch(
        TOKENS,
        /--lvct-font-family:\s*(?:Inter|"Inter"|-apple-system|system-ui)/,
        "静态字族不得排在宿主变量之前",
    );
    assert.match(
        TOKENS,
        /--lvct-font-code:\s*var\(--b3-font-family-code,\s*monospace\);/,
        "等宽字族必须跟随宿主 --b3-font-family-code",
    );

    const generated = new Set(Object.keys(readJson(".lv-kit.lock.json").generated ?? {}));
    const files = walk("src", [".scss", ".svelte", ".css"]).filter((rel) => !generated.has(rel));
    const offenders = [];
    for (const rel of files) {
        const text = read(rel);
        for (const match of text.matchAll(/(?<![-\w])font-family\s*:\s*([^;}\n]+)/g)) {
            const value = match[1].trim();
            const allowed =
                value === "inherit" ||
                /^var\(--(?:lvct-font-family|lvct-font-code|b3-font-family|b3-font-family-code)\b/.test(value);
            if (!allowed) offenders.push(`${rel}: font-family: ${value}`);
        }
    }
    assert.deepEqual(offenders, [], `应用界面仍有未跟随宿主的 font-family 声明：\n${offenders.join("\n")}`);
});

test("T-P1-12 人脉：命名字号令牌基于 --b3-font-size（默认 16px 不回归，20px 等比缩放），关键容器可伸缩", () => {
    assert.match(TOKENS, /--lvf:\s*var\(--b3-font-size,\s*16px\);/, "必须定义根字号缩放令牌 --lvf 并回退 16px");

    const expectedAt16 = {
        display: 20,
        title: 20,
        "page-title": 20,
        subtitle: 12,
        heading: 13.5,
        body: 13,
        caption: 12,
        micro: 12,
        "section-title": 16,
        metric: 34,
    };
    const ratios = {};
    for (const [name, px] of Object.entries(expectedAt16)) {
        const match = TOKENS.match(
            new RegExp(`--lvct-fs-${name}:\\s*calc\\(var\\(--lvf\\)\\s*\\*\\s*([0-9.]+)\\);`),
        );
        assert.ok(match, `--lvct-fs-${name} 必须由 calc(var(--lvf) * ratio) 驱动`);
        const ratio = Number(match[1]);
        ratios[name] = ratio;
        assert.equal(Number((ratio * 16).toFixed(4)), px, `--lvct-fs-${name} 在 16px 基准下应保持 ${px}px`);
    }
    assert.doesNotMatch(
        TOKENS,
        /--lvct-fs-[a-z-]+:\s*[0-9.]+px\b/,
        "命名字号令牌不应继续写死 px 字面量",
    );
    assert.match(
        TOKENS,
        /@media \(max-width: 640px\)[\s\S]*?--lvct-fs-page-title:\s*calc\(var\(--lvf\) \* 1\.25\);/,
        "窄屏覆写也必须保持 calc(var(--lvf) * ...) 缩放",
    );

    // 20px 宿主字号：相对 16px 基准精确放大 1.25 倍
    assert.equal(Number((ratios["page-title"] * 20).toFixed(4)), 25);
    assert.equal(Number((ratios.body * 20).toFixed(4)), 16.25);
    assert.equal(Number((ratios.caption * 20).toFixed(4)), 15);
    assert.equal(Number((ratios.heading * 20).toFixed(4)), 16.875);
    for (const [name, px] of Object.entries(expectedAt16)) {
        assert.equal(
            Number((ratios[name] * 20).toFixed(4)),
            Number((px * 1.25).toFixed(4)),
            `--lvct-fs-${name} 在 20px 宿主字号下应等比缩放`,
        );
    }

    // 关键容器：弹性布局 + min-width:0，避免字号放大后撑破横向布局
    const indexScss = read("src/index.scss");
    assert.match(
        indexScss,
        /\.lvct-workbench\s*\{[^}]*font-family:\s*var\(--lvct-font-family\);/,
        "工作台根容器必须消费 --lvct-font-family",
    );
    assert.match(
        indexScss,
        /\.lvct-workbench__main\s*\{[^}]*flex:\s*1 1 0%;[^}]*min-width:\s*0;[^}]*min-height:\s*0;/,
        "主内容区必须是弹性列并允许收缩（min-width:0）",
    );
    assert.match(
        indexScss,
        /\.lvct-workbench__header-actions\s*\{[^}]*min-width:\s*0;[^}]*input\s*\{\s*min-width:\s*0;/,
        "页头操作区与输入框必须允许收缩（min-width:0）",
    );
    assert.match(
        indexScss,
        /\.lvct-tab-root\s*\{[^}]*min-height:\s*0;[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/,
        "标签根容器应保持纵向弹性布局",
    );
});

test("T-P1-12 人脉：顶栏 ≥4 图标自动提示复用 lv-kit 共享路径，本仓库只注册 launchpad 入口", () => {
    const ui = read("src/panels/ui-coordinator.ts");
    assert.match(
        ui,
        /lvLaunchpad\.register\(\{[\s\S]*?id:\s*"siyuan-contacts"/,
        "人脉必须向共享 launchpad 注册自身入口（id: siyuan-contacts）",
    );
    assert.doesNotMatch(
        ui,
        /maybeShowOnboardingCard|maybeShowDesktopConvergenceOnboarding|launchpad-onboarding/,
        "不得在主包重复实现自动提示/收敛引导 JS",
    );

    const kit = read("src/libs/lv-notice-kit.ts");
    assert.match(
        kit,
        /register\(item: LvLaunchpadItem\)[\s\S]*?maybeShowOnboardingCard\(\)[\s\S]*?scheduleTopBarConvergence\(/,
        "共享 lv-notice-kit 注册入口后必须触发自动欢迎卡与顶栏收敛检查",
    );
    assert.match(
        kit,
        /function maybeShowOnboardingCard\(\): void \{[\s\S]*?if \(items\.length < 3\) return;[\s\S]*?loadLvKitChunk\(CK_CMP\)\.then\(\(c\) => c\.maybeShowOnboardingCard\?\.\(\)\)/,
        "共享 kit 应在 ≥3 个入口时按需加载罗盘 chunk 显示欢迎卡",
    );
    assert.match(
        kit,
        /function maybeShowDesktopConvergenceOnboarding\(itemCount: number\): void \{[\s\S]*?loadLvKitChunk\(CK_CMP\)\.then\(\(c\) => c\.maybeShowDesktopConvergenceOnboarding\?\.\(itemCount\)\)/,
        "共享 kit 应按需加载罗盘 chunk 显示桌面收敛引导",
    );
    assert.match(
        kit,
        /activeItems\.length >= 2[\s\S]{0,220}maybeShowDesktopConvergenceOnboarding\(activeItems\.length\)/,
        "共享 kit 应在 ≥2 个活跃入口时触发收敛引导",
    );

    const compassChunk = read("public/lv-kit-compass.js");
    assert.match(compassChunk, /maybeShowOnboardingCard:La/, "罗盘 chunk 必须导出 maybeShowOnboardingCard");
    assert.match(compassChunk, /maybeShowDesktopConvergenceOnboarding:Ta/, "罗盘 chunk 必须导出 maybeShowDesktopConvergenceOnboarding");
    assert.match(compassChunk, /e\.length<3\|\|/, "罗盘 chunk 欢迎卡阈值应为 ≥3 项");
});
