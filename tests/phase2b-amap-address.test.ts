import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
    normalizeContactLocation,
    normalizePreciseCoords,
    type ContactLocation,
} from "../src/domain/china-regions.ts";
import {
    DEFAULT_VIEW_PREFERENCES,
    normalizeViewPreferences,
} from "../src/domain/preferences.ts";
import { diffViewPreferences } from "../src/domain/preferences-concurrency.ts";
import {
    buildAmapInputTipsUrl,
    canUseAmapSearch,
    addressEditBoundToResident,
    applyAmapTipToLocation,
    channelPreciseCoords,
    clearPreciseCoordsOnManualEdit,
    findPreciseCoordsForAddress,
    formatAmapTipAddress,
    hasPreciseCoords,
    normalizeAmapWebServiceKey,
    parseAmapInputTips,
    parseAmapLocation,
    residentAddressCandidates,
    residentCoordsNeedClearOnAddressEdit,
    shouldClearResidentCoordsOnAddressMutation,
    shouldSyncResidentFromAddressChannel,
    withoutPreciseCoords,
    type AmapTipHit,
} from "../src/domain/amap-search.ts";
import {
    buildAmapAddressSearchUri,
    buildAmapAddressUri,
    buildAmapMarkerUri,
} from "../src/domain/amap-uri.ts";
import {
    normalizeChannels,
    primaryAddressChannelValue,
    upsertAddressChannel,
    type ContactChannel,
} from "../src/domain/person-channels.ts";
import { extractPersonRoleLocations, type OfflineMapDataset } from "../src/domain/offline-map.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import {
    AMAP_WEB_KEY_STORAGE_KEY,
    clearAmapWebServiceKey,
    readAmapWebServiceKey,
    writeAmapWebServiceKey,
    type AmapKeyStorage,
} from "../src/data/amap-key-storage.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;

const tip: AmapTipHit = {
    id: "B000A7",
    name: "望京SOHO",
    district: "北京市朝阳区",
    adcode: "110105",
    address: "望京街10号",
    lng: 116.481488,
    lat: 39.990464,
};

const tipWithCoords = (patch: Partial<AmapTipHit> = {}): AmapTipHit => ({ ...tip, ...patch });

test("偏好只保留开关；Key 永不进入 ViewPreferences 序列化", () => {
    assert.equal(DEFAULT_VIEW_PREFERENCES.amapAddressSearchEnabled, false);
    assert.equal("amapWebServiceKey" in DEFAULT_VIEW_PREFERENCES, false);

    const legacy = normalizeViewPreferences({ schemaVersion: 9, revision: 3, themeScheme: "cognac" });
    assert.equal(legacy.amapAddressSearchEnabled, false);

    const enabled = normalizeViewPreferences({ amapAddressSearchEnabled: true, amapWebServiceKey: " leaked-key " });
    assert.equal(enabled.amapAddressSearchEnabled, true);
    assert.equal("amapWebServiceKey" in enabled, false);
    assert.equal(JSON.stringify(enabled).includes("leaked-key"), false);

    assert.equal(normalizeViewPreferences({ amapAddressSearchEnabled: "yes" }).amapAddressSearchEnabled, false);
    assert.equal(normalizeAmapWebServiceKey("x".repeat(200)).length, 128);

    const patch = diffViewPreferences(DEFAULT_VIEW_PREFERENCES, {
        ...DEFAULT_VIEW_PREFERENCES,
        amapAddressSearchEnabled: true,
    });
    assert.deepEqual(patch, { amapAddressSearchEnabled: true });
});

function memoryStorage(initial: Record<string, string> = {}): AmapKeyStorage & { dump(): Record<string, string> } {
    const map = new Map(Object.entries(initial));
    return {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => { map.set(key, value); },
        removeItem: (key) => { map.delete(key); },
        dump: () => Object.fromEntries(map),
    };
}

