/**
 * v4.1 小驴人脉：高频地区置顶 + 同城/同乡人脉双入口 TDD 回归测试
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { CHINA_REGIONS, hydrateChinaRegions } from "../src/domain/china-regions.ts";
import {
    extractNormalizedRegion,
    getHometownCityMatchKey,
    getResidentCityMatchKey,
    isSameHometownCity,
    isSameResidentCity,
    type Person,
} from "../src/domain/region.ts";
import {
    MAX_FREQUENT_REGIONS,
    REGION_FREQUENCY_STORAGE_KEY,
    extractRegionUsageCountsFromPeople,
    incrementPersistedRegionSelection,
    mergeRegionUsageCounts,
    rankFrequentItems,
    readPersistedRegionUsageCounts,
    recordRegionSelection,
} from "../src/domain/region-frequency.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

function readSrc(rel: string): string {
    return fs.readFileSync(path.join(SRC, rel), "utf8");
}

function createMemoryStorage(initial: Record<string, string> = {}) {
    const map = new Map<string, string>(Object.entries(initial));
    return {
        getItem(key: string): string | null {
            return map.has(key) ? map.get(key)! : null;
        },
        setItem(key: string, value: string): void {
            map.set(key, value);
        },
        dump(): Record<string, string> {
            return Object.fromEntries(map.entries());
        },
    };
}

test("高频地区置顶 1：冷启动根据现有联系人常住地与老家实时频次置顶 Top 5 省/市/区县", () => {
    const full = JSON.parse(fs.readFileSync(path.join(ROOT, "public/lvct-china-regions.json"), "utf8"));
    hydrateChinaRegions(full.provinces);

    const people: Person[] = [
        // 江苏省(320000) 南京市(320100) 鼓楼区(320106) × 3 (常住2 + 老家1)
        {
            name: "张三",
            locations: {
                resident: { kind: "resident", provinceCode: "320000", provinceName: "江苏省", cityCode: "320100", cityName: "南京市", districtCode: "320106", districtName: "鼓楼区" },
            },
        },
        {
            name: "李四",
            locations: {
                resident: { kind: "resident", provinceCode: "320000", provinceName: "江苏省", cityCode: "320100", cityName: "南京市", districtCode: "320106", districtName: "鼓楼区" },
                hometown: { kind: "hometown", provinceCode: "320000", provinceName: "江苏省", cityCode: "320100", cityName: "南京市", districtCode: "320102", districtName: "玄武区" },
            },
        },
        // 江苏省 苏州市(320500) 姑苏区(320508) × 1，且常住地用传统自由文本
        {
            name: "王五",
            address: "江苏省苏州市姑苏区观前街",
            hometown: "浙江省杭州市西湖区",
        },
        // 广东省(440000) 深圳市(440300) × 2
        {
            name: "赵六",
            locations: {
                resident: { kind: "resident", provinceCode: "440000", provinceName: "广东省", cityCode: "440300", cityName: "深圳市", districtCode: "440305", districtName: "南山区" },
                hometown: { kind: "hometown", provinceCode: "440000", provinceName: "广东省", cityCode: "440300", cityName: "深圳市", districtCode: "440304", districtName: "福田区" },
            },
        },
        // 四川省(510000)、湖北省(420000)、陕西省(610000)、山东省(370000)
        { name: "陈七", locations: { resident: { kind: "resident", provinceCode: "510000", provinceName: "四川省", cityCode: "510100", cityName: "成都市" } } },
        { name: "周八", locations: { hometown: { kind: "hometown", provinceCode: "420000", provinceName: "湖北省", cityCode: "420100", cityName: "武汉市" } } },
        { name: "吴九", locations: { resident: { kind: "resident", provinceCode: "610000", provinceName: "陕西省", cityCode: "610100", cityName: "西安市" } } },
        { name: "郑十", locations: { resident: { kind: "resident", provinceCode: "370000", provinceName: "山东省", cityCode: "370100", cityName: "济南市" } } },
    ];

    const counts = extractRegionUsageCountsFromPeople(people);
    assert.equal(counts.provinces["320000"], 4); // 南京*3 + 苏州*1
    assert.equal(counts.provinces["440000"], 2);
    assert.equal(counts.cities["320100"], 3);
    assert.equal(counts.districts["320106"], 2);

    const topProvinces = rankFrequentItems(CHINA_REGIONS, counts.provinces, MAX_FREQUENT_REGIONS);
    assert.equal(topProvinces.length, 5);
    assert.equal(topProvinces[0].code, "320000"); // 江苏 4
    assert.equal(topProvinces[1].code, "440000"); // 广东 2
    // 其余 1 次按全国区划顺序稳定排列：浙江(330000) -> 山东(370000) -> 湖北(420000)
    assert.deepEqual(topProvinces.slice(2).map((p) => p.code), ["330000", "370000", "420000"]);

    const jsCities = CHINA_REGIONS.find((p) => p.code === "320000")!.cities;
    const topJsCities = rankFrequentItems(jsCities, counts.cities, MAX_FREQUENT_REGIONS);
    assert.deepEqual(topJsCities.map((c) => c.code), ["320100", "320500"]);

    const njDistricts = jsCities.find((c) => c.code === "320100")!.districts;
    const topNjDistricts = rankFrequentItems(njDistricts, counts.districts, MAX_FREQUENT_REGIONS);
    assert.deepEqual(topNjDistricts.map((d) => d.code), ["320106", "320102"]);
});

test("高频地区置顶 2：localStorage 历史选用频次累加与现有联系人频次合并，且离线安全/容量有界/绝不抛异常", () => {
    const storage = createMemoryStorage();

    // 1. 连续选用 浙江省(330000) -> 杭州市(330100) -> 余杭区(330110) 多次
    incrementPersistedRegionSelection({ provinceCode: "330000" }, storage);
    incrementPersistedRegionSelection({ cityCode: "330100" }, storage);
    incrementPersistedRegionSelection({ districtCode: "330110" }, storage);
    incrementPersistedRegionSelection({ provinceCode: "330000" }, storage);
    incrementPersistedRegionSelection({ cityCode: "330100" }, storage);
    incrementPersistedRegionSelection({ provinceCode: "330000" }, storage);

    const persisted = readPersistedRegionUsageCounts(storage);
    assert.equal(persisted.provinces["330000"], 3);
    assert.equal(persisted.cities["330100"], 2);
    assert.equal(persisted.districts["330110"], 1);

    // 2. 与联系人现有频次合并：联系人中广东2人，但本地选用浙江3次，合并后浙江(3) > 广东(2)
    const peopleCounts = extractRegionUsageCountsFromPeople([
        { name: "粤A", locations: { resident: { kind: "resident", provinceCode: "440000", cityCode: "440300" } } },
        { name: "粤B", locations: { resident: { kind: "resident", provinceCode: "440000", cityCode: "440100" } } },
    ]);
    const merged = mergeRegionUsageCounts(peopleCounts, persisted);
    const topProvs = rankFrequentItems(CHINA_REGIONS, merged.provinces, 5);
    assert.deepEqual(topProvs.map((p) => p.code), ["330000", "440000"]);

    // 3. 坏 JSON 与抛出异常的 Storage 绝不抛错
    const brokenJsonStorage = createMemoryStorage({ [REGION_FREQUENCY_STORAGE_KEY]: "{bad json" });
    assert.deepEqual(readPersistedRegionUsageCounts(brokenJsonStorage), { provinces: {}, cities: {}, districts: {} });

    const throwingStorage = {
        getItem() { throw new Error("SecurityError"); },
        setItem() { throw new Error("QuotaExceededError"); },
    };
    assert.deepEqual(readPersistedRegionUsageCounts(throwingStorage), { provinces: {}, cities: {}, districts: {} });
    assert.doesNotThrow(() => incrementPersistedRegionSelection({ provinceCode: "330000" }, throwingStorage));

    // 4. 容量有界：超出上限自动裁剪保留高频项
    let bounded = { provinces: {} as Record<string, number>, cities: {}, districts: {} };
    for (let i = 1; i <= 150; i++) {
        bounded = recordRegionSelection(bounded, { cityCode: `C${String(i).padStart(4, "0")}` }, 50);
    }
    assert.ok(Object.keys(bounded.cities).length <= 50);
});

test("同乡匹配 3：getHometownCityMatchKey 与 isSameHometownCity 严格只认籍贯/老家，与常住地完全隔离", () => {
    const full = JSON.parse(fs.readFileSync(path.join(ROOT, "public/lvct-china-regions.json"), "utf8"));
    hydrateChinaRegions(full.provinces);

    const a: Person = {
        name: "小王",
        locations: {
            resident: { kind: "resident", provinceCode: "310000", provinceName: "上海市", cityCode: "310100", cityName: "上海市" },
            hometown: { kind: "hometown", provinceCode: "320000", provinceName: "江苏省", cityCode: "320100", cityName: "南京市", districtCode: "320106", districtName: "鼓楼区" },
        },
    };
    const bResidentNanjing: Person = {
        name: "小李",
        locations: {
            resident: { kind: "resident", provinceCode: "320000", provinceName: "江苏省", cityCode: "320100", cityName: "南京市" },
        },
    };
    const cSameHometownText: Person = {
        name: "小张",
        locations: {
            resident: { kind: "resident", provinceCode: "110000", provinceName: "北京市", cityCode: "110100", cityName: "北京市" },
        },
        hometown: "江苏省南京市江宁区",
    };
    const dOnlyHometown: Person = {
        name: "小赵",
        channels: [{ id: "ch1", type: "address", label: "老家", value: "南京" }],
    };
    const eProvinceOnlyHometown: Person = {
        name: "小钱",
        locations: {
            hometown: { kind: "hometown", provinceCode: "320000", provinceName: "江苏省" },
        },
    };

    assert.deepEqual(getHometownCityMatchKey(a), { cityCode: "320100", city: "南京" });
    assert.deepEqual(getResidentCityMatchKey(a), { cityCode: "310100", city: "上海" });
    assert.equal(getHometownCityMatchKey(bResidentNanjing), null);
    assert.equal(getResidentCityMatchKey(dOnlyHometown), null);
    assert.deepEqual(getHometownCityMatchKey(dOnlyHometown), { cityCode: "320100", city: "南京" });
    assert.equal(getHometownCityMatchKey(eProvinceOnlyHometown), null, "仅填省份不得误算同乡地级市");
    assert.equal(extractNormalizedRegion(dOnlyHometown).city, "未知", "仅填老家不得污染常住城市");

    // 严格不串台
    assert.equal(isSameResidentCity(a, bResidentNanjing), false);
    assert.equal(isSameHometownCity(a, bResidentNanjing), false, "A的老家南京与B的常住南京绝不串台");

    // 同乡跨常住地正确匹配（编码 vs 文本写法）
    assert.equal(isSameResidentCity(a, cSameHometownText), false);
    assert.equal(isSameHometownCity(a, cSameHometownText), true);
    assert.equal(isSameHometownCity(a, dOnlyHometown), true);
});

test("UI 接线契约 4：RegionPicker 高频置顶 optgroup、3 处组件透传、PersonDetail 双入口并排（含仅老家）与 PeopleView 同乡筛选", () => {
    const pickerSrc = readSrc("components/people/RegionPicker.svelte");
    const addDialogSrc = readSrc("components/people/AddPersonDialog.svelte");
    const editDialogSrc = readSrc("components/people/PersonEditDialog.svelte");
    const detailSrc = readSrc("components/people/PersonDetail.svelte");
    const peopleViewSrc = readSrc("components/people/PeopleView.svelte");
    const workbenchSrc = readSrc("components/Workbench.svelte");

    // 1. RegionPicker 常用/全部地区分组置顶（定高优先向下自绘浮层） + 本地累加 + people 透传
    assert.match(pickerSrc, /<div class="lvct-region-picker__group">\{text\("c3_1254_contacts_regionPicker_frequent", "常用地区"\)\}<\/div>/);
    assert.match(pickerSrc, /<div class="lvct-region-picker__group">\{text\("c3_1254_contacts_regionPicker_all", "全部地区"\)\}<\/div>/);
    assert.match(pickerSrc, /preferBelow:\s*true/);
    assert.match(pickerSrc, /incrementPersistedRegionSelection/);
    assert.match(pickerSrc, /people\s*\?:/);
    assert.equal((pickerSrc.match(/:has\(/g) ?? []).length, 0);

    // 2. 全部 3 处 RegionPicker 透传联系人列表 + 更新老家友好标签
    assert.match(addDialogSrc, /<RegionPicker[\s\S]*kind="hometown"[\s\S]*label="籍贯 \/ 老家（用于同乡人脉）"/);
    assert.match(editDialogSrc, /<RegionPicker[\s\S]*kind="hometown"[\s\S]*label="籍贯 \/ 老家（用于同乡人脉）"/);
    assert.match(detailSrc, /<RegionPicker[\s\S]*kind="hometown"[\s\S]*label="籍贯 \/ 老家（用于同乡人脉）"/);
    assert.match(addDialogSrc, /<RegionPicker[\s\S]*people=/);
    assert.match(editDialogSrc, /<RegionPicker[\s\S]*people=/);
    assert.match(detailSrc, /<RegionPicker[\s\S]*people=\{regionUsagePeople\}/);
    assert.match(peopleViewSrc, /<LazyContactsLowFreq[\s\S]*?name="add-person"[\s\S]*?\bpeople[,}]/);

    // 3. PersonDetail 同城 + 同乡双入口并排，且仅填老家时副标题仍可见
    assert.match(detailSrc, /getHometownCityMatchKey/);
    assert.match(detailSrc, /isSameHometownCity/);
    assert.match(detailSrc, /title=\{`筛选 \$\{personRegion\.city\} 的同城联系人`\}/);
    assert.match(detailSrc, /label:\s*`同城人脉 · \$\{personRegion\.city\}`/);
    assert.match(detailSrc, /title=\{`筛选老家在 \$\{hometownKey\.city\} 的同乡联系人`\}/);
    assert.match(detailSrc, /label:\s*`同乡人脉 · \$\{targetHometownCity\}`|label:\s*`同乡人脉 · \$\{hometownKey\.city\}`/);
    assert.match(detailSrc, />\{text\("c3_personDetailSameCityContacts", "同城人脉"\)\}<\/button>/);
    assert.match(detailSrc, />\{text\("c3_personDetailSameHometownContacts", "同乡人脉"\)\}<\/button>/);
    assert.match(detailSrc, /#if\s+heroIdentityLine\s*\|\|\s*hasResidentCity\s*\|\|\s*hasHometownCity/);

    // 4. PeopleView 识别同乡筛选 + 保留清空旧搜索词纪律
    assert.match(peopleViewSrc, /const isSameHometownFocus = focusLabel\.startsWith\("同乡人脉 · "\)/);
    assert.match(peopleViewSrc, /focusSameHometown/);
    assert.match(peopleViewSrc, /focusClearSameHometown/);
    assert.match(workbenchSrc, /if \(focus\) \{\s*globalSearch = "";\s*peopleFocusResetSeq \+= 1;\s*peopleView\?\.clearSearchForFocus\(\);/);
});
