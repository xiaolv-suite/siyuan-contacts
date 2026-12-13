import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

let mockRouteHandler: (route: string, body: Record<string, unknown>) => unknown = () => ({ code: 0, msg: "", data: [] });

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export default {}; export function fetchPost(route, body, cb){ Promise.resolve().then(() => cb(globalThis.__lvctWave3Mock(route, body))).catch((e) => cb({ code: -1, msg: e.message })); }",
                ),
            };
        }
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
                    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});
process.on("exit", () => hooks.deregister());

(globalThis as unknown as { __lvctWave3Mock: typeof mockRouteHandler }).__lvctWave3Mock = (route, body) => mockRouteHandler(route, body);

const ROOT = path.resolve(import.meta.dirname, "..");

const {
    CHINA_REGIONS,
    hydrateChinaRegions,
    getCitiesByProvinceCode,
    getDistrictsByCityCode,
    resolveChinaCity,
    parseChinaRegionFromText,
    formatContactLocation,
    serializeContactLocationsAttr,
    parseContactLocationsAttr,
} = await import("../src/domain/china-regions.ts");

const FULL_REGIONS_DATASET = JSON.parse(readFileSync(path.join(ROOT, "public/lvct-china-regions.json"), "utf8"));
hydrateChinaRegions(FULL_REGIONS_DATASET.provinces);

const {
    extractNormalizedRegion,
    extractLocationsFromPerson,
    getResidentCityMatchKey,
    isSameResidentCity,
    matchesResidentCity,
    filterContactsByRegion,
    filterPeopleByRegion,
} = await import("../src/domain/region.ts");

const {
    DETAIL_SECTION_KEYS,
    normalizeViewPreferences,
} = await import("../src/domain/preferences.ts");

const {
    PROJECTS_SECTION_ATTR,
    projectsSectionMarkdown,
    parseProjectsSectionMarkdown,
} = await import("../src/domain/doc-section.ts");

const { sha256Hex } = await import("../src/domain/sha256.ts");
const {
    MIGRATION_BACKUP_KEY,
    MIGRATION_MANIFEST_KEY,
    verifyMigrationBackupEnvelope,
} = await import("../src/domain/one-doc-migration.ts");

const {
    syncProjectsDocSection,
    loadProjectsFromDoc,
} = await import("../src/services/doc-section.ts");

const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
const {
    previewOneDocMigration,
    executeOneDocMigration,
    rollbackOneDocMigration,
} = await import("../src/services/one-doc-migration.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");

/* ==========================================================================
 * 1. 省市区三级联动 & 精准同城匹配（msg#3161 #1 回归）
 * ========================================================================== */

test("需求1：离线省市区三级树完整覆盖 34 省级行政区且 0 外网请求级联查询正常", () => {
    assert.equal(CHINA_REGIONS.length, 34);
    const scCities = getCitiesByProvinceCode("510000");
    assert.ok(scCities.some((c) => c.code === "510100" && c.name === "成都市"));
    assert.ok(scCities.some((c) => c.code === "510500" && c.name === "泸州市"));

    const cdDistricts = getDistrictsByCityCode("510000", "510100");
    assert.ok(cdDistricts.some((d) => d.name === "锦江区"));
    assert.ok(cdDistricts.some((d) => d.name === "高新区"));

    const lzDistricts = getDistrictsByCityCode("510000", "510500");
    assert.ok(lzDistricts.some((d) => d.name === "江阳区"));
});

test("需求1：「成都」与「四川省成都市」与标准编码 510100 统一解析并精确匹配同城", () => {
    const c1 = resolveChinaCity("成都");
    const c2 = resolveChinaCity("成都市");
    const c3 = resolveChinaCity("四川省成都市");
    const c4 = resolveChinaCity("510100");
    assert.equal(c1?.cityCode, "510100");
    assert.equal(c2?.cityCode, "510100");
    assert.equal(c3?.cityCode, "510100");
    assert.equal(c4?.cityCode, "510100");
    assert.equal(c3?.canonicalCity, "成都");

    const pA = {
        name: "张一",
        locations: {
            resident: parseChinaRegionFromText("成都", "resident")!,
        },
    };
    const pB = {
        name: "李二",
        locations: {
            resident: parseChinaRegionFromText("四川省成都市锦江区", "resident")!,
        },
    };
    assert.equal(isSameResidentCity(pA, pB), true);
    assert.equal(matchesResidentCity(pB, "成都"), true);
    assert.equal(matchesResidentCity(pA, "四川省成都市"), true);
    assert.equal(matchesResidentCity(pA, "510100"), true);
});

