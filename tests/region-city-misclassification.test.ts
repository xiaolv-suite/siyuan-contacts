import assert from "node:assert/strict";
import test from "node:test";
import {
    extractCityFromAddress,
    extractCityFromTag,
    extractLocationsFromPerson,
    extractNormalizedRegion,
    type Person,
} from "../src/domain/region.ts";
import {
    parseChinaRegionFromText,
    resolveChinaCity,
    resolveChinaCityByAdcode,
} from "../src/domain/china-regions.ts";
import { applyAmapTipToLocation, buildNavigationContactLocation, resolveAmapTipRegion, type AmapTipHit } from "../src/domain/amap-search.ts";

function person(partial: Partial<Person>): Person {
    return { id: "p-" + Math.random().toString(36).slice(2, 8), name: "测试", tags: [], ...partial };
}

test("住址误判回归：小区/道路/大厦名含城市字样时不再猜城市", () => {
    for (const sample of [
        "北京小区",
        "广州小区",
        "上海花园3号楼",
        "深圳路88号",
        "南京大厦",
        "杭州湾小区",
        "北京市场",
        "上海中心城市",
        "广州小区南门",
        "朝阳区北京小区",
        "广州北京路",
        "长安街1号",
        "万象城",
        "幸福小区",
        "西湖花园",
        "鼓楼区",
        // 空格等分隔符不能绕过边界校验（复核阻塞 1）
        "北京 小区",
        "上海 花园3号楼",
        "深圳 路88号",
        "南京 大厦",
        "杭州 湾小区",
        "北京 市场",
        // 非行政“新区”区县名不得被当合法区县（复核 P2）
        "杭州湾新区",
        "宁波 前湾新区",
    ]) {
        assert.equal(extractCityFromAddress(sample), null, `extractCityFromAddress(${sample})`);
        assert.equal(resolveChinaCity(sample), null, `resolveChinaCity(${sample})`);
        const parsed = parseChinaRegionFromText(sample, "resident");
        assert.equal(parsed?.cityName, undefined, `parse city(${sample})`);
        assert.equal(parsed?.rawText, sample, `parse rawText 保留(${sample})`);
    }
});

test("住址误判回归：行政区划清晰的地址仍正确解析", () => {
    assert.deepEqual(extractCityFromAddress("北京市海淀区中关村"), { province: "北京", city: "北京" });
    assert.deepEqual(extractCityFromAddress("上海浦东新区陆家嘴"), { province: "上海", city: "上海" });
    assert.deepEqual(extractCityFromAddress("广东省深圳市南山区高新园"), { province: "广东", city: "深圳" });
    assert.deepEqual(extractCityFromAddress("浙江杭州西湖区"), { province: "浙江", city: "杭州" });
    assert.deepEqual(extractCityFromAddress("四川省成都市高新区天府大道"), { province: "四川", city: "成都" });
    assert.deepEqual(extractCityFromAddress("吉林省长春市朝阳区"), { province: "吉林", city: "长春" });
    assert.deepEqual(extractCityFromAddress("吉林市昌邑区"), { province: "吉林", city: "吉林" });
    assert.deepEqual(extractCityFromAddress("深圳福田区"), { province: "广东", city: "深圳" });
    assert.deepEqual(extractCityFromAddress("香港特别行政区中环国际金融中心"), { province: "香港", city: "香港" });
    assert.equal(extractCityFromAddress("香港中环国际金融中心"), null);
    // 广州天河区北京路：只认开头合法城市+区县结构，不被路名里的“北京”带偏
    assert.deepEqual(extractCityFromAddress("广州天河区北京路8号"), { province: "广东", city: "广州" });
    // 带分隔符但后接合法区县结构仍是正例
    assert.deepEqual(extractCityFromAddress("广州 天河区北京路8号"), { province: "广东", city: "广州" });
    // 合法新区/高新区仍可识别
    assert.deepEqual(extractCityFromAddress("天津滨海新区"), { province: "天津", city: "天津" });
    assert.deepEqual(extractCityFromAddress("成都高新区天府大道"), { province: "四川", city: "成都" });
    // 完整地址里的小区名带“北京”仍归属真实的廊坊市
    assert.deepEqual(extractCityFromAddress("河北省廊坊市三河市燕郊北京小区"), { province: "河北", city: "廊坊" });
    const parsed = parseChinaRegionFromText("上海浦东新区陆家嘴", "resident");
    assert.equal(parsed?.cityName, "上海市");
    assert.equal(parsed?.districtName, "浦东新区");
    assert.equal(resolveChinaCity("510100")?.canonicalCity, "成都");
    assert.equal(resolveChinaCity("成都")?.canonicalCity, "成都");
    assert.equal(resolveChinaCity("成都市")?.canonicalCity, "成都");
    assert.equal(resolveChinaCity("四川省成都市")?.canonicalCity, "成都");
    assert.equal(resolveChinaCity("广东"), null);
});