test("API Key 仅存设备 localStorage：读写清空容错，绝不进偏好/迁移包", () => {
    const storage = memoryStorage();
    assert.equal(readAmapWebServiceKey(storage), "");
    assert.equal(writeAmapWebServiceKey("  ab c\u0000d  ", storage), "abcd");
    assert.deepEqual(storage.dump(), { [AMAP_WEB_KEY_STORAGE_KEY]: "abcd" });
    assert.equal(readAmapWebServiceKey(storage), "abcd");
    clearAmapWebServiceKey(storage);
    assert.deepEqual(storage.dump(), {});
    assert.equal(readAmapWebServiceKey(null), "");
    assert.equal(writeAmapWebServiceKey("abc", null), "");

    const throwing: AmapKeyStorage = {
        getItem: () => { throw new Error("denied"); },
        setItem: () => { throw new Error("denied"); },
        removeItem: () => { throw new Error("denied"); },
    };
    assert.equal(readAmapWebServiceKey(throwing), "");
    assert.equal(writeAmapWebServiceKey("abc", throwing), "");
    clearAmapWebServiceKey(throwing);

    const prefs = JSON.stringify(normalizeViewPreferences({ amapAddressSearchEnabled: true }));
    assert.equal(prefs.includes("abcd"), false);
    assert.equal(prefs.includes("amapWebServiceKey"), false);
    const migration = read("src/domain/migration-bundle-meta.ts");
    assert.match(migration, /view-preferences\.json", status: "excluded"/);
    assert.match(read("src/services/migration-bundle.ts"), /MIGRATION_COVERAGE \} from "\.\.\/domain\/migration-bundle-meta"/);
    assert.doesNotMatch(read("src/domain/preferences.ts"), /amapWebServiceKey/);
});

test("联网闸门：关闭或无 Key 一律 false，绝不发请求", () => {
    assert.equal(canUseAmapSearch(false, "abc"), false);
    assert.equal(canUseAmapSearch(undefined, "abc"), false);
    assert.equal(canUseAmapSearch(true, ""), false);
    assert.equal(canUseAmapSearch(true, "   "), false);
    assert.equal(canUseAmapSearch(true, "abc"), true);
});

test("URL 构造：只含 key/keywords/city/datatype，零 PII", () => {
    const url = new URL(buildAmapInputTipsUrl({ keyword: "望京SOHO", key: "secret-key", city: "北京" }));
    assert.equal(url.origin + url.pathname, "https://restapi.amap.com/v3/assistant/inputtips");
    assert.equal(url.searchParams.get("key"), "secret-key");
    assert.equal(url.searchParams.get("keywords"), "望京SOHO");
    assert.equal(url.searchParams.get("city"), "北京");
    assert.equal(url.searchParams.get("datatype"), "all");
    assert.deepEqual([...url.searchParams.keys()].sort(), ["city", "datatype", "key", "keywords"]);

    const pii = ["张三", "13800138000", "某某公司", "私人备注"];
    for (const value of pii) {
        assert.equal(url.searchParams.get("keywords")?.includes(value) ?? false, false);
    }

    const noCity = new URL(buildAmapInputTipsUrl({ keyword: "  ", key: "k" }));
    assert.equal(noCity.searchParams.get("keywords"), "");
    assert.equal(noCity.searchParams.has("city"), false);

    const long = new URL(buildAmapInputTipsUrl({ keyword: "地".repeat(200), key: "k" }));
    assert.equal(long.searchParams.get("keywords")!.length, 80);
});

test("响应解析：仅 status=1 且坐标合法的条目，去重并保留区划", () => {
    assert.deepEqual(parseAmapInputTips(null), []);
    assert.deepEqual(parseAmapInputTips({ status: "0", tips: [tip] }), []);
    assert.deepEqual(parseAmapInputTips({ status: "1", tips: "x" }), []);

    const parsed = parseAmapInputTips({
        status: "1",
        tips: [
            { ...tip, location: "116.481488,39.990464" },
            { ...tip, id: "dup", location: "116.481488,39.990464" },
            { ...tip, id: "bad", location: "not-coords" },
            { ...tip, id: "empty", location: "116.4,39.9", name: "", address: "" },
            { ...tip, id: "nan", location: "NaN,39.9" },
        ],
    });
    assert.equal(parsed.length, 1);
    assert.deepEqual(parsed[0], {
        id: "B000A7", name: "望京SOHO", district: "北京市朝阳区", adcode: "110105", address: "望京街10号", lng: 116.481488, lat: 39.990464,
    });
    assert.deepEqual(parseAmapLocation("116.4,39.9"), { lng: 116.4, lat: 39.9 });
    assert.equal(parseAmapLocation("116.4"), null);
    assert.equal(parseAmapLocation("200,39"), null);
});

