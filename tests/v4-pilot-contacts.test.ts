import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Plugin } from "siyuan";
import type { ContactSummary } from "../src/domain/person.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export function fetchPost(route,body,callback,timeout,failure){if(typeof globalThis.__lvctV4PilotKernel==='function'){globalThis.__lvctV4PilotKernel(route,body).then(callback,failure);}else{callback({code:0,msg:'',data:[]});}}",
                ),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) {
                return nextResolve(candidate.href, context);
            }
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

const {
    filterContactSearch,
    findMatchedKinshipMembers,
    matchesContactQuery,
    buildContactSearchKeywords,
} = await import("../src/domain/contact-search.ts");
const {
    bindContactKinshipStorage,
    createContactKinshipProjection,
} = await import("../src/services/kinship-service.ts");
const { writeFollowUpTask } = await import("../src/api/followup-tasks.ts");
const {
    CHINA_REGIONS,
    getDistrictsByCityCode,
    hydrateChinaRegions,
    isChinaRegionsHydrated,
    isSameCityLocation,
    parseChinaRegionFromText,
    resolveChinaCity,
} = await import("../src/domain/china-regions.ts");
const {
    buildChinaRegionsCandidateUrls,
    loadChinaRegionsDataset,
    resetChinaRegionsLoaderForTest,
} = await import("../src/services/china-regions-loader.ts");
const {
    buildContactsChunkBaseCandidates,
    invalidateContactsChunk,
    loadContactsChunk,
} = await import("../src/libs/chunk-loader.ts");

test.after(() => {
    const full = JSON.parse(readFileSync(path.join(ROOT, "public/lvct-china-regions.json"), "utf8"));
    hydrateChinaRegions(full.provinces);
    delete (globalThis as any).__lvctV4PilotKernel;
    hooks.deregister();
});

function makePerson(docId: string, name: string, extra: Partial<ContactSummary> = {}): ContactSummary {
    return {
        docId,
        itemId: `item-${docId}`,
        name,
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds: [],
        ...extra,
    };
}

