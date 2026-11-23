import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "node:module";
import { render } from "svelte/server";
import { CONTACTS_CONTEXT_KEY, type ContactsPluginContext, type IOrgContext } from "../src/core/context.ts";

// 注册 Svelte 生产组件运行时渲染加载器
register("../scripts/svelte-loader.mjs", import.meta.url);

const { default: OrgsView } = await import("../src/components/org/OrgsView.svelte");
const { default: Workbench } = await import("../src/components/Workbench.svelte");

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
        listContacts: async () => [],
        listOrganizations: async () => [],
        createOrganization: async () => ({ docId: "doc-1" }),
        loadOrganizationProfile: async () => null,
        saveOrganizationProfile: async () => ({} as any),
        listOrganizationMembers: async () => [],
        addOrganizationMember: async () => ({} as any),
        removeOrganizationMember: async () => ({} as any),
        updateOrganizationMember: async () => ({} as any),
        replaceOrganizationMember: async () => ({} as any),
        archiveOrganization: async () => {},
        restoreOrganization: async () => {},
        removeOrganization: async () => {},
        renameOrganization: async () => {},
        listPersonOrgMemberships: async () => [],
        listCommonOrgBackground: async () => [],
        recordInteraction: async () => {},
        deleteInteraction: async () => {},
        amendInteraction: async () => {},
        loadPersonInsights: async () => ({}),
        loadRecentInteractions: async () => ({}),
        loadPersonNote: async () => "",
        savePersonNote: async () => "",
        inspectLegacyPersonNote: async () => ({}),
        detachLegacyPersonNote: async () => {},
        loadPersonFields: async () => ({}),
        savePersonFields: async () => ({}),
        loadPersonRelationshipLabels: async () => ({}),
        savePersonRelationshipLabels: async () => ({}),
        listPersonAliases: async () => [],
        addPersonAlias: async () => ({}),
        removePersonAlias: async () => {},
        resolvePersonAlias: async () => ({}),
        loadSelfIdentity: async () => ({}),
        createSelfProfile: async () => ({}),
        previewSelfIdentityChange: async () => ({}),
        applySelfIdentityChange: async () => ({}),
        listPersonExchanges: async () => [],
        createPersonExchange: async () => ({}),
        updatePersonExchange: async () => ({}),
        changePersonExchangeStatus: async () => ({}),
        reloadWorkspaceState: async () => ({ kind: "ready" }),
        initialize: async () => ({}),
        previewInitialize: async () => ({}),
        scanAnchorCandidates: async () => ({}),
        loadDashboard: async () => ({}),
        exportRosterVcf: async () => "",
        previewInteractionImport: async () => ({}),
        importInteractionJson: async () => ({}),
        previewInteractionImportDiff: async () => ({}),
        checkSettingsHealth: async () => ({}),
        runHealthAudit: async () => [],
        runHealthAuditReport: async () => ({}),
        retryFailedHealthAuditModules: async () => ({}),
        previewMissingFields: async () => ({}),
        rebuildMissingFields: async () => ({}),
        previewRebindSettings: async () => ({}),
        rebindSettings: async () => ({}),
        repairFieldMap: async () => ({}),
        exportInteractionJson: async () => "",
        exportMigrationBundle: async () => "",
        previewMigrationImport: async () => ({}),
        importMigrationBundle: async () => ({}),
        listPersonFollowUps: async () => [],
        createFollowUp: async () => ({}),
        retryCreateFollowUp: async () => ({}),
        setFollowUpStatus: async () => {},
        snoozeFollowUp: async () => {},
        exportFollowUpsJson: async () => "",
        getPersonCadence: async () => null,
        savePersonCadence: async () => {},
        dismissReminder: async () => {},
        resumeReminder: async () => {},
        loadReminderDismissals: async () => [],
        listTemplates: async () => [],
        saveTemplates: async () => [],
        openHostDoc: async () => {},
        openSettings: () => {},
        updatePersonFields: async () => ({}),
        updatePersonCandidateFields: async () => ({}),
        captureDoc: async () => ({}),
        previewCapture: async () => ({}),
        prepareAiExtraction: async () => ({}),
        aiExtractFromDoc: async () => ({}),
        designateSelfIdentity: async () => ({}),
        openDoc: () => {},
        buildReviewReport: async () => ({}),
        loadExportSummary: async () => ({}),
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