test("选点回填：省市区+详细地址+经纬度，保留主地址类型与既有字段", () => {
    const existing: ContactLocation = { kind: "resident", cityName: "上海市", lng: 121.4, lat: 31.2 };
    const merged = applyAmapTipToLocation(existing, tipWithCoords(), "resident");
    assert.equal(merged.kind, "resident");
    assert.equal(merged.provinceName, "北京市");
    assert.equal(merged.cityName, "北京市");
    assert.equal(merged.districtName, "朝阳区");
    assert.equal(merged.rawText, "北京市朝阳区 望京街10号 望京SOHO");
    assert.equal(merged.lng, 116.481488);
    assert.equal(merged.lat, 39.990464);
    assert.equal(formatAmapTipAddress(tip), "北京市朝阳区 望京街10号 望京SOHO");

    const hometown = applyAmapTipToLocation(undefined, tip, "hometown");
    assert.equal(hometown.kind, "hometown");
    assert.equal(hometown.cityCode, "110100");
    assert.equal(hometown.districtName, "朝阳区");
});

test("坐标归一与结构化存储：非法/越界丢弃，成对保留 6 位", () => {
    assert.deepEqual(normalizePreciseCoords(116.4814881234, 39.9904641234), { lng: 116.481488, lat: 39.990464 });
    assert.equal(normalizePreciseCoords(200, 39), null);
    assert.equal(normalizePreciseCoords(116, undefined), null);
    assert.equal(normalizePreciseCoords(Number.NaN, 39), null);

    const loc = normalizeContactLocation({ kind: "resident", cityName: "北京市", lng: 116.4, lat: 39.9 }, "resident");
    assert.equal(loc?.lng, 116.4);
    assert.equal(loc?.lat, 39.9);
    const withoutCoords = normalizeContactLocation({ kind: "resident", cityName: "北京市", lng: "116.4", lat: 39.9 }, "resident");
    assert.equal(withoutCoords?.lng, undefined);
});

test("高德外链：有坐标走精准 marker，无坐标回退关键词；name 绝不含姓名", () => {
    const marker = buildAmapMarkerUri(116.481488, 39.990464, "望京SOHO 北京市朝阳区");
    assert.ok(marker.startsWith("https://uri.amap.com/marker?"));
    const markerUrl = new URL(marker);
    assert.equal(markerUrl.searchParams.get("position"), "116.481488,39.990464");
    assert.equal(markerUrl.searchParams.get("name"), "望京SOHO 北京市朝阳区");
    assert.equal(markerUrl.searchParams.get("coordinate"), "gaode");
    assert.equal(marker.includes("张三"), false);

    assert.equal(buildAmapMarkerUri(undefined, 39.9, "望京"), "");
    assert.equal(buildAmapMarkerUri(200, 39.9, "望京"), "");
    assert.equal(buildAmapMarkerUri(116.4, 39.9, "  "), "");

    assert.equal(buildAmapAddressUri("望京SOHO", { lng: 116.4, lat: 39.9 }), buildAmapMarkerUri(116.4, 39.9, "望京SOHO"));
    assert.equal(buildAmapAddressUri("望京SOHO", null), buildAmapAddressSearchUri("望京SOHO"));
    assert.equal(buildAmapAddressUri("望京SOHO", { lng: undefined, lat: undefined }), "https://uri.amap.com/search?keyword=%E6%9C%9B%E4%BA%ACSOHO");
});

