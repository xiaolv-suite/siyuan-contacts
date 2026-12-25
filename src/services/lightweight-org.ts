import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model";
import {
    LIGHTWEIGHT_ORGS_ATTR,
    hasExactFormalOrgMatch,
    newLightweightAffiliationId,
    normalizeLightweightAffiliations,
    parseLightweightOrgsAttr,
    serializeLightweightOrgsAttr,
    type LightweightAffiliation,
} from "../domain/lightweight-org";
import { flushBlockIndex, setBlockAttrs } from "../api/blocks";
import { queryBlockIal, sqlCoalescer } from "../api/sql-coalescer";
import { withStoreLock } from "../data/storage";
import { organizationIalAttributes } from "../domain/organization-operations";
import { getRoster, invalidateRoster } from "./roster";
import { createOrganization, invalidateOrganizationScan, membershipsByPerson, restoreOrganization, scanOrganizations } from "./org";
import { editOrganizationMember, saveOrganizationMember } from "./org-member-writes";
import { computeManagedSectionHash, lightweightOrgsSectionMarkdown, loadLightweightOrgsFromDoc, syncLightweightOrgsDocSection, syncPersonProfileDocSection } from "./doc-section";

const NODE_ID = /^\d{14}-[0-9a-z]{7}$/;

function assertPersonDocId(personDocId: string): void {
    if (!NODE_ID.test(personDocId)) throw new Error("人物文档 ID 无效");
}

function readLightweightOrgsFromIal(ial: string | null | undefined): { present: boolean; items: LightweightAffiliation[] } {
    if (!ial) return { present: false, items: [] };
    let attrs: Record<string, string> = {};
    try {
        attrs = organizationIalAttributes(ial);
    } catch {
        const m = ial.match(new RegExp(`${LIGHTWEIGHT_ORGS_ATTR}="([^"]*)"`));
        if (m) attrs[LIGHTWEIGHT_ORGS_ATTR] = m[1];
    }
    const present = Object.prototype.hasOwnProperty.call(attrs, LIGHTWEIGHT_ORGS_ATTR);
    return { present, items: parseLightweightOrgsAttr(attrs[LIGHTWEIGHT_ORGS_ATTR]) };
}

function extractLightweightOrgsFromIal(ial: string | null | undefined): LightweightAffiliation[] {
    return readLightweightOrgsFromIal(ial).items;
}

async function readLightweightOrgsUnlocked(personDocId: string): Promise<LightweightAffiliation[]> {
    assertPersonDocId(personDocId);
    await flushBlockIndex();
    const ial = await queryBlockIal(personDocId);
    const fromIal = readLightweightOrgsFromIal(ial);
    // 属性已明确写入（包括清空后的 "" / 空数组）即为权威事实源：不得再回退到受控正文段落，
    // 否则升级清空后旧正文投影会“复活”已移除的轻量单位并回写属性（F6）。
    if (fromIal.present) return fromIal.items;

    // 仅兼容从未写入过该属性的旧数据：从受控正文段落回读一次并回写属性。
    const fromDoc = await loadLightweightOrgsFromDoc(personDocId).catch(() => []);
    if (fromDoc.length > 0) {
        const encoded = serializeLightweightOrgsAttr(fromDoc);
        if (encoded) {
            void setBlockAttrs(personDocId, { [LIGHTWEIGHT_ORGS_ATTR]: encoded }).catch(() => {});
        }
        return fromDoc;
    }
    return [];
}

export async function loadPersonLightweightOrgs(personDocId: string): Promise<LightweightAffiliation[]> {
    assertPersonDocId(personDocId);
    return withStoreLock(`lightweight-org:${personDocId}`, () => readLightweightOrgsUnlocked(personDocId));
}

