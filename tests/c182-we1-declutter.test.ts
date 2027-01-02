/**
 * topic#182 Wave E1（显示逻辑降噪）静态契约：
 * 1) 首页行动卡去胶囊堆叠：身份单位/学校/关系合并为一行 muted 副标题（去底色边框），仅主触发原因保留带底色标签；
 * 2) 窄主栏（<620px）自动收起右栏「快速记一笔」到顶部按钮/弹窗，下次跟进改轻量浅底芯片；
 * 3) 纪念日大盘折叠「同步与提醒」为顶部一行状态条，4 KPI 压成单行紧凑条；
 * 4) 移动端撤销条贴底浮在 64px 导航栏上方，单行轻盈不挡顶部搜索/快捷卡（CSS 零 :has）；
 * 5) 会前速查 3 列卡等高、头部姓名+分组 / 紧凑操作、红线忌口左细线+图标、破冰卡浮层不拉歪邻卡。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const dash = read("src/components/dashboard/DashboardView.svelte");
const profileSummary = read("src/components/people/PersonProfileSummary.svelte");
const anniv = read("src/components/dashboard/AnniversariesHubDialog.svelte");
const pre = read("src/components/dashboard/PreMeetingHubDialog.svelte");
const composer = read("src/components/people/QuickRecordComposer.svelte");
const scss = read("src/index.scss");
const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;

test("E1-1 首页行动卡：身份副标题合并一行 muted，仅首因保留底色标签，其余原因纯文字", () => {
    assert.match(profileSummary, /plain = false/);
    assert.match(profileSummary, /\["work", "education", "relationship"\]/);
    assert.match(profileSummary, /\.join\(" · "\)/);
    assert.match(profileSummary, /lvct-profile-summary--plain/);
    assert.match(profileSummary, /\.lvct-profile-summary--plain > \.lvct-profile-summary__plain \{[\s\S]{0,260}background: transparent;[\s\S]{0,80}border: 0;/);
    assert.match(dash, /<PersonProfileSummary profile=\{card\.person\.profile\} compact hideEmpty plain \/>/);
    assert.match(dash, /lvct-dash__row-identity/);
    assert.match(dash, /\{#each card\.reasons as reason \(`\$\{reason\.kind\}\|\$\{reason\.followUpId \?\? ""\}\|\$\{reason\.dueDate \?\? ""\}\|\$\{reason\.label\}\|\$\{reason\.anniversaryId \?\? ""\}`\)\}[\s\S]{0,260}\{#if reason === card\.reasons\[0\]\}[\s\S]{0,220}lvct-action-chip--\{reason\.bucket\}/);
    assert.match(dash, /\{:else\}\s*<span class="lvct-dash__reason-rest">\{reason\.label\}<\/span>/);
    assert.match(scss, /\.lvct-dash__reason-rest \{[\s\S]{0,220}background: transparent;[\s\S]{0,80}border: 0;/);
    assert.match(dash, /class="lvct-dash__row-quick-ops"/);
    assert.match(dash, /lvct-dash__quick-button--more/);
});

test("E1-2 窄主栏速记收口与轻量下次跟进芯片", () => {
    assert.match(dash, /let workspaceMainWidth = \$state\(0\)/);
    assert.match(dash, /const railQuickCollapsed = \$derived\(!isMobileScreen && workspaceMainWidth > 0 && workspaceMainWidth < 620\)/);
    assert.match(dash, /class:lvct-dash--rail-quick-collapsed=\{railQuickCollapsed\}/);
    assert.match(dash, /bind:clientWidth=\{workspaceMainWidth\}/);
    assert.match(dash, /\{#if railQuickCollapsed\}[\s\S]{0,500}lvct-dash__rail-quick-trigger[\s\S]{0,300}mobileQuickRecordOpen = true[\s\S]{0,1200}we1_railQuickTrigger/);
    assert.match(dash, /\{#if !isMobileScreen\}[\s\S]{0,180}class="lvct-home__card lvct-dash__rail-quick" hidden=\{railQuickCollapsed\}/);
    assert.doesNotMatch(dash, /\{#if !isMobileScreen && !railQuickCollapsed\}/, "窄主栏收起时不得销毁右栏速记组件实例");
    assert.match(scss, /\.lvct-dash__rail-quick \{[\s\S]{0,240}&\[hidden\] \{[\s\S]{0,80}display: none !important;/);
    assert.match(composer, /class:is-set=\{followUpEnabled && followUpDate\}/);
    assert.doesNotMatch(composer, /class:b3-chip--primary=\{followUpEnabled && followUpDate\}/);
    assert.match(composer, /&\.is-set \{[\s\S]{0,220}background: var\(--lvct-accent-soft/);
});

test("E1-3 纪念日大盘：同步与提醒折叠为一行状态条，KPI 单行紧凑", () => {
    assert.match(anniv, /let syncSettingsOpen = \$state\(false\)/);
    assert.match(anniv, /class="anniv-sync-bar"/);
    assert.match(anniv, /aria-expanded=\{syncSettingsOpen\}/);
    assert.match(anniv, /aria-controls="anniv-sync-settings-panel"/);
    assert.match(anniv, /we1_annivSyncBarSummary/);
    assert.match(anniv, /we1_annivSyncSettingsExpand/);
    assert.match(anniv, /\{#if syncSettingsOpen\}[\s\S]{0,350}name="sync-reminders"/);
    assert.match(anniv, /\.anniv-metrics-bar \{[\s\S]{0,160}grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
    assert.match(anniv, /\.metric-number \{[\s\S]{0,120}font-size: 16px;/);
});

test("E1-4 移动端撤销条贴底在 64px 导航栏上方，单行轻盈且编译 CSS 零 :has", () => {
    assert.match(scss, /html\.lvct-mobile-workbench-open #lv-notice-host \{[\s\S]{0,260}top: auto !important;[\s\S]{0,120}bottom: calc\(64px \+ env\(safe-area-inset-bottom, 0px\)\) !important;/);
    assert.match(scss, /html\.lvct-mobile-workbench-open #lv-notice-host \.lv-notice-card \{[\s\S]{0,260}display: flex;[\s\S]{0,160}border-radius: 12px;/);
    assert.match(scss, /html\.lvct-mobile-workbench-open #lv-notice-host \.lv-notice-body \{[\s\S]{0,240}-webkit-line-clamp: 1;/);
    assert.ok(!scss.includes(":has("), "src/index.scss 不允许出现 :has()");
});

test("E1-5 会前速查：3 列等高卡、头部紧凑 ⋯ 菜单、破冰浮层、红线忌口左细线", () => {
    assert.match(pre, /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
    assert.match(pre, /\.dossier-card \{[\s\S]{0,180}position: relative;[\s\S]{0,80}height: 100%;/);
    assert.match(pre, /\.dossier-head \{[\s\S]{0,160}flex-wrap: nowrap;/);
    assert.match(pre, /class="dossier-more"|class="dossier-more"/);
    assert.match(pre, /class="dossier-more-panel"/);
    assert.match(pre, /we1_dossierMoreAria/);
    assert.match(pre, /class="premeeting-icebreaker-overlay"/);
    assert.match(pre, /\.premeeting-icebreaker-overlay \{[\s\S]{0,200}position: absolute;[\s\S]{0,100}inset: 6px;[\s\S]{0,500}overflow-y: auto;/);
    assert.match(pre, /class="dossier-section dossier-section--taboo"/);
    assert.match(pre, /\.dossier-section--taboo \{[\s\S]{0,160}border-left: 2px solid/);
    assert.match(pre, /\.dossier-card\.has-alert \{\s*border-left: 1px solid var\(--lvct-border-subtle\);/);
});

test("E1 i18n：we1_* 新键 zh/en 对等且英文无中文、追加在词表末尾", () => {
    const keys = Object.keys(zh).filter((key) => key.startsWith("we1_"));
    assert.ok(keys.length >= 4);
    assert.equal(keys.every((key) => typeof en[key] === "string" && en[key].trim().length > 0), true);
    assert.deepEqual(keys.filter((key) => /[\u3400-\u9fff]/.test(en[key])), []);
    const zhKeys = Object.keys(zh);
    const firstWe1 = zhKeys.indexOf(keys[0]);
    assert.deepEqual(zhKeys.slice(firstWe1, firstWe1 + keys.length), keys, "we1_* 键应连续追加在原词表之后（允许后续波次继续追加）");
    assert.ok(zhKeys.slice(firstWe1).every((key) => key.startsWith("we1_") || key.startsWith("we2_") || key.startsWith("c3_") || key.startsWith("demoPeople") || key.startsWith("sandbox")), "词表末尾只应出现后续波次追加键");
});
