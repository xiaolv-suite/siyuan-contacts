import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as sass from "sass";
import type { Plugin } from "siyuan";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");
const readSrc = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");

let transportHandler: (route: string, body: Record<string, unknown>) => Promise<{ code: number; msg: string; data: unknown }> = async () => ({
    code: 0,
    msg: "",
    data: null,
});

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    `export function fetchPost(route,body,callback,t,failure){globalThis.__lvctWave2Transport(route,body).then(callback,error=>{if(typeof failure==="function")failure(error);else callback({code:-1,msg:String(error),data:null});});}`
                    + `\nexport function fetchSyncPost(){return {code:0,data:null};}`
                    + `\nexport function getFrontend(){return "desktop";}`
                    + `\nexport class Plugin{constructor(){this.i18n={};this.name="siyuan-contacts";this.eventBus={on(){},off(){}};} addIcons(){} addCommand(){} addTab(){} addTopBar(){return {remove(){}};} async loadData(){return null;} async saveData(){}}`
                    + `\nexport class Dialog{constructor(){this.element={querySelector:()=>null,style:{setProperty(){}}};} destroy(){}}`
                    + `\nexport class Menu{addItem(){} open(){}}`
                    + `\nexport function getActiveEditor(){return null;}`
                    + `\nexport function openTab(){}`
                    + `\nexport function openMobileFileById(){}`,
                ),
            };
        }
        if (specifier.endsWith(".scss") || specifier.endsWith(".css")) {
            return { shortCircuit: true, url: "data:text/javascript,export%20default%20%22%22%3B" };
        }
        if (specifier.endsWith(".svelte")) {
            return { shortCircuit: true, url: "data:text/javascript,export%20default%20class%20MockSvelteComponent%20%7B%7D%3B" };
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

Reflect.set(globalThis, "__lvctWave2Transport", (route: string, body: Record<string, unknown>) => transportHandler(route, body));
test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__lvctWave2Transport");
});

const {
    DEFAULT_VIEW_PREFERENCES,
    DETAIL_SECTION_KEYS,
    normalizeDetailCollapsedSections,
    normalizeViewPreferences,
} = await import("../src/domain/preferences.ts");
const { applyPreferencePatch, diffViewPreferences } = await import("../src/domain/preferences-concurrency.ts");
const {
    countPersonNoteLines,
    shouldClampPersonNote,
    orderRecordGroups,
} = await import("../src/domain/detail-sections.ts");
const {
    LIGHTWEIGHT_ORGS_ATTR,
    LIGHTWEIGHT_ORGS_SECTION_ATTR,
    normalizeLightweightAffiliations,
    parseLightweightOrgsAttr,
    serializeLightweightOrgsAttr,
    formatLightweightAffiliation,
    collectHistoricalLightweightOrgNames,
    buildOrgComboCandidates,
} = await import("../src/domain/lightweight-org.ts");
const {
    lightweightOrgsSectionMarkdown,
    parseLightweightOrgsSectionMarkdown,
    profileSectionMarkdown,
} = await import("../src/domain/doc-section.ts");
const {
    primaryContactOrgDisplay,
    allContactOrgDisplay,
    matchesContactProfileFilters,
} = await import("../src/domain/people-profiles.ts");
const { matchesContactQuery } = await import("../src/domain/contact-search.ts");
const { applyPeopleFilters, EMPTY_PEOPLE_FILTER } = await import("../src/domain/people-filters.ts");
const { emptyDraft } = await import("../src/domain/person.ts");
const { FIELD_SPECS } = await import("../src/domain/fields.ts");
const {
    loadPersonLightweightOrgs,
    savePersonLightweightOrgs,
    upgradeLightweightOrgToFormal,
} = await import("../src/services/lightweight-org.ts");
const { enrichContactLocationsAndChannels, invalidateRoster } = await import("../src/services/roster.ts");
const { filterContacts } = await import("../src/services/contacts.ts");
const { bindOrgMembershipStorage } = await import("../src/data/org-membership.ts");
const { invalidateOrganizationScan } = await import("../src/services/org-query.ts");

const DOC_1 = "20261202100000-pers001";
const DOC_2 = "20261202100000-pers002";
const ORG_1 = "20261202100000-org0001";
const ORG_2 = "20261202100000-org0002";

