import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as sass from "sass";
import ts from "typescript";

import { lunarLeapMonth, lunarToSolar } from "../src/domain/lunar.ts";
import {
    emptyDraft,
    formatLunarBirthdayAttr,
    LUNAR_BIRTHDAY_ATTR,
    parseLunarBirthdayAttr,
    validateDraft,
    type ContactSummary,
} from "../src/domain/person.ts";
import { formatBirthdayDisplay, nextBirthday } from "../src/domain/occasions.ts";
import { filterContactSearch } from "../src/domain/contact-search.ts";
import { findDuplicatePairs, normalizePhoneKey } from "../src/domain/duplicate-check.ts";
import { exportSinglePersonVcf, parseVcf } from "../src/domain/vcard.ts";
import { buildActionCards } from "../src/domain/action-list.ts";
import { CHINA_REGIONS } from "../src/domain/china-regions.ts";
import {
    buildAmapNavigationUri,
    buildOfflineMapClusters,
    buildPersonTrajectory,
    projectChinaLngLat,
    resolveCityGeo,
    selectPrimaryAnchorForPerson,
    type OfflineMapDataset,
} from "../src/domain/offline-map.ts";
import { createExternalBridgeApi } from "../src/services/external-bridge.ts";
import { BRIDGE_STORAGE_KEY } from "../src/domain/external-bridge.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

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
        ...(partial.lunarLeap ? { lunarLeap: true } : {}),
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

test("v3-S1: 农历二月三十 IAL 无损编解码与闰月生日校验/推算/显示完整闭环", () => {
    // 1. 农历二月三十 IAL 序列化与往返
    const attr30 = formatLunarBirthdayAttr("1990-02-30", true, false);
    assert.equal(attr30, "1990-02-30");
    assert.deepEqual(parseLunarBirthdayAttr(attr30), { birthday: "1990-02-30", lunarLeap: false });

    // 2. 闰月属性编码与校验（2020 年闰四月，2023 年闰二月，2024 年无闰月）
    assert.equal(lunarLeapMonth(2020), 4);
    assert.equal(lunarLeapMonth(2023), 2);
    assert.equal(lunarLeapMonth(2024), 0);

    const attrLeap = formatLunarBirthdayAttr("2020-04-15", true, true);
    assert.equal(attrLeap, "2020-04-15L");
    assert.deepEqual(parseLunarBirthdayAttr(attrLeap), { birthday: "2020-04-15", lunarLeap: true });

    assert.deepEqual(validateDraft({ ...emptyDraft(), name: "闰月有效", birthday: "2020-04-15", isLunar: true, lunarLeap: true }), []);
    const badLeapErrors = validateDraft({ ...emptyDraft(), name: "闰月无效", birthday: "2024-04-15", isLunar: true, lunarLeap: true });
    assert.ok(badLeapErrors.length > 0 && badLeapErrors[0].includes("闰月"));

    // 3. 展示文本明确标注闰月
    assert.equal(formatBirthdayDisplay("2020-04-15", true, true), "闰四月十五（农历，出生年 2020）");

    // 4. 下一次生日推算：2023 年有闰二月，应命中闰二月初十（2023-03-31）；非闰年（如 2024）优雅回退至正二月初十
    const inLeapYear = nextBirthday("2023-02-10", true, new Date(2023, 2, 25), true);
    assert.ok(inLeapYear);
    const expectedLeap2023 = lunarToSolar(2023, 2, 10, true)!;
    assert.equal(inLeapYear.date.getFullYear(), expectedLeap2023.getFullYear());
    assert.equal(inLeapYear.date.getMonth(), expectedLeap2023.getMonth());
    assert.equal(inLeapYear.date.getDate(), expectedLeap2023.getDate());
    assert.equal(inLeapYear.label, "闰二月初十");

    const inNonLeapYear = nextBirthday("2023-02-10", true, new Date(2024, 0, 1), true);
    assert.ok(inNonLeapYear);
    const expectedRegular2024 = lunarToSolar(2024, 2, 10, false)!;
    assert.equal(inNonLeapYear.date.getTime(), expectedRegular2024.getTime());
});

test("v3-S2: 多渠道/常住地检索命中 + +86/0086/多渠道查重去重", () => {
    const alice = makePerson({
        docId: "20261129000000-alice01",
        name: "张敏",
        phone: "13800138000",
        channels: [
            { id: "c1", type: "phone", label: "工作手机", value: "139-1234-5678" },
            { id: "c2", type: "address", label: "公司地址", value: "江苏省苏州市工业园区" },
        ],
        locations: {
            resident: { kind: "resident", provinceCode: "320000", provinceName: "江苏省", cityCode: "320500", cityName: "苏州市" },
        },
    });
    const bob = makePerson({
        docId: "20261129000000-bob0001",
        name: "张小明",
        phone: "+86 138 0013 8000",
    });
    const carol = makePerson({
        docId: "20261129000000-carol01",
        name: "李华",
        channels: [
            { id: "c3", type: "phone", label: "备用号", value: "0086 13912345678" },
        ],
    });

    // 搜索命中副号（带横杠去格式匹配）与城市
    assert.equal(filterContactSearch([alice, bob], "13912345678").length, 1);
    assert.equal(filterContactSearch([alice, bob], "苏州").length, 1);

    // +86 与 0086 标准化一致
    assert.equal(normalizePhoneKey("+86 138-0013-8000"), "13800138000");
    assert.equal(normalizePhoneKey("008613800138000"), "13800138000");

    // 查重命中：bob 主号(+86) 与 alice 主号相同；carol 副号(0086) 与 alice 副号相同
    const pairs = findDuplicatePairs([alice, bob, carol]);
    assert.equal(pairs.length, 2);
    assert.ok(pairs.some((p) => (p.a.docId === alice.docId && p.b.docId === bob.docId) || (p.a.docId === bob.docId && p.b.docId === alice.docId)));
    assert.ok(pairs.some((p) => (p.a.docId === alice.docId && p.b.docId === carol.docId) || (p.a.docId === carol.docId && p.b.docId === alice.docId)));
});

