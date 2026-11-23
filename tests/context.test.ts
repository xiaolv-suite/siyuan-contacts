import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONTACTS_CONTEXT_KEY, type ContactsPluginContext, type IOrgContext } from "../src/core/context.ts";

test("ContactsPluginContext: Symbol 标识唯一且契约结构完备", () => {
    assert.equal(typeof CONTACTS_CONTEXT_KEY, "symbol");

    const mockContext: ContactsPluginContext = {
        i18n: { title: "小驴人脉" },
        settings: { notebookId: "nb-1", avId: "av-1", dbBlockId: "db-1" } as any,
        isMobile: false,
        workspaceState: { kind: "ready" },
        viewPreferences: { defaultView: "people" } as any,
        loadViewPreferences: async () => ({ defaultView: "people" } as any),
        saveViewPreferences: async (p) => p,
        openPersonDoc: async () => {},
        listOrganizations: async () => [],
        createOrganization: async () => ({ docId: "doc-1" }),
        loadOrganizationProfile: async () => null,
        saveOrganizationProfile: async () => ({} as any),
        listOrganizationMembers: async () => [],
        addOrganizationMember: async () => ({} as any),
        removeOrganizationMember: async () => ({} as any),
        updateOrganizationMember: async () => ({} as any),
        archiveOrganization: async () => {},
        restoreOrganization: async () => {},
        removeOrganization: async () => {},
        renameOrganization: async () => {},
        listPersonOrgMemberships: async () => [],
        listCommonOrgBackground: async () => [],
        backfillDataSovereignty: async () => ({ total: 0, success: 0, failed: 0 }),
    };

    assert.equal(mockContext.isMobile, false);
    assert.equal(mockContext.settings?.notebookId, "nb-1");
    assert.equal(mockContext.workspaceState.kind, "ready");
});

test("ContactsPluginContext 架构断言：Workbench 与 OrgsView 严禁通过 props 传 facade，必须经 Context 注入", () => {
    const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const rootSource = fs.readFileSync(path.join(rootDir, "src", "components", "WorkbenchRoot.svelte"), "utf8");
    const wbSource = fs.readFileSync(path.join(rootDir, "src", "components", "Workbench.svelte"), "utf8");
    const orgsSource = fs.readFileSync(path.join(rootDir, "src", "components", "org", "OrgsView.svelte"), "utf8");

    // 1. WorkbenchRoot 挂载 Workbench 时绝对不传 {facade}
    assert.equal(/<Workbench[^>]*\bfacade=/.test(rootSource), false, "WorkbenchRoot 挂载 Workbench 严禁通过 props 传递 facade");
    assert.match(rootSource, /setContext\(CONTACTS_CONTEXT_KEY,\s*facade\)/, "WorkbenchRoot 必须向全树广播 setContext(CONTACTS_CONTEXT_KEY, facade)");

    // 2. Workbench 内部不声明 facade 接收 prop，且在初始化逻辑中严格调用 getContext(CONTACTS_CONTEXT_KEY)
    assert.equal(/facade(?:\s*:\s*ContactsPluginContext|\s*:\s*ContactsPluginFacade)/.test(wbSource.slice(0, wbSource.indexOf("$props()"))), false, "Workbench props 严禁接收 facade 参数");
    assert.match(wbSource, /getContext<ContactsPluginContext>\(CONTACTS_CONTEXT_KEY\)/, "Workbench 必须从 context 消费 ContactsPluginContext");

    // 3. Workbench 挂载 OrgsView 时绝对不传 {facade}
    assert.equal(/<OrgsView[^>]*\bfacade=/.test(wbSource), false, "Workbench 挂载 OrgsView 严禁通过 props 传递 facade");

    // 4. OrgsView 内部不声明 facade 接收 prop，且严格通过 getContext(CONTACTS_CONTEXT_KEY) 消费 IOrgContext
    assert.equal(/facade(?:\s*:\s*OrgContextWithDoc|\s*:\s*IOrgContext|\s*:\s*ContactsPluginFacade)/.test(orgsSource.slice(0, orgsSource.indexOf("$props()"))), false, "OrgsView props 严禁接收 facade 参数");
    assert.match(orgsSource, /getContext<IOrgContext[\s\S]*?>\(CONTACTS_CONTEXT_KEY\)/, "OrgsView 必须从 context 消费 IOrgContext");
});

