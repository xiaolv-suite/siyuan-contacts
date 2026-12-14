import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { createRequire, registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Plugin } from "siyuan";

if (typeof (globalThis as any).require !== "function") {
    (globalThis as any).require = createRequire(import.meta.url);
}

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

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
                    `export function fetchPost(route,body,callback,t,failure){globalThis.__lvctR9TestTransport(route,body).then(callback,error=>{if(typeof failure==="function")failure(error);else callback({code:-1,msg:String(error),data:null});});}`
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

Reflect.set(globalThis, "__lvctR9TestTransport", (route: string, body: Record<string, unknown>) => transportHandler(route, body));
test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__lvctR9TestTransport");
});

const {
    buildDefaultMergePlan,
    resolveMergePlan,
    swapMergePlanPrimarySecondary,
    validateMergePlan,
} = await import("../src/domain/duplicate-merge.ts");
const { executeContactMerge } = await import("../src/services/duplicate-merge.ts");
const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
const { exportMigrationBundle, importMigrationBundle, previewMigrationImport } = await import("../src/services/migration-bundle.ts");
/* RM4：迁移实现已下沉到 contacts-lowfreq 分包；Node 侧用同一注册表模拟分包已加载。 */
(globalThis as { __lvChunks?: Record<string, unknown> }).__lvChunks = {
    "contacts-lowfreq": {
        mount: () => ({ destroy() {} }),
        services: { exportMigrationBundle, importMigrationBundle, previewMigrationImport },
    },
};
const { lvBackup } = await import("../src/libs/lv-notice-kit.ts");
const { buildContactWritePlan } = await import("../src/domain/contact-write.ts");
const { birthdayToMs, emptyDraft } = await import("../src/domain/person.ts");
const { normalizeItineraryStore, normalizeItineraryStoreForWrite } = await import("../src/domain/itineraries.ts");
const { parseCsvContacts, generateCsvTemplate } = await import("../src/domain/csv-contacts.ts");
const { parseVcf, parseVcfForImport } = await import("../src/domain/vcard.ts");
const { buildVcfImportPlan, importVcfContacts } = await import("../src/services/vcard.ts");
const { extractNormalizedRegion, filterPeopleByRegion } = await import("../src/domain/region.ts");
const { serializeContactLocationsAttr } = await import("../src/domain/china-regions.ts");
const { FIELD_SPECS } = await import("../src/domain/fields.ts");
const { nextBirthday, formatBirthdayDisplay } = await import("../src/domain/occasions.ts");
const { loadDashboard } = await import("../src/services/dashboard.ts");
const { ANNIVERSARIES_STORAGE_KEY } = await import("../src/data/anniversaries.ts");
const { exportCytoscapeSvg } = await import("../src/domain/graph-image-export.ts");
const { createTrashEntry, normalizeTrashStore } = await import("../src/domain/trash.ts");
const { restoreContactFromTrash } = await import("../src/services/trash.ts");
const { TRASH_STORAGE_KEY } = await import("../src/data/trash.ts");
const { TOPICS_STORAGE_KEY } = await import("../src/data/topics.ts");
const { normalizeTopicStoreForWrite } = await import("../src/domain/topics.ts");
const { ITINERARIES_STORAGE_KEY } = await import("../src/data/itineraries.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");
const { default: LvContactsPlugin } = await import("../src/index.ts");

function makeMemoryPlugin(memory = new Map<string, unknown>()): Plugin {
    return {
        async loadData(key: string) {
            return memory.has(key) ? structuredClone(memory.get(key)) : null;
        },
        async saveData(key: string, value: unknown) {
            memory.set(key, structuredClone(value));
        },
    } as unknown as Plugin;
}

const baseSettings = {
    schemaVersion: 1 as const,
    notebookId: "20261125000000-nb00001",
    notebookName: "测试人脉",
    hostDocId: "20261125000000-host001",
    dbBlockId: "20261125000000-db00001",
    avId: "20261125000000-av00001",
    initializedAt: "2026-11-25T00:00:00Z",
    fieldMap: Object.fromEntries(FIELD_SPECS.map((f) => [f.key, f.key])),
};