function createMemoryPlugin(initial: Record<string, unknown> = {}): Plugin {
    const store = new Map<string, unknown>(Object.entries(initial));
    return {
        name: "siyuan-contacts",
        i18n: {},
        async loadData(key: string) {
            return store.has(key) ? structuredClone(store.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            store.set(key, structuredClone(value));
        },
        _store: store,
    } as unknown as Plugin;
}

function makeSettings() {
    return {
        schemaVersion: 1,
        notebookId: "20261202100000-nb00001",
        notebookName: "人脉",
        hostDocId: "20261202100000-host001",
        dbBlockId: "20261202100000-db00001",
        avId: "20261202100000-av00001",
        fieldMap: Object.fromEntries(FIELD_SPECS.map((f) => [f.key, f.key])),
        initializedAt: "2026-12-02T00:00:00.000Z",
    } as any;
}

test("Wave2-1: PersonNoteCard 行数判断、12 行展开收起、概览/完整档案共用草稿与未保存守卫契约", () => {
    const lines8 = Array.from({ length: 8 }, (_, i) => `第 ${i + 1} 行备注内容`).join("\n");
    const lines14 = Array.from({ length: 14 }, (_, i) => `第 ${i + 1} 行备注内容`).join("\n");

    assert.equal(countPersonNoteLines(""), 0);
    assert.equal(countPersonNoteLines(lines8), 8);
    assert.equal(countPersonNoteLines(lines14), 14);
    assert.equal(shouldClampPersonNote("", false), false);
    assert.equal(shouldClampPersonNote(lines8, false), false, "不超过 12 行默认完整展开不截断");
    assert.equal(shouldClampPersonNote(lines14, false), true, "超过 12 行默认渐隐截断");
    assert.equal(shouldClampPersonNote(lines14, true), false, "展开全文后取消截断");
    assert.equal(shouldClampPersonNote(lines8, false, true), true, "单段超长折行超过可视高度也触发渐隐截断");

    const noteCardSrc = readSrc("components/people/PersonNoteCard.svelte");
    assert.match(noteCardSrc, /white-space:\s*pre-wrap|lvct-person-note-card__body/);
    assert.match(noteCardSrc, /is-clamped/);
    assert.match(noteCardSrc, /展开全文/);
    assert.match(noteCardSrc, /收起部分行/);
    assert.match(noteCardSrc, /autoGrow/);
    assert.match(noteCardSrc, /maxlength=\{maxLength\}/);
    assert.match(noteCardSrc, /Ctrl\+Enter/);
    assert.match(noteCardSrc, /reloadConfirm/);
    assert.match(noteCardSrc, /legacySnapshot/);

    const detailSrc = readSrc("components/people/PersonDetail.svelte");
    assert.equal(detailSrc.includes("lvct-detail__profile-note-clamp"), false, "右栏 3 行截断个人备注必须彻底移除");
    assert.equal(detailSrc.includes("lvct-detail__person-note-input"), false, "PersonDetail 中个人备注 3 行小文本框应已由 PersonNoteCard 取代");

    const idxOverview = detailSrc.indexOf('id="lvct-detail-panel-overview"');
    const idxActivity = detailSrc.indexOf('id="lvct-detail-panel-activity"');
    const idxRecords = detailSrc.indexOf('id="lvct-detail-panel-records"');
    const overviewPanel = detailSrc.slice(idxOverview, idxActivity);
    const recordsPanel = detailSrc.slice(idxRecords);

    assert.ok(detailSrc.includes("<PersonNoteCard"), "PersonDetail 必须定义共享 PersonNoteCard 渲染");
    assert.ok(overviewPanel.includes("<PersonNoteCard") || overviewPanel.includes("sharedPersonNoteCard("), "概览左主栏必须挂载 PersonNoteCard");
    assert.ok(recordsPanel.includes("<PersonNoteCard") || recordsPanel.includes("sharedPersonNoteCard("), "完整档案必须置顶挂载同一 PersonNoteCard");
    const noteRenderIdx = recordsPanel.includes("<PersonNoteCard")
        ? recordsPanel.indexOf("<PersonNoteCard")
        : recordsPanel.indexOf("sharedPersonNoteCard(");
    assert.ok(
        noteRenderIdx >= 0 && noteRenderIdx < recordsPanel.indexOf("recordGroupCard"),
        "完整档案 Tab 中个人备注必须固定置顶在 4 个核心模块分组之前",
    );
    assert.match(detailSrc, /personNoteDirty[\s\S]*useCloseGuard|useCloseGuard[\s\S]*personNoteDirty/);
});

test("Wave2-2: 完整档案动态排序（有内容靠前/空模块沉底）、开关切换与 DetailSectionKey 折叠记忆", () => {
    assert.equal(DEFAULT_VIEW_PREFERENCES.autoSortPopulatedSections, true);
    assert.equal(normalizeViewPreferences({}).autoSortPopulatedSections, true);
    assert.equal(normalizeViewPreferences({ autoSortPopulatedSections: false }).autoSortPopulatedSections, false);
    assert.equal(normalizeViewPreferences({ autoSortPopulatedSections: "bad" }).autoSortPopulatedSections, true);

    const diff = diffViewPreferences(DEFAULT_VIEW_PREFERENCES, {
        ...DEFAULT_VIEW_PREFERENCES,
        autoSortPopulatedSections: false,
    });
    assert.deepEqual(diff, { autoSortPopulatedSections: false });
    const patched = applyPreferencePatch(DEFAULT_VIEW_PREFERENCES, diff);
    assert.equal(patched.autoSortPopulatedSections, false);

    for (const key of ["identity", "memory", "social", "assets"] as const) {
        assert.ok(DETAIL_SECTION_KEYS.includes(key), `DETAIL_SECTION_KEYS 必须包含 ${key}`);
    }
    const collapsed = normalizeDetailCollapsedSections({
        identity: true,
        memory: true,
        social: true,
        assets: true,
        advanced: true,
        unknownKey: true,
    });
    assert.deepEqual(collapsed, {
        identity: true,
        memory: true,
        social: true,
        assets: true,
        advanced: true,
    });

    const sampleGroups = [
        { key: "identity" as const, title: "身份", anchorLabel: "身份", count: 0, hasContent: false },
        { key: "memory" as const, title: "偏好", anchorLabel: "偏好", count: 2, hasContent: true },
        { key: "social" as const, title: "人情", anchorLabel: "人情", count: 0, hasContent: false },
        { key: "assets" as const, title: "资产", anchorLabel: "资产", count: 3, hasContent: true },
    ];

    const autoSorted = orderRecordGroups(sampleGroups, true);
    assert.deepEqual(autoSorted.populated.map((g) => g.key), ["memory", "assets"]);
    assert.deepEqual(autoSorted.empty.map((g) => g.key), ["identity", "social"]);
    assert.deepEqual(autoSorted.ordered.map((g) => g.key), ["memory", "assets", "identity", "social"]);

    const fixedOrder = orderRecordGroups(sampleGroups, false);
    assert.deepEqual(fixedOrder.ordered.map((g) => g.key), ["identity", "memory", "social", "assets"]);
    assert.equal(fixedOrder.empty.length, 0);

    const detailSrc = readSrc("components/people/PersonDetail.svelte");
    assert.match(detailSrc, /lvct-detail__anchor-bar/);
    assert.match(detailSrc, /lvct-detail__sort-toggle/);
    assert.match(detailSrc, /lvct-detail__empty-tray/);
    assert.match(detailSrc, /toggleAutoSortPreference/);

    const settingsSrc = readSrc("components/SettingsView.svelte");
    assert.match(settingsSrc, /draft\.autoSortPopulatedSections/);
});

test("Wave2-3: 手机端 390×844 首屏排布、深浅主题自适应与零违规 CSS 守门", () => {
    const indexScss = readSrc("index.scss");
    assert.equal(indexScss.includes("lvct-detail__profile-note-clamp"), false, "已移除旧版 3 行截断类");
    assert.match(indexScss, /lvct-detail__mobile-quick-contacts/);
    assert.match(indexScss, /lvct-detail__overview-note-wrap/);
    assert.match(indexScss, /lvct-icebreaker-card__mobile-toggle/);
    assert.match(indexScss, /lvct-person-note-card__body[\s\S]*max-height:\s*235px/);

    const compiled = sass.compile(path.join(SRC, "index.scss"), { style: "compressed" }).css;
    assert.equal((compiled.match(/:has\(/g) ?? []).length, 0, "编译后 CSS 严禁包含 :has(");
    assert.equal((compiled.match(/(?:^|[,}\s]):root\b/g) ?? []).length, 0, "编译后 CSS 严禁污染 :root");
    for (const m of compiled.matchAll(/blur\(\s*(\d+(?:\.\d+)?)px\s*\)/gi)) {
        assert.ok(Number(m[1]) < 15, `发现违规大半径 blur(${m[1]}px)`);
    }
});

test("Wave2-4: 轻量单位纯函数归一化、候选合并（正式机构 + 历史手填去重）、拼音过滤与 .sy 双向编解码", () => {
    const normalized = normalizeLightweightAffiliations([
        { id: "a1", company: "  杭州星辰科技 \n", department: "基础架构部", title: "总监", kind: "work" },
        { id: "a2", company: "杭州星辰科技", department: "基础架构部", title: "总监", kind: "work" }, // 语义重复去重
        { id: "a3", company: "   ", department: "空单位" }, // 空公司名剔除
        { id: "a4", company: "浙江大学", title: "校友", kind: "education" },
    ]);
    assert.equal(normalized.length, 2);
    assert.equal(normalized[0].company, "杭州星辰科技");
    assert.equal(normalized[0].department, "基础架构部");
    assert.equal(normalized[0].title, "总监");
    assert.equal(normalized[1].kind, "education");

    const encoded = serializeLightweightOrgsAttr(normalized);
    assert.ok(encoded.length > 0);
    assert.deepEqual(
        parseLightweightOrgsAttr(encoded).map((x) => [x.company, x.department, x.title, x.kind]),
        normalized.map((x) => [x.company, x.department, x.title, x.kind]),
    );
    assert.equal(serializeLightweightOrgsAttr([]), "");
    assert.deepEqual(parseLightweightOrgsAttr("bad-json"), []);

    // .sy 受控区双向往返（含仅部门、仅职务、部门+职务）
    const roundtripInputs = normalizeLightweightAffiliations([
        { id: "lw-1", company: "北京某研究院", department: "数据组", title: "研究员", kind: "work" },
        { id: "lw-2", company: "南京大学", department: "计算机系", kind: "education" },
        { id: "lw-3", company: "杭州某律所", title: "合伙人", kind: "work" },
    ]);
    const md = lightweightOrgsSectionMarkdown(roundtripInputs);
    assert.match(md, /## 🏢 单位与职务（轻量记录）/);
    const reparsed = parseLightweightOrgsSectionMarkdown(md);
    assert.equal(reparsed.length, 3);
    assert.deepEqual(
        reparsed.map((x) => [x.id, x.company, x.department, x.title, x.kind]),
        roundtripInputs.map((x) => [x.id, x.company, x.department, x.title, x.kind]),
    );

    // 候选合并：正式机构 + 历史手填去重（已存在正式机构的不在轻量候选中重复出现）
    const formalOrgs = [
        { docId: ORG_1, name: "华东架构研究院", archived: false },
        { docId: ORG_2, name: "已归档旧厂", archived: true },
    ];
    const people = [
        { lightweightOrgs: [{ id: "1", company: "成都某高校" }, { id: "2", company: "华东架构研究院" }] },
        { lightweightOrgs: [{ id: "3", company: "成都某高校" }, { id: "4", company: "深圳创新中心" }] },
    ];
    const historical = collectHistoricalLightweightOrgNames(people, formalOrgs.map((o) => o.name));
    assert.deepEqual(historical, [
        { name: "成都某高校", count: 2 },
        { name: "深圳创新中心", count: 1 },
    ]);

    const allCandidates = buildOrgComboCandidates(formalOrgs, people, "");
    assert.equal(allCandidates.length, 4);
    assert.equal(allCandidates[0].source, "formal");
    assert.equal(allCandidates[2].source, "lightweight");
    assert.equal(allCandidates[2].name, "成都某高校");
    assert.equal(allCandidates[2].usageCount, 2);

    // 模糊与拼音首字母过滤
    assert.deepEqual(buildOrgComboCandidates(formalOrgs, people, "cdmgx").map((c) => c.name), ["成都某高校"]);
    assert.deepEqual(buildOrgComboCandidates(formalOrgs, people, "创新").map((c) => c.name), ["深圳创新中心"]);
});

test("Wave2-5: 全域显示优先级、共存展示、全要素检索、筛选与 UI 接线", () => {
    const formalProfile: any = {
        readAt: Date.now(),
        affiliations: {
            state: "known",
            value: {
                family: [],
                work: [{
                    id: "m1", orgDocId: ORG_1, personDocId: DOC_1,
                    orgName: "华东架构研究院", department: "内核组", title: "架构师",
                    joinedOn: "", leftOn: "", status: "active", affiliationKind: "work", scope: "current",
                }],
                education: [],
                unspecified: [],
                history: [],
                unresolved: [],
            },
        },
        relationship: { state: "known", labels: ["朋友"] },
    };
    const lwOnlyPerson: any = {
        ...emptyDraft(),
        docId: DOC_1,
        itemId: "item-1",
        name: "李四",
        relatedItemIds: [],
        lightweightOrgs: [{ id: "lw1", company: "外地某分局", department: "外勤科", title: "科员", kind: "work" }],
    };
    const bothPerson: any = {
        ...lwOnlyPerson,
        docId: DOC_2,
        itemId: "item-2",
        name: "王五",
        profile: formalProfile,
    };

    // 仅轻量单位
    assert.equal(primaryContactOrgDisplay(lwOnlyPerson, "work"), "外地某分局 · 外勤科 · 科员");
    assert.equal(allContactOrgDisplay(lwOnlyPerson, "work"), "外地某分局 · 外勤科 · 科员");
    // 共存时：primary 优先正式机构，all 完整展示两者（正式在前）
    assert.match(primaryContactOrgDisplay(bothPerson, "work"), /^华东架构研究院/);
    assert.equal(primaryContactOrgDisplay(bothPerson, "work").includes("外地某分局"), false);
    assert.match(allContactOrgDisplay(bothPerson, "work"), /^华东架构研究院.*；外地某分局 · 外勤科 · 科员$/);

    // 搜索与单位筛选同时兼容轻量单位
    assert.equal(matchesContactQuery(lwOnlyPerson, "外地某分局"), true);
    assert.equal(matchesContactQuery(lwOnlyPerson, "外勤科"), true);
    assert.equal(matchesContactQuery(lwOnlyPerson, "科员"), true);
    assert.equal(matchesContactQuery(lwOnlyPerson, "wdmfj"), true, "支持轻量单位拼音首字母检索");
    assert.equal(filterContacts([lwOnlyPerson], "外勤科").length, 1);

    assert.equal(matchesContactProfileFilters(lwOnlyPerson, { workQuery: "外地某分局" }), true);
    assert.equal(matchesContactProfileFilters(lwOnlyPerson, { workQuery: "不存在单位" }), false);
    const filtered = applyPeopleFilters([lwOnlyPerson, bothPerson], {}, { ...EMPTY_PEOPLE_FILTER, workQuery: "外地某分局" });
    assert.equal(filtered.length, 2);

    // 轻量单位只归「单位与职务（轻量记录）」区块，人脉基本档案不再重复输出同一单位
    const profileMd = profileSectionMarkdown(lwOnlyPerson);
    assert.doesNotMatch(profileMd, /外地某分局|外勤科|科员/);
    const lightweightMd = lightweightOrgsSectionMarkdown(lwOnlyPerson.lightweightOrgs);
    assert.match(lightweightMd, /## 🏢 单位与职务（轻量记录）/);
    assert.match(lightweightMd, /\*\*工作单位\*\*：外地某分局（外勤科 · 科员）/);

    // UI 组件接线核验
    const addSrc = readSrc("components/people/AddPersonDialog.svelte");
    const editSrc = readSrc("components/people/PersonEditDialog.svelte");
    const cardSrc = readSrc("components/people/PersonCard.svelte");
    const peopleSrc = readSrc("components/people/PeopleView.svelte");
    const wbSrc = readSrc("components/Workbench.svelte");
    const coordSrc = readSrc("panels/ui-coordinator.ts");
    assert.match(addSrc, /<OrgComboBox/);
    assert.match(editSrc, /<OrgComboBox/);
    assert.match(cardSrc, /primaryContactOrgDisplay/);
    assert.match(peopleSrc, /allContactOrgDisplay/);
    assert.match(wbSrc, /savePersonLightweightOrgs/);
    assert.match(wbSrc, /upgradeLightweightOrgToFormal/);
    assert.match(coordSrc, /savePersonLightweightOrgs/);
});

test("Wave2-6: 服务层轻量单位直存（不建正式机构文档）、双读自愈、名册投影与一键原子幂等升级正式机构", async () => {
    invalidateRoster();
    invalidateOrganizationScan();

    const docAttrs = new Map<string, Record<string, string>>([[DOC_1, {}]]);
    const docBlocks = new Map<string, Array<{ id: string; root_id: string; markdown: string; ial: string }>>([[DOC_1, []]]);
    const orgDocs = new Map<string, { docId: string; name: string; archived: boolean }>([
        [ORG_1, { docId: ORG_1, name: "已有正式机构", archived: false }],
    ]);
    let createdOrgCount = 0;
    let blockSeq = 1;

    const serializeIal = (id: string, attrs: Record<string, string>) =>
        `{: id="${id}" ${Object.entries(attrs).filter(([, v]) => v !== "").map(([k, v]) => `${k}="${v}"`).join(" ")} }`;

    transportHandler = async (route, body) => {
        if (route === "/api/sqlite/flushTransaction") {
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/attr/setBlockAttrs") {
            const id = String(body.id || "");
            const attrs = (body.attrs ?? {}) as Record<string, string>;
            const cur = docAttrs.get(id) ?? {};
            for (const [k, v] of Object.entries(attrs)) {
                if (v === "") delete cur[k];
                else cur[k] = String(v);
            }
            docAttrs.set(id, cur);
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt || "");
            if (stmt.includes(`id = '${DOC_1}'`) && stmt.includes("type = 'd'")) {
                return { code: 0, msg: "", data: [{ id: DOC_1 }] };
            }
            if (stmt.includes(`WHERE id IN ('${DOC_1}')`) || stmt.includes(`WHERE id = '${DOC_1}' AND type = 'd'`) || stmt.includes(`SELECT id, ial FROM blocks WHERE id IN`) || stmt.includes(`SELECT ial FROM blocks WHERE id = '${DOC_1}'`)) {
                const cur = docAttrs.get(DOC_1) ?? {};
                return { code: 0, msg: "", data: [{ id: DOC_1, content: "张三", ial: serializeIal(DOC_1, cur) }] };
            }
            if (stmt.includes(`root_id = '${DOC_1}'`) && stmt.includes(LIGHTWEIGHT_ORGS_SECTION_ATTR)) {
                const list = (docBlocks.get(DOC_1) ?? []).filter((b) => b.ial.includes(LIGHTWEIGHT_ORGS_SECTION_ATTR));
                return { code: 0, msg: "", data: list };
            }
            if (stmt.includes(`root_id = '${DOC_1}'`) && stmt.includes("custom-lvct-profile")) {
                const list = (docBlocks.get(DOC_1) ?? []).filter((b) => b.ial.includes("custom-lvct-profile"));
                return { code: 0, msg: "", data: list };
            }
            if (stmt.includes("COUNT(*) AS markerCount") && stmt.includes("custom-lvct-org")) {
                if (stmt.includes("AND root_id >")) return { code: 0, msg: "", data: [] };
                const rows = [...orgDocs.values()].map((o: any) => {
                    const draftAttr = o.requestId ? ` custom-lvct-org-draft="${o.requestId}"` : "";
                    const ial = `{: id="20261202100000-mk${o.docId.slice(-5)}" custom-lvct-org="${o.archived ? "archived" : "1"}"${draftAttr} }`;
                    return { root_id: o.docId, ial, maxIal: ial, markerCount: 1 };
                });
                return { code: 0, msg: "", data: rows };
            }
            if (stmt.includes("SELECT id, content, hpath, box FROM blocks WHERE type='d' AND id IN")) {
                const rows = [...orgDocs.values()].map((o) => ({
                    id: o.docId,
                    content: o.name,
                    hpath: `/组织/${o.name}`,
                    box: "20261202100000-nb00001",
                }));
                return { code: 0, msg: "", data: rows };
            }
            if (stmt.includes("custom-lvct-org-draft")) {
                const reqMatch = stmt.match(/custom-lvct-org-draft="([^"]+)"/);
                const reqId = reqMatch?.[1];
                const matchedOrg = reqId ? [...orgDocs.values()].find((o: any) => o.requestId === reqId) : undefined;
                if (!matchedOrg) return { code: 0, msg: "", data: [] };
                const markerId = `20261202100000-mk${matchedOrg.docId.slice(-5)}`;
                return {
                    code: 0,
                    msg: "",
                    data: [{
                        id: markerId,
                        root_id: matchedOrg.docId,
                        box: "20261202100000-nb00001",
                        ial: `{: id="${markerId}" custom-lvct-org="1" custom-lvct-org-draft="${reqId}" }`,
                    }],
                };
            }
            if (stmt.includes("ial LIKE '%custom-lvct-org=\"%'")) {
                const idMatch = stmt.match(/root_id='([^']+)'/);
                const targetOrg: any = idMatch ? orgDocs.get(idMatch[1]) : undefined;
                if (!targetOrg) return { code: 0, msg: "", data: [] };
                const markerId = `20261202100000-mk${targetOrg.docId.slice(-5)}`;
                const draftAttr = targetOrg.requestId ? ` custom-lvct-org-draft="${targetOrg.requestId}"` : "";
                return {
                    code: 0,
                    msg: "",
                    data: [{
                        id: markerId,
                        root_id: targetOrg.docId,
                        box: "20261202100000-nb00001",
                        type: "p",
                        markdown: targetOrg.markerMd ?? `组织：${targetOrg.name}`,
                        ial: `{: id="${markerId}" custom-lvct-org="${targetOrg.archived ? "archived" : "1"}"${draftAttr} }`,
                    }],
                };
            }
            if (stmt.includes("type='d' AND id='")) {
                const idMatch = stmt.match(/id='([^']+)'/);
                const targetOrg = idMatch ? orgDocs.get(idMatch[1]) : undefined;
                if (targetOrg) {
                    return {
                        code: 0,
                        msg: "",
                        data: [{ id: targetOrg.docId, content: targetOrg.name, box: "20261202100000-nb00001", path: `/${targetOrg.docId}.sy` }],
                    };
                }
            }
            if (stmt.includes("ial LIKE '%custom-lvct-org-links=\"%'")) {
                return { code: 0, msg: "", data: [] };
            }
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/block/insertBlock") {
            const parentId = String(body.parentID || DOC_1);
            const md = String(body.data || "");
            const id = `2026120210000${blockSeq++}-blk0001`;
            const list = docBlocks.get(parentId) ?? [];
            const ialLine = md.split("\n").reverse().find((l) => l.trim().startsWith("{:")) ?? `{: id="${id}" }`;
            list.push({ id, root_id: parentId, markdown: md, ial: ialLine });
            docBlocks.set(parentId, list);
            return { code: 0, msg: "", data: [{ doOperations: [{ id, action: "insert" }] }] };
        }
        if (route === "/api/block/updateBlock") {
            const id = String(body.id || "");
            const md = String(body.data || "");
            for (const list of docBlocks.values()) {
                const found = list.find((b) => b.id === id);
                if (found) {
                    found.markdown = md;
                    const ialLine = md.split("\n").reverse().find((l) => l.trim().startsWith("{:"));
                    if (ialLine) found.ial = ialLine;
                }
            }
            return { code: 0, msg: "", data: [{ doOperations: [{ id, action: "update" }] }] };
        }
        if (route === "/api/block/deleteBlock") {
            const id = String(body.id || "");
            for (const [k, list] of docBlocks.entries()) {
                docBlocks.set(k, list.filter((b) => b.id !== id));
            }
            return { code: 0, msg: "", data: [{ doOperations: [{ id, action: "delete" }] }] };
        }
        if (route === "/api/filetree/createDocWithMd") {
            createdOrgCount += 1;
            const newOrgId = `2026120210000${createdOrgCount}-neworg1`;
            const hpath = String(body.path || "");
            const md = String(body.markdown || "");
            const title = hpath.split("/").pop() || "新机构";
            const reqMatch = md.match(/custom-lvct-org-draft="([^"]+)"/);
            const lines = md.split(/\r?\n/);
            const ialIdx = lines.findIndex((l) => l.includes("custom-lvct-org"));
            const markerMd = ialIdx > 0 ? lines[ialIdx - 1].trim() : `组织：${title}`;
            (orgDocs as any).set(newOrgId, { docId: newOrgId, name: title, archived: false, requestId: reqMatch?.[1], markerMd });
            return { code: 0, msg: "", data: newOrgId };
        }
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: [{ id: "name", name: "姓名", type: "block" }],
                        rows: [
                            {
                                id: "item-1",
                                cells: [
                                    { valueType: "block", value: { keyID: "name", type: "block", block: { id: DOC_1, content: "张三" } } },
                                ],
                            },
                        ],
                    },
                },
            };
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            return { code: 0, msg: "", data: { [DOC_1]: "item-1" } };
        }
        return { code: 0, msg: "", data: null };
    };

    const plugin = createMemoryPlugin();
    const settings = makeSettings();
    bindOrgMembershipStorage(plugin);

    // 1. 直接保存 2 个轻量单位：不应新建任何正式机构文档
    const saved = await savePersonLightweightOrgs(plugin, settings, DOC_1, [
        { id: "lw-upgrade", company: "昆明某设计院", department: "结构所", title: "高级工程师", kind: "work" },
        { id: "lw-keep", company: "某摄影协会", title: "会员", kind: "unspecified" },
    ]);
    assert.equal(saved.length, 2);
    assert.equal(createdOrgCount, 0, "保存轻量单位严禁新建正式机构文档");
    assert.ok(docAttrs.get(DOC_1)?.[LIGHTWEIGHT_ORGS_ATTR], "已写入人物文档 IAL");
    assert.equal((docBlocks.get(DOC_1) ?? []).some((b) => b.markdown.includes("昆明某设计院")), true, "已同步写入人物 .sy 受控区");

    // 2. 名册批量投影可带出 lightweightOrgs
    const basePerson: any = { ...emptyDraft(), docId: DOC_1, itemId: "item-1", name: "张三", relatedItemIds: [] };
    const projected = await enrichContactLocationsAndChannels([basePerson]);
    assert.equal(projected[0].lightweightOrgs?.length, 2);
    assert.equal(projected[0].lightweightOrgs?.[0].company, "昆明某设计院");

    // 3. 模拟 IAL 丢失时，从 .sy 受控区块双读恢复并自愈回写 IAL
    delete docAttrs.get(DOC_1)![LIGHTWEIGHT_ORGS_ATTR];
    const dualLoaded = await loadPersonLightweightOrgs(DOC_1);
    assert.equal(dualLoaded.length, 2);
    assert.equal(dualLoaded[0].company, "昆明某设计院");

    // 4. 一键升级「昆明某设计院」为正式机构：创建 1 个正式机构并迁移部门/职务为正式成员，仅移除该条轻量项（保留第 2 条）
    const upgradeRes = await upgradeLightweightOrgToFormal(plugin, settings, DOC_1, "lw-upgrade");
    assert.equal(upgradeRes.upgraded, true);
    assert.equal(upgradeRes.alreadyUpgraded, false);
    assert.equal(upgradeRes.createdOrg, true);
    assert.equal(upgradeRes.orgName, "昆明某设计院");
    assert.equal(createdOrgCount, 1);
    assert.equal(upgradeRes.remaining.length, 1);
    assert.equal(upgradeRes.remaining[0].id, "lw-keep");

    const memStore = (await plugin.loadData("org-membership.json")) as { memberships: any[] };
    assert.equal(memStore.memberships.length, 1);
    assert.equal(memStore.memberships[0].department, "结构所");
    assert.equal(memStore.memberships[0].title, "高级工程师");
    assert.equal(memStore.memberships[0].status, "active");

    // 5. 幂等防重复重试：对同一 lw-upgrade 再次调用不得创建第二个机构或成员
    const retryRes = await upgradeLightweightOrgToFormal(plugin, settings, DOC_1, "lw-upgrade");
    assert.equal(retryRes.upgraded, false);
    assert.equal(retryRes.alreadyUpgraded, true);
    assert.equal(createdOrgCount, 1);
    assert.equal(((await plugin.loadData("org-membership.json")) as { memberships: any[] }).memberships.length, 1);

    // 6. 同名正式机构已存在时：直接复用已有正式机构，不新建第二个机构
    const savedMatch = await savePersonLightweightOrgs(plugin, settings, DOC_1, [
        ...retryRes.remaining,
        { id: "lw-match", company: "已有正式机构", department: "市场部", title: "主管", kind: "work" },
    ]);
    assert.equal(savedMatch.length, 2);
    const upgradeExisting = await upgradeLightweightOrgToFormal(plugin, settings, DOC_1, "lw-match");
    assert.equal(upgradeExisting.upgraded, true);
    assert.equal(upgradeExisting.createdOrg, false);
    assert.equal(upgradeExisting.orgDocId, ORG_1);
    assert.equal(createdOrgCount, 1, "匹配同名正式机构时不得重复新建机构");

    // 7. 同名正式机构已归档：不直接抛错，返回结构化冲突；选择「转入历史成员」可安全落为 former
    orgDocs.get(ORG_1)!.archived = true;
    invalidateOrganizationScan();
    await savePersonLightweightOrgs(plugin, settings, DOC_1, [
        ...(await loadPersonLightweightOrgs(DOC_1)),
        { id: "lw-archived", company: "已有正式机构", department: "历史部", title: "顾问", kind: "work" },
    ]);
    const conflictRes = await upgradeLightweightOrgToFormal(plugin, settings, DOC_1, "lw-archived");
    assert.equal(conflictRes.upgraded, false);
    assert.equal(conflictRes.archivedConflict, true);
    assert.equal(conflictRes.archivedOrgDocId, ORG_1);
    assert.equal(conflictRes.archivedOrgName, "已有正式机构");
    assert.ok((await loadPersonLightweightOrgs(DOC_1)).some((item) => item.id === "lw-archived"), "冲突时不移除轻量项、不静默丢数据");
    const historyRes = await upgradeLightweightOrgToFormal(plugin, settings, DOC_1, "lw-archived", {
        asHistory: true,
        joinedOn: "2020-01-01",
        leftOn: "2021-12-31",
    });
    assert.equal(historyRes.upgraded, true);
    assert.equal(historyRes.historyOnly, true);
    const afterHistory = ((await plugin.loadData("org-membership.json")) as { memberships: any[] }).memberships;
    assert.ok(afterHistory.some((m) => m.orgDocId === ORG_1 && m.personDocId === DOC_1 && m.status === "former" && m.department === "历史部" && m.title === "顾问" && m.leftOn === "2021-12-31"));
    assert.equal((await loadPersonLightweightOrgs(DOC_1)).some((item) => item.id === "lw-archived"), false);
});
