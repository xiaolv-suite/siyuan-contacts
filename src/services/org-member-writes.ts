import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model";
import type { OrgMembership, OrgMembershipPatch } from "../domain/org-membership";
import { collectAffectedMembershipDocIds } from "../domain/org-membership";
import type { MigrationRecordSummary } from "../domain/migration-records";
import {
    addOrgMembership,
    loadOrgMembershipStore,
    mergeOrgMembershipStore,
    moveOrgMembership,
    removeOrgMembership,
    replaceOrgMembership,
    updateOrgMembership,
    withOrgMemberWriteLock,
} from "../data/org-membership";
import type { AddMembershipInput, ReplaceMembershipInput } from "../data/org-membership";
import { previewOrganizationProjections, repairOrganizationProjection } from "./org-projections";
import type { OrgProjectionPreviewTarget, OrgProjectionRepairResult } from "./org-projections";
import { scanOrganizations } from "./org";
import { toLocalDateKey } from "../domain/date-key.ts";
import { getRoster, invalidateRoster } from "./roster";
import { syncOrganizationDocSection } from "./org-dossier";

export interface OrgMembershipWriteReport {
    membership: OrgMembership;
    fact: "verified";
    projections: OrgProjectionRepairResult[];
    /** 本次写入实际影响的全部文档：组织、人物（调动/替补含旧组织、旧人物）。 */
    docIds: string[];
}

async function requireActiveTargets(settings: ContactsSettings, orgDocId: string, personDocId: string, preserveExistingActive = false): Promise<void> {
    invalidateRoster();
    const [organizations, people] = await Promise.all([scanOrganizations(), getRoster(settings)]);
    const organization = organizations.find((entry) => entry.docId === orgDocId);
    if (!organization || organization.removed || organization.archived && !preserveExistingActive) throw new Error("目标组织不可达或已归档，未登记当前成员");
    if (people.filter((person) => person.docId === personDocId).length !== 1 || organizations.some((entry) => entry.docId === personDocId)) {
        throw new Error("人物未唯一绑定当前名册，或目标是组织文档；未按名称猜测成员身份");
    }
}

async function membershipById(plugin: Plugin, id: string): Promise<OrgMembership> {
    const membership = (await loadOrgMembershipStore(plugin)).memberships.find((entry) => entry.id === id);
    if (!membership) throw new Error(`成员记录 ${id} 不存在，请先重新读取`);
    return membership;
}

/**
 * 修复指定文档的组织投影。正常走精确范围；范围里含已不可达文档时退回全量预览，
 * 只修复仍在目标清单中的文档，其余按 unknown 报告，绝不猜测写入。
 */
async function repairOrganizationProjections(
    plugin: Plugin,
    settings: ContactsSettings,
    docIds: readonly string[],
): Promise<{ projections: OrgProjectionRepairResult[]; targets: OrgProjectionPreviewTarget[] }> {
    const allowed = new Set(docIds);
    let preview;
    try {
        preview = await previewOrganizationProjections(plugin, settings, docIds);
    } catch {
        try { preview = await previewOrganizationProjections(plugin, settings); }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return {
                projections: docIds.map((docId) => ({ docId, retryKey: `org-projection:unreachable:${docId}`, status: "unknown", message })),
                targets: [],
            };
        }
    }
    const targets = preview.targets.filter((target) => allowed.has(target.docId));
    const projections: OrgProjectionRepairResult[] = [];
    for (const target of targets) {
        if (target.state === "unknown") projections.push({ docId: target.docId, retryKey: target.retryKey, status: "unknown", message: target.message });
        else {
            try { projections.push(await repairOrganizationProjection(plugin, settings, preview, target.retryKey)); }
            catch (error) { projections.push({ docId: target.docId, retryKey: target.retryKey, status: "unknown", message: error instanceof Error ? error.message : String(error) }); }
        }
    }
    const covered = new Set(targets.map((target) => target.docId));
    for (const docId of docIds) {
        if (covered.has(docId)) continue;
        projections.push({ docId, retryKey: `org-projection:unreachable:${docId}`, status: "unknown", message: "文档未登记为当前组织/人物投影目标，未发送文档写入" });
    }
    return { projections, targets };
}

/** 组织成员名录（详情区块）逐个刷新；失败只告警，不回滚已核实的名册事实。 */
async function syncOrganizationDossiers(plugin: Plugin, orgDocIds: readonly string[]): Promise<void> {
    for (const orgDocId of new Set(orgDocIds)) {
        if (!orgDocId) continue;
        try { await syncOrganizationDocSection(plugin, orgDocId); }
        catch (error) { console.warn(`[LvContacts] 组织成员区同步未完成 (${orgDocId}):`, error); }
    }
}

