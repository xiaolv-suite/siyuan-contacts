import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const scss = readFileSync(path.join(ROOT, "src/index.scss"), "utf8").replace(/\r\n/g, "\n");
const MARKER = "topic#151 移动端空间与密度 v1（人脉";
const markerIdx = scss.indexOf(MARKER);
const block = scss.slice(markerIdx);

test("topic#151 人脉移动密度 v1：覆盖块位于文件末尾、晚于 291px 基线与 Q-02", () => {
    assert.ok(markerIdx > 0, "src/index.scss 末尾存在 topic#151 v1 覆盖块");
    assert.ok(scss.lastIndexOf("291px") < markerIdx, "291px 搜索基线仍位于覆盖块之前");
    assert.match(block.slice(0, 400), /@media \(max-width: 640px\)/, "覆盖块仅作用于 ≤640px");
    assert.ok(block.includes(":is(.lvct-tab-root, .lvct-dialog-root, .lvct-workbench, .lvct-sheet)"), "作用域挂在人脉既有根容器，避免 :root 全局污染");
});

test("topic#151 人脉移动密度 v1：旧静态契约与字号下限保持", () => {
    assert.match(block, /--lv-m-hit:\s*44px;/);
    assert.match(block, /--lv-m-control:\s*44px;/);
    // D-0043：筛选胶囊 padding-inline 14px 与行主按钮 44px 仍在新块中成立
    assert.match(block, /\.lvct-dash__queue-pills\s*\{[^}]*padding:\s*5px 14px;/);
    assert.match(block, /\.lvct-dash__row-main\s*\{[^}]*min-height:\s*44px !important;/);
    // 记一笔保持 44×44 本体
    assert.match(block, /\.lvct-detail__quick-record-btn\s*\{[^}]*min-height:\s*44px;/);
    // 旧声明原样保留（topic75 / ui-fixes-batch1 等静态 regex 仍可匹配）
    assert.match(scss, /\.lvct-dash__mobile-quick-card\s*\{[^}]*min-height:\s*48px;/);
    assert.match(scss, /\.lvct-detail__hero-actions\s*\{[^}]*min-height:\s*44px;/);
    // 覆盖块内不得出现 <12px 字号（Q-02）
    const sizes = [...block.matchAll(/font-size:\s*([0-9.]+)px/g)].map((m) => Number(m[1]));
    assert.ok(sizes.length > 0, "覆盖块应包含字号声明");
    assert.ok(sizes.every((v) => v >= 12), `覆盖块字号不得低于 12px：${sizes.filter((v) => v < 12).join(", ")}`);
});

test("topic#151 人脉移动密度 v1：视觉压缩控件统一 44px 透明外扩", () => {
    const hits = [...block.matchAll(/height:\s*var\(--lv-m-hit, 44px\)/g)];
    assert.ok(hits.length >= 10, `预期 ≥10 个 44px 热区外扩，实际 ${hits.length}`);
    for (const sel of [
        ".b3-chip::after",
        ".lvct-dash__head-action::after",
        ".lvct-dash__quick-button::after",
        ".lvct-dash__quick-button--more::after",
        ".lvct-dash__group-head::after",
        ".lvct-people__group-tab::after",
        ".lvct-detail__tag-add-btn::after",
        ".lvct-detail__more-trigger::after",
        ".lvct-detail__link-action::after",
        ".lvct-person-note-card__btn::after",
        ".lvct-detail__mini-pill::after",
        ".lvct-detail__fact-toggle::after",
    ]) {
        assert.ok(block.includes(sel), `覆盖块应包含 ${sel}`);
    }
    // 筛选胶囊单行横滚，保留右缘渐隐与隐藏滚动条
    assert.match(block, /\.lvct-dash__queue-pills\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*overflow-x:\s*auto;/);
    assert.match(block, /\.lvct-dash__queue-pills::-webkit-scrollbar\s*\{\s*display:\s*none;/);
    // 人物详情操作行按内容自适应换行 + 右侧安全留白（F11：避免最右侧按钮贴边溢出）
    assert.match(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions \{[\s\S]{0,120}?display:\s*flex;[\s\S]{0,80}?flex-wrap:\s*wrap;/);
    // 人物详情录入区日期标签仅隐藏视觉文字（input 保留 aria-label="互动日期"），超窄屏/130% 字号不截断日期
    assert.match(block, /\.lvct-detail__quick-date-row > span\s*\{\s*display:\s*none !important;/);
});

test("topic#151 人脉移动密度 v1：真实编译产物 0 个 :has() 且含 v1 token", () => {
    const compiled = sass.compile(path.join(ROOT, "src/index.scss"), { style: "compressed" }).css;
    assert.ok(!compiled.includes(":has("), "compiled CSS 保持 0 :has(");
    assert.match(compiled, /--lv-m-gutter:\s*12px/, "编译产物包含 v1 移动密度 token");
    assert.match(compiled, /height:var\(--lv-m-hit,\s*44px\)/, "编译产物包含 44px 热区外扩");
    // 覆盖块后加载：编译产物中 v1 token 位于 291px 基线之后
    assert.ok(compiled.search(/--lv-m-gutter:\s*12px/) > compiled.lastIndexOf("291px"), "v1 规则在 291px 规则之后输出");
});