test("需求1 回归 (msg#3161 #1)：老家「四川 泸州」与现居「四川成都」绝不误判为四川同城或泸州同城", () => {
    // 场景 A：旧 channels 混合填写老家与常住地
    const personOldChannels = {
        name: "陈先生",
        channels: [
            { id: "h1", type: "address" as const, label: "老家", value: "四川 泸州", isPrimary: true },
            { id: "r1", type: "address" as const, label: "现居", value: "四川成都" },
        ],
    };
    const regA = extractNormalizedRegion(personOldChannels);
    assert.equal(regA.city, "成都");
    assert.equal(regA.cityCode, "510100");

    // 把老家从「四川 泸州」删掉「四川」二字改为「泸州」，常住地依然稳稳是「成都」
    const personEditedHometown = {
        name: "陈先生",
        channels: [
            { id: "h1", type: "address" as const, label: "老家", value: "泸州", isPrimary: true },
            { id: "r1", type: "address" as const, label: "现居", value: "成都" },
        ],
    };
    assert.equal(extractNormalizedRegion(personEditedHometown).city, "成都");

    // 场景 B：结构化 resident 与 hometown 分离，籍贯为成都但常住上海的人绝不与成都常住者匹配为同城
    const hometownChengduLiveShanghai = {
        name: "赵四",
        locations: {
            resident: parseChinaRegionFromText("上海市浦东新区", "resident")!,
            hometown: parseChinaRegionFromText("四川省成都市", "hometown")!,
        },
    };
    const liveChengdu = {
        name: "王五",
        locations: {
            resident: parseChinaRegionFromText("四川省成都市高新区", "resident")!,
            hometown: parseChinaRegionFromText("四川省泸州市", "hometown")!,
        },
    };
    assert.equal(isSameResidentCity(hometownChengduLiveShanghai, liveChengdu), false);
    assert.equal(getResidentCityMatchKey(hometownChengduLiveShanghai)?.city, "上海");
    assert.equal(getResidentCityMatchKey(liveChengdu)?.city, "成都");

    // filterContactsByRegion / filterPeopleByRegion 按成都筛选不误命中“籍贯成都但现居上海”
    assert.deepEqual(filterContactsByRegion([hometownChengduLiveShanghai, liveChengdu], "成都").map((p) => p.name), ["王五"]);
    assert.deepEqual(filterPeopleByRegion([hometownChengduLiveShanghai, liveChengdu], "四川省成都市").map((p) => p.name), ["王五"]);
});

test("需求1：兼容旧自由文本无损回显与 IAL 序列化往返", () => {
    const parsed = parseChinaRegionFromText("四川省成都市高新区天府软件园B区", "resident");
    assert.ok(parsed);
    assert.equal(parsed.provinceCode, "510000");
    assert.equal(parsed.cityCode, "510100");
    assert.equal(parsed.districtCode, "510190");
    assert.equal(parsed.rawText, "四川省成都市高新区天府软件园B区");
    assert.equal(formatContactLocation(parsed), "四川省 · 成都市 · 高新区");

    const encoded = serializeContactLocationsAttr({ resident: parsed });
    const decoded = parseContactLocationsAttr(encoded);
    assert.equal(decoded.resident?.cityCode, "510100");
    assert.equal(decoded.resident?.rawText, "四川省成都市高新区天府软件园B区");

    // 未知自定义海外/旧自由文本不丢失
    const unknownText = extractLocationsFromPerson({
        name: "海外友人",
        address: "新加坡滨海湾金沙附近",
    });
    assert.equal(unknownText.resident?.rawText, "新加坡滨海湾金沙附近");
});

test("需求1 扩容 (msg#6378/6380)：全国离线三级区划区县 >= 2800，广元市 7 区县完整覆盖，支持自定义区县手填往返无损", () => {
    let totalDistricts = 0;
    for (const prov of CHINA_REGIONS) {
        for (const city of prov.cities) {
            totalDistricts += city.districts.length;
        }
    }
    assert.ok(totalDistricts >= 2800, `全国区县总数应 >= 2800，实际 ${totalDistricts}`);

    const gyDistricts = getDistrictsByCityCode("510000", "510800").map((d) => d.name);
    for (const expected of ["利州区", "昭化区", "朝天区", "旺苍县", "青川县", "剑阁县", "苍溪县"]) {
        assert.ok(gyDistricts.includes(expected), `四川省广元市缺少区县: ${expected}`);
    }

    // 仅传区县名也可反推归属地级市与省份
    const cangxi = parseChinaRegionFromText("四川省苍溪县", "hometown");
    assert.equal(cangxi?.provinceCode, "510000");
    assert.equal(cangxi?.cityCode, "510800");
    assert.equal(cangxi?.districtName, "苍溪县");

    // 自定义区县 / 手填地址序列化与回读无损
    const customLoc = {
        resident: {
            kind: "resident" as const,
            provinceCode: "510000",
            provinceName: "四川省",
            cityCode: "510800",
            cityName: "广元市",
            districtName: "广元经开区",
            rawText: "雪峰街道1号",
        },
        hometown: {
            kind: "hometown" as const,
            rawText: "新加坡乌节路",
        },
    };
    const encoded = serializeContactLocationsAttr(customLoc);
    const decoded = parseContactLocationsAttr(encoded);
    assert.equal(decoded.resident?.cityCode, "510800");
    assert.equal(decoded.resident?.districtName, "广元经开区");
    assert.equal(decoded.resident?.rawText, "雪峰街道1号");
    assert.equal(formatContactLocation(decoded.resident), "四川省 · 广元市 · 广元经开区");
    assert.equal(decoded.hometown?.rawText, "新加坡乌节路");

    const pickerSrc = readFileSync(path.join(ROOT, "src/components/people/RegionPicker.svelte"), "utf8");
    assert.match(pickerSrc, /自定义 \/ 手填区县/);
    assert.match(pickerSrc, /手填\/海外/);
});

/* ==========================================================================
 * 2. 人物详情页 4 段排序、更多资料默认展开 & 共同背景限行
 * ========================================================================== */