test("P0-R9-CONTACTS-1: 切换主次同步交换 plan 主次、字段默认与自定义值，且源码全程使用 effectivePrimary/Secondary", () => {
    const personA = {
        ...emptyDraft(),
        docId: "20261125000000-per000a",
        itemId: "row-a",
        name: "甲",
        phone: "13800000001",
        email: "",
        tags: ["旧友"],
        relatedItemIds: [],
    };
    const personB = {
        ...emptyDraft(),
        docId: "20261125000000-per000b",
        itemId: "row-b",
        name: "乙",
        phone: "13800000002",
        email: "b@example.com",
        tags: ["同事"],
        relatedItemIds: [],
    };

    const initial = buildDefaultMergePlan(personA, personB);
    initial.fields.phone = { choice: "custom", customValue: "13800000001、13800000002" };
    initial.tagsMode = "primary";
    initial.additionalTags = ["重要"];

    const swapped = swapMergePlanPrimarySecondary(initial);
    assert.equal(swapped.primary.docId, personB.docId);
    assert.equal(swapped.secondary.docId, personA.docId);
    assert.equal(swapped.fields.name.choice, "primary");
    assert.equal(swapped.fields.phone.choice, "custom");
    assert.equal(swapped.fields.phone.customValue, "13800000001、13800000002");
    assert.equal(swapped.tagsMode, "secondary");
    assert.deepEqual(swapped.additionalTags, ["重要"]);

    const resolved = resolveMergePlan(swapped);
    assert.equal(resolved.draft.name, "乙");
    assert.equal(resolved.draft.email, "b@example.com");
    assert.equal(resolved.auditSnapshot.primaryDocId, personB.docId);
    assert.equal(resolved.auditSnapshot.secondaryDocId, personA.docId);
    assert.deepEqual(validateMergePlan(swapped), []);

    // 二次切回必须还原为甲主乙次
    const swappedBack = swapMergePlanPrimarySecondary(swapped);
    assert.equal(swappedBack.primary.docId, personA.docId);
    assert.equal(swappedBack.secondary.docId, personB.docId);
    assert.equal(swappedBack.tagsMode, "primary");

    // 验证 ContactMergeWizard.svelte 与 PeopleView.svelte 静态绑定一致
    const wizardSrc = fs.readFileSync(path.join(SRC, "components", "people", "ContactMergeWizard.svelte"), "utf8");
    assert.ok(wizardSrc.includes("swapMergePlanPrimarySecondary(plan)"));
    assert.ok(wizardSrc.includes("primaryDocId: targetPrimary.docId"));
    assert.ok(wizardSrc.includes("removedSecondaryDocId: targetSecondary.docId"));
    assert.ok(wizardSrc.includes("effectivePrimary.name"));
    assert.ok(wizardSrc.includes("effectiveSecondary.name"));

    const peopleViewSrc = fs.readFileSync(path.join(SRC, "components", "people", "PeopleView.svelte"), "utf8");
    assert.ok(peopleViewSrc.includes("plan.primary.docId !== primaryDocId || plan.secondary.docId !== removedSecondaryDocId"));
});