test("精准定位严格整段匹配：绝不子串串坐标，不做 includes", () => {
    const locations = {
        resident: { kind: "resident" as const, rawText: "北京市朝阳区望京街10号望京SOHO", lng: 116.481488, lat: 39.990464 },
        hometown: { kind: "hometown" as const, cityName: "成都市", lng: 104.06, lat: 30.67 },
    };
    assert.deepEqual(findPreciseCoordsForAddress(locations, "北京市朝阳区望京街10号望京SOHO"), { lng: 116.481488, lat: 39.990464 });
    assert.equal(findPreciseCoordsForAddress(locations, "望京SOHO"), null);
    assert.equal(findPreciseCoordsForAddress(locations, "北京市朝阳区"), null);
    assert.equal(findPreciseCoordsForAddress(locations, "上海市黄浦区"), null);
    assert.equal(findPreciseCoordsForAddress(locations, "成都市"), null, "籍贯坐标不得当作地址渠道坐标");
    assert.equal(findPreciseCoordsForAddress({ resident: { kind: "resident", rawText: "望京SOHO" } }, "望京SOHO"), null);

    const nanjing = {
        resident: {
            kind: "resident" as const,
            provinceName: "江苏省", cityName: "南京市", districtName: "玄武区",
            rawText: "江苏省南京市玄武区中山路1号", lng: 118.79, lat: 32.05,
        },
    };
    assert.equal(findPreciseCoordsForAddress(nanjing, "江苏省南京市玄武区"), null, "区级别名不得命中完整门牌地址");
    assert.deepEqual(findPreciseCoordsForAddress(nanjing, "江苏省南京市玄武区中山路1号"), { lng: 118.79, lat: 32.05 });
    assert.deepEqual(residentAddressCandidates(nanjing.resident), ["江苏省南京市玄武区中山路1号"]);

    const legacyNoRaw = { resident: { kind: "resident" as const, provinceName: "江苏省", cityName: "南京市", districtName: "玄武区", lng: 118.79, lat: 32.05 } };
    assert.deepEqual(findPreciseCoordsForAddress(legacyNoRaw, "江苏省南京市玄武区"), { lng: 118.79, lat: 32.05 }, "缺 rawText 的旧记录才允许省市区串");

    const withCoords = { resident: { kind: "resident" as const, rawText: "旧主地址", lng: 116.4, lat: 39.9 } };
    assert.equal(shouldClearResidentCoordsOnAddressMutation(withCoords, "旧主地址", false), true);
    assert.equal(shouldClearResidentCoordsOnAddressMutation(withCoords, "公司地址", false), false);
    assert.equal(shouldClearResidentCoordsOnAddressMutation(withCoords, "公司地址", true), true);
    assert.equal(shouldClearResidentCoordsOnAddressMutation({ resident: { kind: "resident", rawText: "旧主地址" } }, "旧主地址", false), false);
    assert.equal(residentCoordsNeedClearOnAddressEdit(true, withCoords.resident, undefined), true);
    assert.equal(residentCoordsNeedClearOnAddressEdit(true, withCoords.resident, { kind: "resident", lng: 1, lat: 2, rawText: "x" }), false);
    assert.equal(residentCoordsNeedClearOnAddressEdit(false, withCoords.resident, undefined), false);
    assert.equal(addressEditBoundToResident(true, withCoords.resident, "其他地址"), true);
    assert.equal(addressEditBoundToResident(false, withCoords.resident, "旧主地址"), true);
    assert.equal(addressEditBoundToResident(false, withCoords.resident, "另一条地址"), false, "非主首地址不得误清 resident");
    assert.equal(addressEditBoundToResident(false, undefined, "任意"), true);

    // 清坐标幂等：第二次 persistAll 不会把旧坐标重新写回（组件保存后回写 residentDraft）。
    const once = withoutPreciseCoords(withCoords.resident);
    const twice = withoutPreciseCoords(once);
    assert.equal(hasPreciseCoords(once), false);
    assert.deepEqual(twice, once);

    // PersonEditDialog 保存门禁：仅地址文本变化也要触发 onSaveLocations 清 resident 坐标。
    const cases = [
        { addressDirty: true, locationsDirty: false, resident: withCoords.resident, picked: undefined, expectSave: true },
        { addressDirty: true, locationsDirty: false, resident: withCoords.resident, picked: { kind: "resident" as const, lng: 1, lat: 2 }, expectSave: false },
        { addressDirty: false, locationsDirty: true, resident: withCoords.resident, picked: undefined, expectSave: true },
        { addressDirty: false, locationsDirty: false, resident: withCoords.resident, picked: undefined, expectSave: false },
        { addressDirty: true, locationsDirty: false, resident: { kind: "resident" as const, rawText: "无坐标" }, picked: undefined, expectSave: false },
    ];
    for (const item of cases) {
        const needsClear = residentCoordsNeedClearOnAddressEdit(item.addressDirty, item.resident, item.picked);
        assert.equal(item.locationsDirty || needsClear, item.expectSave, JSON.stringify(item));
    }
    assert.equal(findPreciseCoordsForAddress(locations, ""), null);
});