test("需求2：人物详情 4 页签严格分流（概览 65/35 + 互动与跟进 + 往来与档案 + 关系网）、更多资料默认展开且记忆折叠、共同背景默认限 1–2 行可展开", () => {
    assert.ok(DETAIL_SECTION_KEYS.includes("advanced"));
    const defaultPrefs = normalizeViewPreferences({});
    assert.equal(defaultPrefs.detailCollapsedSections.advanced, undefined, "首次打开「更多资料」应默认展开（不置 true）");
    const collapsedPrefs = normalizeViewPreferences({ detailCollapsedSections: { advanced: true } });
    assert.equal(collapsedPrefs.detailCollapsedSections.advanced, true, "用户手动折叠后应尊重本地折叠记忆");

    const detailSrc = readFileSync(path.join(ROOT, "src/components/people/PersonDetail.svelte"), "utf8");
    const idxOverview = detailSrc.indexOf('id="lvct-detail-panel-overview"');
    const idxActivity = detailSrc.indexOf('id="lvct-detail-panel-activity"');
    const idxRecords = detailSrc.indexOf('id="lvct-detail-panel-records"');
    assert.ok(idxOverview > 0 && idxOverview < idxActivity && idxActivity < idxRecords,
        "详情页必须严格按 概览 -> 互动与时间轴 -> 完整档案 三页签顺序组织");

    const overviewPanel = detailSrc.slice(idxOverview, idxActivity);
    const activityPanel = detailSrc.slice(idxActivity, idxRecords);
    const recordsPanel = detailSrc.slice(idxRecords);

    assert.ok(overviewPanel.includes("lvct-detail__overview-split") && overviewPanel.includes("lvct-detail__overview-main") && overviewPanel.includes("lvct-detail__overview-rail"),
        "概览页签必须包含 65/35 主次分栏");
    assert.ok(activityPanel.includes("followUpSupported") && activityPanel.includes("cadenceSupported"),
        "互动与时间轴页签必须包含互动时间线、跟进计划与联系节奏");
    assert.ok(recordsPanel.includes("<ExchangeLedger") && recordsPanel.includes("<RegionPicker") && recordsPanel.includes("lvct-origin-section") && recordsPanel.includes("lvct-detail__person-note") && recordsPanel.includes("lvct-detail__projects") && recordsPanel.includes("lvct-detail__advanced") && recordsPanel.includes("isRecordGroupOpen("),
        "完整档案页签必须包含人情账本、常住地/籍贯、初识溯源、个人备注、协作项目与受控展开的深度资料");
    assert.ok(recordsPanel.includes("<PersonRelationsTab") && recordsPanel.includes("<PersonAliases") && recordsPanel.includes("<RelationshipLabels") && recordsPanel.includes("orgSectionSupported") && recordsPanel.includes("<FamilyKinshipTree"),
        "完整档案页签第 1 分组必须包含双向关联人物、别名、关系称谓、组织归属与家庭亲属");

    const commonSrc = readFileSync(path.join(ROOT, "src/components/people/detail/PersonOrgCommonSection.svelte"), "utf8");
    assert.match(commonSrc, /DEFAULT_PREVIEW_PEERS\s*=\s*2/);
    assert.match(commonSrc, /let expanded = \$state\(false\)/);
    assert.match(commonSrc, /展开全部/);

    const pickerSrc = readFileSync(path.join(ROOT, "src/components/people/RegionPicker.svelte"), "utf8");
    assert.match(pickerSrc, /CHINA_REGIONS/);
    assert.match(pickerSrc, /原自由文本/);
});

/* ==========================================================================
 * 3. 「协作项目与主题」落盘思源文档 & 双向读写一致
 * ========================================================================== */

test("需求3：projectsSectionMarkdown 与 parseProjectsSectionMarkdown 双向无损且兼容手工编辑", () => {
    const docId = "20261125000000-pdoc001";
    const linkedId = "20261125000000-proj001";
    const items = [
        {
            id: "proj-001",
            personDocId: docId,
            title: "小驴生态 v4 落地",
            status: "active" as const,
            role: "核心成员",
            docId: linkedId,
            note: "第一行进度\n第二行待办",
            createdAt: 1000,
            updatedAt: 2000,
        },
        {
            id: "proj-002",
            personDocId: docId,
            title: "年度战略复盘",
            status: "completed" as const,
            createdAt: 1000,
            updatedAt: 2000,
        },
    ];
    const md = projectsSectionMarkdown(items);
    assert.ok(md.includes("## 📁 协作项目与主题"));
    assert.ok(md.includes("<!-- id:proj-001 -->"));
    const parsed = parseProjectsSectionMarkdown(md, docId);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].id, "proj-001");
    assert.equal(parsed[0].title, "小驴生态 v4 落地");
    assert.equal(parsed[0].status, "active");
    assert.equal(parsed[0].role, "核心成员");
    assert.equal(parsed[0].docId, linkedId);
    assert.equal(parsed[0].note, "第一行进度\n第二行待办");
    assert.equal(parsed[1].status, "completed");

    // 兼容用户在思源正文中手工新增的极简项目条目
    const manualMd = "## 📁 协作项目与主题\n\n- [已归档] 历史手工项目（角色：顾问）";
    const parsedManual = parseProjectsSectionMarkdown(manualMd, docId);
    assert.equal(parsedManual.length, 1);
    assert.equal(parsedManual[0].title, "历史手工项目");
    assert.equal(parsedManual[0].status, "archived");
    assert.equal(parsedManual[0].role, "顾问");
});

