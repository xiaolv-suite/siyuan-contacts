import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
    addressChannelPatternForRole,
    NAV_ROLE_CHANNEL_LABEL,
    nonHomeAddressChannelPattern,
    resolvePersonNavigationTarget,
    type MapPersonAnchor,
    type PersonRoleLocation,
} from "../src/domain/offline-map.ts";
import { buildNavigationContactLocation, applyAmapTipToLocation } from "../src/domain/amap-search.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import { upsertAddressChannelMatching, type ContactChannel } from "../src/domain/person-channels.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const cityLocation: PersonRoleLocation = {
    role: "home",
    city: "南京市",
    province: "江苏省",
    cityCode: "320100",
    lng: 118.796877,
    lat: 32.060255,
    x: 0,
    y: 0,
    isOverseas: false,
    sourceText: "江苏省 · 南京市",
};

function anchorWith(patch: {
    locations?: ContactSummary["locations"];
    channels?: ContactChannel[];
    role?: PersonRoleLocation["role"];
}): MapPersonAnchor {
    const person = {
        docId: "doc-1", itemId: "item-1", name: "张三", phone: "13800138000", email: "", wechat: "", website: "",
        birthday: "", isLunar: false, group: "", tags: [], relatedItemIds: [],
        locations: patch.locations,
        channels: patch.channels,
    } as ContactSummary;
    const primary = { ...cityLocation, role: patch.role ?? "home" };
    return {
        person,
        primary,
        allLocations: [primary],
        isHometownOnly: false,
        isOverdue: false,
    };
}

test("单人导航目标：仅城市信息 → needsDetail=false，不把城市中心当精确坐标", () => {
    const target = resolvePersonNavigationTarget(anchorWith({}), "smart");
    assert.ok(target);
    assert.equal(target.hasDetail, false);
    assert.equal(target.address, "江苏省 · 南京市");
    assert.equal(target.lng, undefined);
    assert.equal(target.lat, undefined);
    assert.equal(target.role, "home");
});

test("单人导航目标：详细地址渠道带坐标 → 直接可导航，且坐标只取该渠道", () => {
    const target = resolvePersonNavigationTarget(anchorWith({
        channels: [
            { id: "a1", type: "address", label: "家庭住址", value: "南京市玄武区中山路1号", lng: 118.79, lat: 32.04 },
            { id: "a2", type: "address", label: "公司地址", value: "南京市建邺区江东中路2号", lng: 118.72, lat: 32.00 },
        ],
    }), "smart");
    assert.ok(target);
    assert.equal(target.hasDetail, true);
    assert.equal(target.address, "南京市玄武区中山路1号");
    assert.equal(target.lng, 118.79);
    assert.equal(target.lat, 32.04);
});

test("单人导航目标：只有「南京市」的城市级地址渠道 → 仍需补充详细地址", () => {
    const target = resolvePersonNavigationTarget(anchorWith({
        channels: [{ id: "a1", type: "address", label: "家庭住址", value: "南京市" }],
        locations: { resident: { kind: "resident", provinceName: "江苏省", cityName: "南京市" } },
    }), "smart");
    assert.ok(target);
    assert.equal(target.hasDetail, false);
});

test("单人导航目标：结构化 resident 的详细 rawText + 精确坐标可直跳", () => {
    const target = resolvePersonNavigationTarget(anchorWith({
        locations: {
            resident: {
                kind: "resident", provinceName: "江苏省", cityName: "南京市", districtName: "玄武区",
                rawText: "南京市玄武区中山路1号", lng: 118.79, lat: 32.04,
            },
        },
    }), "home");
    assert.ok(target);
    assert.equal(target.hasDetail, true);
    assert.equal(target.address, "南京市玄武区中山路1号");
    assert.deepEqual({ lng: target.lng, lat: target.lat }, { lng: 118.79, lat: 32.04 });
});

test("单人导航目标：工作视角优先工作地址渠道，不串用家庭地址", () => {
    const work = { ...cityLocation, role: "work" as const, sourceText: "江苏省 · 南京市" };
    const anchor: MapPersonAnchor = {
        ...anchorWith({
            channels: [
                { id: "a1", type: "address", label: "家庭住址", value: "南京市玄武区中山路1号", lng: 118.79, lat: 32.04 },
                { id: "a2", type: "address", label: "公司地址", value: "南京市建邺区江东中路2号", lng: 118.72, lat: 32.00 },
            ],
        }),
        primary: work,
        allLocations: [work],
    };
    const target = resolvePersonNavigationTarget(anchor, "work");
    assert.ok(target);
    assert.equal(target.role, "work");
    assert.equal(target.address, "南京市建邺区江东中路2号");
    assert.deepEqual({ lng: target.lng, lat: target.lat }, { lng: 118.72, lat: 32.0 });
});