test("草稿状态机：选点后手改/清空立即清坐标，取消零副作用，非主地址不写 resident", () => {
    const picked = applyAmapTipToLocation(undefined, tip, "resident");
    assert.ok(picked.lng && picked.lat);

    const pickedText = picked.rawText ?? "";
    const edited = clearPreciseCoordsOnManualEdit(picked, pickedText, `${pickedText} 其他楼`);
    assert.equal(edited?.lng, undefined);
    assert.equal(edited?.lat, undefined);
    assert.equal(edited?.cityName, "北京市");
    assert.equal(edited?.rawText, pickedText);

    const cleared = clearPreciseCoordsOnManualEdit(picked, pickedText, "");
    assert.equal(cleared?.lng, undefined);
    assert.equal(cleared?.lat, undefined);
    assert.equal(withoutPreciseCoords(picked)?.lng, undefined);

    // 取消：只丢弃草稿，不改动任何已保存对象（对象引用与内容均保持原样）。
    const saved = structuredClone(picked);
    const draft = { text: picked.rawText, location: picked };
    draft.text = "";
    draft.location = withoutPreciseCoords(draft.location)!;
    assert.deepEqual(saved, picked);

    assert.equal(shouldSyncResidentFromAddressChannel(true, true), true);
    assert.equal(shouldSyncResidentFromAddressChannel(false, false), true);
    assert.equal(shouldSyncResidentFromAddressChannel(false, true), false);

    assert.deepEqual(channelPreciseCoords(picked, picked.rawText ?? ""), { lng: 116.481488, lat: 39.990464 });
    assert.equal(channelPreciseCoords(picked, "手改后的地址"), null);
    assert.equal(channelPreciseCoords(undefined, "任意"), null);
});

test("离线地图：有精确坐标优先投影，sourceText 不暴露街道门牌", () => {
    const dataset: OfflineMapDataset = {
        version: 1,
        projection: { minLng: 73.5, maxLng: 135.2, minLat: 17.8, maxLat: 53.8, width: 800, height: 580 },
        provinces: [],
        cities: {
            "110100": ["北京市", "北京", 116.407526, 39.90403],
        },
    };
    const person = {
        docId: "d", itemId: "i", name: "张三", phone: "", email: "", wechat: "", website: "", birthday: "", isLunar: false,
        group: "", tags: [], relatedItemIds: [],
        locations: {
            resident: {
                kind: "resident" as const,
                cityCode: "110100",
                cityName: "北京市",
                districtName: "朝阳区",
                rawText: "北京市朝阳区望京街10号SOHO塔3-2501",
                lng: 116.481488,
                lat: 39.990464,
            },
        },
    } as ContactSummary;
    const [home] = extractPersonRoleLocations(person, dataset);
    assert.equal(home.role, "home");
    assert.equal(home.lng, 116.481488);
    assert.equal(home.lat, 39.990464);
    assert.equal(home.sourceText.includes("望京街"), false);
    assert.equal(home.sourceText.includes("2501"), false);
    assert.match(home.sourceText, /北京市|朝阳区/);

    const cityOnly = { ...person, locations: { resident: { kind: "resident" as const, cityCode: "110100", cityName: "北京市", rawText: "北京市朝阳区望京街10号" } } } as ContactSummary;
    const [fallback] = extractPersonRoleLocations(cityOnly, dataset);
    assert.equal(fallback.lng, 116.407526);
    assert.equal(fallback.lat, 39.90403);
    assert.equal(fallback.sourceText.includes("望京街"), false);

    const rawOnly = { ...person, locations: { resident: { kind: "resident" as const, rawText: "北京市朝阳区望京街10号SOHO塔3-2501" } } } as ContactSummary;
    const [rawAnchor] = extractPersonRoleLocations(rawOnly, dataset);
    assert.equal(rawAnchor.sourceText.includes("望京街"), false);
    assert.equal(rawAnchor.sourceText.includes("2501"), false);
});