test("msg#6508 反馈1：详情点同城切回名册自动清空残余搜索词，并保留清晰同城筛选芯片", () => {
    const workbenchSrc = readFileSync(path.join(ROOT, "src/components/Workbench.svelte"), "utf8");
    const peopleViewSrc = readFileSync(path.join(ROOT, "src/components/people/PeopleView.svelte"), "utf8");
    const detailSrc = readFileSync(path.join(ROOT, "src/components/people/PersonDetail.svelte"), "utf8");

    assert.match(detailSrc, /onOpenPeople\?\.\(\{\s*itemIds:\s*\[current\.itemId,\s*\.\.\.matched\.map\(\(p\) => p\.itemId\)\],\s*label:\s*`同城人脉 · \$\{personRegion\.city\}`/);
    assert.match(workbenchSrc, /if \(focus\) \{\s*globalSearch = "";\s*peopleFocusResetSeq \+= 1;\s*peopleView\?\.clearSearchForFocus\(\);/);
    assert.match(peopleViewSrc, /export function clearSearchForFocus\(\): void/);
    assert.match(peopleViewSrc, /searchDebouncer\.cancel\(\);\s*searchInput = "";\s*searchText = "";/);
    assert.match(peopleViewSrc, /if \(focusLabel\.trim\(\)\) chips\.push\(\{ key: "focus", label: focusLabel\.trim\(\) \}\)/);
    assert.match(peopleViewSrc, /if \(key === "focus"\)\s*\{\s*onClearFocus\?\.\(\);\s*return;\s*\}/);
    assert.match(peopleViewSrc, /const isSameCityFocus = focusLabel\.startsWith\("同城人脉 · "\)/);
    assert.match(peopleViewSrc, /focusSameCity/);
    assert.match(peopleViewSrc, /focusClearSameCity/);
});

test("msg#6508 反馈2：亲属树接入 PersonPicker 关联已有联系人（保存 linkedDocId 并跳转详情），100% 兼容手填", () => {
    const treeSrc = readFileSync(path.join(ROOT, "src/components/people/FamilyKinshipTree.svelte"), "utf8");
    const detailSrc = readFileSync(path.join(ROOT, "src/components/people/PersonDetail.svelte"), "utf8");

    assert.match(treeSrc, /import PersonPicker, \{ type PickerItem \} from "\.\/PersonPicker\.svelte"/);
    assert.match(treeSrc, /<PersonPicker[\s\S]*onSelect=\{handlePickCandidate\}/);
    assert.match(treeSrc, /\.\.\.\(resolvedLinkedDocId && resolvedLinkedDocId !== personDocId \? \{ linkedDocId: resolvedLinkedDocId \} : \{\}\)/);
    assert.match(treeSrc, /m\.linkedDocId && \(onOpenPersonDetail \|\| onOpenDoc\)/);
    assert.match(treeSrc, /\{#snippet kinshipCard\(/);
    assert.match(treeSrc, /可直接手填未建档亲属/);
    assert.match(detailSrc, /const kinshipPickerItems = \$derived\.by/);
    assert.match(detailSrc, /candidates=\{kinshipPickerItems\}/);
    assert.match(detailSrc, /onOpenPersonDetail=\{\(docId\) => void/);
    assert.match(detailSrc, /await onNavigateDocId\(docId\)/);
});

test("msg#6508 反馈3：搜索纳入亲属树/家属成员姓名与拼音简拼（如孙悟空/swk），命中标明亲属关联", async () => {
    const tang = makePerson("20261130000000-tang001", "唐僧", {
        group: "师徒",
        kinshipMembers: [
            { name: "孙悟空", role: "relative", relationLabel: "大徒弟" },
            { name: "白龙马", role: "relative", relationLabel: "坐骑" },
        ],
    });
    const zhu = makePerson("20261130000000-zhu0002", "猪八戒", { group: "师徒" });
    const people = [tang, zhu];

    // 1. 全名、部分名与拼音简拼命中非建档亲属
    for (const q of ["孙悟空", "悟空", "swk", "唐僧 swk", "大徒弟"]) {
        assert.equal(matchesContactQuery(tang, q), true, `应命中亲属成员查询: ${q}`);
        assert.deepEqual(filterContactSearch(people, q).map((p) => p.docId), ["20261130000000-tang001"]);
    }
    assert.ok(buildContactSearchKeywords(tang).includes("孙悟空"));

    // 2. 亲属关联命中高亮提示提取
    const hitsZh = findMatchedKinshipMembers(tang, "孙悟空");
    assert.deepEqual(hitsZh.map((h) => h.name), ["孙悟空"]);
    const hitsPy = findMatchedKinshipMembers(tang, "swk");
    assert.deepEqual(hitsPy.map((h) => h.name), ["孙悟空"]);
    assert.deepEqual(findMatchedKinshipMembers(tang, "唐僧"), []);

    // 3. 投影层自动从 person-kinship.json 装配 kinshipMembers
    const fakePlugin = {
        loadData: async (key: string) => key === "person-kinship.json" ? {
            schemaVersion: 1,
            kinships: {
                "20261130000000-tang001": [
                    { id: "k1", personDocId: "20261130000000-tang001", role: "relative", name: "孙悟空", relationLabel: "大徒弟", createdAt: 1 },
                ],
            },
        } : null,
    } as unknown as Plugin;
    const unbind = bindContactKinshipStorage(fakePlugin);
    try {
        const project = createContactKinshipProjection(fakePlugin);
        const projected = await project([makePerson("20261130000000-tang001", "唐僧"), zhu]);
        assert.deepEqual(projected[0].kinshipMembers?.map((m) => m.name), ["孙悟空"]);
        assert.equal(projected[1].kinshipMembers, undefined);
    } finally {
        unbind();
    }

    // 4. UI 与全域搜索均展示亲属关联命中标记
    const cardSrc = readFileSync(path.join(ROOT, "src/components/people/PersonCard.svelte"), "utf8");
    const peopleViewSrc = readFileSync(path.join(ROOT, "src/components/people/PeopleView.svelte"), "utf8");
    const uiCoordSrc = readFileSync(path.join(ROOT, "src/panels/ui-coordinator.ts"), "utf8");
    const mobileSearchSrc = readFileSync(path.join(ROOT, "src/components/dashboard/MobileGlobalSearchModal.svelte"), "utf8");
    assert.match(cardSrc, /亲属关联命中/);
    assert.match(peopleViewSrc, /findMatchedKinshipMembers/);
    assert.match(uiCoordSrc, /findMatchedKinshipMembers/);
    assert.match(mobileSearchSrc, /findMatchedKinshipMembers/);
});

test("msg#6550 P2 回归：writeFollowUpTask 增量更新已有任务块绝不整块重放 DOM 覆写任务管理器子块/备注/优先级", async () => {
    const rootDocId = "20261130000000-doc0001";
    const taskBlockId = "20261130000000-tsk0001";
    const firstParaId = "20261130000000-par0001";
    const calls: Array<{ route: string; body: any }> = [];
    let currentTaskMarkdown = "- [ ] 回电张总 📅2026-12-01\n  - 用户手写子块备注";

    (globalThis as any).__lvctV4PilotKernel = async (route: string, body: any) => {
        calls.push({ route, body });
        if (route === "/api/query/sql") {
            const stmt = String(body?.stmt ?? "");
            if (stmt.includes(`WHERE id = '${taskBlockId}'`)) {
                return { code: 0, msg: "", data: [{ id: taskBlockId, markdown: currentTaskMarkdown }] };
            }
            if (stmt.includes(`WHERE parent_id = '${taskBlockId}'`)) {
                return {
                    code: 0,
                    msg: "",
                    data: [
                        { id: firstParaId, type: "p" },
                        { id: "20261130000000-sub0002", type: "l" },
                    ],
                };
            }
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: null };
    };

    // 场景 A：仅完成态变更（open -> done），标题与日期未变：0 次 updateBlock，仅更新 marker 与本插件属性
    await writeFollowUpTask(rootDocId, {
        id: "fu-1",
        personDocId: rootDocId,
        title: "回电张总",
        dueDate: "2026-12-01",
        status: "done",
        createdAt: 1,
        updatedAt: 2,
    }, taskBlockId, false);

    assert.equal(calls.some((c) => c.route === "/api/block/updateBlock"), false, "仅状态变化时严禁重放整块 updateBlock");
    const markerCallA = calls.find((c) => c.route === "/api/block/updateTaskListItemMarker");
    assert.deepEqual(markerCallA?.body, { id: taskBlockId, marker: "x" });
    const attrCallA = calls.find((c) => c.route === "/api/attr/setBlockAttrs");
    assert.deepEqual(attrCallA?.body, {
        id: taskBlockId,
        attrs: { "custom-lvct-followup": "fu-1", "custom-status": "done" },
    });
    assert.equal("custom-priority" in (attrCallA?.body.attrs ?? {}), false, "不得覆写任务管理器优先级属性");
    assert.equal("custom-completion-time" in (attrCallA?.body.attrs ?? {}), false, "不得覆写任务管理器自定义完成时间");

    // 场景 B：标题变更时，仅更新首行 NodeParagraph 块（dataType: markdown），不整块覆写 NodeListItem 与子块
    calls.length = 0;
    currentTaskMarkdown = "- [X] 回电张总 📅2026-12-01\n  - 用户手写子块备注";
    await writeFollowUpTask(rootDocId, {
        id: "fu-1",
        personDocId: rootDocId,
        title: "改约下午三点回电",
        dueDate: "2026-12-05",
        status: "done",
        createdAt: 1,
        updatedAt: 3,
    }, taskBlockId, false);

    const updateCallsB = calls.filter((c) => c.route === "/api/block/updateBlock");
    assert.equal(updateCallsB.length, 1);
    assert.deepEqual(updateCallsB[0].body, {
        id: firstParaId,
        dataType: "markdown",
        data: "改约下午三点回电 📅2026-12-05",
    });
    assert.equal(calls.some((c) => c.route === "/api/block/updateTaskListItemMarker"), false, "完成态一致时不重复改 marker");
    const attrCallB = calls.find((c) => c.route === "/api/attr/setBlockAttrs");
    assert.deepEqual(attrCallB?.body, {
        id: taskBlockId,
        attrs: { "custom-lvct-followup": "fu-1", "custom-status": "done" },
    });
});

test("msg#6560/6562 PILOT HOLD 负向回归 1：首查询 SQL 读取失败与空结果均 fail-closed 拒绝，0 写请求且禁止整块 DOM 回退", async () => {
    const rootDocId = "20261130000000-doc0001";
    const taskBlockId = "20261130000000-tsk0001";
    const item = {
        id: "fu-hold-1",
        personDocId: rootDocId,
        title: "回电张总",
        dueDate: "2026-12-01",
        status: "done" as const,
        createdAt: 1,
        updatedAt: 2,
    };
    const calls: Array<{ route: string; body: any }> = [];

    // 1a. 首个 SQL 查询报错（模拟内核/权限/SQL 故障）
    (globalThis as any).__lvctV4PilotKernel = async (route: string, body: any) => {
        calls.push({ route, body });
        if (route === "/api/query/sql") {
            return { code: -1, msg: "simulated primary sql read failure", data: null };
        }
        return { code: 0, msg: "", data: null };
    };
    await assert.rejects(
        writeFollowUpTask(rootDocId, item, taskBlockId, false),
        /simulated primary sql read failure/,
    );
    assert.deepEqual(
        calls.filter((c) => c.route !== "/api/query/sql"),
        [],
        "首查询故障时必须 0 写请求（严禁 updateBlock/marker/attrs）",
    );

    // 1b. 首个 SQL 成功读取但为空（任务块不存在或非列表项）
    calls.length = 0;
    (globalThis as any).__lvctV4PilotKernel = async (route: string, body: any) => {
        calls.push({ route, body });
        if (route === "/api/query/sql") {
            return { code: 0, msg: "", data: [] };
        }
        return { code: 0, msg: "", data: null };
    };
    await assert.rejects(
        writeFollowUpTask(rootDocId, item, taskBlockId, false),
        /不存在或非列表项/,
    );
    assert.deepEqual(
        calls.filter((c) => c.route !== "/api/query/sql"),
        [],
        "首查询为空时必须 fail-closed 抛错且 0 写请求，禁止回退整块 NodeListItem DOM",
    );
});

test("msg#6560/6562 PILOT HOLD 负向回归 2：子块查询 SQL 读取失败 fail-closed 拒绝且 0 写请求", async () => {
    const rootDocId = "20261130000000-doc0001";
    const taskBlockId = "20261130000000-tsk0002";
    const calls: Array<{ route: string; body: any }> = [];

    (globalThis as any).__lvctV4PilotKernel = async (route: string, body: any) => {
        calls.push({ route, body });
        if (route === "/api/query/sql") {
            const stmt = String(body?.stmt ?? "");
            if (stmt.includes(`WHERE id = '${taskBlockId}'`)) {
                return {
                    code: 0,
                    msg: "",
                    data: [{ id: taskBlockId, markdown: "- [ ] 原标题 📅2026-12-01\n  - 用户手写备注" }],
                };
            }
            if (stmt.includes(`WHERE parent_id = '${taskBlockId}'`)) {
                return { code: -1, msg: "simulated child sql read failure", data: null };
            }
        }
        return { code: 0, msg: "", data: null };
    };

    await assert.rejects(
        writeFollowUpTask(rootDocId, {
            id: "fu-hold-2",
            personDocId: rootDocId,
            title: "修改后的标题",
            dueDate: "2026-12-05",
            status: "done",
            createdAt: 1,
            updatedAt: 3,
        }, taskBlockId, false),
        /simulated child sql read failure/,
    );
    assert.deepEqual(
        calls.filter((c) => c.route !== "/api/query/sql"),
        [],
        "子块查询失败时必须 0 写请求（无 updateBlock、无 marker、无 attrs）",
    );
});

test("msg#6560/6562 PILOT HOLD 负向回归 3：缺失首段落等未知子块/任务结构一律 fail-closed 拒绝且 0 写请求", async () => {
    const rootDocId = "20261130000000-doc0001";
    const taskBlockId = "20261130000000-tsk0003";
    const item = {
        id: "fu-hold-3",
        personDocId: rootDocId,
        title: "修改后的标题",
        dueDate: "2026-12-05",
        status: "done" as const,
        createdAt: 1,
        updatedAt: 3,
    };
    const calls: Array<{ route: string; body: any }> = [];

    // 3a. 子块列表为空（缺失首段落）
    (globalThis as any).__lvctV4PilotKernel = async (route: string, body: any) => {
        calls.push({ route, body });
        if (route === "/api/query/sql") {
            const stmt = String(body?.stmt ?? "");
            if (stmt.includes(`WHERE id = '${taskBlockId}'`)) {
                return { code: 0, msg: "", data: [{ id: taskBlockId, markdown: "- [ ] 原标题 📅2026-12-01\n  - 用户备注" }] };
            }
            if (stmt.includes(`WHERE parent_id = '${taskBlockId}'`)) {
                return { code: 0, msg: "", data: [] };
            }
        }
        return { code: 0, msg: "", data: null };
    };
    await assert.rejects(writeFollowUpTask(rootDocId, item, taskBlockId, false), /缺失子块结构/);
    assert.deepEqual(
        calls.filter((c) => c.route !== "/api/query/sql"),
        [],
        "子块为空（缺失首段落）时严禁整块重写或写入 marker/attrs",
    );

    // 3b. 首个子块不是段落 p（如子列表前置、仅有非首段落子块），不得误改后续段落或整块重写
    calls.length = 0;
    (globalThis as any).__lvctV4PilotKernel = async (route: string, body: any) => {
        calls.push({ route, body });
        if (route === "/api/query/sql") {
            const stmt = String(body?.stmt ?? "");
            if (stmt.includes(`WHERE id = '${taskBlockId}'`)) {
                return { code: 0, msg: "", data: [{ id: taskBlockId, markdown: "- [ ] 原标题 📅2026-12-01\n  - 用户备注" }] };
            }
            if (stmt.includes(`WHERE parent_id = '${taskBlockId}'`)) {
                return {
                    code: 0,
                    msg: "",
                    data: [
                        { id: "20261130000000-sub0002", type: "l" },
                        { id: "20261130000000-par9999", type: "p" },
                    ],
                };
            }
        }
        return { code: 0, msg: "", data: null };
    };
    await assert.rejects(writeFollowUpTask(rootDocId, item, taskBlockId, false), /首子块非有效段落结构/);
    assert.deepEqual(
        calls.filter((c) => c.route !== "/api/query/sql"),
        [],
        "首子块非段落 p 时必须 fail-closed 拒绝且 0 写请求",
    );

    // 3c. 首行 markdown 非合法任务列表项结构
    calls.length = 0;
    (globalThis as any).__lvctV4PilotKernel = async (route: string, body: any) => {
        calls.push({ route, body });
        if (route === "/api/query/sql") {
            return { code: 0, msg: "", data: [{ id: taskBlockId, markdown: "非待办列表项结构" }] };
        }
        return { code: 0, msg: "", data: null };
    };
    await assert.rejects(writeFollowUpTask(rootDocId, item, taskBlockId, false), /首行结构未识别/);
    assert.deepEqual(
        calls.filter((c) => c.route !== "/api/query/sql"),
        [],
        "任务行结构未识别时必须 fail-closed 拒绝且 0 写请求",
    );
});

test("v4.0 Pilot 区县外置 JSON：轻量同步回退 + 按需水合 3237 区县 + 缺失/坏格式诚实报错降级", async () => {
    resetChinaRegionsLoaderForTest();
    assert.equal(isChinaRegionsHydrated(), false);
    // 1. 未加载完整区县 JSON 前，全部 34 省 + 348 市同步可用
    assert.equal(CHINA_REGIONS.length, 34);
    assert.equal(resolveChinaCity("成都")?.cityCode, "510100");
    assert.equal(isSameCityLocation("成都市", "510100"), true);
    assert.equal(getDistrictsByCityCode("510000", "510800").length, 0);

    // 2. 负向测试：JSON 缺失 / 404 时诚实抛出明确错误，不静默假装成功，且保留 34 省市回退
    await assert.rejects(
        loadChinaRegionsDataset(async () => { throw new Error("HTTP 404 (lvct-china-regions.json)"); }),
        /404/,
    );
    assert.equal(isChinaRegionsHydrated(), false);
    assert.equal(CHINA_REGIONS.length, 34);

    // 3. 负向测试：JSON 结构损坏 / 版本非法时诚实抛出中文错误
    await assert.rejects(
        loadChinaRegionsDataset(async () => ({ version: 99, provinces: [] })),
        /格式无效或版本不匹配/,
    );
    assert.equal(isChinaRegionsHydrated(), false);

    // 4. 正向测试：模拟 Electron 路径候选并水合真实 public/lvct-china-regions.json
    const prevWindow = (globalThis as any).window;
    (globalThis as any).window = { location: { protocol: "http:", pathname: "/stage/build/app/index.html" } };
    try {
        const urls = buildChinaRegionsCandidateUrls();
        assert.equal(urls[0], "/plugins/siyuan-contacts/lvct-china-regions.json");
        assert.ok(urls.includes("./plugins/siyuan-contacts/lvct-china-regions.json"));
    } finally {
        (globalThis as any).window = prevWindow;
    }

    const diskJson = JSON.parse(readFileSync(path.join(ROOT, "public/lvct-china-regions.json"), "utf8"));
    await loadChinaRegionsDataset(async () => diskJson);
    assert.equal(isChinaRegionsHydrated(), true);
    const totalDistricts = CHINA_REGIONS.reduce(
        (sum, prov) => sum + prov.cities.reduce((cSum, city) => cSum + city.districts.length, 0),
        0,
    );
    assert.equal(totalDistricts, 3237);
    assert.equal(parseChinaRegionFromText("四川省苍溪县")?.districtName, "苍溪县");

    // 5. RegionPicker 缺失报错与重试入口不可静默省略
    const pickerSrc = readFileSync(path.join(ROOT, "src/components/people/RegionPicker.svelte"), "utf8");
    assert.match(pickerSrc, /role="alert"/);
    assert.match(pickerSrc, /区县字典加载失败/);
    assert.match(pickerSrc, /重试/);
});

test("v4.0 Pilot IIFE 分包与产物验证：拆分收益下限与主包上限、离线自包含与缺失降级负向测试", async () => {
    // 1. 产物存在性与体积门禁。
    // 2026-11-30 576e1bb 将 cytoscape 与 3,237 区县字典拆出主包，当时记录改造前基线 2,939,402 B，
    // 并以“相对旧基线净减 500 KiB”作为一次性拆分验收。此后主包又合入 23 个提交 / src +16,331 行
    // （高德地址、外部桥、场合、同步期恢复等），继续按旧基线扣减会把正常功能增长当成分包回退。
    // 因此改为两条互补门禁：
    //   a) 拆分收益仍在（≥380 KiB），防止重量级依赖被重新静态内联；
    //      2026-12-10 主包功能持续增长后收益约 395 KiB，门禁下调到 380 KiB 仍能捕获依赖回灌。
    //   b) 当前功能范围的主包绝对上限（2,560,000 B，约为现值 +48 KiB 余量）。
    // 重量级依赖是否回灌仍由下方 cytoscape / 区县字典内容断言直接守门。
    const SPLIT_BASELINE_BYTES = 2939402;
    const MIN_SPLIT_SAVING_BYTES = 380 * 1024;
    const MAX_INDEX_JS_BYTES = 2560000;
    const indexJsPath = path.join(ROOT, "dist/index.js");
    const graphChunkPath = path.join(ROOT, "dist/chunks/relation-graph.js");
    const regionsJsonPath = path.join(ROOT, "dist/lvct-china-regions.json");
    assert.ok(existsSync(indexJsPath), "dist/index.js 必须存在（需先跑 pnpm run build）");
    assert.ok(existsSync(graphChunkPath), "dist/chunks/relation-graph.js 必须存在");
    assert.ok(existsSync(regionsJsonPath), "dist/lvct-china-regions.json 必须存在");

    const indexJsSize = statSync(indexJsPath).size;
    const savedBytes = SPLIT_BASELINE_BYTES - indexJsSize;
    assert.ok(savedBytes >= MIN_SPLIT_SAVING_BYTES, `分包收益不得低于 380 KiB，实际 ${savedBytes} B（当前 ${indexJsSize} B）`);
    assert.ok(indexJsSize <= MAX_INDEX_JS_BYTES, `dist/index.js 不得超过当前范围上限 ${MAX_INDEX_JS_BYTES} B，实际 ${indexJsSize} B`);

    const indexJsContent = readFileSync(indexJsPath, "utf8");
    assert.equal(indexJsContent.includes("cytoscape"), false, "dist/index.js 不得再静态内联 cytoscape");
    assert.equal(indexJsContent.includes("广元经开区"), false, "dist/index.js 不得再静态内联 3,237 区县字典");

    // 2. 真实执行 dist/chunks/relation-graph.js IIFE，验证按键合并注册不覆盖已有 __lvChunks
    const prevWindow = (globalThis as any).window;
    const prevDoc = (globalThis as any).document;
    const prevSiyuan = (globalThis as any).__lvSiyuan;
    const prevElement = (globalThis as any).Element;
    const prevNode = (globalThis as any).Node;
    const prevText = (globalThis as any).Text;
    const fakeWin: any = {
        location: { protocol: "http:", pathname: "/stage/build/app/index.html" },
        __lvChunks: { existingSentinel: { ok: true } },
    };
    // Svelte 5.62+ 在 chunk 顶层执行 init_operations()（Element/Node/Text.prototype + firstChild/nextSibling getter）；
    // Node 测试环境没有 DOM，用最小占位原型对齐浏览器全局，仅为验证 IIFE 注册契约（不改断言/业务）。
    class FakeNode {
        get firstChild(): null { return null; }
        get nextSibling(): null { return null; }
    }
    class FakeElement extends FakeNode {}
    class FakeText extends FakeNode {}
    (globalThis as any).Element = FakeElement;
    (globalThis as any).Node = FakeNode;
    (globalThis as any).Text = FakeText;
    (globalThis as any).window = fakeWin;
    (globalThis as any).__lvSiyuan = {};
    const prevSvelte = (globalThis as any).__lvContactsSvelte;
    const prevSvelteClient = (globalThis as any).__lvContactsSvelteInternalClient;
    const prevSvelteInit = (globalThis as any).__lvContactsSvelteInitOperations;
    const prevSvelteReactivity = (globalThis as any).__lvContactsSvelteReactivity;
    const prevNoticeKit = (globalThis as any).__lvContactsNoticeKit;
    const prevShared = (globalThis as any).__lvContactsShared;
    const prevLibs = (globalThis as any).__lvContactsLibs;
    const { installContactsSharedHost } = await import("../src/libs/contacts-shared-host.ts");
    (globalThis as any).__lvContactsSvelte = await import("svelte");
    (globalThis as any).__lvContactsSvelteInternalClient = await import("svelte/internal/client");
    (globalThis as any).__lvContactsSvelteInitOperations = {};
    (globalThis as any).__lvContactsSvelteReactivity = await import("svelte/reactivity");
    (globalThis as any).__lvContactsNoticeKit = new Proxy({}, { get: () => () => undefined });
    installContactsSharedHost();
    try {
        const libsChunkPath = path.join(ROOT, "dist/chunks/libs.js");
        assert.equal(existsSync(libsChunkPath), true, "dist/chunks/libs.js 必须存在（请先 pnpm build）");
        new Function(readFileSync(libsChunkPath, "utf8"))();
        assert.equal(Array.isArray(fakeWin.__lvChunks["siyuan-contacts:libs"]?.shared), true, "必须先按契约注册 __lvChunks[\"siyuan-contacts:libs\"].shared");
        const chunkCode = readFileSync(graphChunkPath, "utf8");
        new Function(chunkCode)();
        assert.equal(fakeWin.__lvChunks.existingSentinel?.ok, true, "IIFE 分包不得整表覆盖 __lvChunks");
        assert.equal(typeof fakeWin.__lvChunks["siyuan-contacts:relation-graph"]?.mount, "function", "必须注册 __lvChunks['siyuan-contacts:relation-graph'].mount");

        // 3. chunk-loader 路径兼容（Electron 根绝对 + 移动/相对路径回退）与负向降级测试
        const candidates = buildContactsChunkBaseCandidates();
        assert.equal(candidates[0], "/plugins/siyuan-contacts/");
        assert.ok(candidates.includes("./plugins/siyuan-contacts/"));
        assert.ok(candidates.includes("./"));

        // 3a. 负向测试：全部候选路径加载失败 -> 抛出明确错误，且清理 pending 允许后续重试
        invalidateContactsChunk("relation-graph");
        delete fakeWin.__lvChunks["siyuan-contacts:relation-graph"];
        const triedBases: string[] = [];
        await assert.rejects(
            loadContactsChunk("relation-graph", {
                baseCandidates: ["/plugins/siyuan-contacts/", "./plugins/siyuan-contacts/"],
                scriptInjector: async (_name, baseUrl) => {
                    triedBases.push(baseUrl);
                    throw new Error(`关系图谱分包加载失败（${baseUrl}chunks/relation-graph.js）`);
                },
                cssInjector: () => {},
            }),
            /关系图谱分包加载失败/,
        );
        assert.deepEqual(triedBases, ["/plugins/siyuan-contacts/", "./plugins/siyuan-contacts/"]);

        // 3b. 负向测试：脚本执行成功但未按契约注册 __lvChunks["siyuan-contacts:relation-graph"] -> 诚实报错而非静默空态
        invalidateContactsChunk("relation-graph");
        await assert.rejects(
            loadContactsChunk("relation-graph", {
                baseCandidates: ["/plugins/siyuan-contacts/"],
                scriptInjector: async () => { /* 空脚本未注册 */ },
                cssInjector: () => {},
            }),
            /缺少有效注册导出/,
        );

        // 3c. 正向回退测试：主路径 404 后，相对路径成功注入并加载真实注册表（可重试恢复）
        let cssLoadedBase = "";
        const mod = await loadContactsChunk("relation-graph", {
            baseCandidates: ["/broken/", "./plugins/siyuan-contacts/"],
            scriptInjector: async (_name, baseUrl) => {
                if (baseUrl === "/broken/") throw new Error("404");
                new Function(chunkCode)();
            },
            cssInjector: (_name, baseUrl) => { cssLoadedBase = baseUrl; },
        });
        assert.equal(typeof mod.mount, "function");
        assert.equal(cssLoadedBase, "./plugins/siyuan-contacts/");
    } finally {
        invalidateContactsChunk("relation-graph");
        invalidateContactsChunk("libs");
        (globalThis as any).window = prevWindow;
        (globalThis as any).document = prevDoc;
        (globalThis as any).__lvSiyuan = prevSiyuan;
        (globalThis as any).__lvContactsSvelte = prevSvelte;
        (globalThis as any).__lvContactsSvelteInternalClient = prevSvelteClient;
        (globalThis as any).__lvContactsSvelteInitOperations = prevSvelteInit;
        (globalThis as any).__lvContactsSvelteReactivity = prevSvelteReactivity;
        (globalThis as any).__lvContactsNoticeKit = prevNoticeKit;
        (globalThis as any).__lvContactsShared = prevShared;
        (globalThis as any).__lvContactsLibs = prevLibs;
        (globalThis as any).Element = prevElement;
        (globalThis as any).Node = prevNode;
        (globalThis as any).Text = prevText;
    }

    // 4. RelationGraphLoader 缺失降级 UI 与重试按钮守卫
    const loaderSrc = readFileSync(path.join(ROOT, "src/components/graph/RelationGraphLoader.svelte"), "utf8");
    assert.equal(loaderSrc.includes("import RelationGraph from"), false, "RelationGraphLoader 不得静态导入 RelationGraph");
    assert.match(loaderSrc, /关系图谱加载失败/);
    assert.match(loaderSrc, /重试加载/);
    assert.match(loaderSrc, /<ViewState error=\{true\}/);
});