test("住址误判回归：多候选冲突/省市矛盾时不取第一个，返回未确定", () => {
    for (const sample of ["广东省深圳市 北京市", "广州市 深圳市", "河北省 深圳市"]) {
        assert.equal(extractCityFromAddress(sample), null, sample);
        assert.equal(resolveChinaCity(sample), null, sample);
        const parsed = parseChinaRegionFromText(sample, "resident");
        assert.equal(parsed?.cityName, undefined, sample);
        assert.equal(parsed?.rawText, sample, sample);
    }
});

test("结构化 resident 优先于地址文本；纯地址/标签/单位不再乱猜", () => {
    const structured = person({
        locations: { resident: { kind: "resident", provinceName: "河北省", cityName: "廊坊市", rawText: "河北廊坊" } },
        channels: [{ id: "c1", type: "address", label: "详细地址", value: "北京小区", isPrimary: true }],
    });
    assert.equal(extractNormalizedRegion(structured).city, "廊坊");

    assert.equal(extractNormalizedRegion(person({ address: "北京小区" })).city, "未知");
    assert.equal(extractNormalizedRegion(person({ address: "广州小区" })).city, "未知");
    const viaChannel = person({
        channels: [{ id: "c1", type: "address", label: "常住地址", value: "广州天河区北京路8号" }],
    });
    assert.equal(extractNormalizedRegion(viaChannel).city, "广州");

    // 标签：只认精确城市/省标签或「常驻+城市」，不再把“北京小区”当地区
    assert.equal(extractNormalizedRegion(person({ tags: ["北京小区"] })).city, "未知");
    assert.equal(extractNormalizedRegion(person({ tags: ["常驻北京"] })).city, "北京");
    assert.equal(extractNormalizedRegion(person({ tags: ["广东省深圳市"] })).city, "深圳");
    // 单位/组织名不再弱推断
    assert.equal(extractNormalizedRegion(person({ company: "北京小区物业有限公司", organization: "广州小区居委会" })).city, "未知");

    // 纯文本地址无法确定城市时保留 rawText 无损回显，但不填城市/省/区字段
    const unresolved = extractLocationsFromPerson(person({ address: "北京小区" }));
    assert.equal(unresolved.resident?.rawText, "北京小区");
    assert.equal(unresolved.resident?.cityName, undefined);
    assert.equal(unresolved.resident?.cityCode, undefined);
    assert.equal(unresolved.resident?.provinceName, undefined);

    // 复核阻塞 2：结构化省/区存在但缺城市时，rawText 不得改写已选省份/区县
    const provinceOnly = extractNormalizedRegion(person({
        locations: { resident: { kind: "resident", provinceName: "北京市", rawText: "广州天河区北京路8号" } },
    }));
    assert.equal(provinceOnly.city, "未知");
    assert.equal(provinceOnly.province, "北京");
    assert.equal(provinceOnly.provinceName, "北京市");
    assert.equal(provinceOnly.provinceCode, "110000");
    assert.equal(provinceOnly.cityCode, undefined);
    const provinceAndDistrict = extractNormalizedRegion(person({
        locations: { resident: { kind: "resident", provinceName: "北京市", districtName: "朝阳区", rawText: "广州天河区北京路8号" } },
    }));
    assert.equal(provinceAndDistrict.city, "未知");
    assert.equal(provinceAndDistrict.province, "北京");
    assert.equal(provinceAndDistrict.provinceCode, "110000");
    assert.equal(provinceAndDistrict.district, "朝阳区");
    assert.equal(provinceAndDistrict.cityCode, undefined);
    assert.equal(provinceAndDistrict.districtCode, undefined);
    // 仅 rawText 的 resident 仍允许按保守规则解析
    const rawOnlyResident = extractNormalizedRegion(person({
        locations: { resident: { kind: "resident", rawText: "河北省廊坊市三河市燕郊北京小区" } },
    }));
    assert.equal(rawOnlyResident.city, "廊坊");
    assert.equal(rawOnlyResident.province, "河北");
    // 结构化 cityName 优先于 rawText
    const structuredCityWins = extractNormalizedRegion(person({
        locations: { resident: { kind: "resident", cityName: "深圳市", provinceName: "广东省", rawText: "北京小区" } },
    }));
    assert.equal(structuredCityWins.city, "深圳");
    assert.equal(structuredCityWins.province, "广东");
    const parsedFromChannel = extractLocationsFromPerson(person({
        channels: [{ id: "c1", type: "address", label: "常住地址", value: "广州天河区北京路8号" }],
    }));
    assert.equal(parsedFromChannel.resident?.cityName, "广州市");
});