test("地址渠道同源与独立坐标：主/次地址互不串位，手改自动清旧坐标", () => {
    const phone: ContactChannel = { id: "p1", type: "phone", label: "手机", value: "13800138000" };
    const oldAddress: ContactChannel = { id: "a1", type: "address", label: "公司地址", value: "旧地址", isPrimary: true, lng: 116.4, lat: 39.9 };

    const added = upsertAddressChannel([phone], "北京市朝阳区望京街10号", { lng: 116.481488, lat: 39.990464 });
    assert.equal(added.length, 2);
    assert.equal(added[1].type, "address");
    assert.equal(added[1].lng, 116.481488);
    assert.equal(primaryAddressChannelValue(added), "北京市朝阳区望京街10号");

    const updated = upsertAddressChannel([phone, oldAddress], "新地址");
    const updatedAddress = updated.find((c) => c.type === "address");
    assert.equal(updated.filter((c) => c.type === "address").length, 1);
    assert.equal(updatedAddress?.id, "a1");
    assert.equal(updatedAddress?.label, "公司地址");
    assert.equal(updatedAddress?.value, "新地址");
    assert.equal(updatedAddress?.lng, undefined, "手改地址必须清掉旧坐标");
    assert.equal(updatedAddress?.lat, undefined);

    const sameText = upsertAddressChannel([oldAddress], "旧地址");
    assert.equal(sameText[0].lng, 116.4, "文本未改时保留原坐标");
    const repicked = upsertAddressChannel([oldAddress], "旧地址", { lng: 121.4, lat: 31.2 });
    assert.deepEqual({ lng: repicked[0].lng, lat: repicked[0].lat }, { lng: 121.4, lat: 31.2 });

    const secondAddress: ContactChannel = { id: "a2", type: "address", label: "公司地址", value: "北京市海淀区中关村1号", lng: 116.31, lat: 39.98 };
    const twoAddresses = upsertAddressChannel([oldAddress, secondAddress], "旧地址", { lng: 116.41, lat: 39.91 });
    assert.equal(twoAddresses[0].lng, 116.41, "主地址可更新自身坐标");
    assert.equal(twoAddresses[1].lng, 116.31, "第二条地址坐标绝不被主地址写入覆盖");
    assert.equal(twoAddresses[1].value, "北京市海淀区中关村1号");

    const cleared = upsertAddressChannel([phone, oldAddress], "   ");
    assert.deepEqual(cleared.map((c) => c.id), ["p1"]);
    assert.equal(primaryAddressChannelValue(cleared), "");
    assert.deepEqual(upsertAddressChannel([phone], "").map((c) => c.id), ["p1"]);

    const normalized = normalizeChannels([
        { id: "a3", type: "address", label: "地址", value: "x", lng: "116.4", lat: 39.9 },
        { id: "p2", type: "phone", label: "手机", value: "1", lng: 116.4, lat: 39.9 },
        { id: "a4", type: "address", label: "地址", value: "y", lng: 200, lat: 39.9 },
    ]);
    assert.equal(normalized[0].lng, undefined, "字符串坐标不接受");
    assert.equal(normalized[1].lng, undefined, "非 address 渠道不保留坐标");
    assert.equal(normalized[2].lng, undefined, "越界坐标丢弃");

    // 多地址：编辑弹窗必须对准 isPrimary 渠道，而不是盲目索引 0。
    const firstNonPrimary: ContactChannel = { id: "a10", type: "address", label: "旧地址", value: "第一条", lng: 1, lat: 2 };
    const primarySecond: ContactChannel = { id: "a11", type: "address", label: "主地址", value: "第二条", isPrimary: true, lng: 3, lat: 4 };
    const aligned = upsertAddressChannel([firstNonPrimary, primarySecond], "第二条", { lng: 5, lat: 6 });
    assert.equal(aligned[0].value, "第一条");
    assert.equal(aligned[0].lng, 1);
    assert.equal(aligned[1].lng, 5, "主地址渠道被更新");
    assert.equal(aligned[1].lat, 6);
});