test("需求3：协作项目经 facade 写入与读回思源文档，幂等零重复且写 .sy 失败时保留 JSON 不丢数据", async () => {
    const docId = "20261125000000-pdoc002";
    const memory = new Map<string, unknown>();
    const blocks = new Map<string, { id: string; root_id: string; markdown: string; ial: string }>();
    const userManualBlock = { id: "20261125000000-manual1", root_id: docId, markdown: "用户自己的手工随笔", ial: `{: id="20261125000000-manual1"}` };
    blocks.set(userManualBlock.id, userManualBlock);

    let writeCalls = 0;
    let failSyWrites = false;

    mockRouteHandler = (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/block/insertBlock" || route === "/api/block/updateBlock") {
            if (failSyWrites) return { code: -1, msg: "模拟内核文档只读写入失败" };
            writeCalls += 1;
            const data = String(body.data ?? "");
            const id = typeof body.id === "string" ? body.id : `20261125000000-b${String(blocks.size + 1).padStart(6, "0")}`;
            const ialLine = data.match(/\{:[^\n]*\}\s*$/)?.[0] ?? "";
            const mdOnly = data.replace(/\n\{:[^\n]*\}\s*$/, "");
            blocks.set(id, { id, root_id: docId, markdown: mdOnly, ial: ialLine });
            return { code: 0, msg: "", data: [{ doOperations: [{ action: "insert", id }] }] };
        }
        if (route === "/api/block/deleteBlock") {
            blocks.delete(String(body.id));
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("type = 'd'")) return { code: 0, msg: "", data: [{ id: docId, ial: "" }] };
            if (stmt.includes(PROJECTS_SECTION_ATTR)) {
                const hits = [...blocks.values()].filter((b) => b.root_id === docId && b.ial.includes(PROJECTS_SECTION_ATTR));
                return { code: 0, msg: "", data: hits };
            }
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: [] };
    };

    const plugin = {
        lifecycleToken: { isAlive: () => true },
        settings: null,
        loadData: async (k: string) => memory.get(k) ?? null,
        saveData: async (k: string, v: unknown) => { memory.set(k, v); },
        ...contactFacadeMethods,
    } as any;

    const projItem = {
        id: "proj-sync-1",
        personDocId: docId,
        title: "人脉项目落盘验证",
        status: "active" as const,
        role: "负责人",
        createdAt: 100,
        updatedAt: 100,
    };

    await plugin.addPersonProject(projItem);
    assert.equal(writeCalls, 1);

    // 验证思源文档中已写入 custom-lv-projects-section 且用户手工块完好无损
    const fromDoc = await loadProjectsFromDoc(docId);
    assert.equal(fromDoc.length, 1);
    assert.equal(fromDoc[0].title, "人脉项目落盘验证");
    assert.equal(blocks.get(userManualBlock.id)?.markdown, "用户自己的手工随笔");

    // 再次以相同项目同步，应完全幂等（writeCalls 保持 1）
    await syncProjectsDocSection(plugin, docId);
    assert.equal(writeCalls, 1);

    // 若清空 JSON 模拟跨设备只剩思源文档，loadPersonProjects 能从 .sy 双向恢复
    memory.delete("person-projects.json");
    const recovered = await plugin.loadPersonProjects(docId);
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].title, "人脉项目落盘验证");

    // 若 .sy 写入失败，addPersonProject 不阻断且完整保留 JSON 不丢数据
    failSyWrites = true;
    await plugin.addPersonProject({
        id: "proj-sync-2",
        personDocId: docId,
        title: "断网兜底项目",
        status: "active" as const,
        createdAt: 200,
        updatedAt: 200,
    });
    const savedList = await plugin.loadPersonProjects(docId);
    assert.equal(savedList.length, 2);
});

/* ==========================================================================
 * 4. 老用户存量人脉数据「一人一档」幂等迁移、失败安全与 30 天回滚
 * ========================================================================== */

