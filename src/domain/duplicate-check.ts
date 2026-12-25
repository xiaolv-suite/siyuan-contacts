/**
 * 疑似重复人物检查（F13）：按规范化电话/邮箱与同名给候选对、理由与并排资料。
 * 只提示不合并——查看候选零写入，不合并、不解绑、不改写原生文档（合并为远期增强）。
 * 匹配规则（固定、可解释）：
 * - 电话：去除空格/横线/括号/点/前导 + 后纯数字比较；不猜测补全国家码或前缀；
 *   规范化后长度不足 6 位不参与匹配（避免短号误报）；
 * - 邮箱：去首尾空白并转小写后完全相等；
 * - 姓名：去首尾空白后完全同名；同名不等同同人，理由单独标注需人工确认；
 * - 空字段不参与匹配。
 * 索引式聚类（桶内两两配对），万级名册可用。纯函数：无 DOM、无 IO。
 */
import type { ContactSummary } from "./person";

export type DuplicateReasonKind = "phone" | "email" | "wechat" | "alias" | "name";
export type DuplicateStrength = "strong" | "review";

export interface DuplicateReason {
    kind: DuplicateReasonKind;
    label: string;
}

export interface DuplicatePair {
    a: ContactSummary;
    b: ContactSummary;
    reasons: DuplicateReason[];
    /** strong = 电话/邮箱/微信等强标识命中；review = 仅同名/别名，需人工确认 */
    strength: DuplicateStrength;
}

export function normalizePhoneKey(phone: string): string {
    let digits = phone.replace(/[\s\-().＋+]/g, "");
    if (!/^\d+$/.test(digits)) return "";
    // 标准化中国大陆国家码（+86 / 0086 / 861xxxxxxxxxx）
    if (digits.startsWith("0086") && digits.length >= 15) {
        digits = digits.slice(4);
    } else if (digits.startsWith("86") && /^861\d{10}$/.test(digits)) {
        digits = digits.slice(2);
    }
    return /^\d{6,}$/.test(digits) ? digits : "";
}

export function normalizeEmailKey(email: string): string {
    return email.trim().toLowerCase();
}

export function normalizeWechatKey(wechat: string): string {
    return wechat.trim().toLowerCase();
}

export function normalizeNameKey(name: string): string {
    return name.trim();
}

export function normalizeAliasKey(alias: string): string {
    return alias.trim().toLowerCase();
}

/** G-07：重复候选展示上限——防同名大桶 O(k²) 爆内存 */
export const DUPLICATE_PAIRS_LIMIT = 500;

export function duplicatePairKey(a: Pick<ContactSummary, "docId" | "itemId">, b: Pick<ContactSummary, "docId" | "itemId">): string {
    const aKey = a.itemId || a.docId;
    const bKey = b.itemId || b.docId;
    return aKey < bKey ? `${aKey}::${bKey}` : `${bKey}::${aKey}`;
}

export function filterIgnoredDuplicatePairs(pairs: readonly DuplicatePair[], ignoredKeys: readonly string[]): DuplicatePair[] {
    if (ignoredKeys.length === 0) return [...pairs];
    const ignored = new Set(ignoredKeys);
    return pairs.filter((pair) => !ignored.has(duplicatePairKey(pair.a, pair.b)));
}

/** 发现疑似重复候选：多理由优先，同理由数按姓名排序；空名册返回空数组。
 *  G-07：maxPairs 上限防大桶 O(k²) 爆内存（500 同名 ≈ 124,750 对 ≈ 60 MiB）；
 *  达到上限后停止生成，调用方以 `pairs.length >= maxPairs` 判断截断并提示。 */