test("单人导航目标：结构化详细 rawText 即使无坐标也算 hasDetail", () => {
    const target = resolvePersonNavigationTarget(anchorWith({
        locations: {
            resident: {
                kind: "resident", provinceName: "江苏省", cityName: "南京市", districtName: "鼓楼区",
                rawText: "南京市鼓楼区中山路1号",
            },
        },
    }), "home");
    assert.ok(target);
    assert.equal(target.hasDetail, true, "详细 rawText 无坐标也应直跳地址搜索，不再要求补充");
    assert.equal(target.address, "南京市鼓楼区中山路1号");
    assert.equal(target.lng, undefined);
});

test("单人导航目标：work 仅城市渠道且无 work loc → hasDetail=false，不把城市名当详细地址", () => {
    const anchor = anchorWith({
        channels: [{ id: "w1", type: "address", label: "公司地址", value: "上海市" }],
        locations: { resident: { kind: "resident", provinceName: "江苏省", cityName: "南京市" } },
    });
    const target = resolvePersonNavigationTarget(anchor, "work");
    assert.ok(target);
    assert.equal(target.role, "work");
    assert.equal(target.hasDetail, false);
    assert.equal(target.address, "上海市");
    assert.equal(target.city, "上海市");
    assert.equal(target.lng, undefined);
    assert.equal(target.lat, undefined);
});

test("单人导航目标：hometown 结构化与 home 渠道不混拼地址/坐标", () => {
    const homeLoc: PersonRoleLocation = { ...cityLocation, role: "home", sourceText: "江苏省 · 南京市" };
    const hometownLoc: PersonRoleLocation = {
        ...cityLocation, role: "hometown", city: "成都市", province: "四川省", cityCode: "510100",
        lng: 104.06, lat: 30.67, sourceText: "四川省 · 成都市",
    };
    const anchor: MapPersonAnchor = {
        ...anchorWith({
            locations: {
                resident: { kind: "resident", rawText: "南京市玄武区中山路1号", lng: 118.79, lat: 32.04 },
                hometown: { kind: "hometown", rawText: "成都市锦江区春熙路2号", lng: 104.08, lat: 30.65 },
            },
            channels: [{ id: "h1", type: "address", label: "家庭住址", value: "南京市玄武区中山路1号", lng: 118.79, lat: 32.04 }],
        }),
        primary: homeLoc,
        allLocations: [homeLoc, hometownLoc],
    };
    const target = resolvePersonNavigationTarget(anchor, "hometown");
    assert.ok(target);
    assert.equal(target.address, "成都市锦江区春熙路2号");
    assert.deepEqual({ lng: target.lng, lat: target.lat }, { lng: 104.08, lat: 30.65 });
    assert.equal(target.city, "成都市");
});

test("单人导航目标：home city-only 渠道不遮蔽 structured 详细 rawText（无坐标）", () => {
    const target = resolvePersonNavigationTarget(anchorWith({
        channels: [{ id: "h1", type: "address", label: "家庭住址", value: "南京市" }],
        locations: {
            resident: {
                kind: "resident", provinceName: "江苏省", cityName: "南京市", districtName: "鼓楼区",
                rawText: "南京市鼓楼区中山路1号",
            },
        },
    }), "home");
    assert.ok(target);
    assert.equal(target.hasDetail, true);
    assert.equal(target.address, "南京市鼓楼区中山路1号");
    assert.equal(target.channelId, undefined, "采用 structured 时不得返回城市渠道 id");
    assert.equal(target.lng, undefined);
});

test("单人导航目标：home city-only 渠道不遮蔽 structured 精确坐标", () => {
    const target = resolvePersonNavigationTarget(anchorWith({
        channels: [{ id: "h1", type: "address", label: "家庭住址", value: "南京市" }],
        locations: {
            resident: {
                kind: "resident", provinceName: "江苏省", cityName: "南京市", districtName: "鼓楼区",
                rawText: "南京市鼓楼区中山路1号", lng: 118.79, lat: 32.04,
            },
        },
    }), "home");
    assert.ok(target);
    assert.equal(target.hasDetail, true);
    assert.equal(target.address, "南京市鼓楼区中山路1号");
    assert.deepEqual({ lng: target.lng, lat: target.lat }, { lng: 118.79, lat: 32.04 });
    assert.equal(target.channelId, undefined);
});