test("P0-R9-CONTACTS-2: dumpData 返回标准对象并经 lvBackup.exportFull → restoreFull 100% 闭环恢复", async () => {
    const srcMemory = new Map<string, unknown>();
    const dstMemory = new Map<string, unknown>();
    const docId = "20261125000000-per0001";
    srcMemory.set(TOPICS_STORAGE_KEY, {
        schemaVersion: 1,
        topics: { [docId]: [{ id: "top-1", text: "共同爱好：摄影", createdAt: 1000 }] },
    });
    srcMemory.set(ITINERARIES_STORAGE_KEY, {
        schemaVersion: 1,
        itineraries: { [docId]: [{ id: "itn-1", personDocId: docId, title: "年度拜访", targetDate: "2026-12-01", checklists: [], status: "planned", createdAt: 1000, updatedAt: 1000 }] },
    });

    const srcFacade = Object.assign(makeMemoryPlugin(srcMemory), contactFacadeMethods);
    const dstFacade = Object.assign(makeMemoryPlugin(dstMemory), contactFacadeMethods);

    const dumped = await srcFacade.dumpData();
    assert.equal(typeof dumped, "object");
    assert.ok(!Array.isArray(dumped) && dumped !== null);
    assert.equal(dumped.schemaVersion, 1);
    assert.equal(dumped.storageKey, "lvct-migration-bundle");

    // 灾备公共 API 现在要求罗盘私有短期授权；通过批准的 compass chunk
    // 测试 bridge 走公开 open* API，不放宽生产 issuer，也不接受 userGesture。
    const originalWindow = (globalThis as any).window;
    const originalDocument = (globalThis as any).document;
    const originalEvent = (globalThis as any).Event;
    const testWindow: any = { __LV_KIT_CHUNKS__: {} };
    class TestEvent { readonly isTrusted = true; }
    try {
        (globalThis as any).Event = TestEvent;
        (globalThis as any).window = testWindow;
        (globalThis as any).document = {};
        let exportSubmission: any = null;
        let restoreSubmission: any = null;
        let exportAuthorization: any = null;
        let restoreAuthorization: any = null;
        testWindow.__LV_KIT_CHUNKS__["lv-kit-compass"] = {
            protocol: 210,
            init: () => ({
                exportBackupFull: async (registry: Map<string, any>) => {
                    const plugins: Record<string, any> = {};
                    for (const [id, entry] of registry.entries()) plugins[id] = { data: await entry.backup() };
                    return { v: 1, ecosystem: "xiaolv", generatedAt: new Date().toISOString(), plugins, partial: false, failed: [] };
                },
                restoreBackupFull: async (registry: Map<string, any>, bundle: any) => {
                    const success: string[] = [], failed: string[] = [];
                    for (const [id, entry] of registry.entries()) {
                        try { (await entry.restore(bundle.plugins?.[id]?.data)) ? success.push(id) : failed.push(id); }
                        catch { failed.push(id); }
                    }
                    return { success, failed };
                },
                openEcosystemBackupExportDialog: async (issue: (event: Event) => any, submit: (auth: any) => Promise<any>) => {
                    exportAuthorization = issue(new TestEvent() as unknown as Event);
                    exportSubmission = await submit(exportAuthorization);
                },
                openEcosystemRestoreDialog: async (_issue: (event: Event) => any, submit: (bundle: any, auth: any) => Promise<any>) => {
                    restoreAuthorization = _issue(new TestEvent() as unknown as Event);
                    restoreSubmission = await submit(exportSubmission, restoreAuthorization);
                },
            }),
        };

        // 无授权与伪造 token / userGesture 必须被拒绝
        await assert.rejects(() => lvBackup.exportFull(), /需要来自罗盘用户手势/);
        await assert.rejects(() => lvBackup.exportFull({ authorization: { token: "forged-token" } }), /需要来自罗盘用户手势/);
        await assert.rejects(() => lvBackup.exportFull({ authorization: { userGesture: true } } as any), /需要来自罗盘用户手势/);

        // 经 lvBackup.openExportDialog/openRestoreDialog 公开链路完成闭环
        const offSrc = lvBackup.register("siyuan-contacts", () => srcFacade.dumpData(), (d) => srcFacade.restoreData(d));
        try {
            await lvBackup.openExportDialog();
            await new Promise((resolve) => setTimeout(resolve, 0));
        } finally {
            offSrc();
        }
        const fullBundle = exportSubmission;
        assert.ok(fullBundle);
        assert.equal(fullBundle.failed.length, 0);
        assert.equal(typeof fullBundle.plugins["siyuan-contacts"].data, "object");
        // 一次性消费：导出授权不可重复使用，也不可跨操作用于 restoreFull
        await assert.rejects(() => lvBackup.exportFull({ authorization: exportAuthorization }), /需要来自罗盘用户手势/);
        await assert.rejects(() => lvBackup.restoreFull(fullBundle), /需要来自罗盘用户手势/);
        await assert.rejects(() => lvBackup.restoreFull(fullBundle, { authorization: exportAuthorization }), /需要来自罗盘用户手势/);

        const offDst = lvBackup.register("siyuan-contacts", () => dstFacade.dumpData(), (d) => dstFacade.restoreData(d));
        try {
            await lvBackup.openRestoreDialog();
            await new Promise((resolve) => setTimeout(resolve, 0));
        } finally {
            offDst();
        }
        const restoreRes = restoreSubmission;
        assert.ok(restoreRes);
        await assert.rejects(() => lvBackup.restoreFull(fullBundle, { authorization: restoreAuthorization }), /需要来自罗盘用户手势/);
        assert.deepEqual(restoreRes.failed, []);
        assert.deepEqual(restoreRes.success, ["siyuan-contacts"]);

        const restoredTopics = normalizeTopicStoreForWrite(dstMemory.get(TOPICS_STORAGE_KEY));
        assert.equal(restoredTopics.topics[docId]?.[0]?.text, "共同爱好：摄影");
        const restoredItns = normalizeItineraryStoreForWrite(dstMemory.get(ITINERARIES_STORAGE_KEY));
        assert.equal(restoredItns.itineraries[docId]?.[0]?.title, "年度拜访");

        // restoreData 兼容字符串输入，并在坏包/失败时返回 false
        const dstMemoryStr = new Map<string, unknown>();
        const dstStrFacade = Object.assign(makeMemoryPlugin(dstMemoryStr), contactFacadeMethods);
        assert.equal(await dstStrFacade.restoreData(JSON.stringify(dumped)), true);
        assert.equal(await dstStrFacade.restoreData(""), false);
        assert.equal(await dstStrFacade.restoreData("{bad json"), false);
        assert.equal(await dstStrFacade.restoreData({ bad: true }), false);
    } finally {
        (globalThis as any).window = originalWindow;
        (globalThis as any).document = originalDocument;
        (globalThis as any).Event = originalEvent;
    }
});