export function findDuplicatePairs(people: readonly ContactSummary[], maxPairs: number = 500): DuplicatePair[] {
    const phones = new Map<string, ContactSummary[]>();
    const emails = new Map<string, ContactSummary[]>();
    const wechats = new Map<string, ContactSummary[]>();
    const aliases = new Map<string, ContactSummary[]>();
    const names = new Map<string, ContactSummary[]>();
    const index = (bucket: Map<string, ContactSummary[]>, key: string, person: ContactSummary) => {
        const members = bucket.get(key);
        if (members) {
            if (!members.includes(person)) members.push(person);
        } else {
            bucket.set(key, [person]);
        }
    };
    for (const person of people) {
        const phoneKeys = new Set<string>();
        if (person.phone) {
            const key = normalizePhoneKey(person.phone);
            if (key) phoneKeys.add(key);
        }
        if (Array.isArray(person.channels)) {
            for (const ch of person.channels) {
                if ((ch.type === "phone" || ch.type === "landline") && ch.value) {
                    const key = normalizePhoneKey(ch.value);
                    if (key) phoneKeys.add(key);
                }
            }
        }
        for (const key of phoneKeys) index(phones, key, person);

        const emailKeys = new Set<string>();
        if (person.email) {
            const key = normalizeEmailKey(person.email);
            if (key) emailKeys.add(key);
        }
        if (Array.isArray(person.channels)) {
            for (const ch of person.channels) {
                if (ch.type === "email" && ch.value) {
                    const key = normalizeEmailKey(ch.value);
                    if (key) emailKeys.add(key);
                }
            }
        }
        for (const key of emailKeys) index(emails, key, person);

        const wechatKeys = new Set<string>();
        if (person.wechat) {
            const key = normalizeWechatKey(person.wechat);
            if (key) wechatKeys.add(key);
        }
        if (Array.isArray(person.channels)) {
            for (const ch of person.channels) {
                if (ch.type === "wechat" && ch.value) {
                    const key = normalizeWechatKey(ch.value);
                    if (key) wechatKeys.add(key);
                }
            }
        }
        for (const key of wechatKeys) index(wechats, key, person);

        const seenAliases = new Set<string>();
        if (person.aliasProfile?.state === "known") {
            for (const alias of person.aliasProfile.values) {
                const key = normalizeAliasKey(alias);
                if (!key || seenAliases.has(key)) continue;
                seenAliases.add(key);
                index(aliases, key, person);
            }
        }
        const looseAliases = (person as ContactSummary & { aliases?: readonly string[] }).aliases;
        if (Array.isArray(looseAliases)) {
            for (const alias of looseAliases) {
                const key = normalizeAliasKey(alias);
                if (!key || seenAliases.has(key)) continue;
                seenAliases.add(key);
                index(aliases, key, person);
            }
        }

        const nameKey = normalizeNameKey(person.name);
        if (nameKey) index(names, nameKey, person);
    }

    const pairs = new Map<string, { a: ContactSummary; b: ContactSummary; reasons: DuplicateReason[] }>();
    const addReason = (a: ContactSummary, b: ContactSummary, reason: DuplicateReason) => {
        if (pairs.size >= maxPairs) return; /* G-07：大桶防护——达上限停止生成 */
        const key = duplicatePairKey(a, b);
        const existing = pairs.get(key);
        if (existing) {
            if (!existing.reasons.some((item) => item.kind === reason.kind)) existing.reasons.push(reason);
        } else {
            pairs.set(key, { a, b, reasons: [reason] });
        }
    };
    const addToBucket = (bucket: Map<string, ContactSummary[]>, kind: DuplicateReasonKind, buildLabel: (key: string) => string) => {
        for (const [key, members] of bucket) {
            if (members.length < 2) continue;
            if (pairs.size >= maxPairs) return; /* G-07：达到配对上限时立即终止外层循环 */
            const label = buildLabel(key);
            for (let i = 0; i < members.length; i += 1) {
                if (pairs.size >= maxPairs) return;
                for (let j = i + 1; j < members.length; j += 1) {
                    if (pairs.size >= maxPairs) return;
                    addReason(members[i], members[j], { kind, label });
                }
            }
        }
    };
    addToBucket(phones, "phone", (key) => `电话相同：${key}`);
    addToBucket(emails, "email", (key) => `邮箱相同：${key}`);
    addToBucket(wechats, "wechat", (key) => `微信相同：${key}`);
    addToBucket(names, "name", (key) => `同名：${key}（同名不等同同人，需人工确认）`);
    addToBucket(aliases, "alias", (key) => `别名相同：${key}（需人工确认）`);

    return [...pairs.values()].map((pair) => ({
        ...pair,
        strength: (pair.reasons.some((reason) => reason.kind === "phone" || reason.kind === "email" || reason.kind === "wechat") ? "strong" : "review") as DuplicateStrength,
    })).sort((a, b) =>
        Number(b.strength === "strong") - Number(a.strength === "strong") ||
        b.reasons.length - a.reasons.length ||
        a.a.name.localeCompare(b.a.name, "zh-CN"));
}
