import { orgMembershipStatusLabel } from "./org-membership.ts";
import type { PersonAffiliationProjection } from "./org-membership.ts";
import type { RelationshipLabelProjection } from "./person-relationship-labels.ts";
import { formatLightweightAffiliation, type LightweightAffiliation } from "./lightweight-org.ts";

export interface PersonProfile {
    readAt: number;
    affiliations: { state: "known"; value: PersonAffiliationProjection } | { state: "unknown"; message: string };
    relationship: RelationshipLabelProjection;
    relationshipMessage?: string;
    selfDocId?: string | null;
}

export function profileText(profile: PersonProfile | undefined, field: "family" | "work" | "education" | "unspecified" | "relationship" | "org"): string {
    if (!profile) return "尚未核实";
    if (field === "relationship") {
        if (!profile.relationship || profile.relationship.state === "unknown") return "称谓尚未核实";
        if (profile.relationship.state === "self_missing") return "请先设置本人";
        if (profile.relationship.state === "self") return "本人";
        return profile.relationship.state === "known" ? profile.relationship.labels.join("、") || "未填写" : "尚未核实";
    }
    if (!profile.affiliations || profile.affiliations.state === "unknown") return "组织归属尚未核实";
    const value = profile.affiliations.value;
    /* 兼容旧内存投影：家庭分类在旧版本对象中可能尚未物化。 */
    const family = value.family ?? [];
    const items = field === "org" ? [...family, ...value.work, ...value.education, ...value.unspecified] : field === "family" ? family : value[field];
    return items.map((item) => [item.orgName, orgMembershipStatusLabel(item), item.department, item.title].filter(Boolean).join(" · ")).join("；") || "未填写";
}

function matchingLightweightOrgs(
    lightweightOrgs: readonly LightweightAffiliation[] | undefined,
    scope: "all" | "work" | "education" | "family",
): LightweightAffiliation[] {
    if (!lightweightOrgs?.length) return [];
    if (scope === "all") return [...lightweightOrgs];
    if (scope === "work") return lightweightOrgs.filter((item) => !item.kind || item.kind === "work" || item.kind === "unspecified");
    if (scope === "education") return lightweightOrgs.filter((item) => item.kind === "education");
    return lightweightOrgs.filter((item) => item.kind === "family");
}

function formalActiveOrgText(
    profile: PersonProfile | undefined,
    scope: "all" | "work" | "education" | "family",
): string {
    if (!profile || !profile.affiliations || profile.affiliations.state !== "known") return "";
    const value = profile.affiliations.value;
    const family = value.family ?? [];
    const items = scope === "all"
        ? [...value.work, ...value.unspecified, ...value.education, ...family]
        : scope === "work"
            ? [...value.work, ...value.unspecified]
            : scope === "family"
                ? family
                : value.education;
    return items
        .map((item) => [item.orgName, orgMembershipStatusLabel(item), item.department, item.title].filter(Boolean).join(" · "))
        .filter(Boolean)
        .join("；");
}

/** 优先显示正式在职机构；若无则无缝展示轻量单位·部门·职务。 */
export function primaryContactOrgDisplay(
    person: { profile?: PersonProfile; lightweightOrgs?: readonly LightweightAffiliation[] },
    scope: "all" | "work" | "education" | "family" = "work",
): string {
    const formal = formalActiveOrgText(person.profile, scope);
    if (formal) return formal;
    const lw = matchingLightweightOrgs(person.lightweightOrgs, scope)
        .map((item) => formatLightweightAffiliation(item))
        .filter(Boolean)
        .join("；");
    return lw;
}

/** 同时展示正式机构与轻量单位（两者共存时都能完整查看，正式机构排在前面）。 */
export function allContactOrgDisplay(
    person: { profile?: PersonProfile; lightweightOrgs?: readonly LightweightAffiliation[] },
    scope: "all" | "work" | "education" | "family" = "work",
): string {
    const formal = formalActiveOrgText(person.profile, scope);
    const lw = matchingLightweightOrgs(person.lightweightOrgs, scope)
        .map((item) => formatLightweightAffiliation(item))
        .filter(Boolean)
        .join("；");
    return [formal, lw].filter(Boolean).join("；");
}

export function matchesProfileFilters(profile: PersonProfile | undefined, filter: { workQuery?: string; educationQuery?: string; relationshipLabel?: string }): boolean {
    if (filter.workQuery?.trim()) {
        const query = filter.workQuery.trim().toLowerCase();
        if (profile?.affiliations.state !== "known") return false;
        const affs = profile.affiliations.value;
        const allWork = [...(affs.work ?? []), ...(affs.unspecified ?? [])];
        if (!allWork.some((item) =>
            [item.orgName, item.statusLabel ?? orgMembershipStatusLabel(item), item.department, item.title].filter(Boolean).join(" ").toLowerCase().includes(query))) {
            return false;
        }
    }
    if (filter.educationQuery?.trim()) {
        const query = filter.educationQuery.trim().toLowerCase();
        if (profile?.affiliations.state !== "known") return false;
        const affs = profile.affiliations.value;
        if (!affs.education.some((item) =>
            [item.orgName, item.statusLabel ?? orgMembershipStatusLabel(item), item.department, item.title].filter(Boolean).join(" ").toLowerCase().includes(query))) {
            return false;
        }
    }
    const label = filter.relationshipLabel?.trim();
    return !label || profile?.relationship.state === "known" && profile.relationship.labels.includes(label);
}

/** 同时兼容正式机构成员与轻量单位字段的筛选匹配器。 */
export function matchesContactProfileFilters(
    person: { profile?: PersonProfile; lightweightOrgs?: readonly LightweightAffiliation[] },
    filter: { workQuery?: string; educationQuery?: string; relationshipLabel?: string },
): boolean {
    if (filter.workQuery?.trim()) {
        const query = filter.workQuery.trim().toLowerCase();
        const affs = person.profile?.affiliations.state === "known" ? person.profile.affiliations.value : null;
        const allWork = affs ? [...(affs.work ?? []), ...(affs.unspecified ?? [])] : [];
        const formalMatch = allWork.some((item) =>
            [item.orgName, item.statusLabel ?? orgMembershipStatusLabel(item), item.department, item.title].filter(Boolean).join(" ").toLowerCase().includes(query));
        const lwWork = matchingLightweightOrgs(person.lightweightOrgs, "work");
        const lwMatch = lwWork.some((item) =>
            [item.company, item.department, item.title].filter(Boolean).join(" ").toLowerCase().includes(query));
        if (!formalMatch && !lwMatch) {
            return false;
        }
    }
    if (filter.educationQuery?.trim()) {
        const query = filter.educationQuery.trim().toLowerCase();
        const affs = person.profile?.affiliations.state === "known" ? person.profile.affiliations.value : null;
        const formalMatch = affs ? affs.education.some((item) =>
            [item.orgName, item.statusLabel ?? orgMembershipStatusLabel(item), item.department, item.title].filter(Boolean).join(" ").toLowerCase().includes(query)) : false;
        const lwEdu = matchingLightweightOrgs(person.lightweightOrgs, "education");
        const lwMatch = lwEdu.some((item) =>
            [item.company, item.department, item.title].filter(Boolean).join(" ").toLowerCase().includes(query));
        if (!formalMatch && !lwMatch) {
            return false;
        }
    }
    const label = filter.relationshipLabel?.trim();
    return !label || person.profile?.relationship.state === "known" && person.profile.relationship.labels.includes(label);
}