test("P1-R9-CONTACTS-1a: 农历二月廿九/三十写 AV 计划不被公历校验抹空", () => {
    const plan30 = buildContactWritePlan({
        ...emptyDraft(),
        name: "农历三十",
        birthday: "1990-02-30",
        isLunar: true,
    }, "edit");
    const bday30 = plan30.writes.find((w) => w.field === "birthday")!;
    assert.equal(bday30.value, birthdayToMs("1990-02-30", true));
    assert.notEqual(bday30.value, null);

    const plan29 = buildContactWritePlan({
        ...emptyDraft(),
        name: "平年农历二月廿九",
        birthday: "2023-02-29",
        isLunar: true,
    }, "create");
    const bday29 = plan29.writes.find((w) => w.field === "birthday")!;
    assert.equal(bday29.value, birthdayToMs("2023-02-29", true));
    assert.notEqual(bday29.value, null);

    const bfieldSrc = fs.readFileSync(path.join(SRC, "components", "people", "BirthdayField.svelte"), "utf8");
    assert.ok(bfieldSrc.includes("BirthDateCodec.toAvTimestampMs({ birthday: candidate, isLunar: true, lunarLeap: effectiveLeap }) !== null"));
    assert.ok(bfieldSrc.includes("BirthDateCodec.toAvTimestampMs(converted) === null"));
});

test("P1-R9-CONTACTS-1b: 行程合并取消 20 条硬截断，且 executeContactMerge 在写 AV 未完成时严禁删除次人物", async () => {
    const docId = "20261125000000-per0001";
    const items = Array.from({ length: 25 }, (_, i) => ({
        id: `itn-${i + 1}`,
        personDocId: docId,
        title: `行程 ${i + 1}`,
        targetDate: "2026-11-25",
        checklists: [],
        status: "planned" as const,
        createdAt: 1000 + i,
        updatedAt: 1000 + i,
    }));
    const normalized = normalizeItineraryStore({ schemaVersion: 1, itineraries: { [docId]: items } });
    assert.equal(normalized.itineraries[docId].length, 25);
    const strict = normalizeItineraryStoreForWrite({ schemaVersion: 1, itineraries: { [docId]: items } });
    assert.equal(strict.itineraries[docId].length, 25);

    // executeContactMerge: writeDraftCells complete === false 时中止且不迁移/不解绑次人物
    const priDoc = "20261125000000-pri0001";
    const priItem = "row-pri-1";
    const secDoc = "20261125000000-sec0002";
    const secItem = "row-sec-2";
    let unbindCalls = 0;
    const rows = [
        { id: priItem, cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: priDoc, content: "主" } } }] },
        { id: secItem, cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: secDoc, content: "次" } } }] },
    ];
    transportHandler = async (route) => {
        if (route === "/api/av/renderAttributeView") {
            return { code: 0, msg: "", data: { view: { columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })), rows } } };
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            return { code: 0, msg: "", data: { [priDoc]: priItem, [secDoc]: secItem } };
        }
        if (route === "/api/av/setAttributeViewBlockAttr") {
            return { code: -1, msg: "内核拒绝写入", data: null };
        }
        if (route === "/api/av/removeAttributeViewBlocks") {
            unbindCalls += 1;
            return { code: 0, msg: "", data: null };
        }
        return { code: 0, msg: "", data: null };
    };
    const memory = new Map<string, unknown>();
    memory.set(TOPICS_STORAGE_KEY, { schemaVersion: 1, topics: { [secDoc]: [{ id: "t-sec", text: "次谈资", createdAt: 1 }] } });
    const plugin = makeMemoryPlugin(memory);
    const pri = { ...emptyDraft(), docId: priDoc, itemId: priItem, name: "主", phone: "13800000001", relatedItemIds: [] };
    const sec = { ...emptyDraft(), docId: secDoc, itemId: secItem, name: "次", phone: "13800000002", relatedItemIds: [] };
    await assert.rejects(() => executeContactMerge(plugin, baseSettings, buildDefaultMergePlan(pri, sec)), /已中止合并以保护次人物/);
    assert.equal(unbindCalls, 0);
    assert.equal((memory.get(TOPICS_STORAGE_KEY) as any).topics[secDoc].length, 1);
    assert.equal(memory.get(TRASH_STORAGE_KEY), undefined);
});