test("v3-S3: vCard 多渠道高保真导出与农历闰月/二月三十往返", () => {
    const person = makePerson({
        docId: "20261129000000-vcf0001",
        name: "陈思远",
        phone: "13800138000",
        email: "chen@home.cn",
        birthday: "2020-04-15",
        isLunar: true,
        lunarLeap: true,
        channels: [
            { id: "p2", type: "phone", label: "工作手机", value: "13900139000" },
            { id: "e2", type: "email", label: "公司邮箱", value: "chen@work.com" },
            { id: "a1", type: "address", label: "公司地址", value: "上海市浦东新区" },
        ],
    });
    const vcf = exportSinglePersonVcf(person);
    assert.match(vcf, /TEL;TYPE=CELL:13800138000/);
    assert.match(vcf, /TEL;TYPE=WORK:13900139000/);
    assert.match(vcf, /EMAIL;TYPE=INTERNET:chen@home\.cn/);
    assert.match(vcf, /EMAIL;TYPE=WORK:chen@work\.com/);
    assert.match(vcf, /X-LVCT-BDAY-LUNAR:2020-04-15L/);

    const [parsed] = parseVcf(vcf);
    assert.equal(parsed.isLunar, true);
    assert.equal(parsed.lunarLeap, true);
    assert.equal(parsed.birthday, "2020-04-15");
    assert.ok(parsed.phoneValues?.includes("13900139000"));
    assert.ok(parsed.emailValues?.includes("chen@work.com"));
});

test("v3-A1: buildActionCards 尊重纪念日 >7 天的 remindDaysBefore", () => {
    const p = makePerson({ docId: "20261129000000-ann0001", name: "纪念日测试" });
    const cards = buildActionCards([{
        person: p,
        followUps: [],
        anniversaries: [{ id: "a1", title: "相识10周年", daysUntil: 12, date: "2026-12-11", yearsCount: 10, remindDaysBefore: 14 }],
    }], "2026-11-29");
    assert.equal(cards.length, 1);
    assert.ok(cards[0].reasons[0].label.includes("相识10周年"));
});