async function writeLightweightOrgsUnlocked(
    plugin: Plugin | undefined,
    settings: ContactsSettings | null | undefined,
    personDocId: string,
    items: readonly LightweightAffiliation[],
): Promise<LightweightAffiliation[]> {
    const oldItems = await readLightweightOrgsUnlocked(personDocId).catch(() => [] as LightweightAffiliation[]);
    const approvedExistingHash = oldItems.length > 0
        ? computeManagedSectionHash(lightweightOrgsSectionMarkdown(oldItems))
        : undefined;
    const now = Date.now();
    const prepared = normalizeLightweightAffiliations(
        items.map((item) => ({
            ...item,
            id: item.id?.trim() || newLightweightAffiliationId(),
            updatedAt: item.updatedAt ?? now,
        })),
    );
    const serialized = serializeLightweightOrgsAttr(prepared);
    await setBlockAttrs(personDocId, {
        [LIGHTWEIGHT_ORGS_ATTR]: serialized,
    });
    sqlCoalescer.clearCache(personDocId);
    await flushBlockIndex();
    invalidateRoster();

    const verifiedIal = await queryBlockIal(personDocId);
    const verified = extractLightweightOrgsFromIal(verifiedIal);
    const expectedKey = JSON.stringify(prepared.map(({ company, department, title, kind }) => [company, department ?? "", title ?? "", kind ?? "work"]));
    const verifiedKey = JSON.stringify(verified.map(({ company, department, title, kind }) => [company, department ?? "", title ?? "", kind ?? "work"]));
    if (verifiedKey !== expectedKey) {
        throw new Error("轻量单位保存请求已接受，但回读尚未收敛到预期内容");
    }

    try {
        await syncLightweightOrgsDocSection(personDocId, prepared, { plugin, approvedExistingHash });
    } catch (docErr) {
        console.warn("[LvContacts] 轻量单位同步到正文未完成:", docErr);
    }

    if (plugin && settings) {
        try {
            const roster = await getRoster(settings);
            const person = roster.find((p) => p.docId === personDocId);
            if (person) {
                await syncPersonProfileDocSection({ ...person, lightweightOrgs: prepared }, { plugin });
            }
        } catch (profileErr) {
            console.warn("[LvContacts] 轻量单位同步基本档案未完成:", profileErr);
        }
    }

    // 上方 invalidateRoster 后，getRoster/投影与并发的 UI 刷新可能再次缓存本次写入前/中途的名册快照；
    // 返回前必须再失效一次，确保升级/保存返回后调用方首次回读即拿到清理后的轻量项（F6 时序）。
    invalidateRoster();
    return prepared;
}

export async function savePersonLightweightOrgs(
    plugin: Plugin | undefined,
    settings: ContactsSettings | null | undefined,
    personDocId: string,
    items: readonly LightweightAffiliation[],
): Promise<LightweightAffiliation[]> {
    assertPersonDocId(personDocId);
    return withStoreLock(`lightweight-org:${personDocId}`, () =>
        writeLightweightOrgsUnlocked(plugin, settings, personDocId, items),
    );
}

export interface UpgradeLightweightOrgResult {
    upgraded: boolean;
    alreadyUpgraded: boolean;
    orgDocId?: string;
    orgName?: string;
    createdOrg: boolean;
    remaining: LightweightAffiliation[];
    /** 同名正式机构已归档且调用方未选择恢复/转入历史时返回结构化冲突，不再直接抛错。 */
    archivedConflict?: boolean;
    archivedOrgDocId?: string;
    archivedOrgName?: string;
    restoredArchivedOrg?: boolean;
    historyOnly?: boolean;
}

export interface UpgradeLightweightOrgOptions {
    /** 同名正式机构已归档时：先恢复该机构再升级。 */
    restoreArchived?: boolean;
    /** 同名正式机构已归档时：不恢复机构，把这条轻量单位转入已离开/历史成员记录。 */
    asHistory?: boolean;
    joinedOn?: string;
    leftOn?: string;
}