test("P1-R9-CONTACTS-1c: CSV 列识别(联系人电话)与完整字段导入映射 + vCard 2.1 裸 QP 与软换行", async () => {
    // 1. 「联系人电话」不得误认姓名列，且标准模板中分组/组织/部门/职位/备注全映射
    const csvWithContactPhone = "联系人电话,联系人姓名,分组,组织/公司,部门,职位,备注\r\n13811112222,王五,同事,小驴科技,研发部,架构师,核心伙伴";
    const parsedCustom = parseCsvContacts(csvWithContactPhone);
    assert.equal(parsedCustom.length, 1);
    assert.equal(parsedCustom[0].name, "王五");
    assert.equal(parsedCustom[0].phone, "13811112222");
    assert.equal(parsedCustom[0].group, "同事");
    assert.equal(parsedCustom[0].org, "小驴科技");
    assert.equal(parsedCustom[0].department, "研发部");
    assert.equal(parsedCustom[0].title, "架构师");
    assert.equal(parsedCustom[0].note, "核心伙伴");

    const parsedTpl = parseCsvContacts(generateCsvTemplate());
    assert.equal(parsedTpl[0].group, "同事");
    assert.equal(parsedTpl[0].department, "投资部");
    assert.equal(parsedTpl[0].title, "副总裁");
    assert.equal(parsedTpl[0].note, "大学同学");

    // 2. vCard 2.1 裸 QUOTED-PRINTABLE + 软换行 + 混排中文 UTF-8 解码
    const vcf21 = [
        "BEGIN:VCARD",
        "VERSION:2.1",
        "FN;CHARSET=UTF-8;QUOTED-PRINTABLE:=E5=BC=A0=",
        "=E4=B8=89",
        "NOTE;CHARSET=UTF-8;QUOTED-PRINTABLE:备注=3A=E5=B0=8F=E9=A9=B4",
        "TEL:13800001234",
        "END:VCARD",
    ].join("\r\n");
    for (const parse of [parseVcf, parseVcfForImport]) {
        const [card] = parse(vcf21);
        assert.equal(card.name, "张三");
        assert.equal(card.note, "备注:小驴");
    }

    // 3. services/vcard: CSV 分组进入 draft.group 并写入 AV，组织/部门/职位/备注写入正文块
    invalidateRoster();
    const docs = new Map<string, { id: string; requestId?: string; name: string }>();
    const rows = new Map<string, any>();
    const insertedBlocks: Array<{ id: string; root_id: string; parent_id: string; type: string; content: string; markdown: string; ial: string }> = [];
    let seq = 0;
    const decodeHtml = (s: string) => s
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&");
    const parseDomBlock = (dom: string, parentID: string) => {
        const id = dom.match(/data-node-id="([^"]+)"/)?.[1] ?? `20261125000000-blk${String(++seq).padStart(4, "0")}`;
        const attrPairs: string[] = [`id="${id}"`];
        for (const m of dom.matchAll(/(custom-[a-z0-9-]+)="([^"]*)"/g)) {
            attrPairs.push(`${m[1]}="${m[2]}"`);
        }
        let content = "";
        if (dom.includes("custom-lvct-person-note")) {
            const inner = dom.replace(/^[\s\S]*?<div[^>]*contenteditable="true"[^>]*>([\s\S]*?)<\/div>[\s\S]*$/, "$1");
            content = decodeHtml(inner.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""));
        } else {
            const inner = dom.replace(/^[\s\S]*?<div[^>]*contenteditable="true"[^>]*>([\s\S]*?)<\/div>[\s\S]*$/, "$1");
            content = decodeHtml(inner.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""));
        }
        return {
            id,
            root_id: parentID,
            parent_id: parentID,
            type: "p",
            content,
            markdown: content,
            ial: `{: ${attrPairs.join(" ")}}`,
        };
    };
    transportHandler = async (route, body) => {
        if (route === "/api/av/renderAttributeView") {
            return { code: 0, msg: "", data: { view: { columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })), rows: structuredClone([...rows.values()]) } } };
        }
        if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes("SELECT DISTINCT root_id")) {
                const reqId = stmt.match(/custom-lvct-vcard="([^"]+)"/)?.[1];
                return { code: 0, msg: "", data: [...docs.values()].filter((d) => d.requestId === reqId).map((d) => ({ root_id: d.id })) };
            }
            if (stmt.includes("SELECT id, content FROM blocks WHERE type='d'")) {
                const docId = stmt.match(/id='([^']+)'/)?.[1] ?? "";
                const d = docs.get(docId);
                return { code: 0, msg: "", data: d ? [{ id: d.id, content: d.name }] : [] };
            }
            if (stmt.includes("SELECT id, content, hpath")) {
                const docId = stmt.match(/WHERE id = '([^']+)'/)?.[1] ?? "";
                const d = docs.get(docId);
                return { code: 0, msg: "", data: d ? [{ id: d.id, content: d.name, hpath: `/测试人脉/${d.name}` }] : [] };
            }
            if (stmt.includes("WHERE id = '") && stmt.includes("AND type = 'd'")) {
                const docId = stmt.match(/WHERE id = '([^']+)'/)?.[1] ?? "";
                return { code: 0, msg: "", data: docs.has(docId) ? [{ id: docId }] : [] };
            }
            if (stmt.includes("custom-lvct-person-note")) {
                const rootId = stmt.match(/root_id = '([^']+)'/)?.[1] ?? "";
                return { code: 0, msg: "", data: insertedBlocks.filter((b) => b.root_id === rootId && b.ial.includes("custom-lvct-person-note")) };
            }
            if (stmt.includes("custom-lvct-person-fields")) {
                const rootId = stmt.match(/root_id = '([^']+)'/)?.[1] ?? "";
                return { code: 0, msg: "", data: insertedBlocks.filter((b) => b.root_id === rootId && b.ial.includes("custom-lvct-person-fields")) };
            }
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/filetree/createDocWithMd") {
            const id = `20261125000000-csv${String(++seq).padStart(4, "0")}`;
            const reqId = String(body.markdown ?? "").match(/custom-lvct-vcard="([^"]+)"/)?.[1];
            docs.set(id, { id, requestId: reqId, name: String(body.path).split("/").at(-1) ?? "" });
            return { code: 0, msg: "", data: id };
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            const out: Record<string, string> = {};
            for (const docId of (body.blockIDs as string[]) ?? []) {
                const hit = [...rows.values()].find((r) => r.cells[0]?.value?.block?.id === docId);
                if (hit) out[docId] = hit.id;
            }
            return { code: 0, msg: "", data: out };
        }
        if (route === "/api/av/addAttributeViewBlocks") {
            for (const src of (body.srcs as Array<{ id: string; content: string }>) ?? []) {
                const itemId = `row-${src.id}`;
                rows.set(itemId, { id: itemId, cells: [{ valueType: "block", value: { type: "block", keyID: "name", block: { id: src.id, content: src.content } } }] });
            }
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/av/setAttributeViewBlockAttr") {
            const row = rows.get(String(body.itemID));
            const spec = FIELD_SPECS.find((f) => f.key === body.keyID)!;
            row.cells = row.cells.filter((c: any) => c.value.keyID !== body.keyID);
            row.cells.push({ valueType: spec.type, value: { type: spec.type, keyID: body.keyID, ...(body.value as object) } });
            return { code: 0, msg: "", data: null };
        }
        if (route === "/api/block/insertBlock") {
            const blk = parseDomBlock(String(body.data), String(body.parentID));
            insertedBlocks.push(blk);
            return { code: 0, msg: "", data: [{ doOperations: [{ action: "insert", id: blk.id }] }] };
        }
        if (route === "/api/attr/setBlockAttrs") return { code: 0, msg: "", data: null };
        return { code: 0, msg: "", data: null };
    };

    const plans = await buildVcfImportPlan(baseSettings, csvWithContactPhone);
    assert.equal(plans[0].draft.group, "同事");
    const importReport = await importVcfContacts(baseSettings, [{ planIndex: 0, plan: plans[0] }]);
    assert.equal(importReport.imported, 1, JSON.stringify(importReport));
    const savedRow = [...rows.values()][0];
    assert.equal(savedRow.cells.find((c: any) => c.value.keyID === "group")?.value?.mSelect?.[0]?.content, "同事");
    assert.ok(insertedBlocks.some((b) => b.content.includes("核心伙伴")), "备注已写入人物文档");
    assert.ok(insertedBlocks.some((b) => b.content.includes("小驴科技") && b.content.includes("研发部") && b.content.includes("架构师")), "组织/部门/职位已写入补充资料");
});

