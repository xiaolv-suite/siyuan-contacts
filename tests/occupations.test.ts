import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import {
    OCCUPATIONS_ATTR,
    collectOccupationUsage,
    formatOccupationLabel,
    formatOccupationsText,
    isValidOccupationDictionary,
    lookupDictionaryKind,
    matchesOccupationFilter,
    normalizeOccupationDictionary,
    normalizePersonOccupations,
    parseOccupationQuickInput,
    parseOccupationsAttr,
    rankOccupationSuggestions,
    serializeOccupationsAttr,
    validatePersonOccupations,
    type PersonOccupation,
} from "../src/domain/occupations.ts";
import { exportContactsToCsv, generateCsvTemplate, parseCsvContacts } from "../src/domain/csv-contacts.ts";
import { matchesContactQuery } from "../src/domain/contact-search.ts";
import { applyPeopleFilters, extraFilterChips, isExtraFilterActive, type PeopleFilterState } from "../src/domain/people-filters.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import { validateContactExtendedDraft, type ContactExtendedDraft } from "../src/domain/contact-create.ts";
import { normalizeSavedViews } from "../src/domain/saved-views.ts";
import { loadOccupationDictionary, resetOccupationDictionaryLoaderForTest } from "../src/services/occupation-dictionary-loader.ts";

function summary(partial: Partial<ContactSummary>): ContactSummary {
    return {
        docId: "doc", itemId: "item", name: "测试", phone: "", email: "", wechat: "", website: "",
        birthday: "", isLunar: false, group: "", tags: [], relatedItemIds: [], ...partial,
    };
}

test("职业／技能专长：校验、归一、去重、保序与 IAL 序列化往返", () => {
    const items: PersonOccupation[] = [
        { name: "泥瓦工", kind: "job", level: "main" },
        { name: "电工", kind: "skill", level: "know", note: "家装电路" },
        { name: " 泥瓦工 ", kind: "job", level: "expert" }, // 同 kind+name 重复 → 去重保留首个
        { name: "Photographer", kind: "job" },
        { name: "photographer", kind: "job" }, // 英文去重（忽略大小写）
        { name: "摄影", kind: "skill", level: "skilled" },
    ];
    const normalized = normalizePersonOccupations(items);
    assert.deepEqual(normalized, [
        { name: "泥瓦工", kind: "job", level: "main" },
        { name: "电工", kind: "skill", level: "know", note: "家装电路" },
        { name: "Photographer", kind: "job" },
        { name: "摄影", kind: "skill", level: "skilled" },
    ]);
    const attr = serializeOccupationsAttr(normalized);
    assert.ok(attr.length > 0);
    assert.ok(!attr.includes('"'), "URL 编码后的 IAL 属性不含引号");
    assert.deepEqual(parseOccupationsAttr(attr), normalized);
    // 属性在 IAL 中被 HTML 转义也能读回
    assert.deepEqual(parseOccupationsAttr(attr.replace(/&/g, "&amp;")), normalized);
    // 空列表序列化为空串，解析回空
    assert.equal(serializeOccupationsAttr([]), "");
    assert.deepEqual(parseOccupationsAttr(""), []);
    assert.deepEqual(parseOccupationsAttr("not-json"), []);
    assert.deepEqual(parseOccupationsAttr(encodeURIComponent(JSON.stringify({ schemaVersion: 2, items }))), []);
    // 容错读取：非法 level 丢弃、超长截断、最多 20 条
    const tolerant = parseOccupationsAttr(encodeURIComponent(JSON.stringify({
        schemaVersion: 1,
        items: [
            { name: "A".repeat(40), kind: "weird", level: "bogus", note: "n".repeat(200) },
            ...Array.from({ length: 25 }, (_, i) => ({ name: `技能${i}`, kind: "skill" })),
        ],
    })));
    assert.equal(tolerant.length, 20);
    assert.equal(tolerant[0].name.length, 30);
    assert.equal(tolerant[0].kind, "job");
    assert.equal(tolerant[0].level, undefined);
    assert.equal(tolerant[0].note?.length, 120);
});

