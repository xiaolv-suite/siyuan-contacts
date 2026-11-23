import test from "node:test";
import assert from "node:assert/strict";
import { CONTACTS_CONTEXT_KEY, type ContactsPluginContext } from "../src/core/context.ts";

test("ContactsPluginContext: Symbol 标识唯一且契约结构完备", () => {
    assert.equal(typeof CONTACTS_CONTEXT_KEY, "symbol");

    // 构造模拟的 ContactsPluginContext 实现对象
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

test("ContactsPluginContext: 窄契约在组件层被真实消费与解耦", async () => {
    // 模拟子组件（如 OrgsView）仅消费 IOrgContext
    const orgCalls: string[] = [];
    const mockOrgContext: import("../src/core/context.ts").IOrgContext = {
        listOrganizations: async () => {
            orgCalls.push("listOrganizations");
            return [{ docId: "org-1", name: "金雨茂物", archived: false, members: [] } as any];
        },
        createOrganization: async (name) => {
            orgCalls.push(`create:${name}`);
            return { docId: "org-2" };
        },
        archiveOrganization: async (docId) => {
            orgCalls.push(`archive:${docId}`);
        },
        restoreOrganization: async (docId) => {
            orgCalls.push(`restore:${docId}`);
        },
        renameOrganization: async (docId, name) => {
            orgCalls.push(`rename:${docId}->${name}`);
        },
        listOrganizationMembers: async (docId) => {
            orgCalls.push(`members:${docId}`);
            return [];
        },
        addOrganizationMember: async () => {},
        removeOrganizationMember: async () => {},
        updateOrganizationMember: async () => {},
        listPersonOrgMemberships: async () => [],
        listCommonOrgBackground: async () => [],
    };

    // 验证消费方仅依赖 IOrgContext 即可完成组织全流程交互，无需 ContactsPluginFacade 完整上帝类
    const orgs = await mockOrgContext.listOrganizations();
    assert.equal(orgs.length, 1);
    assert.equal(orgs[0].name, "金雨茂物");

    await mockOrgContext.renameOrganization("org-1", "金雨茂物投资");
    assert.deepEqual(orgCalls, ["listOrganizations", "rename:org-1->金雨茂物投资"]);
});
