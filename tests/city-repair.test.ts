import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import {
    buildCityRepairLocations,
    cityRepairBaselineMatches,
    scanCityRepairCandidates,
} from "../src/domain/city-repair.ts";
import type { ContactLocations } from "../src/domain/china-regions.ts";

function person(docId: string, name: string, resident?: ContactLocations["resident"]) {
    return { docId, itemId: `item-${docId}`, name, ...(resident ? { locations: { resident } } : {}) };
}

test("住址城市自查：只读扫描标出与旧存城市不一致或无法确定的记录", () => {
    const candidates = scanCityRepairCandidates([
        // 旧误判：北京小区 被存成北京（无结构）→ 未确定
        person("20260101000001-aaaaaaa", "甲", { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", rawText: "北京小区" }),
        // 旧误判：完整地址被 extract 子串误判成北京，实际应为廊坊 → mismatch
        person("20260101000002-bbbbbbb", "乙", { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", rawText: "河北省廊坊市三河市燕郊北京小区" }),
        // 旧误判：广州天河区北京路8号 被存成北京 → 应为广州
        person("20260101000003-ccccccc", "丙", { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", rawText: "广州天河区北京路8号" }),
        // 正常一致：不列入
        person("20260101000004-ddddddd", "丁", { kind: "resident", provinceName: "广东省", cityName: "深圳市", cityCode: "440300", rawText: "广东省深圳市南山区" }),
        // 标准选择器/高德无 rawText：不列入
        person("20260101000005-eeeeeee", "戊", { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100" }),
        // 无 structured resident：不列入
        person("20260101000006-fffffff", "己"),
    ]);
    assert.deepEqual(candidates.map((c) => c.name), ["甲", "乙", "丙"]);

    const [a, b, c] = candidates;
    assert.equal(a.reason, "unresolved");
    assert.equal(a.storedCity, "北京市");
    assert.equal(a.adoptedResident, undefined);
    assert.equal(a.suggestedAction, "clear");

    assert.equal(b.reason, "mismatch");
    assert.equal(b.storedCity, "北京市");
    assert.equal(b.reparsedCity, "廊坊");
    assert.equal(b.adoptedResident?.cityName, "廊坊市");
    assert.equal(b.adoptedResident?.provinceName, "河北省");
    assert.equal(b.suggestedAction, "adopt");

    assert.equal(c.reason, "mismatch");
    assert.equal(c.reparsedCity, "广州");
    assert.equal(c.adoptedResident?.cityName, "广州市");
    assert.equal(c.adoptedResident?.provinceName, "广东省");
});

test("住址城市自查：确认动作生成正确的下一份 locations（不清空其他字段）", () => {
    const [a, b, c] = scanCityRepairCandidates([
        person("20260101000001-aaaaaaa", "甲", { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", rawText: "北京小区", lng: 116.4, lat: 39.9 }),
        person("20260101000002-bbbbbbb", "乙", { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", districtName: "朝阳区", rawText: "河北省廊坊市三河市燕郊北京小区" }),
        person("20260101000003-ccccccc", "丙", { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", rawText: "广州天河区北京路8号" }),
    ]);
    const baseA: ContactLocations = {
        resident: { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", rawText: "北京小区", lng: 116.4, lat: 39.9 },
        hometown: { kind: "hometown", provinceName: "浙江省", cityName: "杭州市", cityCode: "330100" },
    };
    // 采用新识别：unresolved 退化为清空城市，保留地址与坐标
    const adoptedA = buildCityRepairLocations(baseA, a, "adopt");
    assert.equal(adoptedA.resident?.cityName, undefined);
    assert.equal(adoptedA.resident?.provinceName, undefined);
    assert.equal(adoptedA.resident?.rawText, "北京小区");
    assert.equal(adoptedA.resident?.lng, 116.4);
    assert.equal(adoptedA.hometown?.cityName, "杭州市");

    // 清空城市：只留地址（与坐标），不动籍贯
    const clearedA = buildCityRepairLocations(baseA, a, "clear");
    assert.equal(clearedA.resident?.cityCode, undefined);
    assert.equal(clearedA.resident?.rawText, "北京小区");
    assert.equal(clearedA.hometown?.cityName, "杭州市");

    // mismatch 采用新识别
    const baseB: ContactLocations = {
        resident: { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", districtName: "朝阳区", rawText: "河北省廊坊市三河市燕郊北京小区" },
    };
    const adoptedB = buildCityRepairLocations(baseB, b, "adopt");
    assert.equal(adoptedB.resident?.provinceName, "河北省");
    assert.equal(adoptedB.resident?.cityName, "廊坊市");
    assert.equal(adoptedB.resident?.cityCode, "131000");
    assert.equal(adoptedB.resident?.districtName, undefined);
    assert.equal(adoptedB.resident?.rawText, "河北省廊坊市三河市燕郊北京小区");

    // RegionPicker 重选：使用所选标准城市，保留原地址文本
    const baseC: ContactLocations = {
        resident: { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", rawText: "广州天河区北京路8号" },
    };
    const repickedC = buildCityRepairLocations(baseC, c, "repick", {
        kind: "resident", provinceName: "广东省", provinceCode: "440000", cityName: "广州市", cityCode: "440100",
        districtName: "天河区", districtCode: "440106",
    });
    assert.equal(repickedC.resident?.cityName, "广州市");
    assert.equal(repickedC.resident?.districtName, "天河区");
    assert.equal(repickedC.resident?.rawText, "广州天河区北京路8号");
    // 未选点时不写入（原 resident 字段保持不变）
    const unpicked = buildCityRepairLocations(baseC, c, "repick");
    assert.equal(unpicked.resident?.cityName, "北京市");
    assert.equal(unpicked.resident?.cityCode, "110100");
    assert.equal(unpicked.resident?.rawText, "广州天河区北京路8号");
});

test("住址城市自查只读与确认边界：扫描不修改入参；服务扫描零写、仅确认入口触发写回", () => {
    const resident = { kind: "resident" as const, provinceName: "北京市", cityName: "北京市", cityCode: "110100", rawText: "北京小区" };
    const locations = { resident };
    const people = [{ docId: "20260101000001-aaaaaaa", itemId: "item-1", name: "甲", locations }];
    const snapshot = JSON.stringify(people);
    const scanned = scanCityRepairCandidates(people);
    assert.equal(scanned.length, 1);
    assert.equal(JSON.stringify(people), snapshot, "扫描不得修改原名册/地址对象");
    assert.equal(locations.resident.cityName, "北京市");

    const serviceSrc = fs.readFileSync("src/services/city-repair.ts", "utf8");
    const scanBody = serviceSrc.slice(serviceSrc.indexOf("export async function loadCityRepairCandidates"), serviceSrc.indexOf("export interface CityRepairApplyResult"));
    assert.ok(scanBody.length > 0);
    assert.doesNotMatch(scanBody, /setBlockAttrs|serializeContactLocationsAttr|savePersonLocations|applyCityRepairChange/, "只读扫描函数不得写回或调用写回");
    assert.match(serviceSrc, /withStoreLock\(`person-locations:\$\{candidate\.docId\}`/, "写回必须按人物使用统一文档锁");
    const facadeSrc = fs.readFileSync("src/services/contact-facade-methods.ts", "utf8");
    assert.match(facadeSrc, /withStoreLock\(`person-locations:\$\{personDocId\}`/, "savePersonLocations 必须与自查共用同一把人物文档锁");
    assert.match(serviceSrc, /cityRepairBaselineMatches\(current, candidate\)/, "写前必须核对基线");
    assert.match(serviceSrc, /if \(expectedJson !== actualJson\)/, "写后必须回读校验");

    const panelSrc = fs.readFileSync("src/components/people/CityRepairPanel.svelte", "utf8");
    const scanFn = panelSrc.slice(panelSrc.indexOf("async function scan()"), panelSrc.indexOf("function choiceOf("));
    assert.ok(scanFn.length > 0 && !/applyCityRepairChange|applySelected/.test(scanFn), "只读扫描按钮不得触发写回");
    assert.doesNotMatch(panelSrc, /onMount\([^)]*scan/, "打开面板不得自动写回或自动应用");
    const applyFn = panelSrc.slice(panelSrc.indexOf("async function applySelected()"), panelSrc.indexOf("function statusLabel("));
    assert.match(applyFn, /applyCityRepairChange\(facade, settings, candidate, choice\.action, choice\.repicked\)/, "只有确认后的应用函数才写回");
    assert.match(panelSrc, /onclick=\{\(\) => void applySelected\(\)\}/, "写回必须由用户点击应用按钮触发");
});

test("住址城市自查：写前基线核对完整快照，扫描后改坐标/区县/省均 stale 且零写", () => {
    const [b] = scanCityRepairCandidates([
        person("20260101000002-bbbbbbb", "乙", { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", rawText: "河北省廊坊市三河市燕郊北京小区", lng: 116.4, lat: 39.9 }),
    ]);
    const same: ContactLocations = structuredClone(b.baselineLocations);
    assert.equal(cityRepairBaselineMatches(same, b), true);
    // 用户已手工改为别的城市/文本：基线不再匹配
    assert.equal(cityRepairBaselineMatches({
        resident: { kind: "resident", provinceName: "广东省", cityName: "深圳市", cityCode: "440300", rawText: "河北省廊坊市三河市燕郊北京小区" },
    }, b), false);
    assert.equal(cityRepairBaselineMatches({
        resident: { kind: "resident", provinceName: "北京市", cityName: "北京市", cityCode: "110100", rawText: "其他地址" },
    }, b), false);
    // 复核阻塞 3：扫描后仅改坐标 / 补充区县 / 改省，也必须 stale（整段 locations 指纹比对）
    const coordsChanged = structuredClone(same);
    coordsChanged.resident!.lng = 121.4;
    coordsChanged.resident!.lat = 31.2;
    assert.equal(cityRepairBaselineMatches(coordsChanged, b), false);
    const districtAdded = structuredClone(same);
    districtAdded.resident!.districtName = "朝阳区";
    assert.equal(cityRepairBaselineMatches(districtAdded, b), false);
    const provinceChanged = structuredClone(same);
    provinceChanged.resident!.provinceName = "上海市";
    provinceChanged.resident!.provinceCode = "310000";
    assert.equal(cityRepairBaselineMatches(provinceChanged, b), false);
    const hometownAdded = structuredClone(same);
    hometownAdded.hometown = { kind: "hometown", provinceName: "浙江省", cityName: "杭州市", cityCode: "330100" };
    assert.equal(cityRepairBaselineMatches(hometownAdded, b), false);
    assert.equal(cityRepairBaselineMatches({}, b), false);

    // 写回只改动作涉及的 resident 字段，保留当前其他 locations（基于传入 current 构造）
    const fresh: ContactLocations = {
        ...structuredClone(b.baselineLocations),
        hometown: { kind: "hometown", provinceName: "浙江省", cityName: "杭州市", cityCode: "330100" },
        mapPrimaryRole: "home",
    };
    const adopted = buildCityRepairLocations(fresh, b, "adopt");
    assert.equal(adopted.resident?.cityName, "廊坊市");
    assert.equal(adopted.resident?.provinceName, "河北省");
    assert.equal(adopted.resident?.rawText, "河北省廊坊市三河市燕郊北京小区");
    assert.equal(adopted.resident?.lng, 116.4);
    assert.equal(adopted.hometown?.cityName, "杭州市");
    assert.equal(adopted.mapPrimaryRole, "home");
    const cleared = buildCityRepairLocations(fresh, b, "clear");
    assert.equal(cleared.resident?.cityName, undefined);
    assert.equal(cleared.resident?.provinceName, undefined);
    assert.equal(cleared.resident?.rawText, "河北省廊坊市三河市燕郊北京小区");
    assert.equal(cleared.resident?.lng, 116.4);
});