test("职业／技能专长：写前校验拦截空名、超长、非法枚举、重复与超量", () => {
    assert.deepEqual(validatePersonOccupations([{ name: "泥瓦工", kind: "job", level: "main" }]), []);
    assert.ok(validatePersonOccupations("bad").length > 0);
    assert.ok(validatePersonOccupations(Array.from({ length: 21 }, (_, i) => ({ name: `职业${i}`, kind: "job" }))).some((e) => e.includes("最多 20")));
    assert.ok(validatePersonOccupations([{ name: "", kind: "job" }]).length > 0);
    assert.ok(validatePersonOccupations([{ name: "x".repeat(31), kind: "job" }]).some((e) => e.includes("30")));
    assert.ok(validatePersonOccupations([{ name: "a\nb", kind: "job" }]).some((e) => e.includes("单行")));
    assert.ok(validatePersonOccupations([{ name: "电工", kind: "boss" }]).some((e) => e.includes("类型")));
    assert.ok(validatePersonOccupations([{ name: "电工", kind: "job", level: "god" }]).some((e) => e.includes("主次")));
    assert.ok(validatePersonOccupations([{ name: "电工", kind: "job", note: "n".repeat(121) }]).some((e) => e.includes("备注")));
    assert.ok(validatePersonOccupations([{ name: "电工", kind: "job" }, { name: " 电工 ", kind: "job" }]).some((e) => e.includes("重复")));
    // 同名但类型不同不算重复
    assert.deepEqual(validatePersonOccupations([{ name: "电工", kind: "job" }, { name: "电工", kind: "skill" }]), []);
});

test("快捷输入：顿号/逗号分隔、「泥瓦工（主）」「电工（会）」、前缀与词库类型", () => {
    const parsed = parseOccupationQuickInput("泥瓦工（主）、电工（会）, 水泥销售");
    assert.deepEqual(parsed.errors, []);
    assert.deepEqual(parsed.items, [
        { name: "泥瓦工", kind: "job", level: "main" },
        { name: "电工", kind: "job", level: "know" },
        { name: "水泥销售", kind: "job" },
    ]);
    // 词库类型：命中 skill 时默认归技能
    const withDict = parseOccupationQuickInput("摄影（熟练）、泥瓦工（主）", (name) => name === "摄影" ? "skill" : undefined);
    assert.deepEqual(withDict.items, [
        { name: "摄影", kind: "skill", level: "skilled" },
        { name: "泥瓦工", kind: "job", level: "main" },
    ]);
    // 显式类型前缀（CSV 导出格式）优先于词库
    const prefixed = parseOccupationQuickInput("职业:泥瓦工（主）、技能:摄影（熟练）、技能专长:开锁（精通）", () => "job");
    assert.deepEqual(prefixed.items, [
        { name: "泥瓦工", kind: "job", level: "main" },
        { name: "摄影", kind: "skill", level: "skilled" },
        { name: "开锁", kind: "skill", level: "expert" },
    ]);
    // 去重 + 超量/超长报错
    const dup = parseOccupationQuickInput("电工（会）、电工（主）");
    assert.equal(dup.items.length, 1);
    assert.equal(dup.items[0].level, "know");
    assert.ok(parseOccupationQuickInput("x".repeat(31)).errors.length > 0);
    const many = Array.from({ length: 21 }, (_, i) => `职业${i}`).join("、");
    assert.ok(parseOccupationQuickInput(many).errors.some((e) => e.includes("最多 20")));
    assert.equal(parseOccupationQuickInput("").items.length, 0);
});

test("展示/导出/导入：职业标签、CSV 模板与导出列、CSV 往返保留类型和主次", () => {
    assert.equal(formatOccupationLabel({ name: "泥瓦工", level: "main" }), "泥瓦工（主）");
    assert.equal(formatOccupationLabel({ name: "摄影" }), "摄影");
    const text = formatOccupationsText([
        { name: "泥瓦工", kind: "job", level: "main" },
        { name: "摄影", kind: "skill", level: "skilled" },
    ]);
    assert.equal(text, "职业:泥瓦工（主）、技能:摄影（熟练）");
    assert.deepEqual(parseOccupationQuickInput(text).items, [
        { name: "泥瓦工", kind: "job", level: "main" },
        { name: "摄影", kind: "skill", level: "skilled" },
    ]);
    const template = generateCsvTemplate();
    assert.ok(template.includes("职业/技能"));
    const templateContacts = parseCsvContacts(template);
    assert.equal(templateContacts[0].occupationText, "职业:投资经理（主）、技能:财务分析（熟练）");
    assert.ok(templateContacts[1].occupationText?.includes("电工（会）"));

    const people = [
        summary({ name: "师傅甲", occupations: [{ name: "泥瓦工", kind: "job", level: "main" }, { name: "电工", kind: "skill", level: "know" }] }),
        summary({ name: "师傅乙", occupations: [{ name: "杀猪匠", kind: "job", level: "main" }] }),
    ];
    const csv = exportContactsToCsv(people);
    assert.ok(csv.includes("职业/技能"));
    assert.ok(csv.includes("职业:泥瓦工（主）、技能:电工（会）"));
    const parsedBack = parseCsvContacts(csv);
    assert.equal(parsedBack[0].occupationText, "职业:泥瓦工（主）、技能:电工（会）");
    assert.equal(parsedBack[1].occupationText, "职业:杀猪匠（主）");
});