test("P1-R9-CONTACTS-1d: 地区解析保留区县与仅选省，按区县与完整省名精确筛选，IAL 优先新键", () => {
    const pDistrict = {
        name: "南京鼓楼人",
        locations: {
            resident: {
                kind: "resident" as const,
                provinceCode: "320000",
                provinceName: "江苏省",
                cityCode: "320100",
                cityName: "南京市",
                districtCode: "320106",
                districtName: "鼓楼区",
            },
        },
    };
    const pProvOnly = {
        name: "仅选省人",
        locations: {
            resident: {
                kind: "resident" as const,
                provinceCode: "320000",
                provinceName: "江苏省",
            },
        },
    };
    const pUnknown = { name: "未填人" };

    const regDist = extractNormalizedRegion(pDistrict);
    assert.equal(regDist.city, "南京");
    assert.equal(regDist.province, "江苏");
    assert.equal(regDist.provinceName, "江苏省");
    assert.equal(regDist.district, "鼓楼区");

    const regProv = extractNormalizedRegion(pProvOnly);
    assert.equal(regProv.province, "江苏");
    assert.equal(regProv.provinceName, "江苏省");
    assert.equal(regProv.provinceCode, "320000");

    assert.deepEqual(filterPeopleByRegion([pDistrict, pProvOnly, pUnknown], "鼓楼区").map((p) => p.name), ["南京鼓楼人"]);
    assert.deepEqual(filterPeopleByRegion([pDistrict, pProvOnly, pUnknown], "江苏省").map((p) => p.name), ["南京鼓楼人", "仅选省人"]);
    assert.deepEqual(filterPeopleByRegion([pDistrict, pProvOnly, pUnknown], "未填写").map((p) => p.name), ["未填人"]);

    // IAL 同时存在旧键与新键时优先 custom-lv-locations
    const oldAttr = serializeContactLocationsAttr({ resident: { kind: "resident", cityName: "北京市" } });
    const newAttr = serializeContactLocationsAttr({ resident: { kind: "resident", provinceCode: "320000", provinceName: "江苏省", cityCode: "320100", cityName: "南京市" } });
    const regIal = extractNormalizedRegion({
        name: "IAL测试",
        ial: `{: id="20261125000000-x1" custom-lvct-locations="${oldAttr}" custom-lv-locations="${newAttr}"}`,
    });
    assert.equal(regIal.city, "南京");
});

