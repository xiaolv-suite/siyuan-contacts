import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
    DEFAULT_MAP_PRIVACY_LEVEL,
    MAP_PRIVACY_LEVELS,
    MAP_ROLE_ORDER,
    PRECISE_POINT_ROLES,
    ROLE_LABELS,
    ROLE_SHORT_LABELS,
    buildCityPrecisePoints,
    buildMapPersonLocationViews,
    buildOfflineMapClusters,
    buildOfflineMapRoleOverlays,
    buildPersonTrajectory,
    buildPersonTrajectoryArcs,
    buildTrajectoryArcGeometry,
    emptyOfflineMapRoleOverlays,
    extractPersonRoleLocations,
    findMapClusterByCity,
    formatMapRoleLocationText,
    formatPersonMultiLocationNote,
    normalizeMapPerspective,
    normalizeMapPrivacyLevel,
    resolveMapRegionFocus,
    selectPrimaryAnchorForPerson,
    type MapPersonAnchor,
    type OfflineMapDataset,
    type PersonRoleLocation,
} from "../src/domain/offline-map.ts";
import { generateTripPlanMarkdown } from "../src/domain/region.ts";
import {
    buildCityTopicSectionMarkdown,
    buildTripItineraryMarkdown,
    extractCityOrganizations,
} from "../src/domain/city-topic.ts";
import type { ContactSummary } from "../src/domain/person.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const dataset = JSON.parse(
    readFileSync(path.join(ROOT, "public", "lvct-china-map-data.json"), "utf8"),
) as OfflineMapDataset;

function read(rel: string): string {
    return readFileSync(path.join(ROOT, rel), "utf8");
}

function makePerson(partial: Partial<ContactSummary> & { docId: string; name: string }): ContactSummary {
    return {
        docId: partial.docId,
        itemId: partial.itemId ?? `item-${partial.docId}`,
        name: partial.name,
        phone: partial.phone ?? "",
        email: partial.email ?? "",
        wechat: partial.wechat ?? "",
        website: partial.website ?? "",
        birthday: partial.birthday ?? "",
        isLunar: partial.isLunar ?? false,
        group: partial.group ?? "",
        tags: partial.tags ?? [],
        relatedItemIds: partial.relatedItemIds ?? [],
        ...(partial.channels ? { channels: partial.channels } : {}),
        ...(partial.locations ? { locations: partial.locations } : {}),
        ...(partial.profile ? { profile: partial.profile } : {}),
        ...(partial.address ? { address: partial.address } : {}),
        ...(partial.isSelf ? { isSelf: true } : {}),
    };
}

function findGroupAt(groups: ReturnType<typeof buildCityPrecisePoints>, lng: number, lat: number) {
    return groups.find((group) => group.lng === lng && group.lat === lat);
}

test("P0-1 叠加角色图层：按当前筛选去重、覆盖其它视角城市、绝不改变主气泡 1 人 1 锚点统计", () => {
    const multi = makePerson({
        docId: "p0-multi",
        name: "四址甲",
        group: "客户",
        channels: [
            { id: "w1", type: "address", label: "公司地址", value: "上海市浦东新区世纪大道" },
            { id: "w2", type: "address", label: "公司总部", value: "上海市徐汇区漕溪北路" },
            { id: "s1", type: "address", label: "学校", value: "武汉市洪山区珞喻路" },
        ],
        locations: {
            resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" },
            hometown: { kind: "hometown", cityCode: "510100", cityName: "成都市" },
        },
    });
    // 智能视角下以家庭/常住（北京）为主锚点，但工作角色在上海；叠加层必须覆盖该工作位置
    const familyRemote = makePerson({
        docId: "p0-family",
        name: "远程乙",
        group: "家人",
        channels: [
            { id: "w1", type: "address", label: "公司地址", value: "上海市浦东新区张江路" },
        ],
        locations: {
            resident: { kind: "resident", cityCode: "110100", cityName: "北京市" },
        },
    });
    const hangzhou = makePerson({
        docId: "p0-hz",
        name: "杭州丙",
        group: "客户",
        channels: [{ id: "w1", type: "address", label: "公司地址", value: "杭州市西湖区文三路" }],
    });
    const selfPerson = makePerson({
        docId: "p0-self",
        name: "本人",
        group: "客户",
        isSelf: true,
        channels: [{ id: "w1", type: "address", label: "公司地址", value: "上海市静安区" }],
    });
    const stale = makePerson({
        docId: "p0-stale",
        name: "久未联丁",
        group: "客户",
        channels: [{ id: "w1", type: "address", label: "公司地址", value: "深圳市南山区" }],
    });
    const fresh = makePerson({
        docId: "p0-fresh",
        name: "新近联戊",
        group: "客户",
        channels: [{ id: "w1", type: "address", label: "公司地址", value: "广州市天河区" }],
    });
    const people = [multi, familyRemote, hangzhou, selfPerson, stale, fresh];
    const days = new Map<string, number>([
        [stale.docId, 90],
        [fresh.docId, 5],
    ]);

    // 空层：四角色全 0
    const empty = emptyOfflineMapRoleOverlays();
    assert.deepEqual(empty.layers.map((layer) => layer.role), ["work", "home", "school", "hometown"]);
    assert.equal(empty.layers.every((layer) => layer.count === 0 && layer.markers.length === 0), true);

    const options = { perspective: "smart" as const, lastDaysAgoByDocId: days };
    const summary = buildOfflineMapClusters(people, dataset, options);
    const overlays = buildOfflineMapRoleOverlays(people, dataset, options);

    // 主气泡统计口径不变：排除本人；每人仍只在 1 个主气泡中计 1 次
    assert.equal(summary.totalPeople, 5);
    assert.equal(summary.locatedCount, 5);
    const totalBubbleCounts = summary.clusters.reduce((sum, cluster) => sum + cluster.totalCount, 0)
        + summary.overseasClusters.reduce((sum, cluster) => sum + cluster.totalCount, 0);
    assert.equal(totalBubbleCounts, summary.locatedCount);
    for (const cluster of summary.clusters) {
        assert.equal(cluster.entries.filter((entry) => entry.person.docId === multi.docId).length <= 1, true);
    }
    // 远程乙在智能视角主锚点是北京，不在上海主气泡里
    assert.equal(selectPrimaryAnchorForPerson(familyRemote, "smart", dataset)?.primary.city, "北京");
    const shanghaiCluster = summary.clusters.find((cluster) => cluster.city === "上海");
    assert.ok(shanghaiCluster);
    assert.equal(shanghaiCluster.entries.some((entry) => entry.person.docId === familyRemote.docId), false);

    // 叠加图层：同一人同一角色只计 1 次（multi 两个工作渠道仍只算 1 次）
    assert.equal(overlays.totalPeople, 5);
    assert.equal(overlays.byRole.work.count, 5);
    assert.equal(overlays.byRole.home.count, 2);
    assert.equal(overlays.byRole.school.count, 1);
    assert.equal(overlays.byRole.hometown.count, 1);
    const shanghaiWork = overlays.byRole.work.markers.find((marker) => marker.city === "上海");
    assert.ok(shanghaiWork);
    assert.equal(shanghaiWork.count, 2, "上海工作叠加应为 multi + familyRemote，各计 1 次");
    assert.deepEqual([...shanghaiWork.docIds].sort(), ["p0-family", "p0-multi"]);
    const schoolMarker = overlays.byRole.school.markers.find((marker) => marker.city === "武汉");
    assert.equal(schoolMarker?.count, 1);
    const homeMarkers = overlays.byRole.home.markers;
    assert.deepEqual(homeMarkers.map((marker) => [marker.city, marker.count]).sort(), [["北京", 1], ["苏州", 1]]);
    assert.equal(overlays.byRole.hometown.markers[0]?.city, "成都");

    // 分组筛选与 60 天+待重联：与主气泡同范围，不能把组外/未到期的人算进叠加
    const clients = buildOfflineMapRoleOverlays(people, dataset, { ...options, groupFilter: "客户" });
    assert.equal(clients.totalPeople, 4);
    assert.equal(clients.byRole.work.count, 4);
    assert.equal(clients.byRole.work.markers.find((marker) => marker.city === "上海")?.count, 1);
    assert.equal(clients.byRole.home.count, 1);

    const overdue = buildOfflineMapRoleOverlays(people, dataset, { ...options, overdueOnly: true });
    assert.equal(overdue.totalPeople, 1);
    assert.equal(overdue.byRole.work.count, 1);
    assert.equal(overdue.byRole.work.markers[0]?.city, "深圳");
    assert.equal(overdue.byRole.home.count, 0);
    const overdueClients = buildOfflineMapRoleOverlays(people, dataset, {
        ...options,
        groupFilter: "客户",
        overdueOnly: true,
    });
    assert.equal(overdueClients.byRole.work.count, 1);
    assert.equal(overdueClients.byRole.work.markers[0]?.city, "深圳");

    // 固定顺序、短标签与文案辅助
    assert.deepEqual(MAP_ROLE_ORDER, ["work", "home", "school", "hometown"]);
    assert.deepEqual(ROLE_SHORT_LABELS, { work: "工", home: "住", school: "学", hometown: "籍" });
    assert.equal(ROLE_LABELS.home, "居住");
});