test("v3-Map: 离线地图数据包完整覆盖 34 省与 360+ 城市 + 一人多址 4 视角智能选点 + 跨城虚线轨迹", () => {
    const datasetRaw = readFileSync(path.join(ROOT, "public", "lvct-china-map-data.json"), "utf8");
    const dataset = JSON.parse(datasetRaw) as OfflineMapDataset;
    assert.equal(dataset.version, 1);
    assert.equal(dataset.provinces.length, 34);
    const totalCities = Object.keys(dataset.cities).length + Object.keys(dataset.extraCities ?? {}).length;
    assert.ok(totalCities >= 360, `国内城市应至少 360 个，实际 ${totalCities}`);

    // 100% 覆盖 CHINA_REGIONS 全部 335 个标准地级编码
    for (const prov of CHINA_REGIONS) {
        for (const city of prov.cities) {
            assert.ok(dataset.cities[city.code], `缺少城市编码 ${city.code} (${city.name})`);
        }
    }

    // 县级热点、海外城市与投影坐标验证
    assert.equal(resolveCityGeo("昆山", dataset)?.city, "昆山");
    assert.equal(resolveCityGeo("新加坡", dataset)?.isOverseas, true);
    const bj = resolveCityGeo("北京市", dataset)!;
    const sh = resolveCityGeo("上海", dataset)!;
    const pBj = projectChinaLngLat(bj.lng, bj.lat, dataset.projection);
    const pSh = projectChinaLngLat(sh.lng, sh.lat, dataset.projection);
    assert.ok(pSh.x > pBj.x && pSh.y > pBj.y, "上海应在地图北京的东南侧");

    // 一人多址 4 视角智能选点：
    // 同事/客户组在 smart 下优先工作地（上海），home 下选居住地（苏州），hometown 下选籍贯（成都）
    const multiPerson = makePerson({
        docId: "20261129000000-map0001",
        name: "王总",
        group: "客户",
        channels: [
            { id: "m1", type: "address", label: "公司办公地址", value: "上海市陆家嘴" },
        ],
        locations: {
            resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" },
            hometown: { kind: "hometown", cityCode: "510100", cityName: "成都市" },
        },
    });
    const hometownOnly = makePerson({
        docId: "20261129000000-map0002",
        name: "老乡乙",
        locations: {
            hometown: { kind: "hometown", cityCode: "510100", cityName: "成都市" },
        },
    });

    assert.equal(selectPrimaryAnchorForPerson(multiPerson, "smart", dataset)?.primary.city, "上海");
    assert.equal(selectPrimaryAnchorForPerson(multiPerson, "work", dataset)?.primary.city, "上海");
    assert.equal(selectPrimaryAnchorForPerson(multiPerson, "home", dataset)?.primary.city, "苏州");
    assert.equal(selectPrimaryAnchorForPerson(multiPerson, "hometown", dataset)?.primary.city, "成都");

    // 仅籍贯者标记 isHometownOnly 且不虚增常住人口数
    const daysMap = new Map([[multiPerson.docId, 75]]);
    const summarySmart = buildOfflineMapClusters([multiPerson, hometownOnly], dataset, {
        perspective: "smart",
        lastDaysAgoByDocId: daysMap,
    });
    assert.equal(summarySmart.locatedCount, 2);
    const shCluster = summarySmart.clusters.find((c) => c.city === "上海")!;
    const cdCluster = summarySmart.clusters.find((c) => c.city === "成都")!;
    assert.equal(shCluster.totalCount, 1);
    assert.equal(shCluster.residentCount, 1);
    assert.equal(shCluster.overdueCount, 1);
    assert.equal(cdCluster.totalCount, 1);
    assert.equal(cdCluster.hometownOnlyCount, 1);
    assert.equal(cdCluster.residentCount, 0);

    // 跨城虚线轨迹：王总同时有 上海(work) -> 苏州(home) -> 成都(hometown)
    const anchor = selectPrimaryAnchorForPerson(multiPerson, "smart", dataset);
    const segments = buildPersonTrajectory(anchor);
    assert.equal(segments.length, 2);
    assert.equal(segments[0].from.city, "上海");
    assert.equal(segments[0].to.city, "苏州");
    assert.equal(segments[1].from.city, "苏州");
    assert.equal(segments[1].to.city, "成都");

    // 免 Key 高德 URI 构造
    assert.ok(buildAmapNavigationUri("上海", sh.lng, sh.lat).startsWith("https://uri.amap.com/marker?"));
});

test("v3-Bridge: LvContacts.recordExchange 按 externalRef 幂等写入且支持 openContactPicker", async () => {
    const docA = "20261129000000-br00001";
    const itemA = "20261129000000-bi00001";
    const recordedExchanges: Array<{ externalRef: string; id: string }> = [];
    const bridge = createExternalBridgeApi({
        settings: () => ({
            schemaVersion: 1, notebookId: "20261129000000-nb00001", notebookName: "主", hostDocId: "20261129000000-hd00001",
            avId: "20261129000000-av00001", dbBlockId: "20261129000000-db00001",
            fieldMap: { name: "k1", phone: "k2", wechat: "k3", email: "k4", website: "k5", birthday: "k6", lunarBirthday: "k7", group: "k8", tags: "k9", related: "k10" },
            externalBridgeProfileEnabled: true,
            externalBridgeWriteEnabled: true,
        }),
        guard: () => {},
        lock: (fn) => fn(),
        readRequests: async () => ({ schemaVersion: 1, requests: [] }),
        saveRequests: async () => {},
        people: async () => [{ docId: docA, itemId: itemA, name: "李雷", group: "朋友", tags: [], isLunar: true, lunarLeap: true }],
        search: async () => [],
        reachable: async () => true,
        newRequest: () => { throw new Error("unused"); },
        create: async () => { throw new Error("unused"); },
        event: async () => null,
        record: async () => ({ recorded: true }),
        recordExchange: async (input) => {
            const existing = recordedExchanges.find((e) => e.externalRef === input.externalRef);
            if (existing) {
                return {
                    recorded: false,
                    record: {
                        id: existing.id, personDocId: input.personDocId, kind: "money", direction: "payable",
                        description: input.description, amount: input.amount, currency: "CNY",
                        occurredOn: "2026-11-29", dueOn: "", status: "open", settledOn: "", note: "",
                        externalRef: input.externalRef, createdAt: 1, updatedAt: 1,
                    },
                };
            }
            const id = "20261129000000-ex00001";
            recordedExchanges.push({ externalRef: input.externalRef, id });
            return {
                recorded: true,
                record: {
                    id, personDocId: input.personDocId, kind: "money", direction: "payable",
                    description: input.description, amount: input.amount, currency: "CNY",
                    occurredOn: "2026-11-29", dueOn: "", status: "open", settledOn: "", note: "",
                    externalRef: input.externalRef, createdAt: 1, updatedAt: 1,
                },
            };
        },
        pickContact: async () => ({ docId: docA, itemId: itemA, name: "李雷", group: "朋友", tags: [] }),
    });

    assert.equal(bridge.hasCapability("recordExchange"), true);
    assert.equal(bridge.hasCapability("openContactPicker"), true);
    const person = await bridge.getPerson(docA);
    assert.equal(person?.lunarLeap, true);

    const first = await bridge.recordExchange!({
        personDocId: docA,
        kind: "money",
        direction: "payable",
        description: "随礼婚礼红包",
        amount: 800,
        externalRef: "favor:20261129000000-fv00001",
    });
    assert.equal(first.recorded, true);
    const second = await bridge.recordExchange!({
        personDocId: docA,
        kind: "money",
        direction: "payable",
        description: "随礼婚礼红包",
        amount: 800,
        externalRef: "favor:20261129000000-fv00001",
    });
    assert.equal(second.recorded, false);
    assert.equal(recordedExchanges.length, 1);

    const picked = await bridge.openContactPicker!({ title: "选择往来联系人" });
    assert.equal(picked?.docId, docA);
    void BRIDGE_STORAGE_KEY;
});