test("名册派生统计、筛选（any/all）、搜索（中文/拼音首字母/级别/备注）", () => {
    const p1 = summary({ docId: "d1", name: "甲", occupations: [{ name: "泥瓦工", kind: "job", level: "main" }, { name: "电工", kind: "skill", level: "know" }] });
    const p2 = summary({ docId: "d2", name: "乙", occupations: [{ name: "泥瓦工", kind: "job", level: "side", note: "会贴瓷砖" }, { name: "泥瓦工", kind: "job" }] });
    const p3 = summary({ docId: "d3", name: "丙", occupations: [{ name: "杀猪匠", kind: "job", level: "main" }] });
    const p4 = summary({ docId: "d4", name: "丁" });
    const usage = collectOccupationUsage([p1, p2, p3, p4]);
    assert.equal(usage.find((u) => u.name === "泥瓦工" && u.kind === "job")?.count, 2);
    assert.equal(usage[0].name, "泥瓦工");
    assert.equal(usage.find((u) => u.name === "电工" && u.kind === "skill")?.count, 1);

    const base: PeopleFilterState = { tagMatch: "all", recentFrom: "", recentTo: "", neverContacted: false, profileGap: "", occupation: [], occupationMatch: "all" };
    const recent = {};
    assert.equal(applyPeopleFilters([p1, p2, p3, p4], recent, { ...base, occupation: ["泥瓦工"] }).length, 2);
    assert.equal(applyPeopleFilters([p1, p2, p3, p4], recent, { ...base, occupation: ["泥瓦工", "电工"], occupationMatch: "all" }).length, 1);
    assert.equal(applyPeopleFilters([p1, p2, p3, p4], recent, { ...base, occupation: ["泥瓦工", "杀猪匠"], occupationMatch: "any" }).length, 3);
    assert.equal(applyPeopleFilters([p1, p2], recent, { ...base, occupation: ["贴瓷砖"] }).length, 1, "备注可被筛选命中");
    assert.equal(isExtraFilterActive({ ...base, occupation: ["泥瓦工"] }), true);
    assert.deepEqual(extraFilterChips({ ...base, occupation: ["泥瓦工"] }).map((c) => c.key), ["occupation"]);
    assert.equal(matchesOccupationFilter(p1, ["  "]), true);

    assert.equal(matchesContactQuery(p1, "泥瓦"), true);
    assert.equal(matchesContactQuery(p1, "nwg"), true, "拼音首字母 nwg 命中 泥瓦工");
    assert.equal(matchesContactQuery(p1, "会"), true, "级别标签: 电工（会）");
    assert.equal(matchesContactQuery(p1, "家装"), false);
    assert.equal(matchesContactQuery(p2, "贴瓷砖"), true, "备注可搜索");
    assert.equal(matchesContactQuery(p3, "杀猪匠"), true);
    assert.equal(matchesContactQuery(p4, "泥瓦工"), false);
});

test("内置词库文件：200–400 条、格式有效、覆盖蓝领与常见职业/技能", () => {
    const raw = JSON.parse(fs.readFileSync("public/lvct-occupations.json", "utf8"));
    assert.equal(isValidOccupationDictionary(raw), true);
    const dict = normalizeOccupationDictionary(raw);
    assert.ok(dict.items.length >= 200 && dict.items.length <= 400, `count=${dict.items.length}`);
    assert.equal(OCCUPATIONS_ATTR, "custom-lv-occupations");
    for (const name of ["泥瓦工", "瓦工", "木工", "水电工", "电工", "油漆工", "水泥销售", "建材销售", "杀猪匠", "屠户", "肉贩", "厨师", "月嫂", "保洁", "司机", "理发师", "裁缝", "果农", "养殖户", "软件工程师", "产品经理", "平面设计师", "投资经理", "律师", "医生", "教师"]) {
        assert.ok(dict.items.some((i) => i.name === name || i.aliases?.includes(name)), `missing ${name}`);
    }
    assert.equal(lookupDictionaryKind(dict, "瓦工"), "job");
    assert.equal(lookupDictionaryKind(dict, "摄影"), "skill");
    assert.equal(lookupDictionaryKind(dict, "贴瓷砖"), "skill");
    assert.equal(lookupDictionaryKind(dict, "不存在的职业"), undefined);
});

