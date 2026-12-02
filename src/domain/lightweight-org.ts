/**
 * 人物轻量单位与职务（纯函数层）：
 * 解决单人外地机构无需提前新建独立机构文档的痛点。
 * 存放在人物文档 IAL（custom-lvct-lightweight-orgs）与 .sy 受控区，不新增自管 JSON。
 */
import type { OrgAffiliationKind } from "./org-membership.ts";
import { isOrgAffiliationKind } from "./org-membership.ts";
import { getPinyinInitials } from "./pinyin.ts";

export const LIGHTWEIGHT_ORGS_ATTR = "custom-lvct-lightweight-orgs";
export const LIGHTWEIGHT_ORGS_SECTION_ATTR = "custom-lv-lightweight-orgs-section";
export const MAX_LIGHTWEIGHT_ORGS = 20;
export const MAX_LIGHTWEIGHT_COMPANY_LENGTH = 120;
export const MAX_LIGHTWEIGHT_SUBFIELD_LENGTH = 80;

export interface LightweightAffiliation {
    id: string;
    company: string;
    department?: string;
    title?: string;
    kind?: OrgAffiliationKind;
    updatedAt?: number;
}

export interface OrgComboCandidate {
    id: string;
    name: string;
    source: "formal" | "lightweight";
    docId?: string;
    archived?: boolean;
    usageCount?: number;
}

function cleanSingleLine(value: unknown, maxLen: number): string {
    if (typeof value !== "string") return "";
    return value.replace(/[\u0000-\u001F\u007F\r\n]+/g, " ").trim().slice(0, maxLen);
}

export function newLightweightAffiliationId(): string {
    return `lworg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeLightweightAffiliations(raw: unknown): LightweightAffiliation[] {
    const list = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? [raw] : []);
    const out: LightweightAffiliation[] = [];
    const seenIds = new Set<string>();
    const seenSemantic = new Set<string>();
    for (const item of list) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        const company = cleanSingleLine(rec.company, MAX_LIGHTWEIGHT_COMPANY_LENGTH);
        if (!company) continue;
        const department = cleanSingleLine(rec.department, MAX_LIGHTWEIGHT_SUBFIELD_LENGTH);
        const title = cleanSingleLine(rec.title, MAX_LIGHTWEIGHT_SUBFIELD_LENGTH);
        const kind: OrgAffiliationKind = isOrgAffiliationKind(rec.kind) ? rec.kind : "work";
        let id = cleanSingleLine(rec.id, 64);
        if (!id || seenIds.has(id)) {
            id = `lworg-${out.length + 1}-${company.slice(0, 8)}`;
            while (seenIds.has(id)) id = `${id}x`;
        }
        const semanticKey = `${kind}\0${company.toLowerCase()}\0${department.toLowerCase()}\0${title.toLowerCase()}`;
        if (seenSemantic.has(semanticKey)) continue;
        seenIds.add(id);
        seenSemantic.add(semanticKey);
        const updatedAt = typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt) && rec.updatedAt > 0
            ? Math.round(rec.updatedAt)
            : undefined;
        out.push({
            id,
            company,
            ...(department ? { department } : {}),
            ...(title ? { title } : {}),
            kind,
            ...(updatedAt !== undefined ? { updatedAt } : {}),
        });
        if (out.length >= MAX_LIGHTWEIGHT_ORGS) break;
    }
    return out;
}

export function parseLightweightOrgsAttr(raw: string | undefined): LightweightAffiliation[] {
    if (!raw || typeof raw !== "string") return [];
    const unescaped = raw.replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim();
    if (!unescaped) return [];
    try {
        return normalizeLightweightAffiliations(JSON.parse(decodeURIComponent(unescaped)));
    } catch {
        try {
            return normalizeLightweightAffiliations(JSON.parse(unescaped));
        } catch {
            return [];
        }
    }
}

export function serializeLightweightOrgsAttr(items: readonly LightweightAffiliation[]): string {
    const normalized = normalizeLightweightAffiliations(items);
    if (normalized.length === 0) return "";
    return encodeURIComponent(JSON.stringify(normalized));
}

export function formatLightweightAffiliation(item: Pick<LightweightAffiliation, "company" | "department" | "title">): string {
    return [item.company, item.department, item.title]
        .map((part) => (typeof part === "string" ? part.trim() : ""))
        .filter(Boolean)
        .join(" · ");
}

export function collectHistoricalLightweightOrgNames(
    people: readonly { lightweightOrgs?: readonly LightweightAffiliation[] }[],
    formalOrgNames: readonly string[] = [],
): Array<{ name: string; count: number }> {
    const formalSet = new Set(formalOrgNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
    const counts = new Map<string, { name: string; count: number }>();
    for (const person of people) {
        const perPersonSeen = new Set<string>();
        for (const org of person.lightweightOrgs ?? []) {
            const name = org.company?.trim();
            if (!name) continue;
            const key = name.toLowerCase();
            if (formalSet.has(key) || perPersonSeen.has(key)) continue;
            perPersonSeen.add(key);
            const cur = counts.get(key);
            if (cur) cur.count += 1;
            else counts.set(key, { name, count: 1 });
        }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
}

export function buildOrgComboCandidates(
    formalOrgs: readonly { docId: string; name: string; archived?: boolean }[],
    people: readonly { lightweightOrgs?: readonly LightweightAffiliation[] }[],
    query = "",
): OrgComboCandidate[] {
    const q = query.trim().toLowerCase();
    const isAscii = /^[a-z0-9]+$/i.test(q);
    const matches = (name: string): boolean => {
        if (!q) return true;
        if (name.toLowerCase().includes(q)) return true;
        return isAscii && getPinyinInitials(name).includes(q);
    };

    const formalCandidates: OrgComboCandidate[] = formalOrgs
        .filter((org) => org.name?.trim() && matches(org.name))
        .map((org) => ({
            id: `formal:${org.docId}`,
            name: org.name.trim(),
            source: "formal" as const,
            docId: org.docId,
            archived: Boolean(org.archived),
        }));

    const historicalNames = collectHistoricalLightweightOrgNames(
        people,
        formalOrgs.map((org) => org.name),
    );
    const lightweightCandidates: OrgComboCandidate[] = historicalNames
        .filter((item) => matches(item.name))
        .map((item) => ({
            id: `lw:${item.name.toLowerCase()}`,
            name: item.name,
            source: "lightweight" as const,
            usageCount: item.count,
        }));

    return [...formalCandidates, ...lightweightCandidates];
}

export function hasExactFormalOrgMatch(
    formalOrgs: readonly { docId: string; name: string; archived?: boolean }[],
    name: string,
): { docId: string; name: string; archived?: boolean } | undefined {
    const trimmed = name.trim().toLowerCase();
    if (!trimmed) return undefined;
    return formalOrgs.find((org) => org.name.trim().toLowerCase() === trimmed);
}
