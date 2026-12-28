import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import {
    buildAmapAddressSearchUri,
    openConfirmedAmapAddress,
    buildOfflineMapClusters,
    buildPersonTrajectory,
    selectPrimaryAnchorForPerson,
    toggleMapPrimaryRole,
    type OfflineMapDataset,
} from "../src/domain/offline-map.ts";
import {
    normalizeContactLocations,
    parseContactLocationsAttr,
    serializeContactLocationsAttr,
} from "../src/domain/china-regions.ts";
import { extractLocationsFromPerson } from "../src/domain/region.ts";
import type { ContactSummary } from "../src/domain/person.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");
const dataset = JSON.parse(
    readFileSync(path.join(ROOT, "public", "lvct-china-map-data.json"), "utf8"),
) as OfflineMapDataset;

function read(rel: string): string {
    return readFileSync(path.join(SRC, rel), "utf8");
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

/**
 * Phase 1 · 一人多址与智能主锚点：职场人优先公司，家人优先住址，学生优先学校；
 * 手动星标优先于一切身份推断，再次点击同一角色恢复智能选点。
 */
test("Phase1 地图：身份推断顺序 + 手动地图主位置星标优先与可撤销", () => {
    const colleague = makePerson({
        docId: "20261205000000-mapcol01",
        name: "客户甲",
        group: "客户",
        channels: [
            { id: "w1", type: "address", label: "公司办公地址", value: "上海市浦东新区世纪大道" },
        ],
        locations: {
            resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" },
            hometown: { kind: "hometown", cityCode: "510100", cityName: "成都市" },
        },
    });
    const family = makePerson({
        docId: "20261205000000-mapfam01",
        name: "家人乙",
        group: "家人",
        channels: [
            { id: "w2", type: "address", label: "公司办公地址", value: "深圳市南山区" },
        ],
        locations: { resident: { kind: "resident", cityCode: "330100", cityName: "杭州市" } },
    });
    const student = makePerson({
        docId: "20261205000000-mapstu01",
        name: "同学丙",
        group: "同学",
        channels: [
            { id: "s1", type: "address", label: "学校宿舍", value: "北京市海淀区中关村" },
            { id: "h1", type: "address", label: "家庭住址", value: "南京市鼓楼区" },
        ],
    });

    assert.equal(selectPrimaryAnchorForPerson(colleague, "smart", dataset)?.primary.city, "上海");
    assert.equal(selectPrimaryAnchorForPerson(family, "smart", dataset)?.primary.city, "杭州");
    assert.equal(selectPrimaryAnchorForPerson(student, "smart", dataset)?.primary.city, "北京");

    // 手动星标「籍贯」后，智能视角立即改选成都；再次点击同一角色撤销星标后回到上海
    const starred = { ...colleague, locations: toggleMapPrimaryRole(colleague.locations, "hometown") };
    assert.equal(starred.locations?.mapPrimaryRole, "hometown");
    assert.equal(selectPrimaryAnchorForPerson(starred, "smart", dataset)?.primary.city, "成都");
    assert.equal(selectPrimaryAnchorForPerson(starred, "smart", dataset)?.primary.role, "hometown");

    const reset = { ...starred, locations: toggleMapPrimaryRole(starred.locations, "hometown") };
    assert.equal(reset.locations?.mapPrimaryRole, undefined);
    assert.equal(selectPrimaryAnchorForPerson(reset, "smart", dataset)?.primary.city, "上海");
});

test("Phase1 地图：星标随 custom-lv-locations 序列化往返不丢失，且不清空原有地址", () => {
    const original = normalizeContactLocations({
        resident: { cityCode: "320500", cityName: "苏州市" },
        hometown: { cityCode: "510100", cityName: "成都市" },
    });
    const starred = toggleMapPrimaryRole(original, "home");
    const encoded = serializeContactLocationsAttr(starred);
    const decoded = parseContactLocationsAttr(encoded);
    assert.equal(decoded.mapPrimaryRole, "home");
    assert.equal(decoded.resident?.cityCode, "320500");
    assert.equal(decoded.hometown?.cityCode, "510100");

    // 仅靠多渠道地址、未录常住地/籍贯的联系人，星标也必须能独立持久化
    const channelOnlyStar = serializeContactLocationsAttr({ mapPrimaryRole: "work" });
    assert.notEqual(channelOnlyStar, "");
    assert.equal(parseContactLocationsAttr(channelOnlyStar).mapPrimaryRole, "work");
});

/**
 * 星标必须穿过既有地点编辑链路：详情/编辑弹窗改常住地或籍贯后，星标仍在；
 * 用户在星标控件上再次点击同一角色，仍能显式清除。
 */
test("Phase1 地图：改常住地/籍贯后星标仍保留，地图侧仍可显式清除", () => {
    const withStar = makePerson({
        docId: "20261205000000-mapstar1",
        name: "星标壬",
        locations: {
            resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" },
            hometown: { kind: "hometown", cityCode: "510100", cityName: "成都市" },
            mapPrimaryRole: "hometown",
        },
    });
    const asPerson = withStar as unknown as Parameters<typeof extractLocationsFromPerson>[0];
    const loaded = extractLocationsFromPerson(asPerson);
    assert.equal(loaded.mapPrimaryRole, "hometown");
    assert.equal(loaded.resident?.cityCode, "320500");

    // 模拟 PersonDetail / PersonEditDialog 保存：草稿替换常住地，同时保留当前星标
    const saved: typeof loaded = {
        resident: { kind: "resident" as const, cityCode: "330100", cityName: "杭州市" },
        ...(loaded.hometown ? { hometown: loaded.hometown } : {}),
        ...(loaded.mapPrimaryRole ? { mapPrimaryRole: loaded.mapPrimaryRole } : {}),
    };
    const encoded = serializeContactLocationsAttr(saved);
    const roundTrip = parseContactLocationsAttr(encoded);
    assert.equal(roundTrip.mapPrimaryRole, "hometown");
    assert.equal(roundTrip.resident?.cityCode, "330100");

    // 从 IAL 重新解析也必须带回星标（roster / extractLocationsFromPerson 一致）
    const fromAttr = extractLocationsFromPerson({
        ial: `{: custom-lv-locations="${encoded}"}`,
    } as unknown as Parameters<typeof extractLocationsFromPerson>[0]);
    assert.equal(fromAttr.mapPrimaryRole, "hometown");
    assert.equal(fromAttr.resident?.cityCode, "330100");

    // 地图侧再点同一角色 = 显式清除，序列化不得偷偷保留
    const cleared = toggleMapPrimaryRole(saved, "hometown");
    assert.equal(cleared.mapPrimaryRole, undefined);
    assert.doesNotMatch(serializeContactLocationsAttr(cleared), /mapPrimaryRole/);

    // 组件源码守门：load 与 save 两侧都必须透传，且编辑弹窗 dirty 比较不能受星标影响
    const detailSrc = read("components/people/PersonDetail.svelte");
    assert.match(detailSrc, /loaded\.mapPrimaryRole/);
    assert.match(detailSrc, /locationsState\.mapPrimaryRole/);
    const editSrc = read("components/people/PersonEditDialog.svelte");
    assert.match(editSrc, /loaded\.mapPrimaryRole/);
    assert.ok((editSrc.match(/baseLocationsSnapshot\.mapPrimaryRole/g) ?? []).length >= 2, "编辑弹窗 dirty 与 save 都要保留星标");
});

test("Phase1 地图：roster 对 mapPrimaryRole-only 属性也投影，刷新后星标不丢", async () => {
    // roster.ts 使用无扩展名相对导入，沿用仓库其它测试的 TS 解析钩子动态载入
    const siyuanStub = "data:text/javascript," + encodeURIComponent(
        "export function fetchPost(route, body, cb, _t, fail) { globalThis.__lvctMapFetch?.(route, body).then(cb, fail); }",
    );
    registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === "siyuan") return { shortCircuit: true, url: siyuanStub };
            if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
                const candidate = new URL(specifier + ".ts", context.parentURL);
                if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
            }
            return nextResolve(specifier, context);
        },
        load(url, context, nextLoad) {
            if (url.startsWith("file:") && url.endsWith(".ts")) {
                return {
                    shortCircuit: true,
                    format: "module",
                    source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                        compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ES2022 },
                    }).outputText,
                };
            }
            return nextLoad(url, context);
        },
    });
    const { parseLocationsAndChannelsFromRows } = await import("../src/services/roster.ts");

    const starOnly = serializeContactLocationsAttr({ mapPrimaryRole: "school" });
    const withCity = serializeContactLocationsAttr({
        resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" },
        mapPrimaryRole: "work",
    });
    const rows = [
        { id: "20261205000000-roster1", ial: `{: custom-lv-locations="${starOnly}"}` },
        { id: "20261205000000-roster2", ial: `{: custom-lv-locations="${withCity}"}` },
    ];
    const projected = new Map();
    parseLocationsAndChannelsFromRows(rows, projected);
    assert.equal(projected.get("20261205000000-roster1")?.locations?.mapPrimaryRole, "school");
    assert.equal(projected.get("20261205000000-roster2")?.locations?.mapPrimaryRole, "work");
    assert.equal(projected.get("20261205000000-roster2")?.locations?.resident?.cityCode, "320500");
});

