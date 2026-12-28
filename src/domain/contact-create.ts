import type { OrgAffiliationKind, OrgMembershipStatus } from "./org-membership.ts";
import { isOrgAffiliationKind, isValidMembershipPeriod, isValidOrgMembershipNote, isValidOrgStatusLabel } from "./org-membership.ts";
import type { ContactLocations } from "./china-regions.ts";
import type { LightweightAffiliation } from "./lightweight-org.ts";
import { parseOccupationQuickInput } from "./occupations.ts";

export interface ContactOrgAffiliationDraft {
    orgDocId: string;
    orgDepartment: string;
    orgTitle: string;
    orgJoinedOn: string;
    orgLeftOn: string;
    orgStatus: OrgMembershipStatus;
    orgStatusLabel: string;
    orgAffiliationKind: OrgAffiliationKind;
    /** 仅针对这段组织经历的可选备注；旧调用点可省略。 */
    orgNote?: string;
}

/** 创建联系人后可选保存的扩展资料。基础姓名字段仍由 ContactDraft 管理。 */
export interface ContactExtendedDraft {
    orgMemberships: ContactOrgAffiliationDraft[];
    /** 兼容旧调用点；新增 UI 统一提交 orgMemberships。 */
    orgDocId: string;
    orgDepartment: string;
    orgTitle: string;
    orgJoinedOn: string;
    orgAffiliationKind: OrgAffiliationKind;
    aliases: string;
    relationshipLabels: string;
    note: string;
    /** 新建时快捷录入的职业／技能专长（顿号/逗号分隔，可写「泥瓦工（主）」）；保存时解析为 IAL 属性 */
    occupations?: string;
    /** topic#195 ④：新建备注中经用户逐项勾选并确认的提炼要点，随创建一并写入事实；未确认时不携带。 */
    noteFacts?: import("./doc-section").PersonFactItem[];
    /** 新建时电话框拆分出的全部号码（首个为主电话，其余写入多条 phone 渠道）。 */
    phoneValues?: string[];
    /** Phase 2B：新建时直录的详细地址，写入同一条 address 渠道（与详情页同源）。 */
    address?: string;
    locations?: ContactLocations;
    lightweightOrgs?: LightweightAffiliation[];
}

export function validateContactExtendedDraft(details: ContactExtendedDraft): string[] {
    const errors: string[] = [];
    const activeOrganizations = new Set<string>();
    const exact = new Set<string>();
    for (const [index, entry] of details.orgMemberships.entries()) {
        if (!entry.orgDocId) { errors.push(`第 ${index + 1} 条组织经历尚未选择组织`); continue; }
        if (!isOrgAffiliationKind(entry.orgAffiliationKind)) errors.push(`第 ${index + 1} 条组织经历的归属分类无效`);
        if (!isValidMembershipPeriod(entry.orgJoinedOn, entry.orgLeftOn, entry.orgStatus)) errors.push(`第 ${index + 1} 条组织经历的起止日期或状态不匹配`);
        if (!isValidOrgStatusLabel(entry.orgStatusLabel)) errors.push(`第 ${index + 1} 条组织经历的自定义状态限 40 字且不能换行`);
        if (entry.orgNote !== undefined && !isValidOrgMembershipNote(entry.orgNote)) errors.push(`第 ${index + 1} 条组织经历的成员备注限 240 字且不能换行`);
        if (entry.orgStatus === "active" && activeOrganizations.has(entry.orgDocId)) errors.push(`组织 ${entry.orgDocId} 有重复的当前归属`);
        if (entry.orgStatus === "active") activeOrganizations.add(entry.orgDocId);
        const key = JSON.stringify([entry.orgDocId, entry.orgAffiliationKind, entry.orgStatus, entry.orgStatusLabel.trim(), entry.orgJoinedOn, entry.orgLeftOn, entry.orgDepartment.trim(), entry.orgTitle.trim(), entry.orgNote?.trim() ?? ""]);
        if (exact.has(key)) errors.push(`第 ${index + 1} 条组织经历与另一条完全重复`);
        exact.add(key);
    }
    if (typeof details.occupations === "string" && details.occupations.trim()) {
        const parsed = parseOccupationQuickInput(details.occupations);
        errors.push(...parsed.errors.map((message) => `职业／技能专长：${message}`));
    }
    return errors;
}
