/** 联系人搜索投影：全要素多维检索匹配器 + 显式 related 关系两端扩展。 */
import type { ContactSummary } from "./person";
import { orgMembershipStatusLabel } from "./org-membership.ts";
import { getPinyinInitials } from "./pinyin.ts";
import { formatContactLocation } from "./china-regions.ts";
import { occupationKindLabel, occupationLevelLabel } from "./occupations.ts";

export function tokenizeSearchQuery(query: string): string[] {
    return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

export function matchesTextToken(texts: readonly string[], token: string): boolean {
    const isAscii = /^[a-z0-9]+$/i.test(token);
    for (const raw of texts) {
        if (!raw) continue;
        const lower = raw.toLowerCase();
        if (lower.includes(token)) return true;
        if (isAscii && getPinyinInitials(raw).includes(token)) return true;
    }
    return false;
}

export function matchesTextWithPinyin(texts: readonly string[], query: string): boolean {
    const tokens = tokenizeSearchQuery(query);
    if (tokens.length === 0) return true;
    return tokens.every((token) => matchesTextToken(texts, token));
}

function collectContactSearchFields(
    person: ContactSummary,
    extraTexts: readonly string[] = [],
): { texts: string[]; phoneNumbers: string[] } {
    const texts: string[] = [];
    const phoneNumbers: string[] = [];
    const pushText = (v?: string | null) => {
        const s = typeof v === "string" ? v.trim() : "";
        if (s) texts.push(s);
    };

    pushText(person.name);
    pushText(person.group);
    for (const tag of person.tags) pushText(tag);

    if (person.aliasProfile?.state === "known") {
        for (const alias of person.aliasProfile.values) pushText(alias);
    }

    pushText(person.phone);
    if (person.phone) phoneNumbers.push(person.phone.replace(/[\s\-().+＋]/g, ""));
    pushText(person.wechat);
    pushText(person.email);
    pushText(person.website);

    if (person.channels) {
        for (const ch of person.channels) {
            pushText(ch.value);
            pushText(ch.label);
            if ((ch.type === "phone" || ch.type === "landline") && ch.value) {
                phoneNumbers.push(ch.value.replace(/[\s\-().+＋]/g, ""));
            }
        }
    }

    pushText(person.address);
    const pushLocation = (loc?: import("./china-regions.ts").ContactLocation) => {
        if (!loc) return;
        pushText(loc.provinceName);
        pushText(loc.cityName);
        pushText(loc.districtName);
        pushText(loc.rawText);
        pushText(formatContactLocation(loc));
    };
    pushLocation(person.locations?.resident);
    pushLocation(person.locations?.hometown);

    if (person.profile?.affiliations.state === "known") {
        const affs = person.profile.affiliations.value;
        const allAffs = [
            ...(affs.work ?? []),
            ...(affs.education ?? []),
            ...(affs.family ?? []),
            ...(affs.unspecified ?? []),
            ...(affs.history ?? []),
        ];
        for (const item of allAffs) {
            pushText(item.orgName);
            pushText(item.department);
            pushText(item.title);
            pushText(item.statusLabel ?? orgMembershipStatusLabel(item));
        }
    }

    if (person.lightweightOrgs?.length) {
        for (const item of person.lightweightOrgs) {
            pushText(item.company);
            pushText(item.department);
            pushText(item.title);
        }
    }

    if (person.occupations?.length) {
        for (const occ of person.occupations) {
            pushText(occ.name);
            pushText(occ.note);
            pushText(occupationKindLabel(occ.kind, true));
            pushText(occupationLevelLabel(occ.level, true));
        }
    }

    if (person.profile?.relationship.state === "known") {
        for (const label of person.profile.relationship.labels) pushText(label);
    } else if (person.profile?.relationship.state === "self") {
        pushText("本人");
    }

    if (person.kinshipMembers?.length) {
        for (const member of person.kinshipMembers) {
            pushText(member.name);
            pushText(member.relationLabel);
        }
    }

    for (const extra of extraTexts) pushText(extra);

    return { texts, phoneNumbers };
}

export interface KinshipSearchHit {
    name: string;
    role: import("./kinship.ts").KinshipRole;
    relationLabel?: string;
    linkedDocId?: string;
    note?: string;
}

export function findMatchedKinshipMembers(
    person: ContactSummary,
    query: string,
): KinshipSearchHit[] {
    const tokens = tokenizeSearchQuery(query);
    if (tokens.length === 0 || !person.kinshipMembers?.length) return [];
    const personMatched = matchesContactQuery(person, query);
    return person.kinshipMembers.filter((member) => {
        const texts = [member.name, member.relationLabel ?? ""].filter(Boolean);
        if (tokens.every((token) => matchesTextToken(texts, token))) return true;
        return personMatched && tokens.some((token) => matchesTextToken([member.name], token));
    });
}

export function buildContactSearchKeywords(person: ContactSummary): string {
    const { texts } = collectContactSearchFields(person);
    return [...new Set(texts)].join(" ");
}

export function matchesContactQuery(
    person: ContactSummary,
    query: string,
    extraTexts: readonly string[] = [],
): boolean {
    const tokens = tokenizeSearchQuery(query);
    if (tokens.length === 0) return true;
    const { texts, phoneNumbers } = collectContactSearchFields(person, extraTexts);
    return tokens.every((token) => {
        if (matchesTextToken(texts, token)) return true;
        const normalizedPhoneDigits = token.replace(/[\s\-().+＋]/g, "");
        if (normalizedPhoneDigits.length >= 4 && /^\d+$/.test(normalizedPhoneDigits)) {
            return phoneNumbers.some((num) => num.includes(normalizedPhoneDigits));
        }
        return false;
    });
}

export function matchesPickerItemQuery(
    item: {
        id: string;
        label: string;
        hint?: string;
        keywords?: string;
        docId?: string;
        itemId?: string;
        person?: ContactSummary;
    },
    query: string,
    extraAliasText = "",
): boolean {
    const tokens = tokenizeSearchQuery(query);
    if (tokens.length === 0) return true;
    if (item.person) {
        const extra = [item.hint ?? "", item.keywords ?? "", extraAliasText, item.docId ?? item.id, item.itemId ?? ""];
        return matchesContactQuery(item.person, query, extra);
    }
    const texts = [
        item.label,
        item.hint ?? "",
        item.keywords ?? "",
        extraAliasText,
        item.docId ?? item.id,
        item.itemId ?? "",
    ];
    return tokens.every((token) => {
        if (matchesTextToken(texts, token)) return true;
        const normalizedDigits = token.replace(/[\s\-().+＋]/g, "");
        if (normalizedDigits.length >= 4 && /^\d+$/.test(normalizedDigits)) {
            return texts.some((txt) => txt && txt.replace(/[\s\-().+＋]/g, "").includes(normalizedDigits));
        }
        return false;
    });
}

/**
 * 搜索结果包含关键词命中的人物及其显式关系邻居。
 *
 * 关系列使用 itemID，结果投影也按 itemID 连接；同时接受单向/尚未回写完成的
 * 关系，避免一侧已有边时搜索结果看起来像没有关联人。分组条件继续作用于最终结果。
 */
export function filterContactSearch(
    people: readonly ContactSummary[],
    query: string,
    group = "",
): ContactSummary[] {
    const tokens = tokenizeSearchQuery(query);
    const inGroup = (person: ContactSummary) => !group || person.group === group;
    if (tokens.length === 0) return people.filter(inGroup);

    const direct = people.filter((person) => inGroup(person) && matchesContactQuery(person, query));
    if (direct.length === 0) return [];
    const directIds = new Set(direct.map((person) => person.itemId));
    const directRelatedIds = new Set(direct.flatMap((person) => person.relatedItemIds));
    return people.filter((person) => inGroup(person)
        && (directIds.has(person.itemId)
            || directRelatedIds.has(person.itemId)
            || person.relatedItemIds.some((itemId) => directIds.has(itemId))
        ));
}

export interface RelatedSearchNeighbor {
    person: ContactSummary;
    viaNames: string[];
}

export function matchesContactName(person: ContactSummary, query: string): boolean {
    const tokens = tokenizeSearchQuery(query);
    return tokens.length > 0 && tokens.every((token) => matchesTextToken([person.name], token));
}

export function splitContactSearchResults(
    people: readonly ContactSummary[],
    query: string,
    group = "",
): { direct: ContactSummary[]; relatedOnly: RelatedSearchNeighbor[] } {
    const tokens = tokenizeSearchQuery(query);
    const inGroup = (person: ContactSummary) => !group || person.group === group;
    if (tokens.length === 0) return { direct: people.filter(inGroup), relatedOnly: [] };

    const direct = people.filter((person) => inGroup(person) && matchesContactQuery(person, query));
    if (direct.length === 0) return { direct: [], relatedOnly: [] };
    const directIds = new Set(direct.map((person) => person.itemId));
    const relatedOnly: RelatedSearchNeighbor[] = [];
    for (const person of people) {
        if (!inGroup(person) || directIds.has(person.itemId)) continue;
        const via = new Set<string>();
        for (const hit of direct) {
            if (hit.relatedItemIds.includes(person.itemId) || person.relatedItemIds.includes(hit.itemId)) {
                via.add(hit.name);
            }
        }
        if (via.size > 0) relatedOnly.push({ person, viaNames: [...via] });
    }
    return { direct, relatedOnly };
}

export function scoreOmniResult(
    query: string,
    title: string,
    snippet = "",
    categoryOrder = 0,
): number {
    const q = query.trim().toLowerCase();
    if (!q) return 0;
    const t = title.trim().toLowerCase();
    const s = snippet.trim().toLowerCase();
    let score = 0;
    if (t === q) score = 400;
    else if (t.startsWith(q)) score = 300;
    else if (t.includes(q)) score = 200;
    else if (s === q) score = 120;
    else if (s.includes(q)) score = 100;
    else {
        const toks = tokenizeSearchQuery(q);
        if (toks.length > 0 && toks.every((tok) => t.includes(tok))) score = 150;
        else if (toks.length > 0 && toks.some((tok) => t.includes(tok) || s.includes(tok))) score = 50;
    }
    return score * 10 + (3 - Math.min(2, Math.max(0, categoryOrder)));
}