/**
 * 一键将人物的一条轻量单位原子且幂等升级为正式机构成员：
 * 1) 若目标轻量项已移除（重复点击/重试），幂等返回 alreadyUpgraded=true；
 * 2) 匹配现有同名活跃正式机构（已归档时返回结构化冲突，由调用方明确选择恢复或转入历史；不存在则新建正式机构文档）；
 * 3) 若该人物在该机构尚无 active 成员，则登记正式成员（带原部门/职务/分类），已有 active 则按需补空字段而不重复报错；
 * 4) 仅移除已升级的该条轻量单位并回读核验。
 */
export async function upgradeLightweightOrgToFormal(
    plugin: Plugin,
    settings: ContactsSettings,
    personDocId: string,
    lightweightOrgId: string,
    options: UpgradeLightweightOrgOptions = {},
): Promise<UpgradeLightweightOrgResult> {
    assertPersonDocId(personDocId);
    if (!lightweightOrgId || !lightweightOrgId.trim()) throw new Error("轻量单位记录 ID 无效");

    return withStoreLock(`lightweight-org:${personDocId}`, async () => {
        const current = await readLightweightOrgsUnlocked(personDocId);
        const target = current.find((item) => item.id === lightweightOrgId);
        if (!target) {
            return {
                upgraded: false,
                alreadyUpgraded: true,
                createdOrg: false,
                remaining: current,
            };
        }

        invalidateOrganizationScan();
        const orgs = await scanOrganizations();
        const matched = hasExactFormalOrgMatch(orgs.filter((org) => !org.removed), target.company);
        let orgDocId: string;
        let orgName: string;
        let createdOrg = false;
        let restoredArchivedOrg = false;
        let historyOnly = false;

        if (matched) {
            if (matched.archived) {
                if (options.restoreArchived) {
                    await restoreOrganization(matched.docId);
                    invalidateOrganizationScan();
                    restoredArchivedOrg = true;
                } else if (options.asHistory) {
                    historyOnly = true;
                } else {
                    return {
                        upgraded: false,
                        alreadyUpgraded: false,
                        createdOrg: false,
                        remaining: current,
                        archivedConflict: true,
                        archivedOrgDocId: matched.docId,
                        archivedOrgName: matched.name,
                    };
                }
            }
            orgDocId = matched.docId;
            orgName = matched.name;
        } else {
            const created = await createOrganization(settings, target.company, plugin);
            orgDocId = created.docId;
            orgName = target.company;
            createdOrg = true;
        }

        if (historyOnly) {
            await saveOrganizationMember(plugin, settings, {
                orgDocId,
                personDocId,
                department: target.department ?? "",
                title: target.title ?? "",
                affiliationKind: target.kind ?? "work",
                status: "former",
                joinedOn: options.joinedOn ?? "",
                leftOn: options.leftOn ?? "",
                note: "",
            });
        } else {
            const existingByPerson = await membershipsByPerson(plugin);
            const personMemberships = existingByPerson.get(personDocId) ?? [];
            const existingActive = personMemberships.find(
                (m) => m.orgDocId === orgDocId && m.status === "active",
            );

            if (!existingActive) {
                await saveOrganizationMember(plugin, settings, {
                    orgDocId,
                    personDocId,
                    department: target.department ?? "",
                    title: target.title ?? "",
                    affiliationKind: target.kind ?? "work",
                    status: "active",
                });
            } else {
                const patch: { department?: string; title?: string } = {};
                if (!existingActive.department && target.department) patch.department = target.department;
                if (!existingActive.title && target.title) patch.title = target.title;
                if (patch.department !== undefined || patch.title !== undefined) {
                    await editOrganizationMember(plugin, settings, existingActive.id, patch, existingActive);
                }
            }
        }

        const remaining = await writeLightweightOrgsUnlocked(
            plugin,
            settings,
            personDocId,
            current.filter((item) => item.id !== lightweightOrgId),
        );

        return {
            upgraded: true,
            alreadyUpgraded: false,
            orgDocId,
            orgName,
            createdOrg,
            remaining,
            ...(restoredArchivedOrg ? { restoredArchivedOrg: true } : {}),
            ...(historyOnly ? { historyOnly: true } : {}),
        };
    });
}