test("v3-UI-Clarity: 首页去三重重复、人脉手机导航与地图接入、PersonCard 去虚线占位、详情 3 页签与 CSS 红线全绿", () => {
    const dash = readFileSync(path.join(SRC, "components", "dashboard", "DashboardView.svelte"), "utf8");
    assert.equal(dash.includes("lvct-dash__summary"), false, "首页不应再存在重复的今日关注摘要横幅");
    assert.equal(dash.includes("<FollowUpGroupList"), false, "首页不应再在底部重复平铺 FollowUpGroupList");
    assert.match(dash, /lvct-dash__queue-pills/);
    assert.match(dash, /已微信问候/);
    assert.match(dash, /延后 7 天/);
    assert.match(dash, /lvct-dash__rail-quick/);

    const card = readFileSync(path.join(SRC, "components", "people", "PersonCard.svelte"), "utf8");
    assert.equal(card.includes("lvct-person-card__quick-btn--disabled"), false, "无手机号联系人不得硬渲染 3 个虚线禁用按钮");

    const wb = readFileSync(path.join(SRC, "components", "Workbench.svelte"), "utf8");
    assert.match(wb, /shortLabel:\s*text\("navHome",\s*"今日"\)/);
    assert.match(wb, /shortLabel:\s*text\("navPeople",\s*"人脉"\)/);
    assert.match(wb, /shortLabel:\s*text\("navGraphShort",\s*"图谱"\)/);

    const swipe = readFileSync(path.join(SRC, "shared", "swipe-dismiss.ts"), "utf8");
    assert.ok(swipe.includes(".lvct-map-canvas"), "移动端下拉关闭手势必须豁免离线地图画布");

    const edit = readFileSync(path.join(SRC, "components", "people", "PersonEditDialog.svelte"), "utf8");
    assert.equal(edit.includes("保存组织与称谓"), false, "编辑弹窗不应再保留分裂的独立保存组织按钮");
    assert.equal(edit.includes('style="border-radius: var(--lv-r-pill, 9999px);"'), false, "编辑弹窗不应保留内联 9999px 圆角覆盖");

    const compiled = compileStyleSources();
    assert.equal((compiled.match(/:has\(/g) ?? []).length, 0);
    assert.equal((compiled.match(/(?:^|[,}\s]):root\b/g) ?? []).length, 0);
    for (const m of compiled.matchAll(/blur\(\s*(\d+(?:\.\d+)?)px\s*\)/gi)) {
        assert.ok(Number(m[1]) < 15, `编译后 CSS 禁止出现 blur(${m[1]}px) >= 15px`);
    }
});