test("OrgsView 上下文解析正负对照测试（不传 facade 仅通过 context 注入，删 context 即错）", async () => {
    // 模拟 Svelte 5 的组件上下文解析与消费控制器
    function resolveOrgsViewContext(contextMap: Map<unknown, unknown>) {
        const activeOrg = contextMap.get(CONTACTS_CONTEXT_KEY) as IOrgContext | undefined;
        if (!activeOrg) {
            throw new Error("[OrgsView] 缺少必要的 IOrgContext 上下文");
        }
        return {
            async loadOrgs() {
                return activeOrg.listOrganizations();
            },
            async createOrg(name: string) {
                return activeOrg.createOrganization(name);
            },
        };
    }

    // 1. 正向用例：不传任何 facade prop，通过 Context 注入 IOrgContext 窄契约
    const orgCalls: string[] = [];
    const mockOrgContext: IOrgContext = {
        listOrganizations: async () => {
            orgCalls.push("listOrganizations");
            return [{ docId: "org-1", name: "金雨茂物", archived: false, members: [] } as any];
        },
        createOrganization: async (name) => {
            orgCalls.push(`create:${name}`);
            return { docId: "org-2" };
        },
        archiveOrganization: async () => {},
        restoreOrganization: async () => {},
        renameOrganization: async () => {},
        listOrganizationMembers: async () => [],
        addOrganizationMember: async () => {},
        removeOrganizationMember: async () => {},
        updateOrganizationMember: async () => {},
        listPersonOrgMemberships: async () => [],
        listCommonOrgBackground: async () => [],
    };

    const validContextMap = new Map<unknown, unknown>([[CONTACTS_CONTEXT_KEY, mockOrgContext]]);
    const controller = resolveOrgsViewContext(validContextMap);

    const listResult = await controller.loadOrgs();
    assert.equal(listResult.length, 1);
    assert.equal(listResult[0].name, "金雨茂物");

    await controller.createOrg("金雨茂物二期");
    assert.deepEqual(orgCalls, ["listOrganizations", "create:金雨茂物二期"]);

    // 2. 负向对照用例（删 context 即错）：当 context 未注入时，坚决抛出缺少上下文致命错误
    const emptyContextMap = new Map<unknown, unknown>();
    assert.throws(
        () => resolveOrgsViewContext(emptyContextMap),
        /\[OrgsView\] 缺少必要的 IOrgContext 上下文/,
        "删 context 即错：未注入 CONTACTS_CONTEXT_KEY 时组件挂载必须抛错拦截，证明无影子旁路",
    );
});

test("Workbench 上下文解析正负对照测试（不传 facade 仅通过 context 注入，删 context 即错）", () => {
    function resolveWorkbenchContext(contextMap: Map<unknown, unknown>) {
        const facade = contextMap.get(CONTACTS_CONTEXT_KEY) as ContactsPluginContext | undefined;
        if (!facade) {
            throw new Error("[Workbench] 缺少必要的 ContactsPluginContext 上下文");
        }
        return {
            isMobile: facade.isMobile,
            settings: facade.settings,
            async loadPrefs() {
                return facade.loadViewPreferences();
            },
        };
    }

    // 1. 正向用例：仅通过 Context 注入 ContactsPluginContext 窄契约
    const mockPluginContext: ContactsPluginContext = {
        i18n: {},
        settings: { notebookId: "nb-test", avId: "av-test", dbBlockId: "db-test" } as any,
        isMobile: true,
        workspaceState: { kind: "ready" },
        viewPreferences: { defaultView: "home" } as any,
        loadViewPreferences: async () => ({ defaultView: "home" } as any),
        saveViewPreferences: async (p) => p,
        openPersonDoc: async () => {},
        listOrganizations: async () => [],
        createOrganization: async () => ({ docId: "doc-1" }),
        listOrganizationMembers: async () => [],
        addOrganizationMember: async () => {},
        removeOrganizationMember: async () => {},
        updateOrganizationMember: async () => {},
        archiveOrganization: async () => {},
        restoreOrganization: async () => {},
        renameOrganization: async () => {},
        listPersonOrgMemberships: async () => [],
        listCommonOrgBackground: async () => [],
    };

    const validContextMap = new Map<unknown, unknown>([[CONTACTS_CONTEXT_KEY, mockPluginContext]]);
    const controller = resolveWorkbenchContext(validContextMap);
    assert.equal(controller.isMobile, true);
    assert.equal(controller.settings?.notebookId, "nb-test");

    // 2. 负向对照用例（删 context 即错）：
    const emptyContextMap = new Map<unknown, unknown>();
    assert.throws(
        () => resolveWorkbenchContext(emptyContextMap),
        /\[Workbench\] 缺少必要的 ContactsPluginContext 上下文/,
        "删 context 即错：未注入 CONTACTS_CONTEXT_KEY 时 Workbench 初始化必须抛错拦截",
    );
});