test("P1-R9-CONTACTS-2: 双分屏优先激活窗、停用重启用顶栏恢复、uninstall() 清理与 @media print 隐藏", async () => {
    const uiCoordSrc = fs.readFileSync(path.join(SRC, "panels", "ui-coordinator.ts"), "utf8");
    const fnMatch = uiCoordSrc.match(/function visibleEditorRootId\(\)[\s\S]*?\n\}/);
    assert.ok(fnMatch);
    assert.ok(fnMatch[0].indexOf(".layout__wnd--active .protyle:not(.fn__none)") < fnMatch[0].indexOf('querySelectorAll(".protyle:not(.fn__none)")'));

    const scssSrc = fs.readFileSync(path.join(SRC, "index.scss"), "utf8");
    const printMatch = scssSrc.match(/@media print\s*\{[\s\S]*?\n\}/);
    assert.ok(printMatch, "index.scss 应包含 @media print 区块");
    const printSection = printMatch[0];
    assert.ok(printSection.includes(".lvct-strip"));
    assert.ok(printSection.includes(".lvct-doc-strip"));
    assert.ok(printSection.includes("display: none !important"));
    assert.equal(/\.b3-|\.protyle|\.layout__/.test(printSection), false, "@media print 严禁污染宿主元素");

    // 真实插件实例停用 -> 重启用顶栏计数与卸载清理验证
    const prevWindow = (globalThis as any).window;
    const prevCustomEvent = (globalThis as any).CustomEvent;
    (globalThis as any).CustomEvent = class {
        type: string;
        init?: any;
        constructor(type: string, init?: any) {
            this.type = type;
            this.init = init;
        }
    };
    (globalThis as any).window = {
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() { return true; },
        setTimeout,
        clearTimeout,
        setInterval: ((fn: (...args: any[]) => void, ms?: number, ...args: any[]) => {
            const t = setInterval(fn, ms, ...args);
            t.unref?.();
            return t;
        }) as any,
        clearInterval,
    };
    try {
        let topBarCount = 0;
        const plugin = new LvContactsPlugin({} as any, {} as any);
        plugin.addTopBar = () => {
            topBarCount += 1;
            return { remove() {} } as any;
        };
        await plugin.onload();
        plugin.onLayoutReady();
        assert.equal(topBarCount, 1);
        await plugin.onunload();
        await plugin.onload();
        plugin.onLayoutReady();
        assert.equal(topBarCount, 2, "停用后重启用必须重新挂载顶栏按钮");
        await plugin.uninstall();
    } finally {
        if (prevWindow === undefined) delete (globalThis as any).window;
        else (globalThis as any).window = prevWindow;
        if (prevCustomEvent === undefined) delete (globalThis as any).CustomEvent;
        else (globalThis as any).CustomEvent = prevCustomEvent;
    }
});