test("OrgsView 生产组件真实挂载正负对照测试（不传 facade，删 context 即错）", async () => {
    // 1. 负向对照用例（删 context 即错）：当 context 未注入时，真实挂载 OrgsView 必须立即抛错拦截
    assert.throws(
        () => {
            const result = render(OrgsView, {
                props: { onOpenOrgManager: () => {} },
                context: new Map(),
            });
            void result.html;
        },
        /\[OrgsView\] 缺少必要的 IOrgContext 上下文/,
        "删 context 即错：未注入 CONTACTS_CONTEXT_KEY 时组件挂载必须抛错拦截，证明无影子旁路",
    );

    // 2. 正向用例：不传任何 facade prop，通过 Context 注入真实 IOrgContext 窄契约
    const mockOrgContext: IOrgContext = {
        listOrganizations: async () => [{ docId: "org-1", name: "金雨茂物", archived: false, memberships: [] } as any],
        createOrganization: async (name) => ({ docId: `doc-${name}` }),
        archiveOrganization: async () => {},
        restoreOrganization: async () => {},
        renameOrganization: async () => {},
        listOrganizationMembers: async () => [],
        addOrganizationMember: async () => {},
        removeOrganizationMember: async () => {},
        updateOrganizationMember: async () => {},
        replaceOrganizationMember: async () => {},
        listPersonOrgMemberships: async () => [],
        listCommonOrgBackground: async () => [],
    };

    const validContextMap = new Map<unknown, unknown>([[CONTACTS_CONTEXT_KEY, mockOrgContext]]);
    const rendered = render(OrgsView, {
        props: { onOpenOrgManager: () => {} },
        context: validContextMap,
    });

    assert.ok(rendered.html.length > 0, "真实生产 OrgsView 在注入 IOrgContext 后必须正常渲染输出 HTML");
    assert.equal(rendered.html.includes("lvct-orgs-cockpit"), false, "初始未选择组织时看板正常处于待选状态");
});

