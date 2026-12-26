import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_VIEW_PREFERENCES, normalizeViewPreferences } from "../src/domain/preferences.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, "src", rel), "utf8");

test("UI Batch 1 P0-1：LvctIcon <use> 图标显式声明 fill=\"currentColor\"，避免被 svg:not([fill]){fill:none} 隐身", () => {
    const src = readSrc("components/LvctIcon.svelte");
    assert.match(src, /<svg[^>]*fill="currentColor"[^>]*>\s*<use xlink:href=\{href\}><\/use>/s);
});

test("UI Batch 1 P0-2：深色模式对比度守卫（遮罩白底合成对比度 >= 4.5:1 / 发现头像/地图气泡/雷达中心节点）", () => {
    const scss = readStyleSources();
    const radar = readSrc("components/people/MiniRelationRadar.svelte");
    const map = readSrc("components/people/OfflineContactsMap.svelte");

    const overlayMatch = scss.match(/\.lvct-card-preview-overlay\s*\{[^}]*background:\s*rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)[^}]*color:\s*var\(--lvct-color-white,\s*#ffffff\)/s);
    assert.ok(overlayMatch, "未找到 .lvct-card-preview-overlay rgba 背景与白字前景色");
    const [, rS, gS, bS, aS] = overlayMatch;
    const alpha = Number(aS);
    // 最坏情况：纯白 (#FFFFFF) 名片背景合成
    const compRgb = [Number(rS), Number(gS), Number(bS)].map((c) => c * alpha + 255 * (1 - alpha));
    const lin = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const lBg = 0.2126 * lin(compRgb[0]) + 0.7152 * lin(compRgb[1]) + 0.0722 * lin(compRgb[2]);
    const contrastOnWhite = (1.0 + 0.05) / (lBg + 0.05);
    assert.ok(contrastOnWhite >= 4.5, `名片遮罩白底合成对比度 ${contrastOnWhite.toFixed(2)}:1 < 4.5:1`);
    assert.ok(contrastOnWhite >= 9.1, `名片遮罩白底合成对比度应 >= 9.1:1，实测 ${contrastOnWhite.toFixed(2)}:1`);

    assert.match(scss, /\.lvct-discovery-avatar\s*\{[^}]*color:\s*var\(--lvct-on-accent\)/s);
    assert.match(scss, /\.lvct-offline-map__pill[^{]*\{[^}]*&\.is-active\s*\{[^}]*color:\s*var\(--lvct-on-accent\)/s);
    assert.match(radar, /class="lvct-radar-center"[\s\S]*fill="var\(--lvct-on-accent\)"/);
    assert.match(map, /fill=\{isSelected \? "var\(--lvct-accent\)" : "var\(--lvct-text-2\)"\}/);
    assert.match(map, /fill=\{isSelected \? "var\(--lvct-on-accent\)" : "var\(--lvct-bg-surface\)"\}/);
});

test("UI Batch 1 P0-3：OrgComboBox 展开时 Esc 走 dialogEscapeScope 仅关下拉面板，不误关父弹窗", () => {
    const dlg = readSrc("components/LvctDialog.svelte");
    const combo = readSrc("components/org/OrgComboBox.svelte");

    assert.match(dlg, /dialogEscapeScope\(targetEl\)/);
    assert.match(combo, /registerDialogEscapeScope\(wrapEl/);
    assert.match(combo, /registerDialogEscapeScope\(panelEl/);
    assert.match(combo, /<div class="lvct-org-combo"[^>]*onkeydown=\{handleKeydown\}/);
});

test("UI Batch 1 P1：首页清理（排除本人可关闭持久化/日期融入副标题并跨午夜刷新/PersonDetail DOM 与 Tab 序一致+44px/图谱菜单防裁出）", () => {
    const dash = readSrc("components/dashboard/DashboardView.svelte");
    const wb = readSrc("components/Workbench.svelte");
    const notice = readSrc("components/StatusNotice.svelte");
    const detail = readSrc("components/people/PersonDetail.svelte");
    const scss = readStyleSources();

    assert.equal(DEFAULT_VIEW_PREFERENCES.selfExcludedNoticeDismissed, false);
    assert.equal(normalizeViewPreferences({ selfExcludedNoticeDismissed: true }).selfExcludedNoticeDismissed, true);
    assert.equal(normalizeViewPreferences({ selfExcludedNoticeDismissed: "yes" }).selfExcludedNoticeDismissed, false);

    assert.match(notice, /autoHide\s*=\s*true/);
    assert.match(dash, /lvct-dash__insights-scope[\s\S]{0,80}\{insightsScopeText\}/);
    assert.match(dash, /dashInsightsScopeSelf", ""/);
    assert.ok(!dash.includes('message={text("dashSelfExcluded"'), "旧首屏常驻说明条已收入统计标题旁（2026-12-19 首页 UI）");
    assert.match(wb, /let homeDateTick = \$state/);
    assert.match(wb, /lvTicker\.onDateCross\(/);
    assert.match(wb, /visibilitychange/);
    assert.match(detail, /lvct-detail__quick-record-btn[\s\S]*lvct-detail__edit-btn[\s\S]*lvct-detail__icebreaker-btn[\s\S]*lvct-detail__more-tools/);
    assert.match(scss, /\.lvct-detail \.lvct-detail__header-actions\.lvct-detail__hero-actions[\s\S]*min-height:\s*44px/);
    assert.match(scss, /\.lvct-graph__layout-menu\s*\{\s*left:\s*0;\s*right:\s*auto;/);
});
