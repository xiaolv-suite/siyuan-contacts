/**
 * 真实 LvContactsPlugin 实例全量委托防自递归单元测试
 *
 * 直接加载并实例化 src/index.ts 导出的真实 LvContactsPlugin 类（严禁用 mock 掩盖
 * OrganizationService / KinshipService / contactFacadeMethods / uiCoordinatorMethods
 * 的自递归、this 绑定错误或死循环），仅在底层 siyuan fetchPost / storage 边界提供内存内核响应。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { ContactsSettings } from "../src/domain/model.ts";

interface KernelBlockRecord {
    id: string;
    root_id: string;
    type: string;
    content: string;
    markdown: string;
    hpath: string;
    path: string;
    box: string;
    ial: string;
}

interface KernelMemoryState {
    notebookId: string;
    hostDocId: string;
    avId: string;
    dbBlockId: string;
    fieldMap: ContactsSettings["fieldMap"];
    blocks: Map<string, KernelBlockRecord>;
    people: Array<{ docId: string; itemId: string; name: string }>;
    seq: number;
}

let kernelState: KernelMemoryState;

function createKernelState(): KernelMemoryState {
    const notebookId = "20261124000000-nb00001";
    const hostDocId = "20261124000000-host001";
    const avId = "20261124000000-av00001";
    const dbBlockId = "20261124000000-db00001";
    const personDocId = "20261124000000-pers001";
    const personItemId = "20261124000000-item001";
    const orgDocId = "20261124000000-org0001";
    const orgMarkerId = "20261124000000-mark001";

    const fieldMap: ContactsSettings["fieldMap"] = {
        name: "key-name",
        phone: "key-phone",
        wechat: "key-wechat",
        email: "key-email",
        website: "key-website",
        birthday: "key-birthday",
        group: "key-group",
        tags: "key-tags",
        related: "key-related",
    };

    const blocks = new Map<string, KernelBlockRecord>([
        [hostDocId, {
            id: hostDocId, root_id: hostDocId, type: "d", content: "人脉数据库", markdown: "# 人脉数据库",
            hpath: "/人脉数据库", path: `/${hostDocId}.sy`, box: notebookId, ial: `{: id="${hostDocId}"}`,
        }],
        [personDocId, {
            id: personDocId, root_id: personDocId, type: "d", content: "白晓华", markdown: "# 白晓华",
            hpath: "/联系人/白晓华", path: `/${personDocId}.sy`, box: notebookId, ial: `{: id="${personDocId}"}`,
        }],
        [orgDocId, {
            id: orgDocId, root_id: orgDocId, type: "d", content: "金雨茂物投资管理股份有限公司", markdown: "# 金雨茂物投资管理股份有限公司",
            hpath: "/组织/金雨茂物投资管理股份有限公司", path: `/${orgDocId}.sy`, box: notebookId, ial: `{: id="${orgDocId}"}`,
        }],
        [orgMarkerId, {
            id: orgMarkerId, root_id: orgDocId, type: "p", content: "组织：金雨茂物投资管理股份有限公司",
            markdown: "**组织**：金雨茂物投资管理股份有限公司",
            hpath: "/组织/金雨茂物投资管理股份有限公司", path: `/${orgDocId}.sy`, box: notebookId,
            ial: `{: id="${orgMarkerId}" custom-lvct-org="1"}`,
        }],
    ]);

    return {
        notebookId,
        hostDocId,
        avId,
        dbBlockId,
        fieldMap,
        blocks,
        people: [{ docId: personDocId, itemId: personItemId, name: "白晓华" }],
        seq: 1,
    };
}

function nextId(prefix: string): string {
    const n = String(kernelState.seq++).padStart(4, "0");
    return `20261124000001-${prefix}${n}`.slice(0, 22);
}

function extractCustomAttr(markdown: string): { attrName: string; attrValue: string } | null {
    const m = markdown.match(/(custom-lvct-[a-z-]+)="([^"]*)"/);
    return m ? { attrName: m[1], attrValue: m[2] } : null;
}

function handleKernelRequest(route: string, body: Record<string, any> = {}): Promise<any> {
    if (route === "/api/query/sql") {
        const stmt = String(body.stmt || "");

        // 1. 组织标记扫描
        if (stmt.includes("custom-lvct-org") && stmt.includes("GROUP BY root_id")) {
            const rows: any[] = [];
            for (const block of kernelState.blocks.values()) {
                const m = block.ial.match(/custom-lvct-org="([^"]*)"/);
                if (m) {
                    const afterMatch = stmt.match(/root_id\s*>\s*'([^']+)'/);
                    if (afterMatch && block.root_id <= afterMatch[1]) continue;
                    rows.push({
                        root_id: block.root_id,
                        ial: block.ial,
                        maxIal: block.ial,
                        markerCount: 1,
                    });
                }
            }
            rows.sort((a, b) => a.root_id.localeCompare(b.root_id));
            return Promise.resolve({ code: 0, msg: "", data: rows });
        }

        // 2. 组织标记读取 (readOrganizationFact / readMarkedBlocks / findOrganizationRequest)
        if (stmt.includes("FROM blocks") && stmt.includes("ial LIKE '%custom-lvct-")) {
            const rootMatch = stmt.match(/root_id\s*=\s*'([^']+)'/);
            const attrMatch = stmt.match(/ial LIKE '%(custom-lvct-[a-z-]+)="([^"%]*)/);
            const attrName = attrMatch?.[1];
            const attrVal = attrMatch?.[2];
            const out: any[] = [];
            for (const b of kernelState.blocks.values()) {
                if (rootMatch && b.root_id !== rootMatch[1]) continue;
                if (attrName) {
                    if (attrVal) {
                        if (!b.ial.includes(`${attrName}="${attrVal}"`)) continue;
                    } else if (!b.ial.includes(`${attrName}="`)) {
                        continue;
                    }
                }
                out.push({ id: b.id, root_id: b.root_id, type: b.type, content: b.content, markdown: b.markdown, ial: b.ial, box: b.box, hpath: b.hpath, path: b.path });
            }
            return Promise.resolve({ code: 0, msg: "", data: out });
        }

        // 3. 文档读取
        if (stmt.includes("type='d'") || stmt.includes("type = 'd'")) {
            const inMatch = stmt.match(/id IN \(([^)]+)\)/);
            const eqMatch = stmt.match(/id\s*=\s*'([^']+)'/);
            const ids = inMatch
                ? inMatch[1].split(",").map((s) => s.trim().replace(/^'|'$/g, ""))
                : eqMatch
                    ? [eqMatch[1]]
                    : [];
            const rows = ids
                .map((id) => kernelState.blocks.get(id))
                .filter((b): b is KernelBlockRecord => Boolean(b && b.type === "d"));
            return Promise.resolve({ code: 0, msg: "", data: rows });
        }

        // 4. 按 id 查块
        const idInMatch = stmt.match(/id IN \(([^)]+)\)/);
        if (idInMatch) {
            const ids = idInMatch[1].split(",").map((s) => s.trim().replace(/^'|'$/g, ""));
            const rows = ids.map((id) => kernelState.blocks.get(id)).filter(Boolean);
            return Promise.resolve({ code: 0, msg: "", data: rows });
        }

        return Promise.resolve({ code: 0, msg: "", data: [] });
    }

    if (route === "/api/av/renderAttributeView") {
        const rows = kernelState.people.map((person) => ({
            id: person.itemId,
            cells: [
                { valueType: "block", value: { keyID: kernelState.fieldMap.name, type: "block", blockID: person.docId, block: { id: person.docId, content: person.name } } },
                { valueType: "phone", value: { keyID: kernelState.fieldMap.phone, type: "phone", phone: { content: "13800138000" } } },
                { valueType: "select", value: { keyID: kernelState.fieldMap.group, type: "select", mSelect: [{ content: "伙伴" }] } },
            ],
        }));
        return Promise.resolve({
            code: 0,
            msg: "",
            data: {
                viewType: "table",
                view: {
                    id: "view-1",
                    columns: [
                        { id: kernelState.fieldMap.name, name: "姓名", type: "block" },
                        { id: kernelState.fieldMap.phone, name: "电话", type: "phone" },
                        { id: kernelState.fieldMap.group, name: "分组", type: "select" },
                    ],
                    rows,
                    rowCount: rows.length,
                },
            },
        });
    }

    if (route === "/api/av/getAttributeViewBoundBlockIDsByItemIDs") {
        const out: Record<string, string> = {};
        for (const p of kernelState.people) out[p.itemId] = p.docId;
        return Promise.resolve({ code: 0, msg: "", data: out });
    }

    if (route === "/api/av/getAttributeViewItemIDsByBoundDocIDs") {
        const out: Record<string, string> = {};
        for (const p of kernelState.people) out[p.docId] = p.itemId;
        return Promise.resolve({ code: 0, msg: "", data: out });
    }

    if (route === "/api/block/getBlockKramdown") {
        const block = kernelState.blocks.get(String(body.id || ""));
        if (!block) return Promise.resolve({ code: -1, msg: "block not found", data: null });
        return Promise.resolve({ code: 0, msg: "", data: { id: block.id, kramdown: block.markdown } });
    }

    if (route === "/api/block/getChildBlocks") {
        const rootId = String(body.id || "");
        const children = [...kernelState.blocks.values()]
            .filter((b) => b.root_id === rootId && b.id !== rootId)
            .map((b) => ({ id: b.id, type: b.type, content: b.content, markdown: b.markdown }));
        return Promise.resolve({ code: 0, msg: "", data: children });
    }

    if (route === "/api/block/appendBlock" || route === "/api/block/insertBlock") {
        const parentId = String(body.parentID || "");
        const data = String(body.data || "");
        const newId = nextId("blk");
        const parent = kernelState.blocks.get(parentId);
        const rootId = parent ? parent.root_id : parentId;
        const parsed = extractCustomAttr(data);
        const ial = parsed ? `{: id="${newId}" ${parsed.attrName}="${parsed.attrValue}"}` : `{: id="${newId}"}`;
        kernelState.blocks.set(newId, {
            id: newId,
            root_id: rootId,
            type: "p",
            content: data,
            markdown: data,
            hpath: parent?.hpath ?? "",
            path: parent?.path ?? `/${rootId}.sy`,
            box: kernelState.notebookId,
            ial,
        });
        return Promise.resolve({ code: 0, msg: "", data: [{ doOperations: [{ id: newId, action: "insert" }] }] });
    }

    if (route === "/api/block/updateBlock") {
        const id = String(body.id || "");
        const data = String(body.data || "");
        const prev = kernelState.blocks.get(id);
        if (prev) {
            const ialLine = data.match(/\n?\{:([^\n]*)\}\s*$/);
            const nextIal = ialLine ? `{: id="${id}" ${ialLine[1].replace(/\bid="[^"]*"\s*/g, "").trim()}}` : prev.ial;
            const bodyWithoutIal = ialLine ? data.slice(0, ialLine.index) : data;
            kernelState.blocks.set(id, { ...prev, content: bodyWithoutIal, markdown: bodyWithoutIal, ial: nextIal });
        }
        return Promise.resolve({ code: 0, msg: "", data: [{ doOperations: [{ id, action: "update" }] }] });
    }

    if (route === "/api/block/deleteBlock") {
        const id = String(body.id || "");
        kernelState.blocks.delete(id);
        return Promise.resolve({ code: 0, msg: "", data: [{ doOperations: [{ id, action: "delete" }] }] });
    }

    if (route === "/api/filetree/createDocWithMd") {
        const docId = nextId("orgdoc");
        const hpath = String(body.path || body.hpath || "/组织/新组织");
        const name = hpath.split("/").filter(Boolean).pop() || "新组织";
        const md = String(body.markdown || "");
        kernelState.blocks.set(docId, {
            id: docId,
            root_id: docId,
            type: "d",
            content: name,
            markdown: md,
            hpath,
            path: `/${docId}.sy`,
            box: String(body.notebook || kernelState.notebookId),
            ial: `{: id="${docId}"}`,
        });
        const markerId = nextId("orgmk");
        const draftMatch = md.match(/custom-lvct-org-draft="([^"]*)"/);
        const markerIal = draftMatch
            ? `{: id="${markerId}" custom-lvct-org-draft="${draftMatch[1]}" custom-lvct-org="1"}`
            : `{: id="${markerId}" custom-lvct-org="1"}`;
        const markerLine = md.split("\n").find((l) => l.includes("**组织**")) || `**组织**：${name}`;
        kernelState.blocks.set(markerId, {
            id: markerId,
            root_id: docId,
            type: "p",
            content: markerLine,
            markdown: markerLine,
            hpath,
            path: `/${docId}.sy`,
            box: String(body.notebook || kernelState.notebookId),
            ial: markerIal,
        });
        return Promise.resolve({ code: 0, msg: "", data: docId });
    }

    if (route === "/api/filetree/renameDoc") {
        const docId = String(body.id || "");
        const docPath = String(body.path || "");
        const notebook = String(body.notebook || "");
        const title = String(body.title || "");
        for (const block of kernelState.blocks.values()) {
            if (block.type === "d" && ((docId && block.id === docId) || (docPath && block.path === docPath && (!notebook || block.box === notebook)))) {
                block.content = title;
                const nextHpath = block.hpath.replace(/\/[^/]+$/, `/${title}`);
                const oldHpath = block.hpath;
                block.hpath = nextHpath;
                for (const child of kernelState.blocks.values()) {
                    if (child.root_id === block.id && child.hpath === oldHpath) {
                        child.hpath = nextHpath;
                    }
                }
            }
        }
        return Promise.resolve({ code: 0, msg: "", data: null });
    }

    if (route === "/api/query/flushTransaction") {
        return Promise.resolve({ code: 0, msg: "", data: null });
    }

    if (route === "/api/attr/getBlockAttrs") {
        return Promise.resolve({ code: 0, msg: "", data: {} });
    }

    if (route === "/api/attr/setBlockAttrs") {
        return Promise.resolve({ code: 0, msg: "", data: null });
    }

    if (route === "/api/system/currentTime") {
        return Promise.resolve({ code: 0, msg: "", data: Date.now() });
    }

    return Promise.resolve({ code: 0, msg: "", data: null });
}

Object.assign(globalThis, { __lvctPluginFacadeTestFetch: handleKernelRequest });

if (typeof globalThis.window === "undefined") {
    (globalThis as any).BroadcastChannel = undefined;
    (globalThis as any).window = {
        setTimeout: (fn: (...args: any[]) => void, ms?: number, ...args: any[]) => {
            const t = globalThis.setTimeout(fn, ms, ...args);
            if (typeof (t as any)?.unref === "function") (t as any).unref();
            return t;
        },
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => true,
        localStorage: {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
        },
        __LV_KIT_CHUNKS__: {
            "lv-kit-compass": {
                protocol: 210,
                init: () => ({}),
            },
        },
    };
}

const siyuanStubUrl = "data:text/javascript," + encodeURIComponent(`
export class Plugin {
    constructor() {
        this.name = "siyuan-contacts";
        this.app = { appId: "test-app" };
        this.i18n = {};
        this.eventBus = { on() {}, off() {} };
        this.__store = new Map();
    }
    addIcons() {}
    addCommand() {}
    addTab() {}
    addTopBar() { return undefined; }
    async loadData(key) {
        return this.__store.has(key) ? structuredClone(this.__store.get(key)) : null;
    }
    async saveData(key, value) {
        this.__store.set(key, structuredClone(value));
    }
}
export function getFrontend() { return "desktop"; }
export function getActiveEditor() { return null; }
export function openTab() {}
export function openMobileFileById() {}
export class Dialog {
    constructor() {
        this.element = { querySelector: () => null, style: { setProperty() {} } };
    }
    destroy() {}
}
export function fetchPost(route, body, callback, _timeout, failure) {
    globalThis.__lvctPluginFacadeTestFetch(route, body).then(callback, failure);
}
export function fetchSyncPost() { return { code: 0, data: null }; }
`);

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return { shortCircuit: true, url: siyuanStubUrl };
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
                    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__lvctPluginFacadeTestFetch");
});

const { default: LvContactsPlugin } = await import("../src/index.ts");
const { bindOrgMembershipStorage } = await import("../src/data/org-membership.ts");
const { bindSelfIdentityStorage } = await import("../src/data/self-identity.ts");
const { contactFacadeMethods } = await import("../src/services/contact-facade-methods.ts");
const { uiCoordinatorMethods } = await import("../src/panels/ui-coordinator.ts");
const { SETTINGS_STORAGE_KEY } = await import("../src/domain/model.ts");
const { invalidateOrganizationScan } = await import("../src/services/org.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");

function createReadyPlugin() {
    kernelState = createKernelState();
    invalidateOrganizationScan();
    invalidateRoster();
    const plugin = new LvContactsPlugin() as any;
    const settings: ContactsSettings = {
        schemaVersion: 1,
        notebookId: kernelState.notebookId,
        notebookName: "测试笔记本",
        hostDocId: kernelState.hostDocId,
        avId: kernelState.avId,
        dbBlockId: kernelState.dbBlockId,
        fieldMap: kernelState.fieldMap,
    };
    plugin.settings = settings;
    plugin.workspaceState = { kind: "ready" };
    bindOrgMembershipStorage(plugin);
    bindSelfIdentityStorage(plugin);
    return { plugin, settings };
}

test("真实 LvContactsPlugin 实例：orgService 与 kinshipService 宿主 getter 零自递归且实时透传 settings/lifecycleToken", () => {
    const { plugin, settings } = createReadyPlugin();

    // 1. 直接读取 orgService / kinshipService 的 host 属性，绝不能触发 Maximum call stack size exceeded
    assert.equal(plugin.orgService.host.plugin, plugin);
    assert.equal(plugin.orgService.host.settings, settings);
    assert.equal(plugin.orgService.host.lifecycleToken, plugin.lifecycleToken);
    assert.equal(plugin.orgService.host.isLifecycleActive(plugin.lifecycleToken), true);

    assert.equal(plugin.kinshipService.host.plugin, plugin);
    assert.equal(plugin.kinshipService.host.settings, settings);
    assert.equal(plugin.kinshipService.host.lifecycleToken, plugin.lifecycleToken);
    assert.equal(plugin.kinshipService.host.isLifecycleActive(plugin.lifecycleToken), true);
    assert.equal(plugin.kinshipService.host.getWorkspaceStateKind?.(), "ready");

    // 2. settings 置空后实时同步反映，不缓存过期引用
    plugin.settings = null;
    assert.equal(plugin.orgService.host.settings, null);
    assert.equal(plugin.kinshipService.host.settings, null);
    plugin.settings = settings;
    assert.equal(plugin.orgService.host.settings, settings);
});

test("真实 LvContactsPlugin 实例：完整组织与成员委托链路（添加/归属读取/成员列表/分页/更新/移除）零自递归且真实回读", async () => {
    const { plugin } = createReadyPlugin();
    const orgDocId = "20261124000000-org0001";
    const personDocId = "20261124000000-pers001";

    // 1. 组织列表 & 分页
    const orgs = await plugin.listOrganizations();
    assert.equal(orgs.length, 1);
    assert.equal(orgs[0].name, "金雨茂物投资管理股份有限公司");

    const orgPage = await plugin.listOrganizationsPage({ limit: 50 });
    assert.equal(orgPage.organizations.length, 1);

    // 2. 添加组织成员
    const addReport = await plugin.addOrganizationMember(orgDocId, personDocId, {
        department: "投研部",
        title: "投资总监",
        joinedOn: "2024-03-01",
    });
    assert.equal(addReport.fact, "verified");
    const membershipId = addReport.membership.id;
    assert.ok(membershipId);

    // 3. 人物详情「组织归属」读取（曾报 Maximum call stack size exceeded）
    const personMemberships = await plugin.listPersonOrgMemberships(personDocId);
    assert.equal(personMemberships.length, 1);
    assert.equal(personMemberships[0].orgDocId, orgDocId);
    assert.equal(personMemberships[0].orgName, "金雨茂物投资管理股份有限公司");
    assert.equal(personMemberships[0].department, "投研部");
    assert.equal(personMemberships[0].title, "投资总监");

    // 4. 组织页「组织人脉全貌」成员列表读取（曾因自递归异常降级显示 0 名成员）
    const orgMembers = await plugin.listOrganizationMembers(orgDocId);
    assert.equal(orgMembers.length, 1);
    assert.equal(orgMembers[0].personDocId, personDocId);
    assert.equal(orgMembers[0].personName, "白晓华");

    // 5. 组织管理弹窗「成员」分页列表读取（曾报 Maximum call stack size exceeded）
    const orgMemberPage = await plugin.listOrganizationMembersPage(orgDocId, {
        query: "",
        status: "all",
        offset: 0,
        limit: 20,
    });
    assert.equal(orgMemberPage.total, 1);
    assert.equal(orgMemberPage.items.length, 1);
    assert.equal(orgMemberPage.items[0].personName, "白晓华");

    // 6. 组织成员更新 & 档案读写 & 共同背景 & 投影预览
    const updateReport = await plugin.updateOrganizationMember(
        membershipId,
        { title: "执行董事" },
        addReport.membership,
    );
    assert.equal(updateReport.membership.title, "执行董事");

    await plugin.saveOrganizationProfile(orgDocId, {
        name: "金雨茂物投资管理股份有限公司",
        shortName: "金雨茂物",
        qccUrl: "",
        logoUrl: "",
        logoDataUrl: "",
        description: "私募股权投资机构",
        departments: [],
        customFields: [],
    }, null);
    const loadedProfile = await plugin.loadOrganizationProfile(orgDocId);
    assert.equal(loadedProfile?.shortName, "金雨茂物");

    const commonBg = await plugin.listCommonOrgBackground(personDocId);
    assert.ok(Array.isArray(commonBg));

    const projectionPreview = await plugin.previewOrganizationProjections([orgDocId, personDocId]);
    assert.ok(Array.isArray(projectionPreview.targets));

    // 7. 新建组织（真实走 createOrganization -> orgService -> startOrganizationCreate）
    const createdOrg = await plugin.createOrganization("测试新建研究院");
    assert.match(createdOrg.docId, /^\d{14}-[0-9a-z]{7}$/);

    // 8. 归档/恢复/改名/移除组织（全部走 orgService 委托链）
    await plugin.archiveOrganization(createdOrg.docId);
    await plugin.restoreOrganization(createdOrg.docId);
    await plugin.renameOrganization(createdOrg.docId, "测试研究院改名");
    await plugin.removeOrganization(createdOrg.docId);

    // 9. 移除组织成员并核对三路读取均实时收敛为空
    const removeReport = await plugin.removeOrganizationMember(membershipId, updateReport.membership);
    assert.equal(removeReport.fact, "verified");
    assert.deepEqual(await plugin.listPersonOrgMemberships(personDocId), []);
    assert.deepEqual(await plugin.listOrganizationMembers(orgDocId), []);
    const emptyPage = await plugin.listOrganizationMembersPage(orgDocId, { query: "", status: "all", offset: 0, limit: 20 });
    assert.equal(emptyPage.total, 0);
    await plugin.onunload();
});

test("真实 LvContactsPlugin 实例：全部门面委托方法（contactFacadeMethods + uiCoordinatorMethods + 偏好 + 亲属）逐一核验无自递归", async () => {
    const { plugin, settings } = createReadyPlugin();
    await plugin.saveData(SETTINGS_STORAGE_KEY, settings);
    await plugin.onload();
    // onload 后重新绑定到带 settings 的就绪态（模拟真内核初始化完成）
    plugin.settings = settings;
    plugin.workspaceState = { kind: "ready" };

    try {
        // 1. 门面方法完整性校验：Object.assign 挂载的全部方法必须在真实实例上可调用且为 function
        for (const name of Object.keys(contactFacadeMethods)) {
            assert.equal(typeof plugin[name], "function", `contactFacadeMethods.${name} 必须真实挂载在 LvContactsPlugin 实例上`);
        }
        for (const name of Object.keys(uiCoordinatorMethods)) {
            assert.equal(typeof plugin[name], "function", `uiCoordinatorMethods.${name} 必须真实挂载在 LvContactsPlugin 实例上`);
        }

        // 2. 亲属服务（kinshipService）真实委托闭环
        const initialKinships = await plugin.loadPersonKinships("20261124000000-pers001");
        assert.deepEqual(initialKinships, []);
        await plugin.addPersonKinship({
            id: "kin-1",
            personDocId: "20261124000000-pers001",
            name: "白小华",
            relation: "子女",
            updatedAt: Date.now(),
        });
        const afterAddKinships = await plugin.loadPersonKinships("20261124000000-pers001");
        assert.equal(afterAddKinships.length, 1);
        await plugin.removePersonKinship("20261124000000-pers001", "kin-1");
        assert.deepEqual(await plugin.loadPersonKinships("20261124000000-pers001"), []);

        // 3. 偏好读写、待办操作列表与基础门面委托（绝不发生栈溢出）
        const prefs = await plugin.loadViewPreferences();
        assert.ok(prefs && typeof prefs === "object");
        const savedPrefs = await plugin.saveViewPreferences(prefs);
        assert.ok(savedPrefs && typeof savedPrefs === "object");

        const pendingOps = await plugin.listPendingOrganizationOperations();
        assert.ok(Array.isArray(pendingOps));

        const contacts = await plugin.listContacts();
        assert.equal(contacts.length, 1);

        // 4. 其余高频只读/导出/管理委托链全量防自递归冒烟（绝不触发 RangeError: Maximum call stack size exceeded）
        const smokeCalls: Array<[string, () => unknown]> = [
            ["loadDashboard", () => plugin.loadDashboard({ birthdayWindowDays: 7 })],
            ["loadRecentInteractions", () => plugin.loadRecentInteractions()],
            ["loadInteractionEvents", () => plugin.loadInteractionEvents()],
            ["listPersonExchanges", () => plugin.listPersonExchanges("20261124000000-pers001")],
            ["listPersonAliases", () => plugin.listPersonAliases("20261124000000-pers001")],
            ["listPersonFollowUps", () => plugin.listPersonFollowUps("20261124000000-pers001")],
            ["loadPersonNote", () => plugin.loadPersonNote("20261124000000-pers001")],
            ["loadPersonFields", () => plugin.loadPersonFields("20261124000000-pers001")],
            ["loadPersonFacts", () => plugin.loadPersonFacts("20261124000000-pers001")],
            ["loadPersonChannels", () => plugin.loadPersonChannels("20261124000000-pers001")],
            ["loadPersonAvatar", () => plugin.loadPersonAvatar("20261124000000-pers001")],
            ["loadPersonBusinessCard", () => plugin.loadPersonBusinessCard("20261124000000-pers001")],
            ["loadSelfIdentity", () => plugin.loadSelfIdentity()],
            ["loadPersonRelationshipLabels", () => plugin.loadPersonRelationshipLabels("20261124000000-pers001")],
            ["loadPersonTopics", () => plugin.loadPersonTopics("20261124000000-pers001")],
            ["loadPersonGiftIdeas", () => plugin.loadPersonGiftIdeas("20261124000000-pers001")],
            ["loadPersonAnniversaries", () => plugin.loadPersonAnniversaries("20261124000000-pers001")],
            ["listUpcomingAnniversaries", () => plugin.listUpcomingAnniversaries(30)],
            ["loadPersonProjects", () => plugin.loadPersonProjects("20261124000000-pers001")],
            ["loadPersonItineraries", () => plugin.loadPersonItineraries("20261124000000-pers001")],
            ["loadPersonPromises", () => plugin.loadPersonPromises("20261124000000-pers001")],
            ["loadPersonLifecycleStage", () => plugin.loadPersonLifecycleStage("20261124000000-pers001")],
            ["loadAllLifecycleStages", () => plugin.loadAllLifecycleStages()],
            ["loadAllCadences", () => plugin.loadAllCadences()],
            ["loadPersonScratchpads", () => plugin.loadPersonScratchpads("20261124000000-pers001")],
            ["loadPersonSocialPreferences", () => plugin.loadPersonSocialPreferences("20261124000000-pers001")],
            ["loadPersonOrigin", () => plugin.loadPersonOrigin("20261124000000-pers001")],
            ["loadAllPersonOrigins", () => plugin.loadAllPersonOrigins()],
            ["listTemplates", () => plugin.listTemplates()],
            ["listTrash", () => plugin.listTrash()],
            ["listOccasions", () => plugin.listOccasions()],
            ["loadReminderDismissals", () => plugin.loadReminderDismissals()],
            ["loadExchangesSummary", () => plugin.loadExchangesSummary()],
            ["loadAllPreMeetingDossiers", () => plugin.loadAllPreMeetingDossiers()],
            ["loadCoolingRadarSummary", () => plugin.loadCoolingRadarSummary()],
            ["loadExportSummary", () => plugin.loadExportSummary()],
            ["exportRosterVcf", () => plugin.exportRosterVcf()],
            ["exportInteractionJson", () => plugin.exportInteractionJson()],
            ["exportFollowUpsJson", () => plugin.exportFollowUpsJson()],
            ["checkFollowups", () => plugin.checkFollowups(false)],
            ["checkFollowUpReminders", () => plugin.checkFollowUpReminders(false)],
            ["removeOrgLinkBlocks", () => plugin.removeOrgLinkBlocks([])],
        ];
        for (const [label, fn] of smokeCalls) {
            try {
                await fn();
            } catch (err) {
                assert.equal(err instanceof RangeError, false, `${label} 严禁触发栈溢出/自递归: ${String(err)}`);
            }
        }

        assert.equal(typeof plugin.getFollowupDueCount(), "number");
        assert.equal(typeof plugin.getEcosystemStatusBadgeText(), "string");
    } finally {
        await plugin.onunload();
    }
});

test("真实 LvContactsPlugin 实例：onDataChanged 触发 reload 并调用 emitDataChanged 广播刷新通知", async () => {
    const { plugin, settings } = createReadyPlugin();
    await plugin.saveData(SETTINGS_STORAGE_KEY, settings);
    await plugin.onload();
    plugin.settings = settings;
    plugin.workspaceState = { kind: "ready" };

    const originalDispatch = (globalThis as any).window.dispatchEvent;
    const dispatchedEvents: any[] = [];
    (globalThis as any).window.dispatchEvent = (event: any) => {
        dispatchedEvents.push(event);
        return true;
    };

    try {
        plugin.onDataChanged();
        // onDataChanged 有 120ms 防抖，等待重载与 emitDataChanged 完成
        await new Promise((resolve) => setTimeout(resolve, 300));

        const dataChangedEvent = dispatchedEvents.find((e) => e.type === "lvct-data-changed");
        assert.ok(dataChangedEvent, "onDataChanged 必须调用 emitDataChanged 派发 lvct-data-changed 事件");
        assert.deepEqual(dataChangedEvent.detail.topics, ["all"], "广播通知必须包含 topics: ['all'] 以刷新工作台与档案条");
        assert.equal(typeof dataChangedEvent.detail.revision, "number", "通知必须包含自增 revision");
    } finally {
        (globalThis as any).window.dispatchEvent = originalDispatch;
        await plugin.onunload();
    }
});
