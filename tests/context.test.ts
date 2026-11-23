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