test("标签地区识别：仅精确城市/常驻前缀/带行政结构；小区名标签不算", () => {
    assert.deepEqual(extractCityFromTag("杭州"), { province: "浙江", city: "杭州" });
    assert.deepEqual(extractCityFromTag("常驻北京"), { province: "北京", city: "北京" });
    assert.deepEqual(extractCityFromTag("现居：成都"), { province: "四川", city: "成都" });
    assert.deepEqual(extractCityFromTag("广东省深圳市"), { province: "广东", city: "深圳" });
    assert.equal(extractCityFromTag("北京小区"), null);
    assert.equal(extractCityFromTag("广州小区"), null);
    assert.equal(extractCityFromTag("老家北京"), null);
});

test("高德选点优先使用 adcode/district 结构化字段；无效 adcode 不猜城市", () => {
    assert.equal(resolveChinaCityByAdcode("110105")?.canonicalCity, "北京");
    assert.equal(resolveChinaCityByAdcode("440106")?.canonicalCity, "广州");
    assert.equal(resolveChinaCityByAdcode("310115")?.canonicalCity, "上海");
    assert.equal(resolveChinaCityByAdcode("429004"), null);
    assert.equal(resolveChinaCityByAdcode("abc"), null);

    const hit: AmapTipHit = {
        id: "tip-1", name: "北京小区", district: "北京市朝阳区", adcode: "110105",
        address: "酒仙桥路", lng: 116.49, lat: 39.98,
    };
    const region = resolveAmapTipRegion(hit);
    assert.equal(region?.provinceCode, "110000");
    assert.equal(region?.cityCode, "110100");
    assert.equal(region?.districtName, "朝阳区");

    const picked = applyAmapTipToLocation(undefined, hit, "resident");
    assert.equal(picked.cityCode, "110100");
    assert.equal(picked.cityName, "北京市");
    assert.equal(picked.districtName, "朝阳区");
    assert.equal(picked.lng, 116.49);

    // 高德展示文本含"北京小区"但 adcode 指向上海：按 adcode 归上海，旧北京区县不残留
    const baseBeijing = applyAmapTipToLocation(undefined, hit, "resident");
    const shanghaiHit: AmapTipHit = {
        ...hit, id: "tip-2", name: "北京小区(上海店)", district: "上海市浦东新区", adcode: "310115", lng: 121.5, lat: 31.23,
    };
    const moved = applyAmapTipToLocation(baseBeijing, shanghaiHit, "resident");
    assert.equal(moved.cityCode, "310100");
    assert.equal(moved.cityName, "上海市");
    assert.equal(moved.provinceName, "上海市");
    assert.equal(moved.districtName, "浦东新区");

    // adcode 缺失且 district 无行政区划结构：不产生城市字段，仅保留 rawText/坐标
    const unresolvedHit: AmapTipHit = { ...hit, id: "tip-3", name: "北京小区", district: "", adcode: "", address: "" };
    const unresolved = applyAmapTipToLocation(undefined, unresolvedHit, "resident");
    assert.equal(unresolved.cityCode, undefined);
    assert.equal(unresolved.cityName, undefined);
    assert.equal(unresolved.rawText, "北京小区");
    assert.equal(unresolved.lng, 116.49);

    // 无明确城市的手填导航地址只存 rawText
    const nav = buildNavigationContactLocation("北京小区", null, "resident");
    assert.equal(nav?.cityName, undefined);
    assert.equal(nav?.rawText, "北京小区");
});