test("v3-Service-S2/S3/DocSection: 增量跟进同步保留 blockId + vCard 按号判重 + 合并全资产迁移", async () => {
    const priDoc = "20261129000000-docpri1";
    const secDoc = "20261129000000-docsec1";
    const priItem = "20261129000000-rowpri1";
    const secItem = "20261129000000-rowsec1";
    const fuBlockId = "20261129000000-fu00001";

    const docIals = new Map<string, string>([
        [priDoc, `{: id="${priDoc}"}`],
        [secDoc, `{: id="${secDoc}" custom-lvct-channels="${encodeURIComponent(JSON.stringify([{ id: "sec-c1", type: "phone", label: "工作手机", value: "13900139000" }]))}" custom-lv-locations="${encodeURIComponent(JSON.stringify({ resident: { kind: "resident", cityCode: "320500", cityName: "苏州市" } }))}" custom-lvct-avatar="data:image/png;base64,AAAA" custom-lvct-business-card="data:image/png;base64,BBBB"}`],
    ]);
    const factBlocks = new Map<string, string>([
        [secDoc, `## 谈资与关键事实\n\n- 🚫 [忌口红线] 2026-11-29：不吃辣 <!-- id:f1 -->\n{: id="20261129000000-facsec1" custom-lvct-facts="1"}`],
    ]);
    const channelBlocks = new Map<string, string>();
    const fuBlock = {
        id: fuBlockId,
        root_id: priDoc,
        type: "i",
        subtype: "t",
        ial: `{: id="${fuBlockId}" custom-lvct-followup="fu-keep-1"}`,
        markdown: "- [ ] 保持联系 📅2026-12-01",
    };
    let deleteCalls = 0;
    let updateCalls = 0;
    const setAttrsLog: Array<{ id: string; attrs: Record<string, string> }> = [];
    const rosterRows: any[] = [
        {
            id: priItem,
            cells: [
                { valueType: "block", value: { keyID: "k1", type: "block", block: { id: priDoc, content: "主档案" } } },
                { valueType: "phone", value: { keyID: "k2", type: "phone", phone: { content: "13800138000" } } },
                { valueType: "email", value: { keyID: "k4", type: "email", email: { content: "main@example.com" } } },
            ],
        },
        {
            id: secItem,
            cells: [
                { valueType: "block", value: { keyID: "k1", type: "block", block: { id: secDoc, content: "次档案" } } },
                { valueType: "phone", value: { keyID: "k2", type: "phone", phone: { content: "13900139000" } } },
            ],
        },
    ];

    const siyuanStub = "data:text/javascript," + encodeURIComponent(`
        export function fetchPost(route, body, cb, _t, fail) {
            globalThis.__lvctV3ServiceFetch(route, body).then(cb, fail);
        }
    `);
    const hooks = registerHooks({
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

    (globalThis as any).__lvctV3ServiceFetch = async (route: string, body: any) => {
        const ok = (data: unknown = null) => ({ code: 0, msg: "", data });
        if (route === "/api/query/sql") {
            const stmt = String(body?.stmt || "");
            if (!stmt.includes("WHERE id IN") && !stmt.includes("SELECT ial FROM") && stmt.includes("type = 'd'") && (stmt.includes("LIMIT 1") || stmt.includes("LIMIT 2"))) {
                const m = stmt.match(/id = '([^']+)'/);
                return ok(m ? [{ id: m[1] }] : []);
            }
            if (stmt.includes("custom-lvct-followup=")) {
                return ok([fuBlock]);
            }
            if (stmt.includes(`WHERE id = '${fuBlockId}' AND type = 'i'`)) {
                return ok([fuBlock]);
            }
            if (stmt.includes(`WHERE parent_id = '${fuBlockId}'`)) {
                return ok([{ id: "20261129000000-fupar01", type: "p" }]);
            }
            if (stmt.includes("custom-lvct-facts")) {
                const m = stmt.match(/root_id = '([^']+)'/);
                const md = m ? factBlocks.get(m[1]) : undefined;
                return ok(md ? [{ id: "20261129000000-facblk1", markdown: md, ial: `{: id="20261129000000-facblk1" custom-lvct-facts="1"}` }] : []);
            }
            if (stmt.includes("custom-lvct-channels-section")) {
                const m = stmt.match(/root_id = '([^']+)'/);
                const md = m ? channelBlocks.get(m[1]) : undefined;
                return ok(md ? [{ id: "20261129000000-chblk01", markdown: md, ial: `{: id="20261129000000-chblk01" custom-lvct-channels-section="1"}` }] : []);
            }
            if (stmt.includes("SELECT ial FROM blocks WHERE id =")) {
                const m = stmt.match(/id = '([^']+)'/);
                const ial = m ? docIals.get(m[1]) : undefined;
                return ok(ial ? [{ ial }] : []);
            }
            if (stmt.includes("WHERE id IN")) {
                const data: Array<{ id: string; ial: string; content: string }> = [];
                for (const [id, ial] of docIals.entries()) {
                    if (stmt.includes(id)) data.push({ id, ial, content: id === priDoc ? "主档案" : "次档案" });
                }
                return ok(data);
            }
            return ok([]);
        }
        if (route === "/api/av/renderAttributeView") {
            return ok({
                view: {
                    id: "20261129000000-vw00001",
                    columns: [
                        { id: "k1", name: "姓名", type: "block" },
                        { id: "k2", name: "电话", type: "phone" },
                        { id: "k3", name: "微信", type: "text" },
                        { id: "k4", name: "邮箱", type: "email" },
                        { id: "k5", name: "网址", type: "url" },
                        { id: "k6", name: "生日", type: "date" },
                        { id: "k7", name: "农历生日", type: "checkbox" },
                        { id: "k8", name: "分组", type: "select" },
                        { id: "k9", name: "标签", type: "mSelect" },
                        { id: "k10", name: "相关人物", type: "relation", relation: { avID: "20261129000000-av00001", isTwoWay: true, backKeyID: "k10" } },
                    ],
                    rows: rosterRows,
                    rowCount: rosterRows.length,
                },
            });
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            const blockIDs: Record<string, string> = {};
            for (const row of rosterRows) {
                const docId = row.cells[0]?.value?.block?.id;
                if (docId) blockIDs[docId] = row.id;
            }
            return ok(blockIDs);
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            const removed = new Set(body?.srcIDs || []);
            for (let i = rosterRows.length - 1; i >= 0; i--) {
                if (removed.has(rosterRows[i].id)) rosterRows.splice(i, 1);
            }
            return ok(null);
        }
        if (route === "/api/attr/setBlockAttrs") {
            const id = String(body?.id || "");
            const attrs = (body?.attrs || {}) as Record<string, string>;
            setAttrsLog.push({ id, attrs });
            let cur = docIals.get(id) || `{: id="${id}"}`;
            for (const [k, v] of Object.entries(attrs)) {
                cur = cur.replace(new RegExp(`\\s${k}="[^"]*"`, "g"), "");
                cur = cur.replace(/\}$/, ` ${k}="${v}"}`);
            }
            docIals.set(id, cur);
            return ok(null);
        }
        if (route === "/api/block/insertBlock") {
            const raw = String(body?.data || "");
            if (raw.includes("custom-lvct-facts")) {
                factBlocks.set(String(body?.parentID), raw);
            }
            if (raw.includes("custom-lvct-channels-section")) {
                channelBlocks.set(String(body?.parentID), raw);
            }
            return ok([{ doOperations: [{ id: "20261129000000-ins0001", action: "insert" }] }]);
        }
        if (route === "/api/block/deleteBlock") {
            deleteCalls += 1;
            return ok(null);
        }
        if (route === "/api/block/updateBlock") {
            updateCalls += 1;
            fuBlock.markdown = "- [ ] 回访新标题 📅2026-12-05";
            return ok(null);
        }
        return ok(null);
    };

    try {
        const { syncFollowUpsDocSection } = await import("../src/services/doc-section.ts");
        const { buildVcfImportPlan } = await import("../src/services/vcard.ts");
        const { executeContactMerge } = await import("../src/services/duplicate-merge.ts");
        const { buildDefaultMergePlan } = await import("../src/domain/duplicate-merge.ts");
        const { SETTINGS_STORAGE_KEY } = await import("../src/domain/model.ts");
        const { FOLLOW_UP_STORAGE_KEY } = await import("../src/data/followups.ts");
        const { invalidateRoster } = await import("../src/services/roster.ts");

        const settings = {
            schemaVersion: 1,
            notebookId: "20261129000000-nb00001",
            notebookName: "测试",
            hostDocId: "20261129000000-hd00001",
            avId: "20261129000000-av00001",
            dbBlockId: "20261129000000-db00001",
            initializedAt: "2026-11-29T00:00:00Z",
            fieldMap: {
                name: "k1", phone: "k2", wechat: "k3", email: "k4", website: "k5",
                birthday: "k6", lunarBirthday: "k7", group: "k8", tags: "k9", related: "k10",
            },
        };
        const storeMap = new Map<string, unknown>([
            [SETTINGS_STORAGE_KEY, settings],
            [FOLLOW_UP_STORAGE_KEY, {
                schemaVersion: 1,
                items: [{
                    id: "fu-keep-1",
                    personDocId: priDoc,
                    title: "回访新标题",
                    dueDate: "2026-12-05",
                    status: "open",
                    docBlockId: fuBlockId,
                    createdAt: 1,
                    updatedAt: 2,
                }],
            }],
        ]);
        const mockPlugin = {
            loadData: async (k: string) => storeMap.get(k) ?? null,
            saveData: async (k: string, v: unknown) => { storeMap.set(k, v); },
        } as any;

        // 1. 增量同步跟进任务：不删原有 blockId
        await syncFollowUpsDocSection(mockPlugin, priDoc, "主档案", { strict: true });
        assert.equal(deleteCalls, 0, "增量同步绝不得删除已有原生跟进任务块");
        assert.equal(updateCalls, 1, "应原地 updateBlock 保留原 blockId");

        // 2. vCard 导入按 +86 号码与邮箱判重（不同名也识别为疑似同一人）
        invalidateRoster();
        const vcfInput = [
            "BEGIN:VCARD",
            "VERSION:3.0",
            "FN:主档案(备注名)",
            "TEL;TYPE=CELL:+86 138 0013 8000",
            "END:VCARD",
            "BEGIN:VCARD",
            "VERSION:3.0",
            "FN:另一叫法",
            "EMAIL;TYPE=INTERNET:MAIN@EXAMPLE.COM",
            "END:VCARD",
        ].join("\r\n");
        const plans = await buildVcfImportPlan(settings, vcfInput);
        assert.equal(plans.length, 2);
        assert.equal(plans[0].duplicate, true);
        assert.match(plans[0].duplicateReason ?? "", /同号不同名/);
        assert.equal(plans[0].existingCandidates?.[0]?.docId, priDoc);
        assert.equal(plans[1].duplicate, true);
        assert.match(plans[1].duplicateReason ?? "", /同邮箱/);

        // 3. 联系人合并完整迁移次人物 IAL/文档资产（channels / locations / facts / avatar / business-card）
        const priSummary = makePerson({ docId: priDoc, itemId: priItem, name: "主档案", phone: "13800138000", email: "main@example.com" });
        const secSummary = makePerson({ docId: secDoc, itemId: secItem, name: "次档案", phone: "13900139000" });
        const mergePlan = buildDefaultMergePlan(priSummary, secSummary);
        const mergeResult = await executeContactMerge(mockPlugin, settings, mergePlan);
        assert.ok(mergeResult.migrated.channels >= 1, "应迁移次人物副号渠道");
        assert.ok(mergeResult.migrated.locations >= 1, "应迁移次人物常住地");
        assert.ok(mergeResult.migrated.facts >= 1, "应迁移次人物文档事实要点");
        assert.equal(mergeResult.migrated.avatar, 1, "应迁移次人物头像");
        assert.equal(mergeResult.migrated.businessCard, 1, "应迁移次人物名片");
        assert.ok(docIals.get(priDoc)?.includes("custom-lvct-channels="));
        assert.ok(docIals.get(priDoc)?.includes("custom-lv-locations="));
        assert.ok(factBlocks.get(priDoc)?.includes("不吃辣"));
        assert.ok(setAttrsLog.some((entry) => entry.id === priDoc && entry.attrs["custom-lvct-avatar"] === "data:image/png;base64,AAAA"));
    } finally {
        hooks.deregister();
        Reflect.deleteProperty(globalThis, "__lvctV3ServiceFetch");
    }
});