/** 刷新一组受影响文档的组织投影与组织成员名录（调用方负责持有成员写事务锁）。 */
export async function refreshOrganizationMemberDocuments(
    plugin: Plugin,
    settings: ContactsSettings,
    docIds: readonly string[],
): Promise<{ docIds: string[]; projections: OrgProjectionRepairResult[] }> {
    const unique = [...new Set(docIds.filter(Boolean))];
    if (unique.length === 0) return { docIds: [], projections: [] };
    const { projections, targets } = await repairOrganizationProjections(plugin, settings, unique);
    await syncOrganizationDossiers(plugin, targets.filter((target) => target.kind === "organization").map((target) => target.docId));
    return { docIds: unique, projections };
}

async function projectVerifiedMembership(
    plugin: Plugin,
    settings: ContactsSettings,
    membership: OrgMembership,
    additionalDocIds: readonly string[] = [],
    affectedOrgDocIds: readonly string[] = [membership.orgDocId],
): Promise<OrgMembershipWriteReport> {
    const docIds = [...new Set([membership.orgDocId, membership.personDocId, ...additionalDocIds])];
    const { projections } = await repairOrganizationProjections(plugin, settings, docIds);
    await syncOrganizationDossiers(plugin, affectedOrgDocIds);
    return { membership, fact: "verified", projections, docIds };
}

export async function saveOrganizationMember(plugin: Plugin, settings: ContactsSettings, input: AddMembershipInput): Promise<OrgMembershipWriteReport> {
    return withOrgMemberWriteLock(async () => {
        /* 当前归属必须落在活跃组织；历史记录也要求人物和组织仍可唯一核对，
           但允许目标组织已归档，以便补录毕业/离职历史。 */
        if ((input.status ?? "active") === "active") await requireActiveTargets(settings, input.orgDocId, input.personDocId);
        else {
            invalidateRoster();
            const [organizations, people] = await Promise.all([scanOrganizations(), getRoster(settings)]);
            if (!organizations.some((entry) => entry.docId === input.orgDocId && !entry.removed)
                || people.filter((person) => person.docId === input.personDocId).length !== 1
                || organizations.some((entry) => entry.docId === input.personDocId)) {
                throw new Error("历史组织归属的组织或人物无法唯一核实，未登记记录");
            }
        }
        const membership = await addOrgMembership(plugin, input);
        return projectVerifiedMembership(plugin, settings, membership, [], [membership.orgDocId]);
    });
}

export async function editOrganizationMember(plugin: Plugin, settings: ContactsSettings, id: string, patch: OrgMembershipPatch, expected?: OrgMembership): Promise<OrgMembershipWriteReport> {
    return withOrgMemberWriteLock(async () => {
        const current = await membershipById(plugin, id);
        // Archiving only changes organization visibility. Existing active facts may
        // keep their status while being edited; adding/restoring active facts still
        // requires an active organization. The full snapshot is checked under the
        // membership lock below, including changes that arrive during this read.
        if ((patch.status ?? current.status) === "active") await requireActiveTargets(settings, current.orgDocId, current.personDocId, current.status === "active");
        const membership = await updateOrgMembership(plugin, id, patch, expected ?? current);
        return projectVerifiedMembership(plugin, settings, membership, [], [membership.orgDocId]);
    });
}

export async function deleteOrganizationMember(plugin: Plugin, settings: ContactsSettings, id: string, expected?: OrgMembership): Promise<OrgMembershipWriteReport> {
    return withOrgMemberWriteLock(async () => {
        const membership = await removeOrgMembership(plugin, id, expected ?? await membershipById(plugin, id));
        return projectVerifiedMembership(plugin, settings, membership, [], [membership.orgDocId]);
    });
}

export async function replaceOrganizationMemberWithProjection(plugin: Plugin, settings: ContactsSettings, input: ReplaceMembershipInput, expected?: OrgMembership): Promise<OrgMembershipWriteReport> {
    return withOrgMemberWriteLock(async () => {
        const former = await membershipById(plugin, input.formerId);
        await requireActiveTargets(settings, former.orgDocId, input.personDocId);
        const membership = await replaceOrgMembership(plugin, input, expected ?? former);
        return projectVerifiedMembership(plugin, settings, membership, [former.personDocId], [former.orgDocId]);
    });
}

export async function moveOrganizationMemberWithProjection(
    plugin: Plugin,
    settings: ContactsSettings,
    id: string,
    targetOrgDocId: string,
    expected?: OrgMembership,
): Promise<OrgMembershipWriteReport> {
    return withOrgMemberWriteLock(async () => {
        const current = await membershipById(plugin, id);
        if (current.orgDocId === targetOrgDocId) throw new Error("目标组织与当前组织相同，无需移动");
        invalidateRoster();
        const [organizations, people] = await Promise.all([scanOrganizations(), getRoster(settings)]);
        const target = organizations.find((entry) => entry.docId === targetOrgDocId);
        if (!target || target.removed) throw new Error("目标组织不可达或已移除，未移动成员");
        if (current.status === "active" && target.archived) throw new Error("当前成员不能移动到已归档组织，请先标记为已离开或恢复目标组织");
        if (people.filter((person) => person.docId === current.personDocId).length !== 1
            || organizations.some((entry) => entry.docId === current.personDocId)) throw new Error("成员人物无法唯一核实，未移动记录");
        const membership = await moveOrgMembership(plugin, id, targetOrgDocId, expected ?? current);
        return projectVerifiedMembership(plugin, settings, membership, [current.orgDocId], [current.orgDocId, targetOrgDocId]);
    });
}

