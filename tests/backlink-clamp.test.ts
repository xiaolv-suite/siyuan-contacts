import { test } from "node:test";
import assert from "node:assert/strict";
import { readPersonDetailSources } from "./person-detail-sources.ts";
import fs from "node:fs";
import path from "node:path";
import { isBacklinkOverflow, toggleBacklinkExpanded } from "../src/domain/backlink-clamp.ts";

const SRC = path.resolve(import.meta.dirname, "..", "src");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");

test("反链正文超过阈值才折叠，短内容不出现展开按钮", () => {
    assert.equal(isBacklinkOverflow(0, 200), false, "空内容不折叠");
    assert.equal(isBacklinkOverflow(20, 200), false, "单行内容不折叠");
    assert.equal(isBacklinkOverflow(150, 200), false);
    assert.equal(isBacklinkOverflow(201, 200), false, "2px 亚像素误差内不折叠");
    assert.equal(isBacklinkOverflow(203, 200), true);
    assert.equal(isBacklinkOverflow(260, 260), false);
    assert.equal(isBacklinkOverflow(263, 260), true);
});

test("展开/收起按单条切换，不影响其它反链", () => {
    const once = toggleBacklinkExpanded([], "b1");
    assert.deepEqual(once, ["b1"]);
    const twice = toggleBacklinkExpanded(once, "b2");
    assert.deepEqual(twice, ["b1", "b2"]);
    const collapsed = toggleBacklinkExpanded(twice, "b1");
    assert.deepEqual(collapsed, ["b2"]);
});

test("人物详情反链卡片接入限高、展开按钮与 aria 状态", () => {
    const detail = readPersonDetailSources();
    assert.match(detail, /class:is-clamped=\{overflowingBacklinkIds\.includes\(bItem\.blockId\) && !isBacklinkExpanded\(bItem\.blockId\)\}/);
    assert.match(detail, /use:backlinkClamp=\{bItem\.blockId\}/);
    assert.match(detail, /aria-expanded=\{isBacklinkExpanded\(bItem\.blockId\)\}/);
    assert.match(detail, /onclick=\{\(\) => toggleBacklinkCard\(bItem\.blockId\)\}/);
    assert.match(detail, /isBacklinkExpanded\(bItem\.blockId\) \? "收起 ↑" : "展开全部 ↓"/);
    assert.match(detail, /function backlinkClamp\(node: HTMLElement, id: string\)/);
    assert.match(detail, /isBacklinkOverflow\(node\.scrollHeight, limit\)/);
});

test("反链正文限高样式：390 为 200px、桌面 260px，并保留长 URL 换行", () => {
    const scss = read("index.scss");
    assert.match(scss, /--lvct-backlink-clamp-h:\s*260px;/);
    assert.match(scss, /@media \(max-width: 760px\)[\s\S]*?--lvct-backlink-clamp-h:\s*200px;/);
    assert.match(scss, /\.lvct-backlink-card > \.lvct-detail__timeline-note\.is-clamped\s*\{[^}]*max-height:\s*var\(--lvct-backlink-clamp-h\);[^}]*overflow:\s*hidden;[^}]*mask-image:\s*linear-gradient/s);
    assert.match(scss, /\.lvct-backlink-card > \.lvct-detail__timeline-note\s*\{[^}]*overflow-wrap:\s*anywhere;/s);
});