test("v3-Neon-Walkthrough-Fixes (4P1+3P2): 城市专题/Lute 写后核验、首页行动列宽、移动4等分、罗盘抑制、地图浅暗对比、bridge版本与3页签E2E", async () => {
    const { buildCityTopicSectionMarkdown } = await import("../src/domain/city-topic.ts");
    const { PLUGIN_VERSION } = await import("../src/domain/model.ts");

    // P1-1: buildCityTopicSectionMarkdown 标题后自带空行，对齐 SiYuan Lute 规范
    const cityMd = buildCityTopicSectionMarkdown({
        city: "上海",
        generatedDate: "2026-11-29",
        contacts: [makePerson({ docId: "20261129095253-5x4j2tn", name: "王浩然", phone: "13800138000", group: "同事" })],
        organizations: [{ name: "测试集团", docId: "20261129095250-org0001" }],
    });
    assert.ok(cityMd.includes("## 城市人脉网络\n\n> "));
    assert.ok(cityMd.includes("### 常驻与同城好友\n\n- "));
    assert.ok(cityMd.includes("### 关联组织与机构\n\n- "));

    // P1-1: Lute 落盘等价规范化（标题空行、#tag#、<!-- id:... -->、\*(主)\*）可通过且篡改必拒
    const siyuanStub = "data:text/javascript," + encodeURIComponent(`
        export function fetchPost(route, body, cb, _t, fail) {
            globalThis.__lvctV3ServiceFetch(route, body).then(cb, fail);
        }
    `);
    const hooks = registerHooks({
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
    let currentReadback = "";
    const attrsWrites: Array<{ id: string; attrs: Record<string, string> }> = [];
    (globalThis as any).__lvctV3ServiceFetch = async (route: string, body: any) => {
        const ok = (data: unknown = null) => ({ code: 0, msg: "", data });
        if (route === "/api/query/sql") {
            const stmt = String(body?.stmt || "");
            if (stmt.includes("type = 'd'") && stmt.includes("LIMIT 1")) return ok([{ id: "20261129000000-citydoc" }]);
            if (stmt.includes("custom-lvct-city=")) return ok([]);
            return ok(currentReadback ? [{ id: "20261129000000-sblk001", markdown: currentReadback }] : []);
        }
        if (route === "/api/filetree/createDocWithMd") return ok("20261129000000-citydoc");
        if (route === "/api/attr/setBlockAttrs") {
            attrsWrites.push({ id: String(body?.id || ""), attrs: body?.attrs || {} });
            return ok(null);
        }
        if (route === "/api/block/insertBlock") {
            // 模拟 SiYuan Lute 落盘：超级块外层无 IAL，#tag 转 #tag#，去除 <!-- id:... -->，\* 转义
            const raw = String(body?.data || "").replace(/\n\{:[^\n]*\}\s*$/, "");
            currentReadback = raw
                .replace(/<!--\s*id:[a-zA-Z0-9_-]+\s*-->/g, "")
                .replace(/#同事/g, "#同事#")
                .replace(/\*\(主\)\*/g, "\\*(主)\\*");
            return ok([{ doOperations: [{ id: "20261129000000-sblk001", action: "insert" }] }]);
        }
        return ok(null);
    };
    try {
        const { upsertMarkedBlock, normalizeLuteComparableMarkdown } = await import("../src/api/blocks.ts");
        const { syncCityTopicDocument } = await import("../src/services/city-topic.ts");
        assert.notEqual(
            normalizeLuteComparableMarkdown("**相关人物**：甲"),
            normalizeLuteComparableMarkdown("**相关人物**：乙"),
        );
        await upsertMarkedBlock(
            "20261129000000-citydoc",
            "custom-lvct-channels-section",
            "## 📞 通讯与联系方式\n\n- 📱 **手机号**：13800138000 *(主)* <!-- id:ch1 -->\n- 🏷️ **分组**：#同事",
        );
        currentReadback = "";
        const syncRes = await syncCityTopicDocument({
            notebookId: "20261129000000-nb00001",
            city: "上海",
            contacts: [makePerson({ docId: "20261129095253-5x4j2tn", name: "王浩然", phone: "13800138000", group: "同事" })],
        });
        assert.equal(syncRes?.docId, "20261129000000-citydoc");
        assert.ok(attrsWrites.some((w) => w.attrs["custom-lvct-city"] === "上海"));
    } finally {
        hooks.deregister();
        Reflect.deleteProperty(globalThis, "__lvctV3ServiceFetch");
    }

    const mapSvelte = readFileSync(path.join(SRC, "components", "people", "OfflineContactsMap.svelte"), "utf8");
    assert.match(mapSvelte, /actionError\s*=\s*tr\("offlineMapSyncCityIncomplete", "同步城市专题/);
    assert.match(mapSvelte, /paint-order="stroke"/);

    // P1-2 & P1-3 & P1-4 & P2-1 & P2-3: CSS 与组件/脚本契约核验
    const indexScss = readStyleSources();
    assert.match(indexScss, /\.lvct-dash__action-row\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)\s*auto\s*44px;/);
    assert.match(indexScss, /\.lvct-workbench\[data-narrow="true"\]\s*\.lvct-workbench__nav\s*\{[\s\S]*?grid-template-columns:\s*repeat\(4,\s*minmax\(50px,\s*1fr\)\)/);
    assert.match(indexScss, /\.lvct-detail__section-label-row\s*\{[\s\S]*?flex-wrap:\s*wrap;/);
    assert.match(indexScss, /\.lvct-detail__link-action\s*\{[\s\S]*?white-space:\s*nowrap;/);
    assert.match(indexScss, /\.lvct-offline-map__drawer-head\s*\{[\s\S]*?flex-shrink:\s*0;/);
    assert.match(indexScss, /\.lvct-offline-map__drawer-actions\s*\{[\s\S]*?flex-shrink:\s*0;/);
    assert.match(indexScss, /\.lvct-offline-map__doc-links\s*\{[\s\S]*?flex-shrink:\s*0;/);
    assert.match(indexScss, /\.b3-dialog\.lvct-dialog-host\s*\{[\s\S]{0,160}?z-index:\s*var\(--lvct-z-dialog,\s*100\)\s*!important;/);

    const tokensScss = readFileSync(path.join(SRC, "style", "_tokens.scss"), "utf8");
    assert.equal((tokensScss.match(/--lvct-map-land:/g) ?? []).length >= 2, true);
    assert.equal((tokensScss.match(/--lvct-map-stroke:/g) ?? []).length >= 2, true);

    const wb = readFileSync(path.join(SRC, "components", "Workbench.svelte"), "utf8");
    const dlg = readFileSync(path.join(SRC, "libs", "dialog.ts"), "utf8");
    const coord = readFileSync(path.join(SRC, "panels", "ui-coordinator.ts"), "utf8");
    assert.match(wb, /lvLaunchpadMobileEntry[\s\S]*lv-entry-suppressed/);
    assert.match(dlg, /lvLaunchpadMobileEntry[\s\S]*lv-entry-suppressed/);
    assert.match(coord, /lvLaunchpadMobileEntry[\s\S]*lv-entry-suppressed/);

    // P2-2: external-bridge 在 SiYuan Plugin 无 manifest 时回退 PLUGIN_VERSION
    const bridgeEntry = readFileSync(path.join(SRC, "bridge", "external-bridge.ts"), "utf8");
    assert.match(bridgeEntry, /:\s*PLUGIN_VERSION;/);
    const bridgeSvc = readFileSync(path.join(SRC, "services", "external-bridge.ts"), "utf8");
    assert.match(bridgeSvc, /LVCONTACTS_BRIDGE_VERSION\s*=\s*PLUGIN_VERSION;/);
    const packageVersion = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
    assert.equal(PLUGIN_VERSION, packageVersion, "PLUGIN_VERSION 应动态对齐 package.json.version");

    // P2-3: e2e-isolated.mjs 对齐 3 页签
    const e2eScript = readFileSync(path.join(ROOT, "scripts", "e2e", "e2e-isolated.mjs"), "utf8");
    assert.match(e2eScript, /\["lvct-detail-tab-overview",\s*"lvct-detail-tab-activity",\s*"lvct-detail-tab-records"\]/);
});

void LUNAR_BIRTHDAY_ATTR;

test("T-W1-06 merge snapshot: SettingsView 7 天撤销入口与 facade 暴露静态守卫", () => {
    const settingsSrc = readFileSync(path.join(SRC, "components", "SettingsView.svelte"), "utf8");
    assert.match(settingsSrc, /data-testid="data-merge-undo-section"/);
    assert.match(settingsSrc, /facade\.listContactMergeUndos/);
    assert.match(settingsSrc, /facade\.undoContactMerge/);
    assert.match(settingsSrc, /合并撤销（7 天内）/);
    assert.match(settingsSrc, /mergeUndoConfirmTitle/);
    const facadeSrc = readFileSync(path.join(SRC, "services", "contact-facade-methods.ts"), "utf8");
    assert.match(facadeSrc, /async listContactMergeUndos/);
    assert.match(facadeSrc, /async undoContactMerge/);
    const typesSrc = readFileSync(path.join(SRC, "types.ts"), "utf8");
    assert.match(typesSrc, /listContactMergeUndos\?/);
    assert.match(typesSrc, /undoContactMerge\?/);
    const dupSrc = readFileSync(path.join(SRC, "services", "duplicate-merge.ts"), "utf8");
    assert.match(dupSrc, /captureContactMergeSnapshot/);
    assert.match(dupSrc, /rollbackMergeSnapshot/);
    assert.match(dupSrc, /markMergeSnapshotCommitted/);
});
