import { compileStyleSources, readStyleFile, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const MAP_FILES = [
    "src/components/people/OfflineContactsMap.svelte",
    "src/components/people/AmapOnlineMap.svelte",
    "src/components/people/OfflineContactsMapLoader.svelte",
    "src/domain/amap-js.ts",
];

function loadLocale(name: string): Record<string, string> {
    return JSON.parse(read(`public/i18n/${name}.json`)) as Record<string, string>;
}

function sourceMapKeys(): Set<string> {
    const keys = new Set<string>();
    for (const file of MAP_FILES) {
        const src = read(file);
        for (const match of src.matchAll(/tr\(\s*"([A-Za-z0-9_]+)"/g)) keys.add(match[1]);
    }
    // 隐私级别文案通过 PRIVACY_META 的 key 字段传入 tr()
    for (const key of [
        "offlineMapPrivacyCity",
        "offlineMapPrivacyCityHint",
        "offlineMapPrivacyDistrict",
        "offlineMapPrivacyDistrictHint",
        "offlineMapPrivacyPrecise",
        "offlineMapPrivacyPreciseHint",
    ]) keys.add(key);
    // 角色标签通过模板字符串拼 key
    for (const suffix of ["Work", "Home", "School", "Hometown"]) {
        keys.add(`offlineMapRole${suffix}`);
        keys.add(`offlineMapRoleShort${suffix}`);
    }
    return keys;
}

test("CT-B2 地图 i18n：离线地图/在线覆盖层/分包 Loader 全部文案都有 zh-CN 与 en 词条且英文无中文残留", () => {
    const zh = loadLocale("zh-CN");
    const en = loadLocale("en");
    const keys = [...sourceMapKeys()].sort();
    assert.ok(keys.length >= 180, `地图 i18n key 数应覆盖整块地图 UI，当前 ${keys.length}`);
    for (const key of keys) {
        assert.equal(typeof zh[key], "string", `zh-CN 缺少 ${key}`);
        assert.ok(zh[key].trim().length > 0, `zh-CN ${key} 为空`);
        assert.equal(typeof en[key], "string", `en 缺少 ${key}`);
        assert.ok(en[key].trim().length > 0, `en ${key} 为空`);
        assert.doesNotMatch(en[key], /[\u4e00-\u9fff]/, `en ${key} 仍含中文`);
    }
    // 保持原有中文文案不变：抽检关键新增功能与错误/隐私文案
    const expectedZh: Record<string, string> = {
        offlineMapOnlineTitle: "高德在线底图",
        offlineMapOnlineNote: "默认关闭；开启需联网加载高德官方 JS API 2.0 及底图。自备 Web 端 Key/安全密钥仅明文存本机 localStorage；个人配额有限，商用须获高德授权；版权/审图号以底图标注为准；失败自动回退离线。",
        offlineMapOnlinePanelNote: "Key/安全密钥仅明文保存在本机 localStorage，不进导出/备份/云同步；请勿在共用电脑保存；保存前不会加载高德脚本或发起网络请求。",
        offlineMapOnlineFailure: "高德在线底图加载失败，已自动回退离线示意底图。请检查网络连接、Key/安全密钥或浏览器限制后重试。",
        offlineMapPerspectiveSmart: "智能主位置",
        offlineMapPerspectiveHometown: "籍贯与老家",
        offlineMapPrivacyNote: "默认城市级；精确点仅本机选中城市显示（仅本机当前视图状态，不写入联系人数据、不持久化、不进导出/备份/云同步）。",
        offlineMapLayersNote: "默认全关；开启后按当前筛选每城每角色去重人数叠加显示，不改变主气泡人数与「1 人 = 1 主锚点」统计。",
        offlineMapHint: "底图本地绘制，不自动上传通讯录 · 点击「高德导航」会将所选城市/坐标发送给高德 · 示意底图（不作导航/边界依据），滚轮缩放/拖拽平移",
        offlineMapNavDialogFootnote: "保存会按当前视角对应角色写回地址/坐标；取消不写任何数据、不打开外链。",
        offlineMapSaveAndNavigate: "保存并导航",
    };
    for (const [key, value] of Object.entries(expectedZh)) assert.equal(zh[key], value, `${key} 中文文案应保持原样`);
    // 组件 i18n 透传链路：PeopleView → Loader → chunk → Map → AmapOnlineMap / AmapAddressAssist
    const mapSrc = read(MAP_FILES[0]);
    const loaderSrc = read("src/components/people/OfflineContactsMapLoader.svelte");
    const peopleSrc = read("src/components/people/PeopleView.svelte");
    const regionSrc = read("src/components/people/RegionExplorerDialog.svelte");
    assert.match(mapSrc, /import \{ translateText \} from "\.\.\/\.\.\/domain\/translation"/);
    assert.match(mapSrc, /i18n\?: Readonly<Record<string, string>>;/);
    assert.match(mapSrc, /const tr = \$derived\.by\(\(\) => \(key: string, fallback: string, values\?: Record<string, string \| number>\) =>\s*translateText\(i18n, key, fallback, values\)\);/);
    assert.match(loaderSrc, /i18n\?: Readonly<Record<string, string>>;/);
    assert.match(loaderSrc, /buildChunkProps\(\): Record<string, unknown> \{[\s\S]*?isMobile,[\s\S]*?i18n,/);
    assert.match(peopleSrc, /<OfflineContactsMapLoader[\s\S]*?\{isMobile\}[\s\S]*?\{i18n\}/);
    assert.match(regionSrc, /i18n,[\s\S]*?<OfflineContactsMapLoader[\s\S]*?\{isMobile\}[\s\S]*?\{i18n\}/);
    // 在线覆盖层与地址搜索补全同样收到 i18n
    assert.match(mapSrc, /<AmapOnlineMap[\s\S]*?i18n=\{i18n\}/);
    assert.match(mapSrc, /<AmapAddressAssist[\s\S]*?i18n=\{i18n\}/);
    const onlineSrc = read(MAP_FILES[1]);
    assert.match(onlineSrc, /tr\("amapOnlineMapLoading", "正在加载高德在线底图…"\)/);
    assert.match(onlineSrc, /tr\("amapOnlineMapZoomInAria", "放大地图"\)/);
});

test("CT-B2b PeopleView 移动子导航与筛选按钮走 i18n：英文页地图入口不再残留中文「卡片/筛选/表格/地图/组织」", () => {
    const peopleSrc = read("src/components/people/PeopleView.svelte");
    const zh = loadLocale("zh-CN");
    const en = loadLocale("en");
    const subnavStart = peopleSrc.indexOf('class="lvct-people__mobile-subnav"');
    const subnavEnd = peopleSrc.indexOf("</div>", subnavStart);
    assert.ok(subnavStart > 0 && subnavEnd > subnavStart);
    const subnav = peopleSrc.slice(subnavStart, subnavEnd);
    assert.match(subnav, /aria-label=\{text\("peopleMobileSubnavAria", ""\)\}/);
    assert.match(subnav, /text\("peopleCards", ""\)/);
    assert.match(subnav, /text\("peopleTable", ""\)/);
    assert.match(subnav, /text\("peopleMap", ""\)/);
    assert.match(subnav, /text\("peopleMobileOrgs", ""\)/);
    assert.doesNotMatch(subnav, />\s*(?:卡片|表格|地图|组织)\s*</, "移动子导航不应再硬编码中文");
    assert.match(peopleSrc, /<span aria-hidden="true">\{text\("peopleFilterShort", ""\)\}/);
    for (const [key, zhText, enText] of [
        ["peopleMap", "地图", "Map"],
        ["peopleFilterShort", "筛选", "Filter"],
        ["peopleMobileSubnavAria", "人脉子视图", "People sub-views"],
        ["peopleMobileOrgs", "组织", "Orgs"],
    ] as const) {
        assert.equal(zh[key], zhText);
        assert.equal(en[key], enText);
        assert.doesNotMatch(en[key], /[\u4e00-\u9fff]/);
    }
});

test("CT-B1 移动地图首屏收拢：图层与底图抽屉默认关闭，移动/窄容器只留视角、统计、图层按钮与画布；筛选随抽屉展开", () => {
    const mapSrc = read(MAP_FILES[0]);
    const scss = readStyleSources();
    assert.match(mapSrc, /let layersDrawerOpen = \$state\(false\);/);
    assert.match(mapSrc, /class="lvct-offline-map__layers-toggle"[\s\S]*?data-testid="offline-map-layers-toggle"[\s\S]*?aria-expanded=\{layersDrawerOpen\}[\s\S]*?aria-controls="lvct-offline-map-controls"[\s\S]*?onclick=\{\(\) => \(layersDrawerOpen = !layersDrawerOpen\)\}/);
    assert.match(mapSrc, /tr\("offlineMapLayersToggle", "图层与底图"\)/);
    assert.match(mapSrc, /class="lvct-offline-map__controls-drawer"[\s\S]*?class:is-open=\{layersDrawerOpen\}/);
    assert.match(mapSrc, /class="lvct-offline-map__drawer-filters" data-testid="offline-map-drawer-filters"[\s\S]*?tr\("offlineMapFiltersLabel", "筛选"\)[\s\S]*?tr\("offlineMapOverdueFilter", "60天\+待重联"\)[\s\S]*?tr\("offlineMapAllGroups", "全部分组"\)/);
    // 抽屉包裹显示级别/在线底图/叠加图层/图例，且地图 body 在其后
    const barIndex = mapSrc.indexOf('<div class="lvct-offline-map__bar">');
    const toggleIndex = mapSrc.indexOf('class="lvct-offline-map__layers-toggle"');
    const drawerIndex = mapSrc.indexOf('class="lvct-offline-map__controls-drawer"');
    const metaIndex = mapSrc.indexOf('class="lvct-offline-map__meta"');
    const onlineIndex = mapSrc.indexOf('class="lvct-offline-map__online"');
    const layersIndex = mapSrc.indexOf('class="lvct-offline-map__layers"');
    const legendIndex = mapSrc.indexOf('class="lvct-offline-map__legend"');
    const bodyIndex = mapSrc.indexOf('class="lvct-offline-map__body"');
    assert.ok(barIndex > 0 && toggleIndex > barIndex && drawerIndex > toggleIndex && metaIndex > drawerIndex);
    assert.ok(onlineIndex > metaIndex && layersIndex > onlineIndex && legendIndex > layersIndex && bodyIndex > legendIndex);
    const betweenDrawerAndBody = mapSrc.slice(drawerIndex, bodyIndex);
    assert.match(betweenDrawerAndBody, /class="lvct-offline-map__meta"/);
    assert.match(betweenDrawerAndBody, /class="lvct-offline-map__online"/);
    assert.match(betweenDrawerAndBody, /class="lvct-offline-map__layers"/);
    assert.match(betweenDrawerAndBody, /class="lvct-offline-map__legend/);

    const baseToggle = scss.match(/\.lvct-offline-map__layers-toggle\s*\{([^}]*)\}/)?.[1] ?? "";
    assert.match(baseToggle, /display:\s*none;/, "桌面默认隐藏抽屉开关，保持全展开布局");
    assert.match(baseToggle, /min-height:\s*44px;/);
    assert.match(scss, /\.lvct-offline-map__controls-drawer\s*\{[\s\S]*?display:\s*flex;/);
    for (const block of [
        /@container lvct-offline-map \(max-width: 760px\) \{([\s\S]*?)\n\}/,
        /\.lvct-offline-map--mobile \{([\s\S]*?)\n\}/,
    ]) {
        const body = scss.match(block)?.[1] ?? "";
        assert.ok(body, "应存在移动/窄容器规则块");
        assert.match(body, /\.lvct-offline-map__layers-toggle\s*\{\s*display:\s*flex;/);
        assert.match(body, /\.lvct-offline-map__controls-drawer\s*\{\s*display:\s*none;/);
        assert.match(body, /\.lvct-offline-map__controls-drawer\.is-open\s*\{\s*display:\s*flex;/);
        assert.match(body, /grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/, "视角胶囊单行四等分，避免折两行占用首屏");
        assert.match(body, /\.lvct-offline-map__stats-scope\s*\{\s*display:\s*none;/, "长口径移入抽屉，首屏统计只留一行");
        assert.match(body, /\.lvct-offline-map__perspectives \.lvct-offline-map__pill[\s\S]*?position:\s*relative;[\s\S]*?height:\s*32px;\s*min-height:\s*32px;/, "移动端视角按钮视觉收 32px");
        assert.match(body, /\.lvct-offline-map__filters\s*>\s*\.lvct-offline-map__pill,\s*\.lvct-offline-map__filters\s*>\s*\.b3-select\.lvct-offline-map__group-select,\s*\.lvct-offline-map__filters\s*>\s*\.lvct-offline-map__stats-text\s*>\s*\.b3-button--small\s*\{\s*display:\s*none;/, "首屏隐藏重联/分组/未定位按钮，移入抽屉筛选行");
        assert.match(body, /\.lvct-offline-map__drawer-filters\s*\{\s*display:\s*flex;/, "抽屉展开后显示筛选行");
    }
    assert.match(scss, /\.lvct-offline-map--mobile \.lvct-offline-map__perspectives \.lvct-offline-map__pill::after \{[\s\S]*?height:\s*44px;/, "移动端视角胶囊保留 44px 透明热区");
});

test("CT-B3 Key 面板说明：区分地址搜索 Web 服务 Key 与在线底图 Web 端 JS API Key，给出 3 步获取指引且不自动外链", () => {
    const mapSrc = read(MAP_FILES[0]);
    const zh = loadLocale("zh-CN");
    const en = loadLocale("en");
    assert.match(mapSrc, /data-testid="offline-map-key-guide"/);
    assert.match(mapSrc, /tr\("offlineMapOnlineHowToDifference", "注意：地址搜索使用「Web 服务 Key」，在线底图使用「Web 端（JS API）Key」，两者不通用，请勿混填。"\)/);
    assert.match(mapSrc, /tr\("offlineMapOnlineHowToTitle", "如何获取高德 Web 端 JS API Key"\)/);
    for (let step = 1; step <= 3; step += 1) {
        assert.match(mapSrc, new RegExp(`tr\\("offlineMapOnlineHowToStep${step}", "`));
        assert.ok(zh[`offlineMapOnlineHowToStep${step}`].trim().length > 0);
        assert.ok(en[`offlineMapOnlineHowToStep${step}`].trim().length > 0);
    }
    assert.match(mapSrc, /tr\("offlineMapOnlineHowToFootnote", "本插件不会自动打开外部网站/);
    assert.match(zh.offlineMapOnlineHowToDifference, /地址搜索.*Web 服务 Key/);
    assert.match(zh.offlineMapOnlineHowToDifference, /在线底图.*Web 端（JS API）Key/);
    assert.match(zh.offlineMapOnlineHowToDifference, /不通用/);
    assert.match(en.offlineMapOnlineHowToDifference, /Web service Key/);
    assert.match(en.offlineMapOnlineHowToDifference, /Web-side \(JS API\) Key/);
    assert.match(en.offlineMapOnlineHowToDifference, /not interchangeable/i);

    // 引导位于配置弹窗内，纯文本 details，无 <a href> / 自动外链；摘要态不包含输入框/指引
    const panelStart = mapSrc.indexOf('data-testid="offline-map-online-config"');
    const panelEnd = mapSrc.indexOf("</LvctDialog>", panelStart);
    const panel = mapSrc.slice(panelStart, panelEnd);
    assert.ok(panelStart > 0 && panelEnd > panelStart);
    assert.match(panel, /data-testid="offline-map-key-guide"/);
    assert.match(panel, /<details class="lvct-offline-map__online-guide-details">/);
    assert.doesNotMatch(panel, /<a\b|href=|window\.open|openExternalUri|target="_blank"/i);
    assert.match(panel, /tr\("offlineMapOnlineAddressKeyWhere", "地址搜索 Key（Web 服务 Key）在「设置 → 通用」中配置；两枚 Key 互不通用，请勿混填。"\)/);
    const summaryStart = mapSrc.indexOf('data-testid="offline-map-online-summary"');
    const summary = mapSrc.slice(summaryStart, mapSrc.indexOf("<!-- 可叠加角色图层", summaryStart));
    assert.ok(summaryStart > 0);
    assert.doesNotMatch(summary, /<input|data-testid="offline-map-key-guide"|offline-guide-details/);
    // 设置页互链：明确「地址搜索 Key（Web 服务 Key）」并指引到地图配置在线底图 Key
    const settingsSrc = read("src/components/SettingsView.svelte");
    assert.match(settingsSrc, /settingsAmapKeyOnlineHint/);
    assert.match(settingsSrc, /联系人 → 地图 → 高德在线底图 → 配置/);
    assert.match(settingsSrc, /地址搜索 Key（Web 服务 Key）/);
    assert.match(zh.settingsAmapKeyTitle, /地址搜索 Key.*Web 服务 Key/);
    assert.match(en.settingsAmapKeyTitle, /Address search Key.*Web Service Key/);
    assert.match(zh.settingsAmapKeyOnlineHint, /在线底图 Key（Web 端 JS API Key）/);
    assert.match(zh.settingsAmapKeyOnlineHint, /不通用/);
    assert.match(en.settingsAmapKeyOnlineHint, /Web-side JS API Key/);
    assert.match(en.settingsAmapKeyOnlineHint, /not interchangeable/i);
    const guideScssStart = readStyleSources().indexOf(".lvct-offline-map__online-guide {");
    const guideScss = readStyleSources().slice(guideScssStart, guideScssStart + 2200);
    assert.ok(guideScssStart > 0);
    assert.doesNotMatch(guideScss, /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|hsl)a?\(/i, "引导样式只使用 lvct token");
});

test("CT-B5 图谱模式补 box-sizing:border-box；地图说明/辅助小字全部 ≥12px", () => {
    const scss = readStyleSources();
    const graphMode = scss.match(/\.lvct-graph-mode\s*\{([^}]*)\}/)?.[1] ?? "";
    assert.match(graphMode, /box-sizing:\s*border-box;/, ".lvct-graph-mode 必须含 box-sizing:border-box 修复 390 图谱横溢");
    assert.match(graphMode, /max-width:\s*100%;/);

    const mapScss = readStyleFile("src/chunks/offline-map.scss");
    const mapStart = mapScss.indexOf(".lvct-offline-map {");
    assert.ok(mapStart >= 0);
    const mapCss = mapScss.slice(mapStart);
    const small = [...mapCss.matchAll(/font-size:\s*([0-9.]+)px/g)]
        .map((match) => ({ value: Number(match[1]), line: match[0] }))
        .filter((item) => item.value < 12);
    assert.deepEqual(small, [], `地图样式不应再出现 <12px 字号: ${JSON.stringify(small)}`);
    // 地图说明类文字保持 12px 与对比 token
    for (const selector of [
        "lvct-map-hint",
        "lvct-offline-map__online-note",
        "lvct-offline-map__privacy-note",
        "lvct-offline-map__layers-note",
        "lvct-offline-map__online-panel-note",
        "lvct-offline-map__online-guide-diff",
        "lvct-offline-map__online-guide-steps",
        "lvct-offline-map__online-guide-where",
        "lvct-offline-map__online-field-help",
        "lvct-offline-map__online-field-error",
        "lvct-offline-map__online-saved-mask",
        "lvct-offline-map__online-clear-confirm",
        "lvct-offline-map__online-error-details",
        "lvct-offline-map__person-redline",
        "lvct-offline-map__precise-paused",
        "lvct-offline-map__person-sub",
        "lvct-offline-map__primary-label",
        "lvct-offline-map__role-chip",
    ]) {
        const rule = mapCss.match(new RegExp(`\\.${selector}[^{]*\\{([^}]*)\\}`))?.[1] ?? "";
        assert.match(rule, /font-size:\s*(?:1[2-9]|[2-9][0-9])px;/, `${selector} 字号应 ≥12px`);
    }
    // 组件内联不再出现 11px 小字；redline 由 class + 12px token 样式承担
    const mapSrc = read(MAP_FILES[0]);
    assert.doesNotMatch(mapSrc, /font-size:\s*1[01]px/);
    assert.match(mapSrc, /<div class="lvct-offline-map__person-redline" title=\{redlinesByDocId\[entry\.person\.docId\]\}>/);
    const redlineRule = mapCss.match(/\.lvct-offline-map__person-redline\s*\{([^}]*)\}/)?.[1] ?? "";
    assert.match(redlineRule, /font-size:\s*12px;/);
    assert.match(redlineRule, /color:\s*var\(--lvct-warn\);/);
});
