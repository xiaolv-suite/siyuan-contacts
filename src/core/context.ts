/**
 * ContactsPluginContext 窄契约接口体系
 *
 * 核心目标：
 * 摆脱组件表现层（Workbench, PersonDetail 等）直接深度依赖上帝类 LvContactsPlugin。
 * 按业务子域将巨型接口切分为清晰的最小职责契约：
 * 1. IRosterContext: 联系人名册只读查询与文档直达；
 * 2. IOrgContext: 组织与成员关系维护；
 * 3. IProtyleStripContext: 编辑器文档条带注入与守护状态；
 * 4. IDataSovereigntyContext: 数据主权与正文受控区块自愈回填；
 * 5. ContactsPluginContext: 统一表现层门面契约。
 */

import type { ContactsSettings } from "../domain/model";
import type { ViewPreferences } from "../domain/preferences";
import type { WorkspaceState } from "../domain/workspace-state";
import type {
    CommonOrgBackground,
    OrgAffiliationKind,
    OrgMembership,
    OrgMembershipPatch,
    OrgMembershipStatus,
} from "../domain/org-membership";
import type { OrganizationProfileDraft } from "../domain/organization-profile";
import type {
    OrganizationMember,
    OrganizationMemberPage,
    OrganizationPage,
    OrganizationWithMembers,
    PersonOrgMembershipView,
} from "../services/org";
import type { OrgMembershipWriteReport } from "../services/org-member-writes";

export const CONTACTS_CONTEXT_KEY = Symbol("lvct-contacts-context");

/** 名册子域只读契约 */
export interface IRosterContext {
    openPersonDoc(docId: string): void | Promise<void>;
}

/** 组织子域维护契约 */
export interface IOrgContext {
    listOrganizations(options?: { includeRemoved?: boolean }): Promise<OrganizationWithMembers[]>;
    listOrganizationsPage?(options?: { afterRootId?: string; limit?: number; includeRemoved?: boolean }): Promise<OrganizationPage>;
    createOrganization(name: string, profile?: OrganizationProfileDraft): Promise<{ docId: string; profileSaved?: boolean; profileError?: string }>;
    loadOrganizationProfile?(orgDocId: string): Promise<OrganizationProfileDraft | null>;
    saveOrganizationProfile?(orgDocId: string, profile: OrganizationProfileDraft, expected?: OrganizationProfileDraft | null): Promise<OrganizationProfileDraft>;
    listOrganizationMembers(orgDocId: string): Promise<OrganizationMember[]>;
    listOrganizationMembersPage?(orgDocId: string, options?: { query?: string; status?: "all" | "active" | "former"; offset?: number; limit?: number }): Promise<OrganizationMemberPage>;
    addOrganizationMember(orgDocId: string, personDocId: string, extra?: {
        department?: string;
        title?: string;
        joinedOn?: string;
        leftOn?: string;
        status?: OrgMembershipStatus;
        statusLabel?: string;
        affiliationKind?: OrgAffiliationKind;
        note?: string;
    }): Promise<void | OrgMembershipWriteReport>;
    removeOrganizationMember(id: string, expected?: OrgMembership): Promise<void | OrgMembershipWriteReport>;
    updateOrganizationMember(id: string, patch: OrgMembershipPatch, expected?: OrgMembership): Promise<void | OrgMembershipWriteReport>;
    moveOrganizationMember?(id: string, targetOrgDocId: string, expected?: OrgMembership): Promise<void | OrgMembershipWriteReport>;
    replaceOrganizationMember?(formerMembershipId: string, successorPersonDocId: string, extra: {
        department?: string;
        title?: string;
        joinedOn: string;
        leftOn: string;
        affiliationKind?: OrgAffiliationKind;
    }, expected?: OrgMembership): Promise<void | OrgMembershipWriteReport>;
    archiveOrganization(orgDocId: string): Promise<void>;
    restoreOrganization(orgDocId: string): Promise<void>;
    removeOrganization?(orgDocId: string): Promise<void>;
    renameOrganization(orgDocId: string, name: string): Promise<void>;
    listPersonOrgMemberships(personDocId: string): Promise<PersonOrgMembershipView[]>;
    listCommonOrgBackground(personDocId: string): Promise<CommonOrgBackground[]>;
}

/** 编辑器条带子域契约 */
export interface IProtyleStripContext {
    readonly isStripActive?: boolean;
}

/** 数据主权子域契约 */
export interface IDataSovereigntyContext {
    backfillDataSovereignty?(options?: {
        onProgress?: (current: number, total: number, docId: string) => void;
    }): Promise<{ total: number; success: number; failed: number }>;
}

/**
 * 工作台与 Svelte 视图交互核心契约
 */
export interface ContactsPluginContext
    extends IRosterContext,
        IOrgContext,
        IProtyleStripContext,
        IDataSovereigntyContext {
    readonly i18n?: Readonly<Record<string, string>>;
    readonly settings: ContactsSettings | null;
    readonly isMobile: boolean;
    readonly workspaceState: WorkspaceState;
    readonly viewPreferences: ViewPreferences;

    loadViewPreferences(): Promise<ViewPreferences>;
    saveViewPreferences(prefs: ViewPreferences): Promise<ViewPreferences>;
}
