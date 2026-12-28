/** 设置搜索（快赢 · contacts 仓）纯逻辑、双语文案与模板接线守门。 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
    SETTINGS_SEARCH_ENTRIES,
    normalizeSettingsSearchText,
    searchSettings,
} from "../src/domain/settings-search.ts";

const root = resolve(import.meta.dirname, "..");
const zh = JSON.parse(readFileSync(resolve(root, "public/i18n/zh-CN.json"), "utf8")) as Record<string, string>;
const en = JSON.parse(readFileSync(resolve(root, "public/i18n/en.json"), "utf8")) as Record<string, string>;
const zhLookup = (key: string) => zh[key] ?? "";
const enLookup = (key: string) => en[key] ?? "";
const settingsView = readFileSync(resolve(root, "src/components/SettingsView.svelte"), "utf8");
const indexScss = readFileSync(resolve(root, "src/index.scss"), "utf8");

test("设置搜索：NFKC / 大小写 / 空白归一化与空查询", () => {
    assert.equal(normalizeSettingsSearchText("  ＶＣＡＲＤ　  vCard "), "vcard vcard");
    assert.equal(normalizeSettingsSearchText(""), "");
    const before = JSON.stringify(SETTINGS_SEARCH_ENTRIES);
    assert.deepEqual(searchSettings(zhLookup, ""), []);
    assert.deepEqual(searchSettings(zhLookup, " \t"), []);
    assert.equal(JSON.stringify(SETTINGS_SEARCH_ENTRIES), before);
});

test("设置搜索目录：ID 唯一、分区合法、双方言键齐全、模板目标完整对应", () => {
    const ids = new Set<string>();
    const sections = new Set(["general", "data", "reminder", "ai", "bridge", "about"]);
    for (const entry of SETTINGS_SEARCH_ENTRIES) {
        assert.equal(ids.has(entry.id), false, `duplicate id: ${entry.id}`);
        ids.add(entry.id);
        assert.ok(sections.has(entry.section), `${entry.id} invalid section`);
        for (const key of [entry.titleKey, ...(entry.descKey ? [entry.descKey] : []), ...(entry.extraKeys ?? [])]) {
            assert.equal(typeof zh[key], "string", `zh-CN.json missing ${key} (${entry.id})`);
            assert.ok(zh[key].length > 0, `zh-CN.json empty ${key}`);
            assert.equal(typeof en[key], "string", `en.json missing ${key} (${entry.id})`);
            assert.ok(en[key].length > 0, `en.json empty ${key}`);
            assert.doesNotMatch(zh[key], /\{[^}]+\}/, `${entry.id} ${key} has uninterpolated placeholder in zh`);
            assert.doesNotMatch(en[key], /\{[^}]+\}/, `${entry.id} ${key} has uninterpolated placeholder in en`);
        }
    }
    for (const entry of SETTINGS_SEARCH_ENTRIES) {
        if (entry.fallbackId) assert.ok(SETTINGS_SEARCH_ENTRIES.some((item) => item.id === entry.fallbackId), `${entry.id} fallbackId invalid`);
    }
    const templateIds = [...settingsView.matchAll(/<[^>]*\bdata-settings-search-id="([^"]+)"/g)].map((match) => match[1]);
    for (const id of ids) assert.ok(templateIds.includes(id), `SettingsView missing data-settings-search-id="${id}"`);
    for (const id of new Set(templateIds)) assert.ok(ids.has(id), `SettingsView orphan data-settings-search-id="${id}"`);
    assert.equal(templateIds.length, [...ids].length, "each search target id should appear once");
});

test("设置搜索中文：标题精确优先、描述/卡片命中与多词 AND", () => {
    const theme = searchSettings(zhLookup, zh["c3_settingsViewThemeColorScheme"]);
    assert.equal(theme[0]?.entry.id, "themeScheme");
    assert.equal(theme[0]?.title, zh["c3_settingsViewThemeColorScheme"]);

    const trash = searchSettings(zhLookup, zh["c3_settingsViewContactRecycleBin"]);
    assert.equal(trash[0]?.entry.id, "trash");

    const reminder = searchSettings(zhLookup, "提醒");
    const reminderIds = reminder.map((hit) => hit.entry.id);
    for (const id of ["birthdayWindow", "reminderGrace", "reminderSync", "dismissedReminders"]) {
        assert.ok(reminderIds.includes(id), `提醒 搜索应包含 ${id}`);
    }
    const stale = searchSettings(zhLookup, "久未联系");
    assert.equal(stale[0]?.entry.id, "staleThreshold");
    const multi = searchSettings(zhLookup, "生日 提醒");
    assert.equal(multi[0]?.entry.id, "birthdayWindow");
    assert.deepEqual(searchSettings(zhLookup, "zzzz-no-match"), []);
});

test("设置搜索英文/技术别名与全角输入", () => {
    assert.equal(searchSettings(enLookup, "vcard")[0]?.entry.id, "exportRoster");
    assert.equal(searchSettings(enLookup, "ics")[0]?.entry.id, "exportIcs");
    assert.equal(searchSettings(enLookup, "mcp")[0]?.entry.id, "mcpWriteGate");
    assert.ok(searchSettings(enLookup, "amap").some((hit) => hit.entry.id === "amapAddressSearch"));
    assert.ok(searchSettings(enLookup, "amap").some((hit) => hit.entry.id === "amapKey"));
    assert.equal(searchSettings(enLookup, "ＡＭＡＰ　ｋｅｙ")[0]?.entry.id, "amapKey");
    assert.ok(searchSettings(enLookup, "vault snapshot").some((hit) => hit.entry.id === "vault"));
    const exactAbout = searchSettings(enLookup, en["tabTitle"]);
    assert.equal(exactAbout[0]?.entry.id, "aboutVersion");
});

test("设置搜索 UI 接线：只读、快捷键、Esc、无障碍名称与全局样式", () => {
    assert.match(settingsView, /type="search"/);
    assert.match(settingsView, /bind:value=\{searchQuery\}/);
    assert.match(settingsView, /aria-keyshortcuts="Control\+K Meta\+K \/"/);
    assert.match(settingsView, /onkeydown=\{handleSearchKeydown\}/);
    assert.match(settingsView, /oninput=\{handleSearchInput\}/);
    assert.match(settingsView, /aria-label=\{text\("c3_settingsSearchAria", ""\)\}/);
    assert.match(settingsView, /aria-label=\{text\("c3_settingsSearchClear", ""\)\}/);
    assert.match(settingsView, /role="status" aria-live="polite"/);
    assert.match(settingsView, /data-settings-search-result=\{result\.entry\.id\}/);
    assert.match(settingsView, /onclick=\{\(\) => void openSearchResult\(result\)\}/);
    assert.match(settingsView, /event\.key\.toLowerCase\(\) === "k"/);
    assert.match(settingsView, /event\.key === "\/" && !typingInField/);
    assert.doesNotMatch(settingsView, /innerHTML\s*=\s*[^;]*searchQuery/);
    assert.match(indexScss, /\.lvct-settings\[data-settings-searching="true"\] \.lvct-settings__panel\s*\{\s*display:\s*none !important;/);
    assert.match(indexScss, /\.lvct-settings__search-input\s*\{[\s\S]*?font-size:\s*16px;/);
    assert.match(indexScss, /@media \(forced-colors: active\)[\s\S]*?\.lvct-settings \[data-settings-search-hit="true"\]/);
    for (const key of ["c3_settingsSearchPlaceholder", "c3_settingsSearchAria", "c3_settingsSearchShortcutHint", "c3_settingsSearchClear", "c3_settingsSearchResultsLabel", "c3_settingsSearchResultsCount", "c3_settingsSearchNoResults", "c3_settingsSearchNoResultsHint"]) {
        assert.equal(typeof zh[key], "string", `zh-CN.json missing ${key}`);
        assert.equal(typeof en[key], "string", `en.json missing ${key}`);
        assert.ok(zh[key].length > 0 && en[key].length > 0, `${key} must be non-empty`);
        assert.doesNotMatch(en[key], /[\u4e00-\u9fff]/, `${key} 英文不得含中文`);
    }
});