/**
 * Phase 1 · 1 人 = 1 主锚点：四个视角下同一个人最多只进入一个城市气泡，
 * 各气泡 totalCount 之和必须等于 locatedCount，绝不因多地址重复凑人数。
 */
test("Phase1 地图：四视角各只计一次，气泡人数之和等于已定位人数", () => {
    const multi = makePerson({
        docId: "20261205000000-mapmul01",
        name: "多地丁",
        group: "客户",
        channels: [
            { id: "w1", type: "address", label: "公司", value: "上海市浦东新区" },
            { id: "s1", type: "address", label: "学校", value: "武汉市洪山区" },
        ],
        locations: {
            resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" },
            hometown: { kind: "hometown", cityCode: "510100", cityName: "成都市" },
        },
    });
    const cityOnly = makePerson({
        docId: "20261205000000-mapcty01",
        name: "本地戊",
        locations: { resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" } },
    });

    for (const perspective of ["smart", "work", "home", "hometown"] as const) {
        const summary = buildOfflineMapClusters([multi, cityOnly], dataset, { perspective });
        const counted = summary.clusters.reduce((sum, cluster) => sum + cluster.totalCount, 0)
            + summary.overseasClusters.reduce((sum, cluster) => sum + cluster.totalCount, 0);
        assert.equal(counted, summary.locatedCount, `${perspective} 视角出现重复计数`);
        assert.ok(summary.locatedCount <= 2, `${perspective} 视角单人就应最多 1 个锚点`);
        const multiOccurrences = summary.clusters
            .flatMap((cluster) => cluster.entries)
            .filter((entry) => entry.person.docId === multi.docId);
        assert.equal(multiOccurrences.length, 1, `${perspective} 视角同一联系人必须只出现一次`);
    }

    // 工作/居住/籍贯三视角分别落在上海 / 苏州 / 成都
    const work = buildOfflineMapClusters([multi], dataset, { perspective: "work" });
    const home = buildOfflineMapClusters([multi], dataset, { perspective: "home" });
    const hometown = buildOfflineMapClusters([multi], dataset, { perspective: "hometown" });
    assert.equal(work.clusters[0]?.city, "上海");
    assert.equal(home.clusters[0]?.city, "苏州");
    assert.equal(hometown.clusters[0]?.city, "成都");
});

test("Phase1 地图：跨城轨迹按城市去重，同城多角色不出虚假轨迹", () => {
    const sameCity = makePerson({
        docId: "20261205000000-mapsam01",
        name: "同城己",
        channels: [{ id: "w1", type: "address", label: "公司", value: "苏州市工业园区" }],
        locations: { resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" } },
    });
    const crossCity = makePerson({
        docId: "20261205000000-mapcrs01",
        name: "跨城庚",
        channels: [{ id: "w1", type: "address", label: "公司", value: "上海市浦东新区" }],
        locations: {
            resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" },
            hometown: { kind: "hometown", cityCode: "510100", cityName: "成都市" },
        },
    });

    assert.equal(buildPersonTrajectory(selectPrimaryAnchorForPerson(sameCity, "smart", dataset)).length, 0);
    const segments = buildPersonTrajectory(selectPrimaryAnchorForPerson(crossCity, "smart", dataset));
    assert.equal(segments.length, 2);
    assert.deepEqual(segments.map((s) => `${s.from.city}->${s.to.city}`), ["上海->苏州", "苏州->成都"]);
});

test("Phase1 地图：分组 / 60 天待重联筛选与未定位名单互不串味", () => {
    const contacted = makePerson({
        docId: "20261205000000-mapflt01",
        name: "久未联系辛",
        group: "客户",
        locations: { resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" } },
    });
    const fresh = makePerson({
        docId: "20261205000000-mapflt02",
        name: "常联系壬",
        group: "朋友",
        locations: { resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" } },
    });
    const unknown = makePerson({ docId: "20261205000000-mapflt03", name: "无地址癸", group: "客户" });
    const days = new Map([[contacted.docId, 90], [fresh.docId, 3]]);

    const overdue = buildOfflineMapClusters([contacted, fresh, unknown], dataset, {
        perspective: "smart",
        overdueOnly: true,
        lastDaysAgoByDocId: days,
    });
    assert.equal(overdue.totalPeople, 1);
    assert.equal(overdue.locatedCount, 1);
    assert.equal(overdue.clusters[0].entries[0].person.name, "久未联系辛");
    assert.equal(overdue.clusters[0].overdueCount, 1);

    const clients = buildOfflineMapClusters([contacted, fresh, unknown], dataset, {
        perspective: "smart",
        groupFilter: "客户",
        lastDaysAgoByDocId: days,
    });
    assert.equal(clients.totalPeople, 2);
    assert.equal(clients.locatedCount, 1);
    assert.deepEqual(clients.unlocatedPeople.map((p) => p.name), ["无地址癸"]);
});

test("Phase2A 安全基础：单条地址生成高德搜索 URI，只带 keyword，不含姓名/电话/坐标", () => {
    const address = "北京市朝阳区建国路 88 号";
    const uri = buildAmapAddressSearchUri(address);
    assert.ok(uri.startsWith("https://uri.amap.com/search?"), uri);
    const url = new URL(uri);
    assert.equal(url.origin, "https://uri.amap.com");
    assert.equal(url.pathname, "/search");
    assert.equal(url.searchParams.get("keyword"), address);
    assert.deepEqual([...url.searchParams.keys()], ["keyword"], "只允许携带 keyword 一个参数");
    assert.doesNotMatch(uri, /(?:^|[?&])(?:name|phone|mobile|tel|position|lng|lat)=/i);
    assert.ok(uri.includes(encodeURIComponent(address)));
    // & # ? 等查询分隔符必须被编码，避免地址拆成额外参数
    const specialUri = buildAmapAddressSearchUri("A&B #C?D");
    assert.equal(new URL(specialUri).searchParams.get("keyword"), "A&B #C?D");
    assert.equal(specialUri.split("?").length, 2);
    assert.doesNotMatch(specialUri, /[&#]/);

    // 换行/制表/控制字符只做本地清洗，不改变地址语义
    assert.equal(
        new URL(buildAmapAddressSearchUri(" 上海市\n浦东新区\t世纪大道 100 号  ")).searchParams.get("keyword"),
        "上海市 浦东新区 世纪大道 100 号",
    );
    // 空地址不生成外链，交由调用方隐藏入口
    assert.equal(buildAmapAddressSearchUri(""), "");
    assert.equal(buildAmapAddressSearchUri("   \n\t "), "");
    assert.equal(buildAmapAddressSearchUri(undefined), "");
    assert.equal(buildAmapAddressSearchUri(null), "");
    // 确认路径才打开，且只打开一次；空地址不触发 open（取消路径不调用本函数即 0 次）
    const openedUris: string[] = [];
    assert.equal(openConfirmedAmapAddress(address, (u) => openedUris.push(u)), true);
    assert.equal(openedUris.length, 1);
    assert.equal(openedUris[0], uri);
    assert.equal(openConfirmedAmapAddress("   ", (u) => openedUris.push(u)), false);
    assert.equal(openedUris.length, 1, "空地址/取消不得新增 window.open");

    // 超长地址按 code point 截断到固定上限，避免异常外链
    const longKeyword = new URL(buildAmapAddressSearchUri("长".repeat(500))).searchParams.get("keyword")!;
    assert.equal([...longKeyword].length, 200);

    // 199 ASCII + 1 emoji = 200 code points / 201 UTF-16 code units：不能切裂代理对
    const emojiAddress = "a".repeat(199) + "😀";
    let emojiUri = "";
    assert.doesNotThrow(() => { emojiUri = buildAmapAddressSearchUri(emojiAddress); });
    const emojiKeyword = new URL(emojiUri).searchParams.get("keyword")!;
    assert.equal([...emojiKeyword].length, 200);
    assert.ok(emojiKeyword.endsWith("😀"), "emoji 必须完整保留");

    // 孤代理（高/低）不得让 encodeURIComponent 抛 URIError，应清洗后返回空或跳过该字符
    assert.doesNotThrow(() => buildAmapAddressSearchUri("\uD800"));
    assert.equal(buildAmapAddressSearchUri("\uD800"), "");
    assert.equal(buildAmapAddressSearchUri("\uDC00"), "");
    assert.equal(new URL(buildAmapAddressSearchUri("A\uD800B")).searchParams.get("keyword"), "AB");
    assert.equal(new URL(buildAmapAddressSearchUri("\uD83D北京市")).searchParams.get("keyword"), "北京市");

    // 顺手清洗 C1 控制字符与 bidi 覆盖字符，避免地址显示/复制被劫持
    const sanitized = new URL(buildAmapAddressSearchUri("北\u0085京\u202e市\u2066朝\u2069阳")).searchParams.get("keyword")!;
    assert.doesNotMatch(sanitized, /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
    assert.equal(sanitized.replace(/\s+/g, ""), "北京市朝阳");

    // 纯函数：源码内无 fetch/XHR/地理编码/联网端点
    const domainSrc = read("domain/amap-uri.ts");
    const start = domainSrc.indexOf("export function buildAmapAddressSearchUri");
    assert.ok(start >= 0);
    const body = domainSrc.slice(start, domainSrc.indexOf("/**", start + 10));
    assert.doesNotMatch(body, /fetch\(|XMLHttpRequest|geocod|regeo|webapi\.amap|axios/i);
    assert.doesNotMatch(body, /person|name|phone|mobile|tel/i);
});

test("Phase2A UI：地址直接显示紧凑摘要，确认后才外发单条地址，地图卡不露出地址原文", () => {
    const detail = read("components/people/PersonDetail.svelte");
    const mapSrc = read("components/people/OfflineContactsMap.svelte");

    // topic#193：地址与位置直接显示省市区/原文摘要，不再用「已填写 点击查看」占位
    assert.match(detail, /buildOverviewAddressRows\(\{/);
    assert.match(detail, /\{#each overviewAddressRows as row \(row\.id\)\}/);
    assert.match(detail, /class="lvct-detail__contact-row lvct-detail__contact-row--address lvct-detail__overview-address-row"/);
    assert.match(detail, /privacyMaskActive && revealSeconds === 0/);
    assert.match(detail, /c3_personDetailAddressMasked/);
    assert.equal(detail.includes("revealedAddressId"), false);
    assert.equal(detail.includes("toggleAddressReveal"), false);
    assert.equal(detail.includes("点击查看"), false);

    // 只使用既有地址通道，且只在确认后把该条地址交给 URI 纯函数
    assert.match(detail, /normalizeAmapAddressKeyword\(channel\.value\)/);
    assert.match(detail, /amapConfirmAddress = keyword/);
    // 主包只引轻量 URI 模块，不把 offline-map 领域算法带出地图分包
    assert.match(detail, /from "\.\.\/\.\.\/domain\/amap-uri\.ts"/);
    assert.doesNotMatch(detail, /from "\.\.\/\.\.\/domain\/offline-map/);
    const openFn = detail.slice(
        detail.indexOf("function openAmapAddressConfirm"),
        detail.indexOf("function closeAmapAddressConfirm"),
    );
    assert.ok(openFn.length > 0);
    assert.doesNotMatch(openFn, /window\.open/, "打开确认弹窗时不得直接外跳");
    const confirmFn = detail.slice(
        detail.indexOf("function confirmAmapAddressOpen"),
        detail.indexOf("function focusCancelOnMount"),
    );
    assert.ok(confirmFn.length > 0);
    assert.match(confirmFn, /launchAmapAddress\(address, coords\)/);
    assert.match(detail, /import \{ launchAmapAddress \} from "\.\.\/\.\.\/libs\/amap-launch\.ts"/);
    assert.doesNotMatch(confirmFn, /current\.|person\.|\.phone|\.wechat|\.email/, "外链不得拼接姓名/电话/邮箱");

    // 确认文案与默认焦点
    assert.match(detail, /仅本次发送/);
    assert.match(detail, /不包含姓名、电话或联系人列表/);
    assert.match(detail, /use:focusCancelOnMount/);
    assert.match(detail, /node\.focus\(\{ preventScroll: true \}\)/);
    // Esc 关闭与回焦由 LvctDialog 统一承担
    const dialogSrc = read("components/LvctDialog.svelte");
    assert.match(dialogSrc, /event\.key === "Escape"/);
    assert.match(dialogSrc, /previousActive\?\.focus\(\)/);
    assert.match(dialogSrc, /getFocusableElements\(panel\)/);

    // 多地址按 label 辨识；操作 aria-label 带 label；高德统一走确认弹窗
    assert.match(detail, /class="lvct-detail__address-label">\{row\.label\}/);
    assert.match(detail, /text\("c3_personDetailCopyField", "复制\{p0\}", \{ p0: row\.label \}\)/);
    assert.match(detail, /text\("c3_personDetailEditField", "编辑\{p0\}", \{ p0: row\.label \}\)/);
    assert.match(detail, /aria-label=\{text\("c3_personDetailViewThisAddressInAmap", "在高德查看此地址"\)\}/);
    assert.match(detail, /amapConfirmLabel = channel\.label \|\| "地址"/);

    // 地址编辑仍可选，且地址输入上限 200；手机快捷联系方式不展示地址原文
    assert.match(detail, /maxlength=\{draftType === "address" \? 200 : 500\}/);
    assert.match(detail, /maxlength=\{editType === "address" \? 200 : 500\}/);
    assert.match(detail, /draftType === "address" \? draftValue\.trim\(\)\.slice\(0, 200\)/);
    assert.match(detail, /editType === "address" \? editValue\.trim\(\)\.slice\(0, 200\)/);
    assert.match(detail, /地址选填，最多 200 字/);
    assert.match(detail, /channels\.filter\(\(c\) => c\.type !== "address"\)/);

    // 地图卡只显示城市/分组/单位，绝不回显 sourceText 或地址值
    assert.doesNotMatch(mapSrc, /sourceText/);
    assert.doesNotMatch(mapSrc, /entry\.primary\.source/);
    assert.doesNotMatch(mapSrc, /ch\.value/);

    // 手机端地址动作与确认按钮满足 44px 触控高度，确认弹层纵向排列
    const styles = readStyleSources();
    assert.match(styles, /\.lvct-detail__address-amap\s*\{[\s\S]*?min-height:\s*44px/);
    assert.match(styles, /\.lvct-detail__address-reveal\s*\{[\s\S]*?min-height:\s*44px/);
    assert.match(styles, /\.lvct-address-confirm__actions\s*\{[\s\S]*?flex-direction:\s*column-reverse/);

    // 浅/深色与品牌色全部走 lvct token，新增地址/确认样式不硬编码色值
    const addressStyle = styles.slice(
        styles.indexOf(".lvct-detail__contact-row--address"),
        styles.indexOf(".lvct-detail__rhythm-summary"),
    );
    const confirmStyle = styles.slice(
        styles.indexOf(".lvct-address-confirm {"),
        styles.indexOf(".lvct-detail__rhythm-summary"),
    );
    assert.ok(addressStyle.length > 0 && confirmStyle.length > 0);
    assert.doesNotMatch(addressStyle, /#[0-9a-f]{3,8}\b/i);
    assert.doesNotMatch(confirmStyle, /#[0-9a-f]{3,8}\b/i);
});

test("Phase1 地图：免 Key 高德 URI 仅由用户主动点击打开，源码不含任何 Phase 2 联网 SDK", () => {
    const mapSrc = read("components/people/OfflineContactsMap.svelte");
    const loaderSrc = read("components/people/OfflineContactsMapLoader.svelte");
    const peopleSrc = read("components/people/PeopleView.svelte");
    const regionSrc = read("components/people/RegionExplorerDialog.svelte");
    const workbenchSrc = read("components/Workbench.svelte");

    // 地图主位置星标控件与保存链路双向打通（地图 → Loader → PeopleView/RegionExplorer → Workbench）
    assert.match(mapSrc, /地图主位置/);
    assert.match(mapSrc, /handleTogglePrimaryRole/);
    assert.match(mapSrc, /onSaveLocations/);
    assert.match(loaderSrc, /onSaveLocations/);
    assert.match(peopleSrc, /onSaveLocations/);
    assert.match(regionSrc, /onSaveLocations/);
    assert.match(workbenchSrc, /savePersonLocations/);

    // Phase 1 绝不引入高德 JS SDK / Key / 安全密钥 / 网络脚本加载
    const all = [mapSrc, loaderSrc, peopleSrc, regionSrc].join("\n");
    assert.doesNotMatch(all, /webapi\.amap\.com|_AMapSecurityConfig|securityJsCode|AMap\.Loader|jsapi\.amap/i);
    assert.match(read("domain/offline-map.ts"), /https:\/\/uri\.amap\.com\//);
    // 外链触发前必须说清会向高德传什么、不传什么
    assert.match(mapSrc, /仅为所选联系人打开高德，不包含姓名\/电话/);
    assert.match(mapSrc, /不包含姓名\/电话/);
});

test("Phase1 地图：加载失败有城市列表兜底、空态有说明，视角切换使用 group+aria-pressed", () => {
    const mapSrc = read("components/people/OfflineContactsMap.svelte");
    const loaderSrc = read("components/people/OfflineContactsMapLoader.svelte");
    const regionSrc = read("components/people/RegionExplorerDialog.svelte");
    const peopleSrc = read("components/people/PeopleView.svelte");

    assert.match(mapSrc, /onShowCityList/);
    assert.match(mapSrc, /改为城市列表/);
    assert.match(mapSrc, /当前筛选下没有联系人/);
    assert.match(mapSrc, /tr\("offlineMapEmptyNoLocated", "当前筛选下的 \{count\} 位联系人都还没有可用城市[^"]*", \{ count: summary\.totalPeople \}\)/);
    assert.match(loaderSrc, /onShowCityList/);
    assert.match(regionSrc, /onShowCityList=\{\(\) => \(explorerMode = "list"\)\}/);
    assert.match(regionSrc, /initialMode/);
    assert.match(peopleSrc, /regionInitialMode = "list"/);

    // 轻量无障碍：视角/视图切换不再伪装成 tablist+tab
    assert.doesNotMatch(mapSrc, /role="tab(list)?"/);
    assert.doesNotMatch(regionSrc, /role="tab(list)?"/);
    assert.match(mapSrc, /role="group" aria-label=\{tr\("offlineMapPerspectiveGroupLabel", "地图位置视角（单选）"\)\}/);
    assert.match(mapSrc, /aria-pressed=\{perspective === p\.id\}/);
    assert.match(regionSrc, /role="group" aria-label="探索模式切换（单选）"/);
    assert.match(regionSrc, /aria-pressed=\{explorerMode === "map"\}/);
});

test("Phase1 地图：README/图内说明如实标示示意轮廓与隐私边界，不宣称 3,237 区县边界", () => {
    const mapSrc = read("components/people/OfflineContactsMap.svelte");
    assert.match(mapSrc, /示意底图（不作导航\/边界依据）/);
    assert.match(mapSrc, /底图本地绘制，不自动上传通讯录/);
    assert.match(mapSrc, /仅为所选联系人打开高德，不包含姓名\/电话/);
    assert.doesNotMatch(mapSrc, /100% 离线零外发/);

    const zh = readFileSync(path.join(ROOT, "README.md"), "utf8");
    assert.match(zh, /省级示意轮廓 \+ 城市级离线人脉地图/);
    assert.match(zh, /348 个标准城市/);
    assert.match(zh, /不会自动上传通讯录/);
    assert.match(zh, /所选城市\/坐标会发送给高德（免 Key URI，不传姓名\/电话）/);
    assert.match(zh, /地图外链边界/);
    assert.match(zh, /不包含姓名、电话或其他联系人字段/);
    assert.match(zh, /仅发送这一条地址 keyword/);
    assert.match(zh, /不包含姓名、电话、联系人列表或其他地址/);
    assert.doesNotMatch(zh, /全部 3,237 个区县地理边界/);
    assert.doesNotMatch(zh, /全国 3,237 区县纯离线地图/);

    const en = readFileSync(path.join(ROOT, "README.en-US.md"), "utf8");
    assert.match(en, /Province Sketch \+ Cities/);
    assert.match(en, /no automatic contact upload/);
    assert.match(en, /only when you click AMap navigation are the selected city\/coordinates sent to AMap/);
    assert.match(en, /only after confirming "View this address in AMap" on an address row is that single address keyword sent/);
    assert.match(en, /no name, phone, contact list or other addresses/);
    assert.match(en, /schematic base map, not for navigation or boundary claims/i);
    assert.doesNotMatch(en, /3,237 districts\/counties geojson/);
});

test("Phase1 地图：容器查询替代视口断点，矢量画布声明 touch-action:none", () => {
    const styles = readStyleSources();
    const canvasRule = styles.match(/\.lvct-map-canvas\s*\{([\s\S]*?)\}/);
    assert.ok(canvasRule, "缺少 .lvct-map-canvas 样式");
    assert.match(canvasRule[1], /touch-action:\s*none/);
    assert.match(styles, /\.lvct-offline-map\s*\{[\s\S]*?container-type:\s*inline-size/);
    assert.match(styles, /\.lvct-offline-map\s*\{[\s\S]*?container-name:\s*lvct-offline-map/);
    assert.match(styles, /@container lvct-offline-map \(max-width: 760px\)[\s\S]*?\.lvct-map-canvas\s*\{[\s\S]*?height:\s*300px/);
    assert.match(styles, /@container lvct-offline-map \(max-width: 760px\)[\s\S]*?\.lvct-offline-map__body\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\)/);
    assert.match(styles, /\.lvct-offline-map--mobile\s*\{[\s\S]*?\.lvct-map-canvas\s*\{[\s\S]*?height:\s*300px/);
    const media900 = styles.match(/@media \(max-width: 900px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    assert.doesNotMatch(media900, /lvct-offline-map|lvct-map-canvas/);
});

test("Phase2A 地图：标星乐观状态、失败回滚与 roster 刷新收敛", () => {
    const mapSrc = read("components/people/OfflineContactsMap.svelte");
    assert.match(mapSrc, /optimisticLocationsByDocId = \$state<Record<string, ContactLocations>>\(\{\}\)/);
    assert.match(mapSrc, /const previous = optimisticLocationsByDocId\[docId\] \?\? entry\.person\.locations/);
    assert.match(mapSrc, /const next = toggleMapPrimaryRole\(previous, role\)/);
    assert.match(mapSrc, /optimisticLocationsByDocId = \{ \.\.\.optimisticLocationsByDocId, \[docId\]: next \}/);
    assert.match(mapSrc, /if \(previous === undefined\) delete rolledBack\[docId\]/);
    assert.match(mapSrc, /rolledBack\[docId\] = previous/);
    assert.match(mapSrc, /optimisticLocationsByDocId = \{\}/);
    assert.match(mapSrc, /effectiveLocationsFor\(entry\)/);
    assert.match(mapSrc, /const starredRole = effectiveLocations\?\.mapPrimaryRole/);
});

test("Phase2B 地图：role=application 支持方向键平移、+/− 缩放与 0 重置", () => {
    const mapSrc = read("components/people/OfflineContactsMap.svelte");
    assert.match(mapSrc, /role="application"/);
    assert.match(mapSrc, /tabindex="0"/);
    assert.match(mapSrc, /onkeydown=\{handleMapCanvasKeydown\}/);
    assert.match(mapSrc, /aria-keyshortcuts=\{onlineActive \? undefined : "ArrowLeft ArrowRight ArrowUp ArrowDown \+ - = 0"\}/);
    assert.match(mapSrc, /case "ArrowLeft":[\s\S]*?nudgePan\(step, 0\)/);
    assert.match(mapSrc, /case "ArrowRight":[\s\S]*?nudgePan\(-step, 0\)/);
    assert.match(mapSrc, /case "ArrowUp":[\s\S]*?nudgePan\(0, step\)/);
    assert.match(mapSrc, /case "ArrowDown":[\s\S]*?nudgePan\(0, -step\)/);
    assert.match(mapSrc, /case "\+":[\s\S]*?case "=":[\s\S]*?adjustZoom\(0\.35\)/);
    assert.match(mapSrc, /case "-":[\s\S]*?case "_":[\s\S]*?adjustZoom\(-0\.35\)/);
    assert.match(mapSrc, /case "0":[\s\S]*?resetViewport\(\)/);
    const styles = readStyleSources();
    assert.match(styles, /\.lvct-map-canvas[\s\S]*?&:focus-visible[\s\S]*?outline:\s*2px solid var\(--lvct-accent\)/);
});