test("单人导航目标：渠道与 structured 都详细时仍优先渠道，地址/坐标不混拼", () => {
    const target = resolvePersonNavigationTarget(anchorWith({
        channels: [{ id: "h1", type: "address", label: "家庭住址", value: "南京市秦淮区中山南路2号", lng: 118.78, lat: 32.03 }],
        locations: {
            resident: { kind: "resident", rawText: "南京市鼓楼区中山路1号", lng: 118.79, lat: 32.04 },
        },
    }), "home");
    assert.ok(target);
    assert.equal(target.address, "南京市秦淮区中山南路2号");
    assert.deepEqual({ lng: target.lng, lat: target.lat }, { lng: 118.78, lat: 32.03 });
    assert.equal(target.channelId, "h1");
});

test("单人导航目标：home 视角不把 work 主渠道当家庭地址", () => {
    const target = resolvePersonNavigationTarget(anchorWith({
        channels: [{ id: "w1", type: "address", label: "公司地址", value: "南京市建邺区江东中路2号", isPrimary: true, lng: 118.72, lat: 32 }],
    }), "home");
    assert.ok(target);
    assert.equal(target.channelId, undefined);
    assert.equal(target.hasDetail, false);
    assert.equal(target.lng, undefined);
});

test("按角色保存：work 渠道只改自身，home 主渠道与 resident 坐标保持不动", () => {
    const channels: ContactChannel[] = [
        { id: "home", type: "address", label: "家庭住址", value: "南京市玄武区中山路1号", isPrimary: true, lng: 118.79, lat: 32.04 },
        { id: "work", type: "address", label: "公司地址", value: "南京市建邺区江东中路2号", lng: 118.72, lat: 32.0 },
    ];
    const next = upsertAddressChannelMatching(channels, "上海市浦东新区世纪大道100号", { lng: 121.5, lat: 31.23 }, {
        match: addressChannelPatternForRole("work"),
        createLabel: NAV_ROLE_CHANNEL_LABEL.work,
    });
    assert.equal(next.find((c) => c.id === "home")?.value, "南京市玄武区中山路1号");
    assert.deepEqual({ lng: next.find((c) => c.id === "home")?.lng, lat: next.find((c) => c.id === "home")?.lat }, { lng: 118.79, lat: 32.04 });
    assert.equal(next.find((c) => c.id === "work")?.value, "上海市浦东新区世纪大道100号");
    assert.deepEqual({ lng: next.find((c) => c.id === "work")?.lng, lat: next.find((c) => c.id === "work")?.lat }, { lng: 121.5, lat: 31.23 });
    assert.equal(next.length, 2);
});

test("home 角色绝不把 work 主地址当家庭地址：新建 home 渠道而非改写 work", () => {
    const channels: ContactChannel[] = [
        { id: "work", type: "address", label: "公司地址", value: "南京市建邺区江东中路2号", isPrimary: true, lng: 118.72, lat: 32.0 },
    ];
    const next = upsertAddressChannelMatching(channels, "南京市玄武区中山路1号", null, {
        match: addressChannelPatternForRole("home"),
        fallbackPrimary: true,
        fallbackPrimaryExclude: nonHomeAddressChannelPattern(),
        createLabel: NAV_ROLE_CHANNEL_LABEL.home,
    });
    assert.equal(next.find((c) => c.id === "work")?.value, "南京市建邺区江东中路2号");
    assert.equal(next.length, 2);
    const home = next.find((c) => c.label === "家庭住址");
    assert.equal(home?.value, "南京市玄武区中山路1号");
});

test("纯手填新地址清旧坐标：无新选点不继承旧 lng/lat 与旧区域", () => {
    const manual = buildNavigationContactLocation("上海市浦东新区世纪大道100号", null, "resident");
    assert.ok(manual);
    assert.equal(manual.rawText, "上海市浦东新区世纪大道100号");
    assert.equal(manual.lng, undefined);
    assert.equal(manual.lat, undefined);
    assert.equal(manual.cityName, "上海市");

    const picked = applyAmapTipToLocation(undefined, {
        id: "t1", name: "世纪大道", district: "上海市浦东新区", address: "世纪大道100号", adcode: "310115", lng: 121.5, lat: 31.23,
    }, "resident");
    const withCoords = buildNavigationContactLocation(picked.rawText ?? "", { lng: picked.lng!, lat: picked.lat! }, "resident");
    assert.deepEqual({ lng: withCoords?.lng, lat: withCoords?.lat }, { lng: 121.5, lat: 31.23 });
});