export interface MergeOrganizationsResult {
    sourceDocId: string;
    sourceName: string;
    targetDocId: string;
    targetName: string;
    moved: number;
    convertedToHistory: number;
    archivedSource: boolean;
    docIds: string[];
    projections: OrgProjectionRepairResult[];
}

/**
 * 合并重复组织：把副组织的全部成员经历迁移到主组织（同人当前成员冲突时保留副组织经历为已离开历史，
 * 不丢失任何成员记录），随后归档副组织并刷新受影响文档投影。供 org-service 暴露给组织管理 UI。
 */
export async function mergeOrganizationsWithProjection(
    plugin: Plugin,
    _settings: ContactsSettings,
    sourceDocId: string,
    targetDocId: string,
): Promise<MergeOrganizationsResult> {
    if (!/^\d{14}-[0-9a-z]{7}$/.test(sourceDocId) || !/^\d{14}-[0-9a-z]{7}$/.test(targetDocId)) throw new Error("组织文档 ID 非法，未合并");
    if (sourceDocId === targetDocId) throw new Error("不能把组织合并到自身");
    return withOrgMemberWriteLock(async () => {
        invalidateRoster();
        const organizations = await scanOrganizations();
        const source = organizations.find((entry) => entry.docId === sourceDocId);
        const target = organizations.find((entry) => entry.docId === targetDocId);
        if (!source || source.removed) throw new Error("要合并的副组织不存在或已移除，未合并");
        if (!target || target.removed) throw new Error("目标主组织不存在或已移除，未合并");
        if (target.archived) throw new Error("目标主组织已归档，请先恢复主组织后再合并");
        if (source.archived) {
            // 归档的副组织仍允许把其历史成员迁入活跃主组织，避免同名归档副本残留成孤岛。
        }
        const before = await loadOrgMembershipStore(plugin);
        const sourceMembers = before.memberships.filter((entry) => entry.orgDocId === sourceDocId);
        const targetActivePersons = new Set(
            before.memberships.filter((entry) => entry.orgDocId === targetDocId && entry.status === "active").map((entry) => entry.personDocId),
        );
        const today = toLocalDateKey(new Date());
        let moved = 0;
        let convertedToHistory = 0;
        for (const member of sourceMembers) {
            let current = member;
            if (current.status === "active" && targetActivePersons.has(current.personDocId)) {
                current = await updateOrgMembership(plugin, current.id, {
                    status: "former",
                    leftOn: current.leftOn || today,
                }, current);
                convertedToHistory += 1;
            }
            const migrated = await moveOrgMembership(plugin, current.id, targetDocId, current);
            if (migrated.orgDocId !== targetDocId) throw new Error("成员迁移结果尚未核实，已停止合并后续步骤");
            if (migrated.status === "active") targetActivePersons.add(migrated.personDocId);
            moved += 1;
        }
        invalidateRoster();
        const docIds = [...new Set([sourceDocId, targetDocId, ...sourceMembers.map((entry) => entry.personDocId)])];
        return {
            sourceDocId,
            sourceName: source.name,
            targetDocId,
            targetName: target.name,
            moved,
            convertedToHistory,
            archivedSource: false,
            docIds,
            projections: [],
        };
    });
}

/**
 * 迁移恢复/双端同步：合并成员名册后，按合并前后差异逐个刷新受影响组织与人物文档。
 * 与前台成员写入共用同一把事务锁，避免同步过程中又有新的成员写入穿插。
 */
export async function mergeOrganizationMembershipsWithRefresh(
    plugin: Plugin,
    settings: ContactsSettings,
    raw: unknown,
    reachablePeople: ReadonlySet<string>,
    reachableOrganizations: ReadonlySet<string>,
): Promise<{ summary: MigrationRecordSummary; docIds: string[]; projections: OrgProjectionRepairResult[] }> {
    return withOrgMemberWriteLock(async () => {
        const before = await loadOrgMembershipStore(plugin);
        const summary = await mergeOrgMembershipStore(plugin, raw, reachablePeople, reachableOrganizations);
        const after = await loadOrgMembershipStore(plugin);
        const docIds = collectAffectedMembershipDocIds(before, after);
        const refreshed = await refreshOrganizationMemberDocuments(plugin, settings, docIds);
        return { summary, docIds: refreshed.docIds, projections: refreshed.projections };
    });
}