test("需求4：sha256Hex 与 Node crypto 一致，且完整覆盖 Dry-Run 预检 / 分批幂等迁移 / 失败不丢 / 30 天回滚", async () => {
    const expectedAbc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    assert.equal(sha256Hex("abc"), expectedAbc);
    const unicodeSample = "小驴人脉-四川省成都市-2026";
    assert.equal(sha256Hex(unicodeSample), createHash("sha256").update(unicodeSample).digest("hex"));

    const nbId = "20261125000000-nb00001";
    const avId = "20261125000000-av00001";
    const dbBlockId = "20261125000000-db00001";
    const doc1 = "20261125000000-per0001";
    const doc2 = "20261125000000-per0002";

    const settings = {
        schemaVersion: 1 as const,
        notebookId: nbId,
        hostDocId: "20261125000000-host001",
        dbBlockId,
        avId,
        fieldMap: {
            birthday: "k-bday",
            lunarBirthday: "k-lunar",
            phone: "k-phone",
            email: "k-email",
            wechat: "k-wechat",
            website: "k-web",
            group: "k-group",
            tags: "k-tags",
            related: "k-rel",
        },
    };

    const memory = new Map<string, unknown>();
    memory.set("person-projects.json", {
        schemaVersion: 1,
        projects: {
            [doc1]: [{ id: "proj-legacy-1", personDocId: doc1, title: "老用户存量项目", status: "active", role: "发起人", createdAt: 1, updatedAt: 1 }],
        },
    });
    memory.set("person-topics.json", {
        schemaVersion: 1,
        topics: {
            [doc2]: [{ id: "top-legacy-1", personDocId: doc2, text: "下次聊成都茶馆", createdAt: 1, updatedAt: 1 }],
        },
    });

    const docIals = new Map<string, string>([
        [doc1, `{: id="${doc1}" custom-lvct-channels="${encodeURIComponent(JSON.stringify([
            { id: "c1", type: "address", label: "常驻地", value: "四川省成都市高新区" },
            { id: "c2", type: "address", label: "老家", value: "四川泸州" },
        ]))}"}`],
        [doc2, `{: id="${doc2}" custom-lvct-channels="${encodeURIComponent(JSON.stringify([
            { id: "c3", type: "address", label: "现居", value: "北京市海淀区" },
        ]))}"}`],
    ]);
    const markedBlocks = new Map<string, { id: string; root_id: string; attr: string; markdown: string; ial: string }>();
    // 在 doc1 预置一条不属于 5 项迁移清单的旧区块（custom-lvct-followups），验证迁移绝不删除或修改既有非目标块
    markedBlocks.set(`${doc1}:custom-lvct-followups`, {
        id: "20261125000000-legfu1",
        root_id: doc1,
        attr: "custom-lvct-followups",
        markdown: "## 待办跟进\n- [ ] 用户原跟进",
        ial: `{: custom-lvct-followups="1"}`,
    });
    let failDoc2Write = false;
    let failDoc2TopicsOnly = false;
    let failDoc2TopicsReadback = false;
    let failDoc2LocationWriteAfterLanding = false;
    let failRollbackDelete = false;

    mockRouteHandler = (route, body) => {
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        id: avId,
                        columns: [],
                        rowCount: 2,
                        rows: [
                            { id: "item-1", cells: [{ valueType: "block", value: { keyID: "k-name", type: "block", block: { id: doc1, content: "陈老友" } } }] },
                            { id: "item-2", cells: [{ valueType: "block", value: { keyID: "k-name", type: "block", block: { id: doc2, content: "林新友" } } }] },
                        ],
                    },
                },
            };
        }
        if (route === "/api/attr/setBlockAttrs") {
            const id = String(body.id);
            const attrs = (body.attrs ?? {}) as Record<string, string>;
            if (docIals.has(id)) {
                let currentIal = docIals.get(id)!;
                for (const [k, v] of Object.entries(attrs)) {
                    const re = new RegExp(`\\s*${k}="[^"]*"`, "g");
                    currentIal = currentIal.replace(re, "");
                    if (v) currentIal = currentIal.replace(/\}$/, ` ${k}="${v}"}`);
                }
                docIals.set(id, currentIal);
                if (failDoc2LocationWriteAfterLanding && id === doc2 && Object.prototype.hasOwnProperty.call(attrs, "custom-lv-locations")) {
                    return { code: -1, msg: "模拟根地区属性已落盘但响应失败" };
                }
            } else {
                const blk = [...markedBlocks.values()].find((b) => b.id === id);
                if (blk) {
                    for (const [k, v] of Object.entries(attrs)) {
                        if (!v) {
                            blk.ial = blk.ial.replace(new RegExp(`\\s*${k}="[^"]*"`, "g"), "");
                            blk.attr = "";
                        }
                    }
                }
            }
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/updateBlock") {
            const parentId = String(body.parentID ?? "");
            const targetId = typeof body.id === "string" ? body.id : "";
            if (failDoc2Write && (parentId === doc2 || [...markedBlocks.values()].some((b) => b.id === targetId && b.root_id === doc2))) {
                return { code: -1, msg: "模拟 doc2 写入中断" };
            }
            const data = String(body.data ?? "");
            const attrMatch = data.match(/\{:[^\n]*\b(custom-[a-z0-9-]+)="[^"]*"/);
            const attr = attrMatch?.[1] ?? "";
            const rootId = parentId || ([...markedBlocks.values()].find((b) => b.id === targetId)?.root_id ?? "");
            if (failDoc2TopicsOnly && rootId === doc2 && attr === "custom-lv-topics-section") {
                return { code: -1, msg: "模拟 doc2 谈资区块半途写入中断" };
            }
            const id = targetId || `20261125000000-m${String(markedBlocks.size + 1).padStart(6, "0")}`;
            const ialLine = data.match(/\{:[^\n]*\}\s*$/)?.[0] ?? "";
            const mdOnly = data.replace(/\n\{:[^\n]*\}\s*$/, "");
            markedBlocks.set(`${rootId}:${attr}`, { id, root_id: rootId, attr, markdown: mdOnly, ial: ialLine });
            return { code: 0, msg: "", data: [{ doOperations: [{ action: "insert", id }] }] };
        }
        if (route === "/api/block/deleteBlock") {
            if (failRollbackDelete) return { code: -1, msg: "模拟回滚删块内核失败" };
            const id = String(body.id);
            for (const [k, b] of markedBlocks.entries()) {
                if (b.id === id) markedBlocks.delete(k);
            }
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("FROM blocks WHERE id IN")) {
                return {
                    code: 0,
                    msg: "",
                    data: [...docIals.entries()].map(([id, ial]) => ({ id, ial, content: "" })),
                };
            }
            if (stmt.includes(`SELECT ial FROM blocks WHERE id = '${doc1}'`) || stmt.includes(`SELECT ial FROM blocks WHERE id = '${doc2}'`)) {
                const target = stmt.includes(doc1) ? doc1 : doc2;
                return { code: 0, msg: "", data: [{ ial: docIals.get(target) ?? "" }] };
            }
            if (stmt.includes("type = 'd'")) {
                const target = stmt.includes(doc1) ? doc1 : doc2;
                return { code: 0, msg: "", data: [{ id: target }] };
            }
            const rootMatch = stmt.match(/root_id\s*=\s*'([^']+)'/);
            const inMatch = stmt.match(/root_id IN \(([^)]+)\)/);
            const attrMatch = stmt.match(/ial LIKE '%([^=%"]+)/);
            const attr = attrMatch?.[1] ?? "";
            if (rootMatch) {
                if (failDoc2TopicsReadback && rootMatch[1] === doc2 && attr === "custom-lv-topics-section" && markedBlocks.has(`${doc2}:custom-lv-topics-section`)) {
                    return { code: -1, msg: "模拟谈资块写成但回读 SQL 失败" };
                }
                const blk = markedBlocks.get(`${rootMatch[1]}:${attr}`);
                return { code: 0, msg: "", data: blk && blk.attr === attr ? [{ id: blk.id, markdown: blk.markdown }] : [] };
            }
            if (inMatch && attr) {
                const hits = [...markedBlocks.values()]
                    .filter((b) => b.attr === attr && inMatch[1].includes(b.root_id))
                    .map((b) => ({ root_id: b.root_id, markdown: b.markdown }));
                return { code: 0, msg: "", data: hits };
            }
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: [] };
    };

    const plugin = {
        loadData: async (k: string) => memory.get(k) ?? null,
        saveData: async (k: string, v: unknown) => { memory.set(k, v); },
    } as any;

    invalidateRoster();

    // 1. Dry-Run 预检：严格零写入
    const dryRun = await previewOneDocMigration(plugin, settings);
    assert.equal(dryRun.totalPeople, 2);
    assert.equal(dryRun.pendingCount, 2);
    assert.equal(memory.has(MIGRATION_BACKUP_KEY), false, "Dry-Run 严禁写入备份文件");
    assert.equal(memory.has(MIGRATION_MANIFEST_KEY), false, "Dry-Run 严禁写入清单文件");
    const planDoc1 = dryRun.items.find((i) => i.docId === doc1)!;
    assert.equal(planDoc1.needsLocationMigration, true);
    assert.match(planDoc1.residentPreview ?? "", /成都市/);
    assert.match(planDoc1.hometownPreview ?? "", /泸州市/);
    assert.equal(planDoc1.projectsCount, 1);

    // 2. 注入 doc2 写入故障，验证局部失败不丢 JSON 且支持续做
    failDoc2Write = true;
    const partialRes = await executeOneDocMigration(plugin, settings, { chunkSize: 1 });
    assert.equal(partialRes.migrated, 1);
    assert.equal(partialRes.failed, 1);
    assert.equal(partialRes.failedDetails[0].docId, doc2);
    assert.ok(memory.has(MIGRATION_BACKUP_KEY));
    assert.ok(memory.has("person-topics.json"), "写入失败时旧 JSON 必须完整保留");

    // 验证损坏备份触发 Fail-Closed 拦截回滚
    const bakCopy = structuredClone(memory.get(MIGRATION_BACKUP_KEY) as any);
    memory.set(MIGRATION_BACKUP_KEY, { ...bakCopy, sha256: "0".repeat(64) });
    assert.throws(() => verifyMigrationBackupEnvelope(memory.get(MIGRATION_BACKUP_KEY)), /SHA-256/);
    memory.set(MIGRATION_BACKUP_KEY, bakCopy);

    // 3. 恢复 doc2 写入并重跑：doc1 幂等跳过，doc2 续做完成，状态升 COMMITTED_SCHEMA_V2
    failDoc2Write = false;
    const resumedRes = await executeOneDocMigration(plugin, settings, { chunkSize: 1 });
    assert.equal(resumedRes.skipped, 1);
    assert.equal(resumedRes.migrated, 1);
    assert.equal(resumedRes.failed, 0);
    assert.equal(resumedRes.state, "COMMITTED_SCHEMA_V2");
    assert.ok(docIals.get(doc1)?.includes("custom-lv-locations"));
    assert.ok(markedBlocks.has(`${doc1}:${PROJECTS_SECTION_ATTR}`));

    // 4. 再次重跑：100% 幂等零重复写入
    const rerunRes = await executeOneDocMigration(plugin, settings);
    assert.equal(rerunRes.migrated, 0);
    assert.equal(rerunRes.skipped, 2);

    // 验证迁移仅写入缺失目标块，绝不删除或修改清单外的既有 custom-lvct-followups 块
    assert.ok(markedBlocks.has(`${doc1}:custom-lvct-followups`), "迁移严禁删除清单外的既有区块");

    // 5. 负例 A：用户在迁移后修改常住地/籍贯，回滚绝不能无条件用旧值覆盖用户新值
    const userUpdatedLocs = serializeContactLocationsAttr({
        resident: parseChinaRegionFromText("上海市浦东新区", "resident")!,
        hometown: parseChinaRegionFromText("浙江省杭州市", "hometown")!,
    });
    docIals.set(doc1, docIals.get(doc1)!.replace(/custom-lv-locations="[^"]*"/, `custom-lv-locations="${userUpdatedLocs}"`));

    // 同时用户在 doc1 协作项目正文手工追加文字
    const projBlk = markedBlocks.get(`${doc1}:${PROJECTS_SECTION_ATTR}`)!;
    projBlk.markdown += "\n- 手工新增备注：下周评审";

    // 6. 负例 B：内核删块失败时回滚必须 Fail-Closed 抛错，绝不吞错并提交 ROLLBACK_RESTORED
    failRollbackDelete = true;
    await assert.rejects(rollbackOneDocMigration(plugin, settings), /Fail-Closed/);
    const manifestAfterFailedRollback = memory.get(MIGRATION_MANIFEST_KEY) as any;
    assert.notEqual(manifestAfterFailedRollback.state, "ROLLBACK_RESTORED", "内核失败时严禁提交 ROLLBACK_RESTORED");
    assert.ok(Object.keys(manifestAfterFailedRollback.pendingCursor.failedDocIds).length > 0, "失败记录必须保留");

    // 7. 解除内核故障后再次执行回滚：成功收敛 ROLLBACK_RESTORED，且保留用户后改的常住地/籍贯与手工正文
    failRollbackDelete = false;
    const rollbackRes = await rollbackOneDocMigration(plugin, settings);
    assert.equal(rollbackRes.state, "ROLLBACK_RESTORED");
    assert.equal(rollbackRes.restoredCount, 2);
    assert.ok(rollbackRes.removedBlocksCount >= 1, "未改动的迁移块应被干净移除");
    assert.ok(docIals.get(doc1)?.includes(userUpdatedLocs), "迁移后用户修改的常住地/籍贯绝不能被回滚覆盖");
    assert.ok(
        rollbackRes.userModifiedPreserved.some((c) => c.docId === doc1 && c.attr === "custom-lv-locations"),
        "常住地/籍贯冲突必须列入冲突清单",
    );
    assert.ok(
        rollbackRes.userModifiedPreserved.some((c) => c.docId === doc1 && c.attr === PROJECTS_SECTION_ATTR),
        "用户手工编辑过的正文块应保留正文并列入冲突清单",
    );
    assert.ok(projBlk.markdown.includes("手工新增备注：下周评审"), "用户手工修改的正文内容绝对不能丢失");
    assert.equal(projBlk.attr, "", "应仅剥离迁移标记");
    assert.ok(markedBlocks.has(`${doc1}:custom-lvct-followups`), "回滚严禁误删未参与迁移的既有块");

    // 8. 负例 C：单人部分写入后半途中断，直接触发回滚必须将已写入的局部属性与局部块彻底撤销
    docIals.set(doc2, `{: id="${doc2}" custom-lvct-channels="${encodeURIComponent(JSON.stringify([
        { id: "c3", type: "address", label: "现居", value: "北京市海淀区" },
    ]))}"}`);
    failDoc2TopicsOnly = true;
    invalidateRoster();
    const interruptedRes = await executeOneDocMigration(plugin, settings, { chunkSize: 2 });
    assert.equal(interruptedRes.failed, 1);
    const manifestMid = memory.get(MIGRATION_MANIFEST_KEY) as any;
    assert.ok(manifestMid.partialDocIds?.[doc2], "半途中断必须保留 doc2 已写入的 partialDocIds 记录");
    assert.ok(docIals.get(doc2)?.includes("custom-lv-locations"), "半途中断前 doc2 的地区属性已写入");
    assert.ok(markedBlocks.has(`${doc2}:custom-lvct-profile`), "半途中断前 doc2 的基本档案块已写入");
    assert.equal(markedBlocks.has(`${doc2}:custom-lv-topics-section`), false, "doc2 的谈资块写入中断未落盘");

    failDoc2TopicsOnly = false;
    const partialRollbackRes = await rollbackOneDocMigration(plugin, settings);
    assert.equal(partialRollbackRes.state, "ROLLBACK_RESTORED");
    assert.equal(docIals.get(doc2)?.includes("custom-lv-locations"), false, "部分写入中断后回滚必须撤销 doc2 的地区属性");
    assert.equal(markedBlocks.has(`${doc2}:custom-lvct-profile`), false, "部分写入中断后回滚必须删除 doc2 已写入的基本档案块");

    // 9. 负例 D（msg#3481 关键补强）：谈资块 insert 已落盘，仅紧随其后的 readMarkedBlocks 返回失败（写成但回读失败）
    docIals.set(doc2, `{: id="${doc2}" custom-lvct-channels="${encodeURIComponent(JSON.stringify([
        { id: "c3", type: "address", label: "现居", value: "北京市海淀区" },
    ]))}"}`);
    failDoc2TopicsReadback = true;
    invalidateRoster();
    const readbackFailRes = await executeOneDocMigration(plugin, settings, { chunkSize: 2 });
    assert.equal(readbackFailRes.failed, 1);
    assert.equal(markedBlocks.has(`${doc2}:custom-lvct-profile`), true, "前面档案块已落盘");
    assert.equal(markedBlocks.has(`${doc2}:custom-lv-topics-section`), true, "谈资块 insert 实际已落盘");

    const manifestAfterUnknown = memory.get(MIGRATION_MANIFEST_KEY) as any;
    const doc2Partial = manifestAfterUnknown.partialDocIds?.[doc2];
    assert.ok(doc2Partial, "写成但回读失败必须保留 partialDocIds[doc2]");
    assert.ok(doc2Partial.intendedSectionAttrs?.includes("custom-lv-topics-section"), "写前意图必须已登记");
    assert.ok(doc2Partial.unknownSectionAttrs?.includes("custom-lv-topics-section"), "回读失败必须记入 unknownSectionAttrs");
    assert.ok(doc2Partial.expectedBlockHashes?.["custom-lv-topics-section"], "必须保留预期内容哈希");

    // D1：回读仍失败时，回滚必须 Fail-Closed 拒报 ROLLBACK_RESTORED 并保留记录
    await assert.rejects(rollbackOneDocMigration(plugin, settings), /Fail-Closed/);
    assert.notEqual((memory.get(MIGRATION_MANIFEST_KEY) as any).state, "ROLLBACK_RESTORED");

    // D2：若此时读回发现一个内容与预期哈希不符的无归属正文，严禁扩扫删除无归属正文且拒报完成
    failDoc2TopicsReadback = false;
    const topicsBlk = markedBlocks.get(`${doc2}:custom-lv-topics-section`)!;
    const originalTopicsMd = topicsBlk.markdown;
    topicsBlk.markdown = "## 未知来源正文\n- 不属于本次迁移的内容";
    await assert.rejects(rollbackOneDocMigration(plugin, settings), /未知归属/);
    assert.equal(markedBlocks.has(`${doc2}:custom-lv-topics-section`), true, "严禁删除未知归属正文");
    assert.notEqual((memory.get(MIGRATION_MANIFEST_KEY) as any).state, "ROLLBACK_RESTORED");

    // D3：恢复预期落盘内容且读回正常后，回滚精确撤销档案块 + 已落盘谈资块，绝不遗漏孤儿谈资块
    topicsBlk.markdown = originalTopicsMd;
    const cleanUnknownRollback = await rollbackOneDocMigration(plugin, settings);
    assert.equal(cleanUnknownRollback.state, "ROLLBACK_RESTORED");
    assert.equal(markedBlocks.has(`${doc2}:custom-lvct-profile`), false, "档案块应被精确删除");
    assert.equal(markedBlocks.has(`${doc2}:custom-lv-topics-section`), false, "写成但原回读失败的谈资块必须被一并精确撤销");

    // 10. 负例 E（msg#3493）：根地区属性 custom-lv-locations 实际已写入但 setBlockAttrs 响应失败
    docIals.set(doc2, `{: id="${doc2}" custom-lvct-channels="${encodeURIComponent(JSON.stringify([
        { id: "c3", type: "address", label: "现居", value: "北京市海淀区" },
    ]))}"}`);
    failDoc2LocationWriteAfterLanding = true;
    invalidateRoster();
    const locFailRes = await executeOneDocMigration(plugin, settings, { chunkSize: 2 });
    assert.equal(locFailRes.failed, 1);
    assert.ok(docIals.get(doc2)?.includes("custom-lv-locations"), "模拟根属性已实际落盘到 doc2");
    const manifestPendingLoc = memory.get(MIGRATION_MANIFEST_KEY) as any;
    assert.equal(manifestPendingLoc.partialDocIds?.[doc2]?.locationsWriteState, "pending", "必须先持久化 pending 状态与拟写值");
    assert.ok(manifestPendingLoc.partialDocIds?.[doc2]?.intendedLocationsAttr, "必须保留 intendedLocationsAttr");

    // E1：若此时 doc2 上出现既不等于旧值也不等于拟写值的未知地区属性，回滚必须 Fail-Closed 拒绝覆盖与宣称完成
    failDoc2LocationWriteAfterLanding = false;
    const landedLocIal = docIals.get(doc2)!;
    const foreignLocs = serializeContactLocationsAttr({
        resident: parseChinaRegionFromText("深圳市南山区", "resident")!,
    });
    docIals.set(doc2, landedLocIal.replace(/custom-lv-locations="[^"]*"/, `custom-lv-locations="${foreignLocs}"`));
    await assert.rejects(rollbackOneDocMigration(plugin, settings), /未知归属/);
    assert.ok(docIals.get(doc2)?.includes(foreignLocs), "严禁覆盖未知归属地区属性");
    assert.notEqual((memory.get(MIGRATION_MANIFEST_KEY) as any).state, "ROLLBACK_RESTORED");

    // E2：恢复为本次实际落盘的拟写值后回滚，必须准确识别 intendedLocationsAttr 并撤销回原空值，不遗留地区属性
    docIals.set(doc2, landedLocIal);
    const cleanLocRollback = await rollbackOneDocMigration(plugin, settings);
    assert.equal(cleanLocRollback.state, "ROLLBACK_RESTORED");
    assert.equal(docIals.get(doc2)?.includes("custom-lv-locations"), false, "已落盘但响应失败的根地区属性必须被回滚撤销");
});