test("联想排序：本人最近 → 名册已用词（人数）→ 词库；别名/类别/拼音首字母可命中", () => {
    const dict = normalizeOccupationDictionary({
        version: 1,
        items: [
            { name: "泥瓦工", kind: "job", category: "建筑装修", aliases: ["瓦工", "泥工"] },
            { name: "摄影", kind: "skill", category: "文化艺术" },
            { name: "电工", kind: "job", category: "建筑装修" },
        ],
    }).items;
    const usage = collectOccupationUsage([
        summary({ occupations: [{ name: "电工", kind: "job" }] }),
        summary({ occupations: [{ name: "电工", kind: "job" }] }),
        summary({ occupations: [{ name: "泥瓦工", kind: "job" }] }),
    ]);
    const recent = [{ name: "水泥销售", kind: "job" as const }];
    const list = rankOccupationSuggestions("", { recent, usage, dictionary: dict });
    assert.deepEqual(list.map((s) => `${s.source}:${s.name}`), ["recent:水泥销售", "roster:电工", "roster:泥瓦工", "dictionary:摄影"]);
    // 别名与拼音首字母
    assert.equal(rankOccupationSuggestions("瓦工", { dictionary: dict })[0]?.name, "泥瓦工");
    assert.equal(rankOccupationSuggestions("nwg", { dictionary: dict })[0]?.name, "泥瓦工");
    assert.equal(rankOccupationSuggestions("摄影", { dictionary: dict })[0]?.kind, "skill");
    // 类别匹配
    assert.deepEqual(rankOccupationSuggestions("建筑", { dictionary: dict }).map((s) => s.name), ["泥瓦工", "电工"]);
    // 同名去重：名册已有则不重复出词库项
    assert.equal(rankOccupationSuggestions("电工", { usage, dictionary: dict }).filter((s) => s.name === "电工").length, 1);
});

test("新建扩展资料校验与保存视图：职业快捷输入错误前移；保存视图保留职业筛选", () => {
    const base: ContactExtendedDraft = {
        orgMemberships: [], orgDocId: "", orgDepartment: "", orgTitle: "", orgJoinedOn: "", orgAffiliationKind: "unspecified",
        aliases: "", relationshipLabels: "", note: "",
    };
    assert.deepEqual(validateContactExtendedDraft({ ...base, occupations: "泥瓦工（主）、电工（会）" }), []);
    assert.deepEqual(validateContactExtendedDraft({ ...base, occupations: "" }), []);
    const tooLong = validateContactExtendedDraft({ ...base, occupations: "x".repeat(31) });
    assert.ok(tooLong.some((e) => e.includes("职业／技能专长")));
    const tooMany = validateContactExtendedDraft({ ...base, occupations: Array.from({ length: 21 }, (_, i) => `职业${i}`).join("、") });
    assert.ok(tooMany.some((e) => e.includes("最多 20")));

    const views = normalizeSavedViews([{
        id: "v1", name: "电工师傅",
        query: {
            search: "", group: "", tags: [], tagMatch: "all", recentFrom: "", recentTo: "", neverContacted: false, sort: "name",
            occupation: [" 电工 ", "泥瓦工", "电工"], occupationMatch: "any",
        },
    }]);
    assert.equal(views.length, 1);
    assert.deepEqual(views[0].query.occupation, ["电工", "泥瓦工"]);
    assert.equal(views[0].query.occupationMatch, "any");
    const legacy = normalizeSavedViews([{
        id: "v2", name: "旧视图",
        query: { search: "", group: "", tags: [], tagMatch: "all", recentFrom: "", recentTo: "", neverContacted: false, sort: "name" },
    }]);
    assert.equal(legacy[0].query.occupation, undefined);
});

test("词库懒加载器：成功缓存、无效数据报错、可重置", async () => {
    resetOccupationDictionaryLoaderForTest();
    let calls = 0;
    const fetched = await loadOccupationDictionary(async (urls) => {
        calls += 1;
        assert.ok(urls.some((u) => u.endsWith("lvct-occupations.json")));
        return { version: 1, items: [{ name: "泥瓦工", kind: "job", category: "建筑装修" }] };
    });
    assert.equal(fetched.items.length, 1);
    await loadOccupationDictionary(async () => { throw new Error("should not refetch"); });
    assert.equal(calls, 1);
    resetOccupationDictionaryLoaderForTest();
    await assert.rejects(() => loadOccupationDictionary(async () => ({ version: 2, items: [] })), /格式无效/);
    resetOccupationDictionaryLoaderForTest();
    await assert.rejects(() => loadOccupationDictionary(async () => ({ version: 1, items: [] })), /为空或格式无效/);
    resetOccupationDictionaryLoaderForTest();
});
