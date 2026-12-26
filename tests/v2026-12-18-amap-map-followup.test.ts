import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
    clampOfflineMapZoom,
    effectiveMapPrivacyLevel,
    OFFLINE_MAP_MAX_ZOOM,
    OFFLINE_MAP_MIN_ZOOM,
    pinchZoomFromScale,
} from "../src/domain/offline-map.ts";
import { AMAP_JS_KEY_STORAGE_KEY, AMAP_JS_SECURITY_CODE_STORAGE_KEY } from "../src/data/amap-js-key-storage.ts";
import { AMAP_WEB_KEY_STORAGE_KEY } from "../src/data/amap-key-storage.ts";
import { buildAmapOnlineMarkers, formatAmapOnlineMarkerText } from "../src/domain/amap-js.ts";
import { translateText } from "../src/domain/translation.ts";
import type { MapCityCluster } from "../src/domain/offline-map.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
const zhTr = (key: string, fallback: string, values?: Record<string, string | number>) =>
    translateText(zh, key, fallback, values);
const enTr = (key: string, fallback: string, values?: Record<string, string | number>) =>
    translateText(en, key, fallback, values);

const MAP_SRC = read("src/components/people/OfflineContactsMap.svelte");
const ONLINE_SRC = read("src/components/people/AmapOnlineMap.svelte");
const SETTINGS_SRC = read("src/components/SettingsView.svelte");
const SCSS = readStyleSources();