test("Workbench 生产组件真实挂载正负对照测试（不传 facade，删 context 即错）", () => {
    if (typeof globalThis.window === "undefined") {
        (globalThis as any).window = {
            history: { state: null },
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => true,
            setTimeout: globalThis.setTimeout,
            clearTimeout: globalThis.clearTimeout,
        };
    } else if (!globalThis.window.history) {
        (globalThis.window as any).history = { state: null };
    }

    const mockSettings = { notebookId: "nb-1", avId: "av-1", dbBlockId: "db-1" } as any;
    const mockPrefs = { defaultView: "home", peopleView: "card", themeScheme: "cognac" } as any;
    const baseWbProps = {
        settings: mockSettings,
        preferences: mockPrefs,
        isMobile: false,
        onPreferencesUpdated: () => {},
        onOpenPersonDoc: () => {},
    };

    // 1. 负向对照用例（删 context 即错）：当 context 未注入时，真实挂载 Workbench 必须立即抛出缺少上下文错误
    assert.throws(
        () => {
            const result = render(Workbench, {
                props: baseWbProps,
                context: new Map(),
            });
            void result.html;
        },
        /\[Workbench\] 缺少必要的 ContactsPluginContext 上下文/,
        "删 context 即错：未注入 CONTACTS_CONTEXT_KEY 时真实生产 Workbench 挂载必须抛错拦截",
    );

    // 2. 正向用例：不传任何 facade prop，通过 Context 注入真实 ContactsPluginContext 窄契约
    const mockWbContext: ContactsPluginContext = {
        i18n: {},
        settings: mockSettings,
        isMobile: false,
        workspaceState: { kind: "ready" },
        viewPreferences: mockPrefs,
        loadViewPreferences: async () => mockPrefs,
        saveViewPreferences: async (p) => p,
        openPersonDoc: async () => {},
        listContacts: async () => [],
        listOrganizations: async () => [],
        createOrganization: async () => ({ docId: "doc-1" }),
        loadOrganizationProfile: async () => null,
        saveOrganizationProfile: async () => ({} as any),
        listOrganizationMembers: async () => [],
        addOrganizationMember: async () => ({} as any),
        removeOrganizationMember: async () => ({} as any),
        updateOrganizationMember: async () => ({} as any),
        replaceOrganizationMember: async () => ({} as any),
        archiveOrganization: async () => {},
        restoreOrganization: async () => {},
        removeOrganization: async () => {},
        renameOrganization: async () => {},
        listPersonOrgMemberships: async () => [],
        listCommonOrgBackground: async () => [],
        recordInteraction: async () => {},
        deleteInteraction: async () => {},
        amendInteraction: async () => {},
        loadPersonInsights: async () => ({}),
        loadRecentInteractions: async () => ({}),
        loadPersonNote: async () => "",
        savePersonNote: async () => "",
        inspectLegacyPersonNote: async () => ({}),
        detachLegacyPersonNote: async () => {},
        loadPersonFields: async () => ({}),
        savePersonFields: async () => ({}),
        loadPersonRelationshipLabels: async () => ({}),
        savePersonRelationshipLabels: async () => ({}),
        listPersonAliases: async () => [],
        addPersonAlias: async () => ({}),
        removePersonAlias: async () => {},
        resolvePersonAlias: async () => ({}),
        loadSelfIdentity: async () => ({}),
        createSelfProfile: async () => ({}),
        previewSelfIdentityChange: async () => ({}),
        applySelfIdentityChange: async () => ({}),
        listPersonExchanges: async () => [],
        createPersonExchange: async () => ({}),
        updatePersonExchange: async () => ({}),
        changePersonExchangeStatus: async () => ({}),
        reloadWorkspaceState: async () => ({ kind: "ready" }),
        initialize: async () => ({}),
        previewInitialize: async () => ({}),
        scanAnchorCandidates: async () => ({}),
        loadDashboard: async () => ({}),
        exportRosterVcf: async () => "",
        previewInteractionImport: async () => ({}),
        importInteractionJson: async () => ({}),
        previewInteractionImportDiff: async () => ({}),
        checkSettingsHealth: async () => ({}),
        runHealthAudit: async () => [],
        runHealthAuditReport: async () => ({}),
        retryFailedHealthAuditModules: async () => ({}),
        previewMissingFields: async () => ({}),
        rebuildMissingFields: async () => ({}),
        previewRebindSettings: async () => ({}),
        rebindSettings: async () => ({}),
        repairFieldMap: async () => ({}),
        exportInteractionJson: async () => "",
        exportMigrationBundle: async () => "",
        previewMigrationImport: async () => ({}),
        importMigrationBundle: async () => ({}),
        listPersonFollowUps: async () => [],
        createFollowUp: async () => ({}),
        retryCreateFollowUp: async () => ({}),
        setFollowUpStatus: async () => {},
        snoozeFollowUp: async () => {},
        exportFollowUpsJson: async () => "",
        getPersonCadence: async () => null,
        savePersonCadence: async () => {},
        dismissReminder: async () => {},
        resumeReminder: async () => {},
        loadReminderDismissals: async () => [],
        listTemplates: async () => [],
        saveTemplates: async () => [],
        openHostDoc: async () => {},
        openSettings: () => {},
        updatePersonFields: async () => ({}),
        updatePersonCandidateFields: async () => ({}),
        captureDoc: async () => ({}),
        previewCapture: async () => ({}),
        prepareAiExtraction: async () => ({}),
        aiExtractFromDoc: async () => ({}),
        designateSelfIdentity: async () => ({}),
        openDoc: () => {},
        buildReviewReport: async () => ({}),
        loadExportSummary: async () => ({}),
    };

    const validWbContext = new Map<unknown, unknown>([[CONTACTS_CONTEXT_KEY, mockWbContext]]);
    const renderedWb = render(Workbench, {
        props: baseWbProps,
        context: validWbContext,
    });

    assert.ok(renderedWb.html.length > 0, "真实生产 Workbench 在注入 ContactsPluginContext 后必须正常渲染输出 HTML");
    assert.ok(renderedWb.html.includes("lvct-workbench"), "真实生产 Workbench 输出必须包含工作台根容器");
});