test("UI 接线与隐私默认：Key 走本机 storage、详情取消零落盘、Escape 根容器、主地址标注", () => {
    const settings = read("src/components/SettingsView.svelte");
    assert.match(settings, /bind:checked=\{draft\.amapAddressSearchEnabled\}/);
    assert.match(settings, /type="password"/);
    assert.match(settings, /readAmapWebServiceKey/);
    assert.match(settings, /writeAmapWebServiceKey/);
    assert.match(settings, /clearAmapWebServiceKey/);
    assert.doesNotMatch(settings, /amapWebServiceKey/);
    assert.match(settings, /settingsAmapKeyMissing/);

    const editDialog = read("src/components/people/PersonEditDialog.svelte");
    assert.match(editDialog, /onLoadChannels/);
    assert.match(editDialog, /onSaveChannels/);
    assert.match(editDialog, /upsertAddressChannel/);
    assert.match(editDialog, /channelPreciseCoords/);
    assert.match(editDialog, /clearPreciseCoordsOnManualEdit/);
    assert.match(editDialog, /addressChannelOf/);
    assert.match(editDialog, /channel\.isPrimary/);
    assert.match(editDialog, /residentNeedsCoordClear/);
    assert.match(editDialog, /addressPickedLocation/);
    assert.match(editDialog, /residentPicked/);
    assert.match(editDialog, /addressEditBoundToResident/);
    assert.match(editDialog, /residentDraft = effectiveResident/);
    assert.match(editDialog, /multipleAddressChannels/);
    assert.match(editDialog, /formPrimaryDetailedAddressHint/);
    assert.match(editDialog, /<AmapAddressAssist/);

    const addDialog = read("src/components/people/AddPersonDialog.svelte");
    assert.match(addDialog, /address: detailedAddress\.trim\(\)/);
    assert.match(addDialog, /clearPreciseCoordsOnManualEdit/);
    assert.match(addDialog, /<AmapAddressAssist/);

    const detail = read("src/components/people/PersonDetail.svelte");
    assert.match(detail, /preferences\?\.amapAddressSearchEnabled/);
    assert.doesNotMatch(detail, /amapWebServiceKey/);
    assert.match(detail, /normalizePreciseCoords\(channel\.lng, channel\.lat\)/);
    assert.match(detail, /findPreciseCoordsForAddress\(locationsState, channel\.value\)/);
    assert.match(detail, /draftPickedLocation/);
    assert.match(detail, /syncResidentFromPick/);
    assert.match(detail, /clearResidentCoordsForAddressMutation/);
    assert.match(detail, /promotedToPrimary/);
    assert.match(detail, /editType !== "address"/);
    assert.doesNotMatch(detail, /onPick=\{\(hit\) => void applyDetailAmapPick/);
    // 选点/取消路径不得直接落盘；只有保存渠道时才 syncResidentFromPick。
    const pickFn = detail.slice(
        detail.indexOf("function applyDetailAmapPick"),
        detail.indexOf("function handleAddressTextInput"),
    );
    assert.ok(pickFn.length > 0);
    assert.doesNotMatch(pickFn, /onSaveLocations|onSaveChannels/);

    const assist = read("src/components/people/AmapAddressAssist.svelte");
    assert.match(assist, /canUseAmapSearch\(enabled, effectiveKey\)/);
    assert.match(assist, /readAmapWebServiceKey/);
    assert.match(assist, /searchAmapAddressTips\(query/);
    assert.match(assist, /if \(!query \|\| !active\) return;/);
    assert.match(assist, /role="listbox"/);
    assert.match(assist, /onkeydown=\{\(event\) => \{[\s\S]*?closeAndRefocus\(\)/);
    assert.match(assist, /inputEl\?\.focus/);
    assert.match(assist, /keyword = "";\n        resetSearch\(\);/);
    assert.match(assist, /function closeAndRefocus\(\) \{[\s\S]*?resetSearch\(\)/);
    assert.match(assist, /绝不发送姓名、电话等个人信息/);

    const channelsService = read("src/services/contact-facade-methods.ts");
    assert.match(channelsService, /const normalized = normalizeChannels\(channels\)/);
    assert.match(channelsService, /JSON\.stringify\(normalized\)/);

    for (const key of [
        "settingsAmapAddressTitle", "settingsAmapKeyTitle", "settingsAmapKeyMissing",
        "settingsAmapKeySaved", "settingsAmapKeyCleared", "settingsAmapKeyUnavailable",
        "amapAddressSearchLabel", "amapAddressSearchFailed", "amapAddressSearchRetry",
        "formDetailedAddress", "formPrimaryDetailedAddress", "formPrimaryDetailedAddressHint",
    ]) {
        assert.equal(typeof zh[key], "string", `zh-CN 缺少 ${key}`);
        assert.equal(typeof en[key], "string", `en 缺少 ${key}`);
    }
    assert.match(zh.amapAddressSearchPrivacy, /可选城市限域/);
    assert.match(zh.amapAddressSearchPrivacy, /绝不发送姓名、电话/);
    assert.match(en.amapAddressSearchPrivacy, /optional city/);
    assert.match(en.amapAddressSearchPrivacy, /never names, phones/);
});