test("地图组件接线：多人先选人、单人自动、补充弹窗保存/跳过/取消语义齐全", () => {
    const mapSrc = read("src/components/people/OfflineContactsMap.svelte");
    assert.match(mapSrc, /entries\.length === 1/);
    assert.match(mapSrc, /请先在卡片上选择要导航的人/);
    assert.match(mapSrc, /requestPersonNavigation\(entry\)/);
    assert.match(mapSrc, /launchAmapAddress\(target\.address, \{ lng: target\.lng, lat: target\.lat \}\)/);
    assert.match(mapSrc, /saveNavigationAddressAndOpen/);
    assert.match(mapSrc, /upsertAddressChannelMatching/);
    assert.match(mapSrc, /addressChannelPatternForRole/);
    assert.match(mapSrc, /NAV_ROLE_CHANNEL_LABEL/);
    assert.match(mapSrc, /onSaveChannels\(docId, nextChannels\)/);
    assert.match(mapSrc, /onSaveLocations\(docId, nextLocations\)/);
    assert.match(mapSrc, /openCityMapInstead/);
    assert.match(mapSrc, /launchAmapAddress\(city, \{ lng, lat \}\)/);
    assert.match(mapSrc, /closeNavigationDialog/);
    assert.match(mapSrc, /保存并导航/);
    assert.match(mapSrc, /暂无详细地址，进入市区地图/);
    assert.match(mapSrc, /不包含姓名、电话/);

    const saveFn = mapSrc.slice(
        mapSrc.indexOf("async function saveNavigationAddressAndOpen"),
        mapSrc.indexOf("function openCityMapInstead"),
    );
    assert.ok(saveFn.length > 0);
    assert.match(saveFn, /upsertAddressChannelMatching\(channels, address, coords/);
    assert.match(saveFn, /addressChannelPatternForRole\(role\)/);
    assert.match(saveFn, /navigationSessionAlive\(token, docId\)/);
    assert.match(saveFn, /await onSaveChannels\(docId, nextChannels\)/);
    assert.match(saveFn, /await onSaveLocations\(docId, nextLocations\)/);
    assert.match(saveFn, /launchAmapAddress\(address, coords\)/);
    assert.match(mapSrc, /beforeClose=\{async \(\) => !navDialogSaving\}/);
    assert.match(mapSrc, /optimisticNavigationByDocId = \{\}/);

    const skipFn = mapSrc.slice(
        mapSrc.indexOf("function openCityMapInstead"),
        mapSrc.indexOf("const PERSPECTIVES"),
    );
    assert.ok(skipFn.length > 0);
    assert.doesNotMatch(skipFn, /onSaveChannels|onSaveLocations|upsertAddressChannel/);
    assert.match(skipFn, /launchAmapAddress\(city, \{ lng, lat \}\)/);

    const cancelFn = mapSrc.slice(
        mapSrc.indexOf("function closeNavigationDialog"),
        mapSrc.indexOf("function handleNavigationAddressInput"),
    );
    assert.ok(cancelFn.length > 0);
    assert.doesNotMatch(cancelFn, /onSaveChannels|onSaveLocations|window\.open|launchAmapAddress/);

    const loader = read("src/components/people/OfflineContactsMapLoader.svelte");
    assert.match(loader, /onLoadChannels/);
    assert.match(loader, /onSaveChannels/);
    assert.match(loader, /amapEnabled/);
    const peopleView = read("src/components/people/PeopleView.svelte");
    assert.match(peopleView, /<OfflineContactsMapLoader[\s\S]*?onLoadChannels/);
    assert.match(peopleView, /name="region-explorer"[\s\S]*?onLoadChannels/);
    const explorer = read("src/components/people/RegionExplorerDialog.svelte");
    assert.match(explorer, /onLoadChannels/);
    assert.match(explorer, /onSaveChannels/);
    assert.match(explorer, /amapEnabled/);
    const scss = readStyleSources();
    assert.match(scss, /\.lvct-offline-map__person-actions :is\(\.b3-button, button\)/);
    assert.match(scss, /\.lvct-offline-map__drawer-actions :is\(\.b3-button, button\)/);
    assert.match(mapSrc, /city=\{navDialogCity\}/);
    assert.match(mapSrc, /role: override\.role/);
    assert.match(mapSrc, /channelId: savedChannel\.id/);
    assert.match(mapSrc, /按当前视角对应角色写回地址\/坐标/);
});