test("P0-2/4 多址与隐私格式化：全部角色地址安全分级、当前主锚点星标、同城不伪造跨城线", () => {
    const person = makePerson({
        docId: "p0-privacy",
        name: "多址己",
        group: "家人",
        channels: [
            { id: "w1", type: "address", label: "公司地址", value: "上海市浦东新区世纪大道100号" },
            { id: "s1", type: "address", label: "学校", value: "武汉市洪山区珞喻路1037号" },
        ],
        locations: {
            resident: {
                kind: "resident",
                provinceName: "江苏省",
                cityCode: "320500",
                cityName: "苏州市",
                districtName: "姑苏区",
                rawText: "苏州市姑苏区观前街1号3幢",
                lng: 120.62,
                lat: 31.3,
            },
            hometown: {
                kind: "hometown",
                provinceName: "四川省",
                cityCode: "510100",
                cityName: "成都市",
                districtName: "武侯区",
                rawText: "成都市武侯区人民南路四段1号",
                lng: 104.06,
                lat: 30.67,
            },
        },
    });

    // 结构化区县作为安全字段进入角色位置；自由原文/街道门牌绝不进入安全展示
    const extracted = extractPersonRoleLocations(person, dataset);
    const homeLoc = extracted.find((loc) => loc.role === "home");
    const workLoc = extracted.find((loc) => loc.role === "work");
    assert.equal(homeLoc?.districtName, "姑苏区");
    assert.equal(homeLoc?.sourceText.includes("观前街"), false);
    assert.equal(homeLoc?.sourceText.includes("1号"), false);
    assert.equal(workLoc?.districtName, undefined, "自由文本渠道不得解析出区县安全字段");

    const anchor = selectPrimaryAnchorForPerson(person, "smart", dataset);
    assert.ok(anchor);
    assert.equal(anchor.primary.role, "home");
    assert.equal(anchor.primary.city, "苏州");

    // 默认城市级：只有省/市，绝无区县、街道、门牌、rawText、坐标
    assert.equal(DEFAULT_MAP_PRIVACY_LEVEL, "city");
    assert.equal(normalizeMapPrivacyLevel(undefined), "city");
    assert.equal(normalizeMapPrivacyLevel("bogus"), "city");
    assert.equal(normalizeMapPrivacyLevel("district"), "district");
    assert.equal(normalizeMapPrivacyLevel("precise"), "precise");
    assert.deepEqual(MAP_PRIVACY_LEVELS.map((level) => level.id), ["city", "district", "precise"]);

    const cityViews = buildMapPersonLocationViews(anchor, "city");
    const districtViews = buildMapPersonLocationViews(anchor, "district");
    const preciseViews = buildMapPersonLocationViews(anchor, "precise");
    assert.deepEqual(cityViews.map((view) => view.role), ["work", "home", "school", "hometown"]);
    assert.equal(cityViews.length, 4);
    assert.equal(cityViews.filter((view) => view.isPrimary).length, 1);
    assert.equal(cityViews.find((view) => view.isPrimary)?.role, "home");
    assert.equal(cityViews.find((view) => view.role === "home")?.text, "江苏 · 苏州");
    assert.equal(cityViews.find((view) => view.role === "work")?.text, "上海");
    assert.equal(cityViews.every((view) => !view.text.includes("区") && !view.district), true);

    const districtHome = districtViews.find((view) => view.role === "home");
    const districtHometown = districtViews.find((view) => view.role === "hometown");
    assert.equal(districtHome?.district, "姑苏区");
    assert.match(districtHome?.text ?? "", /苏州.*姑苏区/);
    assert.equal(districtHometown?.district, "武侯区");
    assert.equal(districtViews.find((view) => view.role === "work")?.district, undefined);
    assert.equal(districtViews.find((view) => view.role === "work")?.text.includes("浦东新区"), false);
    assert.equal(preciseViews.find((view) => view.role === "home")?.district, "姑苏区");

    const serializedViews = JSON.stringify({ cityViews, districtViews, preciseViews });
    for (const leaked of ["观前街", "人民南路", "世纪大道", "珞喻路", "rawText", "sourceText", "lng", "lat", "120.62", "104.06"]) {
        assert.equal(serializedViews.includes(leaked), false, `角色地址视图不得泄露 ${leaked}`);
    }
    const directCityText = formatMapRoleLocationText({
        province: "江苏省",
        city: "苏州市",
        districtName: "姑苏区",
        rawText: "苏州市姑苏区观前街1号",
        lng: 120.62,
        lat: 31.3,
    } as unknown as PersonRoleLocation);
    assert.equal(directCityText, "江苏省 · 苏州市");
    const directDistrictText = formatMapRoleLocationText({
        province: "江苏省",
        city: "苏州市",
        districtName: "姑苏区",
        rawText: "苏州市姑苏区观前街1号",
        lng: 120.62,
        lat: 31.3,
    } as unknown as PersonRoleLocation, "district");
    assert.equal(directDistrictText, "江苏省 · 苏州市 · 姑苏区");

    // 同一人同一角色去重（即使 allLocations 被重复塞入，也只展示 1 次）
    const duplicatedAnchor: MapPersonAnchor = {
        ...anchor,
        allLocations: [
            ...anchor.allLocations,
            { ...anchor.allLocations[0], city: "北京", cityCode: "110100", districtName: "朝阳区" },
        ],
    };
    assert.deepEqual(buildMapPersonLocationViews(duplicatedAnchor, "city").map((view) => view.role), [
        "work",
        "home",
        "school",
        "hometown",
    ]);

    // 跨城多址：按 work/home/school/hometown 顺序出弧线，路径/标签可读
    const segments = buildPersonTrajectory(anchor);
    const arcs = buildPersonTrajectoryArcs(anchor);
    assert.equal(segments.length, 3);
    assert.equal(arcs.length, 3);
    assert.deepEqual(
        arcs.map((arc) => `${arc.from.role}:${arc.from.city}->${arc.to.role}:${arc.to.city}`),
        ["work:上海->home:苏州", "home:苏州->school:武汉", "school:武汉->hometown:成都"],
    );
    assert.deepEqual(
        arcs.map((arc) => arc.label),
        ["工作·上海 → 居住·苏州", "居住·苏州 → 求学·武汉", "求学·武汉 → 籍贯·成都"],
    );
    assert.deepEqual(
        arcs.map((arc) => arc.shortLabel),
        ["工作→居住", "居住→求学", "求学→籍贯"],
        "图上短标签仅保留角色转移，完整起终点仍在 label/title",
    );
    for (const arc of arcs) {
        assert.match(arc.path, /^M [\d.-]+ [\d.-]+ Q [\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+$/);
        assert.equal(Number.isFinite(arc.midX) && Number.isFinite(arc.midY), true);
    }
    assert.match(formatPersonMultiLocationNote(anchor), /跨城多址.*3 段/);

    // 同城多址：列清角色但绝不画跨城线；几何函数对重合/NaN 安全
    const sameCity = makePerson({
        docId: "p0-samecity",
        name: "同城庚",
        group: "家人",
        channels: [{ id: "w1", type: "address", label: "公司地址", value: "南京市建邺区江东中路" }],
        locations: {
            resident: { kind: "resident", cityCode: "320100", cityName: "南京市" },
            hometown: { kind: "hometown", cityCode: "320100", cityName: "南京市" },
        },
    });
    const sameAnchor = selectPrimaryAnchorForPerson(sameCity, "smart", dataset);
    assert.ok(sameAnchor);
    assert.equal(sameAnchor.allLocations.length, 3);
    assert.equal(buildPersonTrajectory(sameAnchor).length, 0);
    assert.equal(buildPersonTrajectoryArcs(sameAnchor).length, 0);
    const sameNote = formatPersonMultiLocationNote(sameAnchor);
    assert.match(sameNote, /同城多址/);
    assert.match(sameNote, /不画跨城连线/);
    assert.equal(formatPersonMultiLocationNote({ ...sameAnchor, allLocations: [sameAnchor.allLocations[0]] }), "");
    const zeroGeometry = buildTrajectoryArcGeometry({ x: 10, y: 10 }, { x: 10, y: 10 });
    assert.equal(zeroGeometry.path, "M 10 10");
    const nanGeometry = buildTrajectoryArcGeometry({ x: Number.NaN, y: Number.POSITIVE_INFINITY }, { x: 20, y: 30 });
    assert.match(nanGeometry.path, /^M 0 0 Q /);
    assert.equal(Number.isFinite(nanGeometry.midX) && Number.isFinite(nanGeometry.midY), true);
});

test("P0-3 双向联动纯函数：区域筛选→聚焦城市/视角（地区 vs 籍贯）与城市集群匹配", () => {
    assert.deepEqual(resolveMapRegionFocus(" 成都 ", "hometown"), { city: "成都", perspective: "hometown" });
    assert.deepEqual(resolveMapRegionFocus("上海", "resident"), { city: "上海", perspective: "smart" });
    assert.deepEqual(resolveMapRegionFocus("上海", undefined), { city: "上海", perspective: "smart" });
    assert.deepEqual(resolveMapRegionFocus("未知", "resident"), { city: "", perspective: "smart" });
    assert.deepEqual(resolveMapRegionFocus(" ", "hometown"), { city: "", perspective: "hometown" });
    assert.equal(normalizeMapPerspective("hometown"), "hometown");
    assert.equal(normalizeMapPerspective("invalid"), "smart");

    const clusters = [
        { city: "上海", cityCode: "310100" },
        { city: "成都", cityCode: "510100" },
    ];
    assert.equal(findMapClusterByCity(clusters, "上海")?.cityCode, "310100");
    assert.equal(findMapClusterByCity(clusters, "上海市")?.cityCode, "310100");
    assert.equal(findMapClusterByCity(clusters, "310100")?.city, "上海");
    assert.equal(findMapClusterByCity(clusters, "成都市")?.city, "成都");
    assert.equal(findMapClusterByCity(clusters, "510100")?.city, "成都");
    assert.equal(findMapClusterByCity(clusters, "不存在"), null);
    assert.equal(findMapClusterByCity(clusters, ""), null);
});

test("P0-5 同城精确点：仅选中城市、仅手动 GCJ-02、同址 6 位小数聚合与同人同角色去重", () => {
    const aliceHome = { lng: 121.5638, lat: 31.2145 };
    const aliceWork = { lng: 121.5082, lat: 31.2389 };
    const aliceWork2 = { lng: 121.4302, lat: 31.1901 };
    const carolHome = { lng: 121.4523, lat: 31.2311 };
    const dualPoint = { lng: 121.4812, lat: 31.2021 };

    const alice = makePerson({
        docId: "p0-precise-alice",
        name: "选点甲",
        group: "客户",
        locations: {
            resident: {
                kind: "resident",
                cityCode: "310100",
                cityName: "上海市",
                districtName: "浦东新区",
                rawText: "上海市浦东新区世纪大道100号",
                ...aliceHome,
            },
        },
        channels: [
            { id: "w1", type: "address", label: "公司地址", value: "上海市浦东新区陆家嘴环路1号", ...aliceWork },
            { id: "w1-dup", type: "address", label: "公司总部", value: "上海市浦东新区陆家嘴环路1号", ...aliceWork },
            { id: "w2", type: "address", label: "公司地址", value: "上海市徐汇区漕溪北路2号", ...aliceWork2 },
        ],
    });
    const bob = makePerson({
        docId: "p0-precise-bob",
        name: "同址乙",
        group: "客户",
        locations: {
            resident: { kind: "resident", cityCode: "310100", cityName: "上海市", ...aliceHome },
        },
    });
    // 结构化缺城市时允许由地址解析城市匹配
    const carol = makePerson({
        docId: "p0-precise-carol",
        name: "解析丙",
        group: "客户",
        locations: {
            resident: {
                kind: "resident",
                districtName: "静安区",
                rawText: "上海市静安区南京西路100号",
                ...carolHome,
            },
        },
    });
    const dave = makePerson({
        docId: "p0-precise-dave",
        name: "苏州丁",
        group: "客户",
        locations: {
            resident: { kind: "resident", cityCode: "320500", cityName: "苏州市", lng: 120.62, lat: 31.3 },
        },
    });
    const erin = makePerson({
        docId: "p0-precise-erin",
        name: "无坐标戊",
        group: "客户",
        locations: { resident: { kind: "resident", cityCode: "310100", cityName: "上海市" } },
    });
    const frank = makePerson({
        docId: "p0-precise-frank",
        name: "同公司己",
        group: "客户",
        channels: [
            { id: "w1", type: "address", label: "公司", value: "上海市浦东新区陆家嘴环路1号", ...aliceWork },
        ],
    });
    const gina = makePerson({
        docId: "p0-precise-gina",
        name: "住址标签庚",
        group: "客户",
        channels: [
            { id: "h1", type: "address", label: "家庭住址", value: "上海市浦东新区张江路", lng: 121.6, lat: 31.21 },
        ],
    });
    const henry = makePerson({
        docId: "p0-precise-henry",
        name: "北京辛",
        group: "客户",
        channels: [
            { id: "w1", type: "address", label: "公司地址", value: "北京市朝阳区建国路88号", lng: 116.48, lat: 39.99 },
        ],
    });
    const ivan = makePerson({
        docId: "p0-precise-ivan",
        name: "越界壬",
        group: "客户",
        channels: [
            { id: "w1", type: "address", label: "公司地址", value: "上海市浦东新区张江路", lng: 999, lat: 31.21 },
        ],
    });
    const judy = makePerson({
        docId: "p0-precise-judy",
        name: "NaN癸",
        group: "客户",
        locations: {
            resident: { kind: "resident", cityCode: "310100", cityName: "上海市", lng: Number.NaN, lat: 31.2 },
        },
    });
    const selfPerson = makePerson({
        docId: "p0-precise-self",
        name: "本人",
        group: "客户",
        isSelf: true,
        locations: {
            resident: { kind: "resident", cityCode: "310100", cityName: "上海市", ...aliceHome },
        },
    });
    const dual = makePerson({
        docId: "p0-precise-dual",
        name: "住办同址",
        group: "客户",
        locations: {
            resident: { kind: "resident", cityCode: "310100", cityName: "上海市", ...dualPoint },
        },
        channels: [
            { id: "w1", type: "address", label: "公司地址", value: "上海市徐汇区某路", ...dualPoint },
        ],
    });
    const stale = makePerson({
        docId: "p0-precise-stale",
        name: "久未联子",
        group: "客户",
        locations: {
            resident: { kind: "resident", cityCode: "310100", cityName: "上海市", lng: 121.5611, lat: 31.2222 },
        },
    });
    const fresh = makePerson({
        docId: "p0-precise-fresh",
        name: "新近联丑",
        group: "朋友",
        locations: {
            resident: { kind: "resident", cityCode: "310100", cityName: "上海市", lng: 121.6012, lat: 31.2511 },
        },
    });
    const people = [alice, bob, carol, dave, erin, frank, gina, henry, ivan, judy, selfPerson, dual, stale, fresh];

    // 纯函数不修改输入联系人数据
    const snapshot = JSON.stringify(people);
    const groups = buildCityPrecisePoints(people, dataset, { city: "上海" });
    assert.equal(JSON.stringify(people), snapshot, "提取精确点不得改写联系人数据");
    assert.equal(PRECISE_POINT_ROLES.join(","), "home,work");

    const homeGroup = findGroupAt(groups, aliceHome.lng, aliceHome.lat);
    assert.ok(homeGroup, "同址家点应聚合");
    assert.deepEqual(homeGroup.roles, ["home"]);
    assert.equal(homeGroup.count, 2);
    assert.equal(homeGroup.personCount, 2);
    assert.deepEqual(homeGroup.people.map((point) => point.docId).sort(), ["p0-precise-alice", "p0-precise-bob"]);
    assert.deepEqual(homeGroup.points, homeGroup.people);
    assert.equal(homeGroup.key.endsWith("121.563800,31.214500"), true);
    assert.equal(homeGroup.key.includes("310100"), true);

    const workGroup = findGroupAt(groups, aliceWork.lng, aliceWork.lat);
    assert.ok(workGroup, "同址工作点应聚合");
    assert.deepEqual(workGroup.roles, ["work"]);
    assert.equal(workGroup.count, 2, "alice 重复工作渠道只计 1 次，加上 frank 共 2 点");
    assert.deepEqual(workGroup.people.map((point) => point.docId).sort(), ["p0-precise-alice", "p0-precise-frank"]);
    assert.equal(workGroup.people.every((point) => point.role === "work"), true);
    assert.ok(findGroupAt(groups, aliceWork2.lng, aliceWork2.lat), "不同坐标的工作渠道各自成点");

    const carolGroup = findGroupAt(groups, carolHome.lng, carolHome.lat);
    assert.equal(carolGroup?.people[0]?.docId, "p0-precise-carol");
    assert.equal(carolGroup?.roles.join(","), "home");

    const dualGroup = findGroupAt(groups, dualPoint.lng, dualPoint.lat);
    assert.ok(dualGroup);
    assert.deepEqual(dualGroup.roles, ["home", "work"]);
    assert.equal(dualGroup.count, 2, "同人不同角色同址是 2 个点");
    assert.equal(dualGroup.personCount, 1, "同址人数按人去重为 1 人");
    assert.deepEqual(dualGroup.people.map((point) => point.role).sort(), ["home", "work"]);

    // 只取手动坐标者，不以城市中心兜底；跨城/标签不符/越界/NaN/本人都不出现
    const includedDocIds = new Set(groups.flatMap((group) => group.people.map((point) => point.docId)));
    for (const excluded of ["p0-precise-dave", "p0-precise-erin", "p0-precise-gina", "p0-precise-henry",
        "p0-precise-ivan", "p0-precise-judy", "p0-precise-self"]) {
        assert.equal(includedDocIds.has(excluded), false, `${excluded} 不应进入上海精确点`);
    }
    assert.equal(groups.some((group) => group.lng === dataset.cities["310100"]?.[2] && group.lat === dataset.cities["310100"]?.[3]), false);

    // 城市中心局部投影：全部有限且在 240x160 画布的 20px 内边距中
    for (const group of groups) {
        assert.equal(Number.isFinite(group.x) && Number.isFinite(group.y), true);
        assert.ok(group.x >= 20 && group.x <= 220, `x 越界: ${group.x}`);
        assert.ok(group.y >= 20 && group.y <= 140, `y 越界: ${group.y}`);
        assert.ok(group.roles.length >= 1);
        assert.equal(group.roles.every((role) => role === "home" || role === "work"), true);
        assert.equal(group.personCount, new Set(group.people.map((point) => point.docId)).size);
    }
    const staleGroup = findGroupAt(groups, 121.5611, 31.2222);
    assert.ok(staleGroup);
    assert.equal(staleGroup.people.length, 1);

    // 分组与待重联与主气泡同筛选范围
    const days = new Map<string, number>([[stale.docId, 90], [fresh.docId, 5]]);
    const clientGroups = buildCityPrecisePoints(people, dataset, { city: "上海", groupFilter: "客户" });
    assert.equal(clientGroups.some((group) => group.people.some((point) => point.docId === fresh.docId)), false);
    assert.equal(clientGroups.some((group) => group.people.some((point) => point.docId === stale.docId)), true);

    const overdueGroups = buildCityPrecisePoints(people, dataset, {
        city: "上海",
        overdueOnly: true,
        lastDaysAgoByDocId: days,
    });
    assert.equal(overdueGroups.length, 1);
    assert.equal(overdueGroups[0].people[0].docId, stale.docId);

    // 城市码与空/未知城市保护
    assert.ok(buildCityPrecisePoints(people, dataset, { city: "310100" }).some((group) => group.people[0]?.docId === alice.docId));
    const suzhouGroups = buildCityPrecisePoints(people, dataset, { city: "苏州" });
    assert.equal(suzhouGroups.length, 1);
    assert.equal(suzhouGroups[0].people[0].docId, dave.docId);
    assert.deepEqual(buildCityPrecisePoints(people, dataset, { city: "" }), []);
    assert.deepEqual(buildCityPrecisePoints(people, dataset, { city: "不存在的城市" }), []);
    assert.deepEqual(buildCityPrecisePoints([], dataset, { city: "上海" }), []);
});

test("P0-4 导出保持城市级：拜访清单/行程笔记/城市专题不泄露区县、街道原文或坐标", () => {
    const person = makePerson({
        docId: "p0-export",
        name: "导出测试",
        phone: "13800138000",
        group: "客户",
        tags: ["上海"],
        channels: [
            {
                id: "w1",
                type: "address",
                label: "公司地址",
                value: "上海市浦东新区世纪大道100号",
                lng: 121.5082,
                lat: 31.2389,
            },
        ],
        locations: {
            resident: {
                kind: "resident",
                provinceName: "上海市",
                cityCode: "310100",
                cityName: "上海市",
                districtName: "浦东新区",
                rawText: "上海市浦东新区世纪大道100号3幢",
                lng: 121.5638,
                lat: 31.2145,
            },
            hometown: {
                kind: "hometown",
                provinceName: "四川省",
                cityCode: "510100",
                cityName: "成都市",
                districtName: "武侯区",
                rawText: "成都市武侯区人民南路四段1号",
                lng: 104.06,
                lat: 30.67,
            },
        },
    });
    const redlines = { [person.docId]: "会前确认时间" };
    const tripPlan = generateTripPlanMarkdown({
        city: "上海",
        people: [person],
        planDate: "2026-12-16",
        redlinesByDocId: redlines,
        lastDaysAgoByDocId: new Map([[person.docId, 12]]),
    });
    const itinerary = buildTripItineraryMarkdown({
        city: "上海",
        context: "business",
        contacts: [person],
        date: "2026-12-16",
        redlinesByDocId: redlines,
    });
    const cityTopic = buildCityTopicSectionMarkdown({
        city: "上海",
        contacts: [person],
        organizations: extractCityOrganizations([person]),
        generatedDate: "2026-12-16",
    });

    for (const [label, output] of [["拜访清单", tripPlan], ["行程笔记", itinerary], ["城市专题", cityTopic]] as const) {
        assert.match(output, /导出测试/, `${label} 应保留既有联系人格式`);
        for (const leaked of ["浦东新区", "武侯区", "世纪大道", "人民南路", "3幢", "rawText", "sourceText",
            "lng", "lat", "121.5082", "31.2389", "121.5638", "104.06"]) {
            assert.equal(output.includes(leaked), false, `${label} 不得泄露 ${leaked}`);
        }
    }
    assert.match(tripPlan, /13800138000/);
    assert.match(cityTopic, /导出测试/);

    const service = read("src/services/city-topic.ts");
    assert.match(service, /buildCityTopicSectionMarkdown\(/);
    assert.match(service, /buildTripItineraryMarkdown\(/);
});

test("P0 界面接线：视角说明/叠加图层/隐私级别/多址连线/精确点/双向联动且保持既有安全与无障碍约束", () => {
    const src = read("src/components/people/OfflineContactsMap.svelte");
    const loader = read("src/components/people/OfflineContactsMapLoader.svelte");
    const peopleView = read("src/components/people/PeopleView.svelte");

    // 既有安全/无障碍红线
    assert.doesNotMatch(src, /sourceText/);
    assert.doesNotMatch(src, /entry\.primary\.source/);
    assert.doesNotMatch(src, /ch\.value/);
    assert.doesNotMatch(src, /webapi\.amap\.com|_AMapSecurityConfig|securityJsCode|AMap\.Loader|jsapi\.amap/i);
    assert.doesNotMatch(src, /role="tab(list)?"/);
    assert.doesNotMatch(src, /localStorage\s*[.[]|sessionStorage\s*[.[]/);
    assert.doesNotMatch(src, /privacyLevel[^\n]*(?:localStorage|sessionStorage)|(?:localStorage|sessionStorage)[^\n]*privacyLevel/i);
    assert.match(src, /role="group" aria-label=\{tr\("offlineMapPerspectiveGroupLabel", "地图位置视角（单选）"\)\}/);
    assert.match(src, /aria-pressed=\{perspective === p\.id\}/);
    assert.match(src, /role="application"/);
    assert.match(src, /aria-keyshortcuts=\{onlineActive \? undefined : "ArrowLeft ArrowRight ArrowUp ArrowDown \+ - = 0"\}/);
    assert.match(src, /onFilterCity\?\.\(activeCluster\.city, perspective\)/);
    assert.match(src, /launchAmapAddress\(target\.address, \{ lng: target\.lng, lat: target\.lat \}\)/);

    // 视角说明 + 口径 + 统计
    assert.match(src, /1 人 = 1 主锚点，不重复计人/);
    assert.match(src, /activePerspective\.hint/);
    assert.match(src, /口径：1 人 = 1 主锚点，不重复计人/);
    assert.match(src, /tr\("offlineMapStatsSummary", "已定位 \{located\}\/\{total\} 人 · \{cities\} 城", \{ located: summary\.locatedCount, total: summary\.totalPeople, cities: allClusters\.length \}\)/);

    // 叠加角色图层：默认全关、group+aria-pressed、每城去重计数、图例与空态
    assert.match(src, /let activeRoleLayers = \$state<Record<MapAddressRole, boolean>>\(\{\s*work: false,\s*home: false,\s*school: false,\s*hometown: false,?\s*\}\)/);
    assert.match(src, /role="group" aria-label=\{tr\("offlineMapLayersGroupLabel", "叠加角色图层（可多选）"\)\}/);
    assert.match(src, /aria-pressed=\{activeRoleLayers\[role\]\}/);
    assert.match(src, /buildOfflineMapRoleOverlays\(contacts, dataset/);
    assert.match(src, /role="group" aria-label=\{tr\("offlineMapLegendGroupLabel", "叠加角色图层图例"\)\}/);
    assert.match(src, /class="lvct-map-role-layers" pointer-events="none"/);
    assert.match(src, /已开启的叠加图层在当前筛选下暂无可用城市位置/);
    assert.match(src, /不改变主气泡人数与「1 人 = 1 主锚点」统计/);

    // 隐私显示级别：仅本机 UI 状态，默认城市级，group+aria-pressed
    assert.match(src, /let privacyLevel = \$state<MapPrivacyLevel>\(DEFAULT_MAP_PRIVACY_LEVEL\)/);
    assert.match(src, /role="group" aria-label=\{tr\("offlineMapPrivacyGroupLabel", "地图地址显示级别（单选）"\)\}/);
    assert.match(src, /aria-pressed=\{privacyLevel === level\.id\}/);
    assert.match(src, /默认城市级；精确点仅本机选中城市显示/);
    assert.match(src, /不写入联系人数据、不持久化/);

    // 精确点：只精确模式 + 当前选中城市；在线底图激活时禁用（方案 A）；其它模式无面板 DOM；面板不回显坐标/原文/门牌
    assert.match(src, /const effectivePrivacyLevel = \$derived<MapPrivacyLevel>\(effectiveMapPrivacyLevel\(onlineActive, privacyLevel\)\)/);
    assert.match(src, /if \(effectivePrivacyLevel !== "precise" \|\| !dataset \|\| !activeCluster\) return \[\];/);
    assert.match(src, /buildCityPrecisePoints\(contacts, dataset, \{/);
    assert.match(src, /\{#if effectivePrivacyLevel === "precise"\}[\s\S]*?<section class="lvct-offline-map__precise-panel"/);
    assert.match(src, /disabled=\{preciseDisabledOnline\}/);
    assert.match(src, /在线底图开启时精确点仅离线可用/);
    assert.match(src, /该城暂无手动选点坐标，可从联系人详情补充\/导航选点；不会自动解析。/);
    assert.match(src, /仅本机/);
    const panelStart = src.indexOf('<section class="lvct-offline-map__precise-panel"');
    const panelEnd = src.indexOf("</section>", panelStart);
    assert.ok(panelStart > 0 && panelEnd > panelStart);
    const panel = src.slice(panelStart, panelEnd);
    assert.doesNotMatch(panel, /group\.lng|group\.lat|\.lng\b|\.lat\b|sourceText|rawText|ch\.value/);
    assert.doesNotMatch(panel, /window\.open|fetch\(|buildAmapNavigationUri/);

    // 多址地址列表、主锚点星标、弧线、同城多址说明、不拦截气泡
    assert.match(src, /buildMapPersonLocationViews\(entry, effectivePrivacyLevel\)/);
    assert.match(src, /formatPersonMultiLocationNote\(entry\)/);
    assert.match(src, /isTrajectoryActive && hasMultiLocation/);
    assert.match(src, /当前主锚点/);
    assert.match(src, /主锚点/);
    assert.match(src, /buildPersonTrajectoryArcs\(activeAnchor\)/);
    assert.match(src, /class="lvct-map-trajectory" pointer-events="none"/);
    assert.match(src, /stroke-dasharray=\{`\$\{6 \/ zoom\} \$\{4 \/ zoom\}`\}/);
    // 多条弧线标签：图上仅显示角色转移短标签，完整文案保留在 <title>/arc.label，按序号错开且随 zoom 缩放
    const arcBlockStart = src.indexOf("{#each trajectoryArcs as arc, idx (idx)}");
    const arcBlockEnd = src.indexOf("{/each}", arcBlockStart);
    const arcBlock = src.slice(arcBlockStart, arcBlockEnd);
    assert.ok(arcBlockStart > 0 && arcBlockEnd > arcBlockStart);
    assert.match(arcBlock, /\{@const arcLabelY = arc\.midY \+ \(idx - \(trajectoryArcs\.length - 1\) \/ 2\) \* \(16 \/ Math\.pow\(zoom, 0\.45\)\)\}/);
    assert.match(arcBlock, /y=\{arcLabelY\}/);
    assert.match(arcBlock, /<title>\{arc\.label\}<\/title>/);
    assert.match(arcBlock, /\{arc\.shortLabel\}/);
    assert.equal(arcBlock.includes(">{arc.label}</text>"), false, "图上文字不得直接输出完整长文案");

    // 姓名仍稳定打开详情；抽屉无嵌套弹窗；会前卡/详情直接回调
    const btnStart = src.indexOf('class="lvct-offline-map__person-name"');
    assert.ok(btnStart > 0);
    const btnBlock = src.slice(btnStart, btnStart + 900);
    assert.match(btnBlock, /if\s*\(onOpenDetail\)\s*\{\s*onOpenDetail\(entry\.person\);/);
    assert.match(btnBlock, /title=\{tr\("offlineMapViewDetailTitle", "查看 \{name\} 详情", \{ name: entry\.person\.name \}\)\}/);
    const drawerStart = src.indexOf('<aside class="lvct-offline-map__drawer"');
    const drawerEnd = src.indexOf("</aside>", drawerStart);
    assert.ok(drawerStart > 0 && drawerEnd > drawerStart);
    const drawer = src.slice(drawerStart, drawerEnd);
    assert.doesNotMatch(drawer, /<LvctDialog/);
    assert.match(drawer, /onclick=\{\(\) => onOpenDetail\?\.\(entry\.person\)\}/);
    assert.match(drawer, /会前卡 \/ 详情/);

    // 选中连线/多址连线按钮与跨城轨迹 toggle
    assert.match(src, /aria-pressed=\{isTrajectoryActive\}[\s\S]*?selectNavigationPerson\(entry\)/);
    assert.match(src, /hasMultiLocation \? tr\("offlineMapMultiLink", "多址连线"\) : tr\("offlineMapSelectLink", "选中连线"\)/);
    assert.match(src, /#if hasMultiLocation/);
    assert.match(src, /\(selectedPersonDocId = isTrajectoryActive \? "" : entry\.person\.docId\)/);
    assert.match(src, /tr\("offlineMapCrossCityTrajectory", "跨城轨迹 \(\{count\}\)", \{ count: entry\.allLocations\.length \}\)/);
    assert.match(src, /tr\("offlineMapSameCityMulti", "同城多址 \(\{count\}\)", \{ count: entry\.allLocations\.length \}\)/);

    // 地图挂载/聚焦城市变化自动选中该城；Loader→Map 透传 initialCity/initialPerspective；PeopleView 不把地图域拉入主包
    assert.match(src, /if \(requested && requested !== appliedInitialCity\)/);
    assert.match(src, /findMapClusterByCity\(allClusters, requested\)/);
    assert.match(src, /if \(hit\) \{\s*appliedInitialCity = requested;\s*selectedCityCode = hit\.cityCode;/);
    assert.match(loader, /initialPerspective = "smart"/);
    assert.match(loader, /initialPerspective\?: MapPerspective/);
    assert.match(loader, /initialCity,\s*\n\s*initialPerspective,\s*\n\s*isMobile,/);
    assert.match(peopleView, /const mapFocusCity = \$derived\(extraFilter\.region\?\.trim\(\) \?\? ""\)/);
    assert.match(peopleView, /const mapFocusPerspective = \$derived<"smart" \| "hometown">\(extraFilter\.regionMode === "hometown" \? "hometown" : "smart"\)/);
    assert.match(peopleView, /<OfflineContactsMapLoader[\s\S]*?initialCity=\{mapFocusCity\}[\s\S]*?initialPerspective=\{mapFocusPerspective\}/);
    assert.doesNotMatch(peopleView, /from "\.\.\/\.\.\/domain\/offline-map/);
});

test("P0 样式与令牌：角色色/精确点色浅深双套登记、无可读性硬编码、移动端 44px 与换行不溢出", () => {
    const scss = readStyleSources();
    const tokens = read("src/style/_tokens.scss");

    const tokenNames = [
        "--lvct-map-role-work",
        "--lvct-map-role-home",
        "--lvct-map-role-school",
        "--lvct-map-role-hometown",
        "--lvct-map-precise-home",
        "--lvct-map-precise-work",
    ];
    const contrast = (a: string, b: string): number => {
        const luminance = (hex: string): number => {
            const channels = hex.replace("#", "").match(/\w\w/g)?.map((part) => parseInt(part, 16) / 255) ?? [0, 0, 0];
            const linear = channels.map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
            return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
        };
        const la = luminance(a);
        const lb = luminance(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };
    for (const name of tokenNames) {
        const matches = [...tokens.matchAll(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`, "g"))].map((match) => match[1]);
        assert.ok(matches.length >= 2, `${name} 必须同时登记浅色与深色覆写`);
        const light = matches[0];
        const dark = matches[matches.length - 1];
        assert.notEqual(light.toLowerCase(), dark.toLowerCase(), `${name} 深色需要独立配色`);
        assert.ok(contrast(light, "#FFFFFF") >= 4.5, `${name} 浅色 ${light} 在白底对比度不足`);
        assert.ok(contrast(dark, "#1C1F26") >= 4.5, `${name} 深色 ${dark} 在深色表面对比度不足`);
        assert.match(tokens, new RegExp(`html\\[data-theme-mode="dark"\\][\\s\\S]*${name}:\\s*${dark}`));
        assert.match(tokens, new RegExp(`body\\[data-theme-mode="dark"\\][\\s\\S]*${name}:\\s*${dark}`));
    }

    // 新增地图样式块只消费 lvct 令牌，不硬编码 hex/rgb/hsl
    const start = scss.indexOf(".lvct-offline-map__stats-scope");
    const end = scss.indexOf(".lvct-offline-map__body", start);
    assert.ok(start > 0 && end > start, "应能定位新增地图样式块");
    const newCss = scss.slice(start, end);
    assert.doesNotMatch(newCss, /#[0-9a-fA-F]{3,8}\b/);
    assert.doesNotMatch(newCss, /\b(?:rgb|hsl)a?\(/i);
    for (const name of tokenNames) {
        assert.ok(newCss.includes(`var(${name})`), `新增地图样式应消费 ${name}`);
    }
    assert.match(newCss, /\.lvct-offline-map__meta,\s*\.lvct-offline-map__layers,\s*\.lvct-offline-map__legend\s*\{[\s\S]*?flex:\s*0 0 auto;[\s\S]*?flex-wrap:\s*wrap;[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*100%;/);
    // 根容器直接子元素 legend-empty 不得吃 flex-grow 纵向拉伸；分组换行规则只作用于 meta/layers 内部
    const noteGroupStart = newCss.indexOf(".lvct-offline-map__privacy-note,");
    const noteGroupEnd = newCss.indexOf("}", noteGroupStart);
    const noteGroup = newCss.slice(noteGroupStart, noteGroupEnd);
    assert.ok(noteGroupStart >= 0 && noteGroupEnd > noteGroupStart);
    assert.doesNotMatch(noteGroup, /\.lvct-offline-map__legend-empty/);
    assert.match(noteGroup, /flex:\s*1 1 100%/);
    const legendEmptyRule = newCss.match(/\.lvct-offline-map__legend-empty\s*\{([^}]*)\}/)?.[1] ?? "";
    assert.ok(legendEmptyRule, "应存在独立的 legend-empty 规则");
    assert.match(legendEmptyRule, /flex:\s*0 0 auto;/);
    assert.doesNotMatch(legendEmptyRule, /flex:\s*[1-9]/);
    assert.match(legendEmptyRule, /width:\s*100%/);
    // 精确点列表：增加可见高度、稳定滚动条槽、条目不被 flex 压缩，避免第二项拦腰截断
    const preciseListRule = newCss.match(/\.lvct-offline-map__precise-list\s*\{([^}]*)\}/)?.[1] ?? "";
    const preciseItemRule = newCss.match(/\.lvct-offline-map__precise-item\s*\{([^}]*)\}/)?.[1] ?? "";
    assert.ok(preciseListRule && preciseItemRule);
    assert.match(preciseListRule, /max-height:\s*152px;/);
    assert.match(preciseListRule, /overflow-y:\s*auto;/);
    assert.match(preciseListRule, /scrollbar-gutter:\s*stable;/);
    assert.match(preciseItemRule, /flex:\s*0 0 auto;/);
    assert.match(newCss, /\.lvct-offline-map__privacy-btn,\s*\.lvct-offline-map__layer-chip\s*\{[\s\S]*?font-size:\s*12px;/);
    assert.match(newCss, /\.lvct-offline-map__legend-item\s*\{[\s\S]*?font-size:\s*12px;/);
    assert.match(newCss, /\.lvct-offline-map__location-item\s*\{[\s\S]*?font-size:\s*12px;/);
    assert.match(newCss, /\.lvct-offline-map__precise-item-head\s*\{[\s\S]*?font-size:\s*12px;/);
    assert.match(newCss, /\.lvct-offline-map__precise-axis\s*\{[\s\S]*?font-size:\s*12px;/);
    assert.match(newCss, /\.lvct-offline-map__precise-point-count\s*\{[\s\S]*?font-size:\s*12px;/);
    assert.match(newCss, /@media \(max-width: 640px\), \(pointer: coarse\)[\s\S]*?\.lvct-offline-map__privacy-btn,\s*\.lvct-offline-map__layer-chip\s*\{[\s\S]*?min-height:\s*44px/);
    assert.match(newCss, /\.lvct-map-role-layers\s*\{[\s\S]*?pointer-events:\s*none;/);
    assert.match(newCss, /\.lvct-map-trajectory,\s*\.lvct-map-role-layers\s*\{[\s\S]*?pointer-events:\s*none;/);
    assert.match(scss, /@container lvct-offline-map \(max-width: 760px\)[\s\S]*?\.lvct-offline-map__privacy-btn,[\s\S]*?\.lvct-offline-map__layer-chip,[\s\S]*?min-height:\s*44px/);
    assert.match(scss, /@container lvct-offline-map \(max-width: 760px\)[\s\S]*?\.lvct-offline-map__person-actions :is\(\.b3-button, button\),\s*\.lvct-offline-map__drawer-actions :is\(\.b3-button, button\)\s*\{[\s\S]*?min-height:\s*44px/);

    // 地图 Svelte 新样式不使用内联硬编码色值（原有导航/提示等不在本次改动范围）
    const mapSrc = read("src/components/people/OfflineContactsMap.svelte");
    const panelStart = mapSrc.indexOf('<section class="lvct-offline-map__precise-panel"');
    const panelEnd = mapSrc.indexOf("</section>", panelStart);
    assert.doesNotMatch(mapSrc.slice(panelStart, panelEnd), /#[0-9a-fA-F]{3,8}\b/);
    assert.match(read("README.md"), /默认\*\*城市级\*\*显示/);
    assert.match(read("README.en-US.md"), /1 person = 1 primary anchor/);
});