test("方案 A 隐私边界：在线底图激活时精确点仅离线可用，关闭后恢复；坐标不进入高德 JS SDK / 在线 marker", () => {
    // 纯函数：在线激活时才把 precise 降级为 city，其它级别原样保留；离线恢复 precise
    assert.equal(effectiveMapPrivacyLevel(false, "precise"), "precise");
    assert.equal(effectiveMapPrivacyLevel(true, "precise"), "city");
    assert.equal(effectiveMapPrivacyLevel(true, "district"), "district");
    assert.equal(effectiveMapPrivacyLevel(true, "city"), "city");
    assert.equal(effectiveMapPrivacyLevel(false, "district"), "district");
    // 关闭在线底图（传 false）后用户原本的 precise 仍被保留并恢复
    const chosen = "precise" as const;
    assert.equal(effectiveMapPrivacyLevel(true, chosen), "city");
    assert.equal(effectiveMapPrivacyLevel(false, chosen), "precise");

    // 组件：effectivePrivacyLevel 驱动精确点分组/面板/地址视图；在线时按钮禁用 + 文案说明
    assert.match(MAP_SRC, /effectiveMapPrivacyLevel\(onlineActive, privacyLevel\)/);
    assert.match(MAP_SRC, /if \(effectivePrivacyLevel !== "precise" \|\| !dataset \|\| !activeCluster\) return \[\];/);
    assert.match(MAP_SRC, /\{#if effectivePrivacyLevel === "precise"\}/);
    assert.match(MAP_SRC, /buildMapPersonLocationViews\(entry, effectivePrivacyLevel\)/);
    assert.match(MAP_SRC, /formatMapRoleLocationText\(loc, effectivePrivacyLevel\)/);
    assert.match(MAP_SRC, /const preciseDisabledOnline = onlineActive && level\.id === "precise"/);
    assert.match(MAP_SRC, /disabled=\{preciseDisabledOnline\}/);
    assert.match(MAP_SRC, /title=\{preciseDisabledOnline\s*\?\s*tr\("offlineMapPrivacyPreciseOnlineOfflineOnly"/);
    assert.match(zh.offlineMapPrivacyPreciseOnlineOfflineOnly, /在线底图开启时精确点仅离线可用/);
    assert.match(en.offlineMapPrivacyPreciseOnlineOfflineOnly, /offline only while the online base map is on/i);
    assert.match(zh.offlineMapPrivacyPreciseOnlineOfflineOnly, /关闭在线底图后恢复/);
    assert.match(zh.offlineMapPrivacyPreciseOnlineOfflineOnly, /^[^]*$/);
    assert.doesNotMatch(zh.offlineMapPrivacyPreciseOnlineOfflineOnly, /localStorage/);

    // 在线覆盖层调用不传精确点 props；在线组件本身不再接收/构建精确点 marker
    const onlineCallStart = MAP_SRC.indexOf("<AmapOnlineMap");
    const onlineCall = MAP_SRC.slice(onlineCallStart, MAP_SRC.indexOf("/>", onlineCallStart));
    assert.ok(onlineCallStart > 0);
    assert.doesNotMatch(onlineCall, /preciseGroups|preciseCityCode|privacyLevel/);
    assert.doesNotMatch(ONLINE_SRC, /preciseGroups|preciseCityCode|privacyLevel/);
    assert.match(ONLINE_SRC, /buildAmapOnlineMarkers\(\{\s*clusters,\s*selectedCityCode,\s*roleOverlays,\s*enabledRoles,\s*\}\)/);
    // 域层仍保留精确点纯函数门槛，但只有显式传 preciseGroups + privacyLevel=precise 才可能生成
    const clusters = [
        {
            city: "上海", province: "上海", cityCode: "310100", lng: 121.4737, lat: 31.2304, x: 0, y: 0,
            isOverseas: false, totalCount: 1, residentCount: 1, hometownOnlyCount: 0, overdueCount: 0, entries: [],
        },
    ] as unknown as MapCityCluster[];
    const withoutPrecise = buildAmapOnlineMarkers({ clusters, selectedCityCode: "310100" });
    assert.equal(withoutPrecise.some((marker) => marker.kind === "precise"), false);
    assert.equal(withoutPrecise.length, 1);

    // README 中英同步隐私边界
    const zhReadme = read("README.md");
    const enReadme = read("README.en-US.md");
    assert.match(zhReadme, /在线底图激活时「精确点 · 仅本机」层禁用（仅离线可用）/);
    assert.match(zhReadme, /不会把精确点坐标交给高德 JS SDK/);
    assert.match(enReadme, /While the online base map is active, the "Precise points · this device only" layer is disabled \(offline only\)/);
    assert.match(enReadme, /precise-point coordinates are never handed to the AMap JS SDK/);
});

test("P0/B 设置区收敛 + 双 Key 命名统一与互链：摘要态 + LvctDialog 弹窗分层披露，两套 localStorage 键保持隔离", () => {
    // 双 Key 存储键保持原样且互不相同
    assert.equal(AMAP_JS_KEY_STORAGE_KEY, "lvct:amap-js-key:v1");
    assert.equal(AMAP_JS_SECURITY_CODE_STORAGE_KEY, "lvct:amap-js-security-code:v1");
    assert.equal(AMAP_WEB_KEY_STORAGE_KEY, "lvct:amap-web-key:v1");
    assert.notEqual(AMAP_JS_KEY_STORAGE_KEY, AMAP_WEB_KEY_STORAGE_KEY);
    assert.notEqual(AMAP_JS_SECURITY_CODE_STORAGE_KEY, AMAP_WEB_KEY_STORAGE_KEY);
    // 设置页只读写地址搜索键；地图只读写在线底图键
    assert.doesNotMatch(SETTINGS_SRC, /amap-js-key-storage|AMAP_JS_KEY_STORAGE_KEY|lvct:amap-js-key/);
    assert.doesNotMatch(MAP_SRC, /amap-web-key|readAmapWebServiceKey|writeAmapWebServiceKey/);

    // 摘要态位于原位置，默认只保留一行状态摘要 + 动作；不再内联展开 Key 面板
    assert.match(MAP_SRC, /data-testid="offline-map-online-summary"/);
    assert.match(MAP_SRC, /class="lvct-offline-map__online-name"/);
    assert.match(MAP_SRC, /data-state=\{onlineUiState\}/);
    assert.match(MAP_SRC, /aria-haspopup="dialog"/);
    assert.match(MAP_SRC, /tr\("offlineMapOnlineConfigure", "配置"\)/);
    assert.match(MAP_SRC, /tr\("offlineMapOnlineConfigureFirst", "去配置…"\)/);
    assert.match(MAP_SRC, /hasStoredOnlineKey \? tr\("offlineMapOnlineConfigure", "配置"\) : tr\("offlineMapOnlineConfigureFirst", "去配置…"\)/);
    // 未配置时不渲染 toggle 开关，只留「去配置…」；不静默开启在线底图
    const summaryStart = MAP_SRC.indexOf('data-testid="offline-map-online-summary"');
    const summary = MAP_SRC.slice(summaryStart, MAP_SRC.indexOf("<!-- 可叠加角色图层", summaryStart));
    assert.match(summary, /\{#if hasStoredOnlineKey\}[\s\S]*?aria-pressed=\{onlineActive\}[\s\S]*?\{\/if\}/);
    assert.match(MAP_SRC, /function toggleOnlineMap\(\): void \{\s*if \(!hasStoredOnlineKey\) \{\s*openOnlineConfig\(\);\s*return;\s*\}/);
    assert.match(MAP_SRC, /let onlineRequested = \$state\(false\)/);

    // 配置弹窗复用 LvctDialog（Esc/焦点回位/内部滚动由 LvctDialog 处理），并清理草稿/确认态
    assert.match(MAP_SRC, /\{#if onlineConfigOpen\}\s*<LvctDialog\s+title=\{tr\("offlineMapOnlineConfigTitle", "在线底图配置（Web 端 JS API）"\)\}[\s\S]*?panelClass="lvct-offline-map__online-dialog"[\s\S]*?onClose=\{closeOnlineConfig\}/);
    assert.match(MAP_SRC, /function closeOnlineConfig\(\): void \{[\s\S]*?onlineConfigOpen = false;[\s\S]*?confirmClearOnline = false;[\s\S]*?onlineKeyError = "";[\s\S]*?onlineFormError = "";/);
    assert.match(SCSS, /\.lvct-offline-map__online-dialog\s*\{\s*width:\s*min\(560px,\s*92vw\);/);

    // 合规/隐私分层：摘要一句 + 弹窗完整披露 + 获取步骤折叠默认收起，不删改关键披露
    assert.match(zh.offlineMapOnlineNoteShort, /在线底图 Key（Web 端 JS API）/);
    assert.match(zh.offlineMapOnlineNoteShort, /默认关闭/);
    assert.match(zh.offlineMapOnlineNoteShort, /开启需联网加载高德 JS API 2\.0/);
    assert.match(zh.offlineMapOnlineNoteShort, /仅明文存本机/);
    assert.match(zh.offlineMapOnlineNoteShort, /失败自动回退离线/);
    assert.doesNotMatch(en.offlineMapOnlineNoteShort, /[\u4e00-\u9fff]/);
    for (const phrase of [
        "默认关闭",
        "开启需联网加载高德官方 JS API 2.0 及底图",
        "自备 Web 端 Key/安全密钥仅明文存本机 localStorage",
        "个人配额有限",
        "商用须获高德授权",
        "版权/审图号以底图标注为准",
        "失败自动回退离线",
    ]) {
        assert.ok(zh.offlineMapOnlineNote.includes(phrase), `完整披露缺少：${phrase}`);
    }
    assert.match(zh.offlineMapOnlinePanelNote, /仅明文保存在本机 localStorage/);
    assert.match(zh.offlineMapOnlinePanelNote, /不进导出\/备份\/云同步/);
    assert.match(zh.offlineMapOnlinePanelNote, /请勿在共用电脑保存/);
    assert.match(zh.offlineMapOnlinePanelNote, /保存前不会加载高德脚本或发起网络请求/);
    assert.match(zh.offlineMapOnlineHowToFootnote, /本插件不会自动打开外部网站/);
    assert.doesNotMatch(zh.offlineMapOnlineHowToFootnote, /(<a\b|href=|window\.open)/);
    assert.match(MAP_SRC, /<details class="lvct-offline-map__online-guide-details">/);
    assert.doesNotMatch(MAP_SRC, /<details class="lvct-offline-map__online-guide-details"[^>]*open/);
    assert.match(MAP_SRC, /在线底图 © 高德地图（版权\/审图号以底图标注为准）/);
    // 完整披露全部在弹窗内；摘要只保留短说明
    const dialogStart = MAP_SRC.indexOf('data-testid="offline-map-online-config"');
    const dialog = MAP_SRC.slice(dialogStart, MAP_SRC.indexOf("</LvctDialog>", dialogStart));
    assert.match(dialog, /offlineMapOnlinePanelNote/);
    assert.match(dialog, /offlineMapOnlineNote", "默认关闭；开启需联网加载高德官方 JS API 2\.0 及底图/);
    assert.match(dialog, /data-testid="offline-map-key-guide"/);
    assert.doesNotMatch(dialog, /<a\b|href=|target="_blank"|window\.open/i);

    // 保存前绝不加载高德脚本/不发起网络请求
    assert.doesNotMatch(MAP_SRC, /from "\.\.\/\.\.\/libs\/amap-js-loader"|loadAmapJs|webapi\.amap\.com/i);
    assert.match(MAP_SRC, /function startOnlineMap\(\): boolean \{\s*const credentials = storedOnlineCredentials\(\);\s*if \(!credentials\.key\) \{/);
    assert.match(MAP_SRC, /onMount\(\(\) => \{\s*refreshStoredOnlineKey\(\);\s*void fetchMapData\(\);\s*\}\);/);
    assert.match(MAP_SRC, /\{#if onlineActive && onlineSession\}[\s\S]*?<AmapOnlineMap/);

    // 双 Key 命名统一与互链（中文 + 英文）
    assert.match(zh.offlineMapOnlineAddressKeyWhere, /地址搜索 Key（Web 服务 Key）在「设置 → 通用」中配置/);
    assert.match(zh.offlineMapOnlineAddressKeyWhere, /两枚 Key 互不通用/);
    assert.match(en.offlineMapOnlineAddressKeyWhere, /Web service Key/);
    assert.match(en.offlineMapOnlineAddressKeyWhere, /Settings → General/);
    assert.match(en.offlineMapOnlineAddressKeyWhere, /not interchangeable/i);
    assert.match(zh.offlineMapOnlineKeyFieldLabel, /在线底图 Key（Web 端 JS API/);
    assert.match(en.offlineMapOnlineKeyFieldLabel, /Online base map Key \(Web-side JS API/);
    assert.match(zh.offlineMapOnlineConfigTitle, /Web 端 JS API/);
    assert.match(zh.offlineMapOnlineHowToDifference, /地址搜索.*Web 服务 Key/);
    assert.match(zh.offlineMapOnlineHowToDifference, /在线底图.*Web 端（JS API）Key/);
    assert.match(zh.offlineMapOnlineHowToDifference, /不通用/);
    assert.match(en.offlineMapOnlineHowToDifference, /not interchangeable/i);
    // 设置页：明确地址搜索 Key（Web 服务 Key），并指引到地图配置在线底图 Key
    assert.match(SETTINGS_SRC, /settingsAmapKeyTitle/);
    assert.match(SETTINGS_SRC, /settingsAmapKeyOnlineHint/);
    assert.match(SETTINGS_SRC, /联系人 → 地图 → 高德在线底图 → 配置/);
    assert.match(SETTINGS_SRC, /地址搜索 Key（Web 服务 Key）/);
    assert.doesNotMatch(SETTINGS_SRC, /高德 Web 服务 API Key/);
    assert.match(zh.settingsAmapKeyTitle, /地址搜索 Key（Web 服务 Key）/);
    assert.match(zh.settingsAmapKeyOnlineHint, /在线底图 Key（Web 端 JS API Key）/);
    assert.match(zh.settingsAmapKeyOnlineHint, /不通用/);
    assert.match(en.settingsAmapKeyTitle, /Address search Key \(Web Service Key\)/);
    assert.match(en.settingsAmapKeyOnlineHint, /Web-side JS API Key/);
    assert.match(en.settingsAmapKeyOnlineHint, /not interchangeable/i);
    for (const key of ["settingsAmapKeyTitle", "settingsAmapAddressTitle", "settingsAmapKeyDesc", "settingsAmapKeyOnlineHint", "settingsAmapKeyMissing", "settingsAmapKeyPlaceholder", "settingsAmapKeySave", "settingsAmapKeySaved", "settingsAmapKeyUnavailable", "settingsAmapKeyCleared"]) {
        assert.ok(typeof zh[key] === "string" && zh[key].trim().length > 0, `zh 缺少 ${key}`);
        assert.ok(typeof en[key] === "string" && en[key].trim().length > 0, `en 缺少 ${key}`);
        assert.doesNotMatch(en[key], /[\u4e00-\u9fff]/, `en ${key} 残留中文`);
    }
});

test("C 字段与反馈：显隐/校验/已存掩码尾号/单独清安全密钥/换 Key 清旧值/二次确认/警告色调/错误分类/5 态", () => {
    // 显隐切换（默认隐藏、aria-pressed 同步、保存/关闭重置）
    assert.match(MAP_SRC, /let showOnlineKey = \$state\(false\)/);
    assert.match(MAP_SRC, /let showOnlineSecurity = \$state\(false\)/);
    assert.match(MAP_SRC, /type=\{showOnlineKey \? "text" : "password"\}/);
    assert.match(MAP_SRC, /type=\{showOnlineSecurity \? "text" : "password"\}/);
    assert.match(MAP_SRC, /aria-label=\{showOnlineKey \? tr\("offlineMapOnlineHideKey", "隐藏在线底图 Key"\) : tr\("offlineMapOnlineShowKey", "显示在线底图 Key"\)\}/);
    assert.match(MAP_SRC, /aria-pressed=\{showOnlineKey\}/);
    assert.match(MAP_SRC, /aria-label=\{showOnlineSecurity \? tr\("offlineMapOnlineHideSecurity", "隐藏安全密钥"\) : tr\("offlineMapOnlineShowSecurity", "显示安全密钥"\)\}/);
    assert.match(MAP_SRC, /aria-pressed=\{showOnlineSecurity\}/);
    assert.match(MAP_SRC, /showOnlineKey = false;[\s\S]*?showOnlineSecurity = false;/);
    // 去首尾空白 + 去零宽字符；字段级 aria-invalid / aria-describedby / 错误提示 id
    assert.match(MAP_SRC, /function cleanCredentialDraft\(raw: string\): string \{\s*return String\(raw \?\? ""\)\.replace\(\/\[\\u200B-\\u200D\\uFEFF\]\/g, ""\)\.trim\(\);/);
    assert.match(MAP_SRC, /const rawKey = cleanCredentialDraft\(onlineKeyDraft\);/);
    assert.match(MAP_SRC, /const rawSecurity = cleanCredentialDraft\(onlineSecurityDraft\);/);
    assert.match(MAP_SRC, /aria-invalid=\{onlineKeyError \? "true" : undefined\}/);
    assert.match(MAP_SRC, /aria-invalid=\{onlineSecurityError \? "true" : undefined\}/);
    assert.match(MAP_SRC, /aria-describedby="lvct-amap-online-key-help lvct-amap-online-key-error"/);
    assert.match(MAP_SRC, /aria-describedby="lvct-amap-online-security-help lvct-amap-online-security-error"/);
    assert.match(MAP_SRC, /id="lvct-amap-online-key-error" class="lvct-offline-map__online-field-error" role="alert">\{onlineKeyError\}/);
    assert.match(MAP_SRC, /id="lvct-amap-online-security-error" class="lvct-offline-map__online-field-error" role="alert">\{onlineSecurityError\}/);
    assert.match(MAP_SRC, /oninput=\{\(event\) => \{ onlineKeyDraft = event\.currentTarget\.value; onlineKeyError = ""; \}\}/);
    assert.match(MAP_SRC, /oninput=\{\(event\) => \{ onlineSecurityDraft = event\.currentTarget\.value; onlineSecurityError = ""; \}\}/);
    // 已存 Key 掩码尾号 + 替换动作；不回显已存值
    assert.match(MAP_SRC, /storedOnlineKeyTail = credentials\.key \? credentials\.key\.slice\(-4\) : ""/);
    assert.match(MAP_SRC, /class="lvct-offline-map__online-saved-mask"[^>]*>••••••••\{storedOnlineKeyTail\}/);
    assert.match(MAP_SRC, /tr\("offlineMapOnlineReplaceKey", "替换 Key"\)/);
    assert.match(MAP_SRC, /tr\("offlineMapOnlineCancelReplace", "取消替换，保留已存 Key"\)/);
    assert.doesNotMatch(MAP_SRC, /value=\{[^}]*storedOnline|value=\{[^}]*readAmapJs|value=\{[^}]*credentials/);
    // 已存安全密钥状态显示 + 单独清除（保留 Key，写空安全密钥）
    assert.match(MAP_SRC, /let hasStoredOnlineSecurity = \$state\(false\)/);
    assert.match(MAP_SRC, /hasStoredOnlineSecurity = Boolean\(credentials\.securityCode\)/);
    assert.match(MAP_SRC, /tr\("offlineMapOnlineSecuritySavedStatus", "安全密钥已保存在本机（不回显）。"\)/);
    assert.match(MAP_SRC, /onclick=\{handleClearStoredOnlineSecurity\}/);
    const clearSecStart = MAP_SRC.indexOf("function handleClearStoredOnlineSecurity");
    const clearSecEnd = MAP_SRC.indexOf("function handleConfirmClearOnlineCredentials", clearSecStart);
    const clearSecFn = MAP_SRC.slice(clearSecStart, clearSecEnd);
    assert.ok(clearSecStart > 0 && clearSecEnd > clearSecStart);
    assert.match(clearSecFn, /const saved = writeAmapJsCredentials\(existing\.key, ""\);/);
    assert.match(clearSecFn, /refreshStoredOnlineKey\(\);/);
    assert.match(clearSecFn, /onlineFormMessage = \{ tone: "success", text: tr\("offlineMapOnlineSecurityCleared"/);
    // 换 Key 且安全密钥留空：默认清除旧安全密钥，不静默沿用
    assert.match(MAP_SRC, /else if \(rawKey && nextKey !== existing\.key\) \{\s*\/\/[^\n]*\n\s*if \(existing\.securityCode\) securityClearedByKeyChange = true;\s*nextSecurity = "";\s*\}/);
    assert.match(zh.offlineMapOnlineSecurityHelper, /更换在线底图 Key 后旧安全密钥不会沿用/);
    assert.match(en.offlineMapOnlineSecurityHelper, /old security code is not carried over/i);
    assert.match(zh.offlineMapOnlineSecurityClearedOnKeyChange, /旧安全密钥未沿用，已清除/);
    assert.match(en.offlineMapOnlineSecurityClearedOnKeyChange, /old security code was not carried over/i);
    // 保存失败保留弹窗并显示原因；保存并启用/仅保存/取消；不静默开启
    const saveStart = MAP_SRC.indexOf("function handleSaveOnlineCredentials");
    const saveEnd = MAP_SRC.indexOf("function handleClearStoredOnlineSecurity", saveStart);
    const saveFn = MAP_SRC.slice(saveStart, saveEnd);
    assert.ok(saveStart > 0 && saveEnd > saveStart);
    assert.match(saveFn, /onlineKeyError = tr\("offlineMapKeyRequired"/);
    assert.match(saveFn, /onlineKeyError = tr\("offlineMapKeyInvalid"/);
    assert.match(saveFn, /onlineSecurityError = tr\("offlineMapSecurityInvalid"/);
    assert.match(saveFn, /onlineFormError = tr\("offlineMapStorageUnavailable"/);
    assert.match(saveFn, /onlineFormError = tr\("offlineMapKeySaveFailed"/);
    assert.match(saveFn, /if \(!saved\.ok\) \{[\s\S]*?return;\s*\}/);
    assert.match(saveFn, /if \(enableAfter\) \{[\s\S]*?startOnlineMap\(\);\s*return;\s*\}/);
    assert.match(saveFn, /if \(onlineRequested\) disableOnlineMap\(\);/);
    assert.match(MAP_SRC, /onclick=\{\(\) => handleSaveOnlineCredentials\(true\)\}/);
    assert.match(MAP_SRC, /onclick=\{\(\) => handleSaveOnlineCredentials\(false\)\}/);
    assert.match(MAP_SRC, /tr\("offlineMapOnlineSaveOnly", "仅保存"\)/);
    assert.match(MAP_SRC, /role="alert">\{onlineFormError\}/);
    // 清除本机 Key 二次确认（首次只进入确认态，二次点击才删除）
    assert.match(MAP_SRC, /onclick=\{\(\) => \(confirmClearOnline = true\)\}/);
    assert.match(MAP_SRC, /onclick=\{handleConfirmClearOnlineCredentials\}/);
    assert.match(MAP_SRC, /tr\("offlineMapOnlineClearConfirmText", "确认清除本机保存的在线底图 Key 与安全密钥？/);
    assert.match(zh.offlineMapOnlineClearConfirmText, /确认清除本机保存的在线底图 Key 与安全密钥/);
    assert.match(en.offlineMapOnlineClearConfirmText, /Clear the locally saved online base map Key and security code/i);
    assert.match(MAP_SRC, /class="lvct-offline-map__online-clear-confirm"/);
    // 提示 tone 语义：警告/中性不再用成功绿色；CSS 默认色为 text-2，warn/error/success 分开
    assert.match(SCSS, /\.lvct-offline-map__online-feedback\s*\{[^}]*color:\s*var\(--lvct-text-2\);/);
    assert.match(SCSS, /\.lvct-offline-map__online-feedback--warn\s*\{\s*color:\s*var\(--lvct-warn\);/);
    assert.match(SCSS, /\.lvct-offline-map__online-feedback--error\s*\{\s*color:\s*var\(--lvct-danger\);/);
    assert.match(SCSS, /\.lvct-offline-map__online-feedback--success\s*\{\s*color:\s*var\(--lvct-success\);/);
    assert.match(MAP_SRC, /const notConfigured: OnlineFeedback = \{\s*tone: "warn",\s*text: tr\("offlineMapKeyNotConfigured"/);
    assert.match(MAP_SRC, /class="lvct-offline-map__online-dot" data-state=\{onlineUiState\}/);
    assert.match(SCSS, /\.lvct-offline-map__online-dot\[data-state="fallback"\]\s*\{\s*background:\s*var\(--lvct-warn\);/);
    assert.match(SCSS, /\.lvct-offline-map__online-dot\[data-state="ready"\]\s*\{\s*background:\s*var\(--lvct-success\);/);
    // 5 态状态机 + zh/en 文案
    const stateKeys = [
        ["offlineMapOnlineStateUnconfigured", "未配置", /Not configured/],
        ["offlineMapOnlineStateDisabled", "已关闭", /Off/],
        ["offlineMapOnlineStateLoading", "加载中…", /Loading/],
        ["offlineMapOnlineStateReady", "已开启", /On/],
        ["offlineMapOnlineStateFallback", "已回退离线", /Fell back offline/],
    ] as const;
    for (const [key, zhText, enPattern] of stateKeys) {
        assert.equal(zh[key], zhText);
        assert.match(en[key], enPattern);
        assert.doesNotMatch(en[key], /[\u4e00-\u9fff]/);
    }
    assert.match(MAP_SRC, /if \(!hasStoredOnlineKey\) return "unconfigured";\s*if \(onlineActive\) return onlineStatus === "loading" \? "loading" : "ready";\s*if \(onlineStatus === "fallback" && onlineError\) return "fallback";\s*return "disabled";/);
    // 错误分类：8 类提示 key 中英齐全 + 原始错误码折叠区
    const hintKeys = [
        "offlineMapOnlineHintNetwork",
        "offlineMapOnlineHintTimeout",
        "offlineMapOnlineHintKeyType",
        "offlineMapOnlineHintSecurityCode",
        "offlineMapOnlineHintDomain",
        "offlineMapOnlineHintQuota",
        "offlineMapOnlineHintLoadFailed",
        "offlineMapOnlineHintEnvironment",
    ];
    for (const key of hintKeys) {
        assert.ok(typeof zh[key] === "string" && zh[key].trim().length > 0, `zh 缺少 ${key}`);
        assert.ok(typeof en[key] === "string" && en[key].trim().length > 0, `en 缺少 ${key}`);
        assert.doesNotMatch(en[key], /[\u4e00-\u9fff]/, `en ${key} 残留中文`);
        assert.ok(MAP_SRC.includes(key), `地图组件未引用 ${key}`);
    }
    assert.match(zh.offlineMapOnlineHintKeyType, /Web 服务 Key/);
    assert.match(zh.offlineMapOnlineHintSecurityCode, /安全密钥缺失或与当前 Key 不匹配/);
    assert.match(MAP_SRC, /class="lvct-offline-map__online-alert-hint">\{onlineErrorHint\}/);
    assert.match(MAP_SRC, /<details class="lvct-offline-map__online-error-details">\s*<summary>\{tr\("offlineMapOnlineErrorDetailToggle", "查看原始错误码"\)\}<\/summary>\s*<code>\{onlineErrorDetail \|\| tr\("offlineMapOnlineErrorDetailEmpty"/);
    assert.match(MAP_SRC, /onlineErrorCode = normalizeOnlineFailureCode\(info\?\.code\)/);
    assert.match(MAP_SRC, /onlineErrorDetail = typeof info\?\.detail === "string" \? info\.detail : ""/);
    assert.match(MAP_SRC, /onError=\{handleOnlineError\}/);
    assert.match(ONLINE_SRC, /onError\?\.\(message, readFailureInfo\(error\)\)/);
    // 状态更新区独立为 role=status，不再嵌在 button 内
    assert.match(MAP_SRC, /<span class="lvct-offline-map__online-name">[\s\S]*?<span class="lvct-offline-map__online-state" role="status" aria-live="polite"/);
    const nameStart = MAP_SRC.indexOf('<span class="lvct-offline-map__online-name">');
    const statusStart = MAP_SRC.indexOf('<span class="lvct-offline-map__online-state"', nameStart);
    const statusEnd = MAP_SRC.indexOf("</span>", statusStart);
    assert.ok(nameStart > 0 && statusStart > nameStart && statusEnd > statusStart);
    assert.doesNotMatch(MAP_SRC.slice(nameStart, statusEnd), /<button|<\/button>/);
});

test("E 地图小改包：双指缩放/气泡 a11y/移动端选中滚动/在线增量 marker i18n/aria-keyshortcuts/redline 清理/无 :has", () => {
    // 双指缩放纯函数：距离比例缩放 + 0.8–3.4 钳制 + 非有限值安全回退
    assert.equal(OFFLINE_MAP_MIN_ZOOM, 0.8);
    assert.equal(OFFLINE_MAP_MAX_ZOOM, 3.4);
    assert.equal(clampOfflineMapZoom(0.1), 0.8);
    assert.equal(clampOfflineMapZoom(9), 3.4);
    assert.equal(clampOfflineMapZoom(1.2345), 1.23);
    assert.equal(clampOfflineMapZoom(Number.NaN), 1);
    assert.equal(pinchZoomFromScale(1, 100, 200), 2);
    assert.equal(pinchZoomFromScale(1, 100, 50), 0.8);
    assert.equal(pinchZoomFromScale(2, 100, 100), 2);
    assert.equal(pinchZoomFromScale(1, 0, 100), 1);
    assert.equal(pinchZoomFromScale(1, 100, Number.NaN), 1);
    // 组件多指跟踪：pointerId 表 + 双指缩放 + 单指仍平移
    assert.match(MAP_SRC, /const activePointers = new Map<number, \{ x: number; y: number \}>\(\)/);
    assert.match(MAP_SRC, /function pointerDistance\(\): number/);
    assert.match(MAP_SRC, /if \(activePointers\.size === 2\) \{[\s\S]*?pinching = true;[\s\S]*?pinchStartDistance = pointerDistance\(\);[\s\S]*?pinchStartZoom = zoom;/);
    assert.match(MAP_SRC, /if \(pinching && activePointers\.size >= 2\) \{[\s\S]*?zoom = pinchZoomFromScale\(pinchStartZoom, pinchStartDistance, distance\);/);
    assert.match(MAP_SRC, /panX = Math\.max\(-360, Math\.min\(360, panOriginX \+ dx \/ zoom\)\);/);
    // 离线气泡 aria-pressed + 逾期/已选中描述
    assert.match(MAP_SRC, /const bubbleAriaLabel = tr\("offlineMapCityBubbleAria", "\{city\} \{count\} 位联系人", \{ city: cluster\.city, count: cluster\.totalCount \}\)\s*\+ \(cluster\.overdueCount > 0 \? tr\("offlineMapCityBubbleAriaOverdue", "，其中 \{count\} 位 60 天\+未联", \{ count: cluster\.overdueCount \}\) : ""\)\s*\+ \(isSelected \? tr\("offlineMapCityBubbleAriaSelected", "，当前已选中"\) : ""\)/);
    assert.match(MAP_SRC, /aria-pressed=\{isSelected\}\s*aria-label=\{bubbleAriaLabel\}/);
    assert.match(zh.offlineMapCityBubbleAriaOverdue, /60 天\+未联/);
    assert.match(zh.offlineMapCityBubbleAriaSelected, /已选中/);
    assert.match(en.offlineMapCityBubbleAriaOverdue, /60\+ days/);
    assert.match(en.offlineMapCityBubbleAriaSelected, /selected/);
    assert.doesNotMatch(en.offlineMapCityBubbleAriaOverdue + en.offlineMapCityBubbleAriaSelected, /[\u4e00-\u9fff]/);
    // 移动端选中城市后滚动到下方抽屉（尊重 reduced-motion；不改变初始自动选中路径）
    assert.match(MAP_SRC, /let drawerEl: HTMLElement \| undefined = \$state\(\)/);
    assert.match(MAP_SRC, /<aside class="lvct-offline-map__drawer"[^>]*bind:this=\{drawerEl\}/);
    assert.match(MAP_SRC, /function shouldScrollDrawerIntoView\(\): boolean \{[\s\S]*?if \(isMobile\) return true;[\s\S]*?rootEl \? rootEl\.clientWidth <= 760 : window\.innerWidth <= 760;/);
    assert.match(MAP_SRC, /function scrollDrawerIntoView\(\): void \{[\s\S]*?window\.matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches;[\s\S]*?drawerEl\.scrollIntoView\(\{ block: "nearest", behavior: reduce \? "auto" : "smooth" \}\);/);
    const selectStart = MAP_SRC.indexOf("function selectCluster(cluster: MapCityCluster)");
    const selectEnd = MAP_SRC.indexOf("const ROLE_ORDER", selectStart);
    assert.match(MAP_SRC.slice(selectStart, selectEnd), /scrollDrawerIntoView\(\);/);
    // 在线 marker 文案 i18n：英文界面 title/ariaLabel/短标签/计数不残留中文 UI 词（城市名/人名属数据）
    const clusters = [
        {
            city: "上海", province: "上海", cityCode: "310100", lng: 121.4737, lat: 31.2304, x: 0, y: 0,
            isOverseas: false, totalCount: 2, residentCount: 2, hometownOnlyCount: 0, overdueCount: 1, entries: [],
        },
    ] as unknown as MapCityCluster[];
    const cityMarker = buildAmapOnlineMarkers({ clusters, selectedCityCode: "310100" })[0];
    assert.ok(cityMarker);
    const enCity = formatAmapOnlineMarkerText(cityMarker, enTr);
    assert.match(enCity.title, /Shanghai|上海/);
    assert.match(enCity.title, /2 contacts/);
    assert.match(enCity.title, /not contacted for 60\+ days/);
    assert.match(enCity.title, /\(selected\)/);
    assert.match(enCity.ariaLabel, /click to select this city/);
    assert.doesNotMatch(`${enCity.title} ${enCity.ariaLabel}`, /联系人|未联|已选中|点击/);
    const zhCity = formatAmapOnlineMarkerText(cityMarker, zhTr);
    assert.match(zhCity.title, /上海 · 2 位联系人 · 其中 1 位 60 天\+未联（已选中）/);
    assert.match(zhCity.ariaLabel, /当前已选中；点击选中该城/);
    // 在线画布 aria-keyshortcuts 在线态不输出；键盘流保留
    assert.match(MAP_SRC, /aria-keyshortcuts=\{onlineActive \? undefined : "ArrowLeft ArrowRight ArrowUp ArrowDown \+ - = 0"\}/);
    for (const key of ['case "ArrowLeft":', 'case "ArrowRight":', 'case "ArrowUp":', 'case "ArrowDown":', 'case "+":', 'case "=":', 'case "-":', 'case "_":', 'case "0":']) {
        assert.ok(MAP_SRC.includes(key), `键盘流缺少 ${key}`);
    }
    assert.match(MAP_SRC, /onkeydown=\{handleMapCanvasKeydown\}/);
    assert.match(MAP_SRC, /onwheel=\{handleWheel\}/);
    // redline 清理内联 11px；类名 + 12px token 样式；保留既有 data-testid
    assert.doesNotMatch(MAP_SRC, /font-size:\s*1[01]px/);
    assert.doesNotMatch(MAP_SRC, /style="[^"]*color:/);
    assert.match(MAP_SRC, /<div class="lvct-offline-map__person-redline" title=\{redlinesByDocId\[entry\.person\.docId\]\}>/);
    assert.match(SCSS, /\.lvct-offline-map__person-redline\s*\{[^}]*font-size:\s*12px;[^}]*color:\s*var\(--lvct-warn\);/);
    for (const testid of [
        "offline-map-layers-toggle",
        "offline-map-controls-drawer",
        "offline-map-drawer-filters",
        "offline-map-key-guide",
        "offline-map-online-summary",
        "offline-map-online-config",
    ]) {
        assert.ok(MAP_SRC.includes(`data-testid="${testid}"`), `缺少既有 data-testid="${testid}"`);
    }
    // 不引入 :has(；新样式全部限定 lvct- 自有类；既有地图 class 保留
    const changedCssSources = [MAP_SRC, ONLINE_SRC, SCSS, read("src/domain/amap-js.ts")];
    for (const src of changedCssSources) assert.doesNotMatch(src, /:has\(/);
    for (const cls of [
        "lvct-offline-map__online-config",
        "lvct-offline-map__online-input-row",
        "lvct-offline-map__online-eye-btn",
        "lvct-offline-map__online-dialog",
    ]) {
        assert.ok(MAP_SRC.includes(cls) || ONLINE_SRC.includes(cls) || SCSS.includes(cls), `缺少新 lvct- 类 ${cls}`);
    }
});
