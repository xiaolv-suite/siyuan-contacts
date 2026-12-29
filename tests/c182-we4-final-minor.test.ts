/**
 * topic#182 Wave E 终审 MINOR NOTES 收口回归：
 * 1) 窄主栏隐藏右栏速记时保留 QuickRecordComposer 实例与草稿；组织恢复直达补懒加载名册；
 * 2) 会前速查破冰浮层/⋯菜单 Esc 优先收起并 stopPropagation，打开后焦点移入收起按钮，展开态不再 hover 位移；
 * 3) QuickRecordDialog 操作栏吸底不透明实底+细顶边；移动工作台通知保留手动 ×。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

test("收口-1 窄主栏隐藏不销毁速记组件，组织恢复直达仍触发名册懒加载", () => {
    const dash = read("src/components/dashboard/DashboardView.svelte");
    assert.doesNotMatch(dash, /\{#if !isMobileScreen && !railQuickCollapsed\}/, "不按 railQuickCollapsed 销毁右栏速记");
    assert.match(dash, /\{#if !isMobileScreen\}\s*<div class="lvct-home__card lvct-dash__rail-quick" hidden=\{railQuickCollapsed\}>[\s\S]{0,320}<QuickRecordComposer/);
    const scss = read("src/index.scss");
    assert.match(scss, /\.lvct-dash__rail-quick \{[\s\S]{0,220}&\[hidden\] \{[\s\S]{0,80}display: none !important;/);

    const workbench = read("src/components/Workbench.svelte");
    assert.match(workbench, /let current: ViewId = \$state\(initialView \?\? historyEntry\(\)\?\.view \?\? preferences\.defaultView\)/);
    assert.match(workbench, /let orgsTabActivated = \$state\(Boolean\(activateOrgs\) \|\| current === "orgs"\)/);
    assert.match(workbench, /orgsActive: orgsTabActivated \|\| current === "orgs"/);

    const orgs = read("src/components/org/OrgsView.svelte");
    assert.match(orgs, /async function refresh\(\) \{\s*if \(orgsActive\) void loadLightweightRoster\(\);\s*const version = \+\+refreshVersion;/);
    assert.doesNotMatch(orgs, /\$effect\(\(\) => \{\s*revision;\s*if \(!orgsActive\) return;\s*void loadLightweightRoster\(\);\s*\}\);/, "名册读取统一由 refresh 触发，避免重复读");
});

test("收口-3 会前速查浮层/菜单 Esc 优先收起、焦点回到收起按钮，展开态不 hover 位移", () => {
    const pre = read("src/components/dashboard/PreMeetingHubDialog.svelte");
    assert.match(pre, /import \{ onDestroy, tick \} from "svelte";/);
    assert.match(pre, /<div class="lvct-premeeting-hub" bind:this=\{hubRoot\} onkeydown=\{handleHubKeydown\}>/);
    assert.match(pre, /function handleHubKeydown\(event: KeyboardEvent\): void \{[\s\S]{0,240}event\.key !== "Escape"[\s\S]{0,160}isImeComposing\(event\)/);
    assert.match(pre, /const details = target\?\.closest<HTMLDetailsElement>\("details\.dossier-more"\);\s*if \(details\?\.open\) \{\s*event\.preventDefault\(\);\s*event\.stopPropagation\(\);\s*details\.open = false;\s*details\.querySelector<HTMLElement>\("\.dossier-more-toggle"\)\?\.focus/);
    assert.match(pre, /if \(expandedIcebreakerDocId\) \{[\s\S]{0,260}event\.preventDefault\(\);\s*event\.stopPropagation\(\);\s*expandedIcebreakerDocId = "";/);
    assert.match(pre, /data-dossier-doc-id=\{d\.person\.docId\}/);
    assert.match(pre, /data-premeeting-icebreaker-close=\{d\.person\.docId\}/);
    assert.match(pre, /function focusIcebreakerCloseButton\(docId: string\): void \{[\s\S]{0,420}button\?\.focus\(\{ preventScroll: true \}\)/);
    assert.match(pre, /&:hover:not\(\.is-icebreaker-open\) \{\s*transform: translateY\(-1px\);/);
    assert.doesNotMatch(pre, /&:hover \{\s*transform: translateY\(-1px\);/);
});

test("收口-4/5 速记弹窗底栏吸底实底有顶边，移动工作台通知保留手动关闭钮", () => {
    const scss = read("src/index.scss");
    assert.match(scss, /\.lvct-quick-record-dialog > \.lvct-quick-composer > \.dialog-actions,\s*\.lvct-mobile-quick-record > \.lvct-quick-composer > \.dialog-actions \{[\s\S]{0,260}position: sticky;[\s\S]{0,80}bottom: 0;[\s\S]{0,180}background: var\(--lvct-bg-surface\);[\s\S]{0,120}border-top: 1px solid var\(--lvct-border-subtle\);/);
    const quick = read("src/components/people/QuickRecordDialog.svelte");
    const mobileQuick = read("src/components/dashboard/MobileQuickRecordModal.svelte");
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(quick, /<div class="b3-dialog__content lvct-quick-record-dialog"[\s\S]{0,480}<QuickRecordComposer/);
    assert.match(mobileQuick, /<div class="lvct-form lvct-mobile-quick-record">[\s\S]{0,260}<QuickRecordComposer/);
    assert.match(composer, /<div class="fn__flex dialog-actions"/);

    assert.match(scss, /html\.lvct-mobile-workbench-open #lv-notice-host \.lv-notice-source-badge \{\s*display: none;\s*\}/);
    assert.doesNotMatch(scss, /html\.lvct-mobile-workbench-open #lv-notice-host \.lv-notice-close-btn[\s\S]{0,80}display: none;/, "工作台打开时不再隐藏通知手动关闭按钮");
});