test("P2-R9-CONTACTS: 6项 P2 修复全面回归（部门视角、免打扰纪念日、未知年农历、SVG主题导出、回收站门禁、用户术语）", async () => {
    // 1. FollowUpGroupList "department"
    const fuSrc = fs.readFileSync(path.join(SRC, "components", "FollowUpGroupList.svelte"), "utf8");
    assert.equal(fuSrc.includes('"dept"'), false);
    assert.ok(fuSrc.includes('"department"'));

    // 2. dashboard 过滤 remindDisabled === true 纪念日
    invalidateRoster();
    transportHandler = async (route) => {
        if (route === "/api/av/renderAttributeView") {
            return { code: 0, msg: "", data: { view: { columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })), rows: [] } } };
        }
        return { code: 0, msg: "", data: [] };
    };
    const now = new Date(2026, 10, 25);
    const memory = new Map<string, unknown>();
    const pDoc = "20261125000000-per0001";
    memory.set(ANNIVERSARIES_STORAGE_KEY, {
        schemaVersion: 1,
        anniversaries: {
            [pDoc]: [
                { id: "a-disabled", personDocId: pDoc, title: "免打扰纪念日", category: "other", date: "2020-11-26", isLunar: false, remindDaysBefore: 7, remindDisabled: true, createdAt: 1, updatedAt: 1 },
                { id: "a-active", personDocId: pDoc, title: "正常纪念日", category: "other", date: "2020-11-26", isLunar: false, remindDaysBefore: 7, remindDisabled: false, createdAt: 1, updatedAt: 1 },
            ],
        },
    });
    const dash = await loadDashboard(makeMemoryPlugin(memory), baseSettings, { birthdayWindowDays: 7, staleThresholdDays: 30, graceDays: 7 }, now);
    const dashAnnivs = dash.actions.flatMap((a) => a.anniversaries ?? []);
    assert.equal(dashAnnivs.some((a) => a.id === "a-disabled"), false);

    // 3. 未知年份农历生日 0000-MM-DD
    const lunarUnknown = nextBirthday("0000-05-20", true, new Date(2026, 0, 1));
    assert.ok(lunarUnknown);
    assert.equal(lunarUnknown.age, undefined);
    assert.equal(formatBirthdayDisplay("0000-05-20", true), "五月二十（农历）");

    // 4. SVG 导出暗色 rgb 背景适配 & RelationGraph 归零空态
    const mockCy = {
        nodes: () => [{ position: () => ({ x: 10, y: 20 }), data: (k: string) => ({ label: "甲", color: "#ea580c", kind: "person", degree: 1 }[k]) }],
        edges: () => [],
        elements: () => ({ boundingBox: () => ({ x1: 0, y1: 0, w: 100, h: 100 }) }),
    } as any;
    const darkSvg = exportCytoscapeSvg(mockCy, { bg: "rgb(30, 41, 59)" });
    assert.ok(darkSvg.includes('fill="#f8fafc"'), "暗色 rgb 背景必须自适应浅色文字");
    assert.ok(darkSvg.includes('stroke="rgb(30, 41, 59)"'), "暗色背景节点描边不得硬编码纯白");

    const graphSrc = fs.readFileSync(path.join(SRC, "components", "graph", "RelationGraph.svelte"), "utf8");
    assert.ok(graphSrc.includes("displayGraph.nodes.length === 0"));
    assert.ok(graphSrc.includes("textColor: palette.text"));

    // 5. 回收站恢复：先校验快照再绑 AV 行；addRelation 失败保留快照与告警
    const invalidEntry = createTrashEntry({ ...emptyDraft(), docId: "20261125000000-bad0001", itemId: "r-bad", name: "甲", email: "invalid-email", relatedItemIds: [] }, 1000);
    const trashPluginBad = makeMemoryPlugin(new Map([[TRASH_STORAGE_KEY, { schemaVersion: 1, entries: [invalidEntry] }]]));
    let bindCalls = 0;
    transportHandler = async (route) => {
        if (route === "/api/query/sql") return { code: 0, msg: "", data: [{ id: invalidEntry.docId }] };
        if (route === "/api/av/addAttributeViewBlocks") { bindCalls += 1; return { code: 0, msg: "", data: null }; }
        return { code: 0, msg: "", data: null };
    };
    await assert.rejects(() => restoreContactFromTrash(trashPluginBad, baseSettings, invalidEntry.id), /校验失败/);
    assert.equal(bindCalls, 0, "快照校验失败不得调用 bindDocsAsRows");

    const docA = "20261125000000-trsha01";
    const docB = "20261125000000-trshb02";
    const relEntry = createTrashEntry({ ...emptyDraft(), docId: docA, itemId: "old-a", name: "甲", relatedItemIds: ["row-b"] }, 1000, [docB]);
    const trashMem = new Map<string, unknown>([[TRASH_STORAGE_KEY, { schemaVersion: 1, entries: [relEntry] }]]);
    const trashPluginRel = makeMemoryPlugin(trashMem);
    let boundA = false;
    transportHandler = async (route, body) => {
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            if (stmt.includes(docA)) return { code: 0, msg: "", data: [{ id: docA }] };
            return { code: 0, msg: "", data: [] };
        }
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            return { code: 0, msg: "", data: boundA ? { [docA]: "row-a-new" } : {} };
        }
        if (route === "/api/av/addAttributeViewBlocks") { boundA = true; return { code: 0, msg: "", data: null }; }
        if (route === "/api/av/renderAttributeView") {
            return {
                code: 0,
                msg: "",
                data: {
                    view: {
                        columns: FIELD_SPECS.map((f) => ({ id: f.key, name: f.nameZh, type: f.type })),
                        rows: [
                            { id: "row-a-new", cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: docA, content: "甲" } } }] },
                            { id: "row-b", cells: [{ valueType: "block", value: { keyID: "name", type: "block", block: { id: docB, content: "乙" } } }] },
                        ],
                    },
                },
            };
        }
        if (route === "/api/av/setAttributeViewBlockAttr" && body.keyID === "related") {
            return { code: -1, msg: "关系列写入失败", data: null };
        }
        return { code: 0, msg: "", data: null };
    };
    invalidateRoster();
    const restoredWithWarn = await restoreContactFromTrash(trashPluginRel, baseSettings, relEntry.id);
    assert.ok(restoredWithWarn.warnings && restoredWithWarn.warnings.length > 0);
    const trashAfterWarn = normalizeTrashStore(trashMem.get(TRASH_STORAGE_KEY));
    assert.equal(trashAfterWarn.entries.length, 1, "addRelation 失败时必须保留回收站快照");

    // 6. settings-health.ts 用户提示不再暴露 AV 术语
    const healthSrc = fs.readFileSync(path.join(SRC, "services", "settings-health.ts"), "utf8");
    for (const badText of ["AV 标识不一致", "AV 归属不一致", "原 AV 渲染列"]) {
        assert.equal(healthSrc.includes(badText), false);
    }
});
