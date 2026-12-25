import { compileStyleSources, readStyleSources } from "./style-sources.ts";
/**
 * 人脉-15（A 批）· 地图页桌面默认折叠控制台，首屏优先露出地图画布。
 * 静态契约：组件默认 layersDrawerOpen=false；末尾收口规则让桌面也收起抽屉，
 * 点击「图层与底图」开关才展开（筛选/视角/统计仍在顶栏常驻可见）。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import * as sass from "sass";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const map = read("src/components/people/OfflineContactsMap.svelte");
const scss = readStyleSources();
const compiled = compileStyleSources();

test("人脉-15：地图控制台抽屉默认关闭，开关常驻可展开（含桌面）", () => {
    assert.match(map, /let layersDrawerOpen = \$state\(false\);/);
    assert.match(map, /class="lvct-offline-map__layers-toggle"[\s\S]{0,260}aria-expanded=\{layersDrawerOpen\}[\s\S]{0,200}onclick=\{\(\) => \(layersDrawerOpen = !layersDrawerOpen\)\}/);
    assert.match(map, /class="lvct-offline-map__controls-drawer"[\s\S]{0,80}class:is-open=\{layersDrawerOpen\}/);
    // 顶栏的视角/筛选/统计留在抽屉外常驻，折叠后仍可看到已选条件
    const barStart = map.indexOf('<div class="lvct-offline-map__bar">');
    const toggleStart = map.indexOf('class="lvct-offline-map__layers-toggle"');
    assert.ok(barStart > 0 && toggleStart > barStart, "顶栏在抽屉开关之前，折叠后仍可见");
    const bar = map.slice(barStart, toggleStart);
    assert.match(bar, /lvct-offline-map__perspectives/);
    assert.match(bar, /lvct-offline-map__filters/);
});

test("人脉-15：末尾收口规则覆盖桌面默认隐藏（旧桌面全展开规则仍保留给历史断言）", () => {
    const start = scss.lastIndexOf("人脉-15（2026-12-19）");
    assert.ok(start > 0, "应存在人脉-15 收口段");
    const tail = scss.slice(start);
    assert.match(tail, /\.lvct-offline-map \.lvct-offline-map__layers-toggle \{\s*display: flex;/);
    assert.match(tail, /\.lvct-offline-map \.lvct-offline-map__controls-drawer \{\s*display: none;/);
    assert.match(tail, /\.lvct-offline-map \.lvct-offline-map__controls-drawer\.is-open \{\s*display: flex;/);
    // 编译产物里收口规则位于旧规则之后，层叠后桌面抽屉默认隐藏
    const tailIdx = compiled.lastIndexOf(".lvct-offline-map .lvct-offline-map__controls-drawer{display:none}");
    const baseIdx = compiled.indexOf(".lvct-offline-map__controls-drawer{display:flex");
    assert.ok(baseIdx > 0 && tailIdx > baseIdx, "桌面默认收起规则必须晚于历史全展开规则");
    // 桌面画布高度仍为 440px（≥400 验收），窄容器 300px 规则保持
    assert.match(scss, /\.lvct-map-canvas \{\s*position: relative;\s*width: 100%;\s*height: 440px;/);
    assert.match(scss, /@container lvct-offline-map \(max-width: 760px\) \{[\s\S]{0,220}\.lvct-map-canvas \{\s*height: 300px;/);
    assert.ok(!compiled.includes(":has("));
});
