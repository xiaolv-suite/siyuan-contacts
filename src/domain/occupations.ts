/**
 * 职业／技能专长（纯函数层）：
 * 与单位/机构解耦的独立多值个人属性；存人物文档 IAL `custom-lv-occupations`（URL 编码 JSON，schemaVersion:1）。
 * 不新增 AV 列、不新增插件自管 JSON；缺省为空、无需迁移。
 */
import { getPinyinInitials } from "./pinyin.ts";

export const OCCUPATIONS_ATTR = "custom-lv-occupations";
export const MAX_OCCUPATIONS = 20;
export const MAX_OCCUPATION_NAME_LENGTH = 30;
export const MAX_OCCUPATION_NOTE_LENGTH = 120;

export type OccupationKind = "job" | "skill";
export type OccupationLevel = "main" | "side" | "know" | "skilled" | "expert";

export interface PersonOccupation {
    name: string;
    kind: OccupationKind;
    level?: OccupationLevel;
    note?: string;
}

export const OCCUPATION_LEVELS: readonly { key: OccupationLevel; zh: string; en: string }[] = [
    { key: "main", zh: "主", en: "Primary" },
    { key: "side", zh: "兼", en: "Side" },
    { key: "know", zh: "会", en: "Basic" },
    { key: "skilled", zh: "熟练", en: "Proficient" },
    { key: "expert", zh: "精通", en: "Expert" },
];

export const OCCUPATION_KINDS: readonly { key: OccupationKind; zh: string; en: string }[] = [
    { key: "job", zh: "职业", en: "Job" },
    { key: "skill", zh: "技能专长", en: "Skill" },
];

const KIND_SET = new Set<string>(OCCUPATION_KINDS.map((k) => k.key));
const LEVEL_SET = new Set<string>(OCCUPATION_LEVELS.map((l) => l.key));

const LEVEL_WORD_TO_KEY: Readonly<Record<string, OccupationLevel>> = {
    主: "main", 主职: "main", 主要: "main", 兼职: "side", 兼: "side", 副: "side",
    会: "know", 入门: "know", 基础: "know", 熟练: "skilled", 精通: "expert", 专家: "expert",
};

export function occupationLevelLabel(level: OccupationLevel | undefined, zh = true): string {
    if (!level) return "";
    const hit = OCCUPATION_LEVELS.find((item) => item.key === level);
    return hit ? (zh ? hit.zh : hit.en) : "";
}

export function occupationKindLabel(kind: OccupationKind | undefined, zh = true): string {
    const hit = OCCUPATION_KINDS.find((item) => item.key === kind);
    return hit ? (zh ? hit.zh : hit.en) : "";
}

/** 单行清理：去控制字符/换行、压缩连续空白、去首尾空白；超过 maxLen 时截断。 */
export function cleanOccupationText(value: unknown, maxLen: number): string {
    if (typeof value !== "string") return "";
    return value
        .replace(/[\u0000-\u001f\u007f]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, maxLen)
        .trim();
}

export function occupationKey(kind: OccupationKind, name: string): string {
    return `${kind}\0${name.trim().replace(/\s+/g, " ").toLowerCase()}`;
}

/** 写前严格校验：返回错误列表（空数组=通过）。 */
export function validatePersonOccupations(raw: unknown): string[] {
    const errors: string[] = [];
    if (!Array.isArray(raw)) return ["职业／技能专长数据格式无效"];
    if (raw.length > MAX_OCCUPATIONS) errors.push(`职业／技能专长最多 ${MAX_OCCUPATIONS} 条`);
    const seen = new Set<string>();
    raw.forEach((entry, index) => {
        const no = index + 1;
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
            errors.push(`第 ${no} 条职业／技能格式无效`);
            return;
        }
        const rec = entry as Record<string, unknown>;
        const rawName = typeof rec.name === "string" ? rec.name.trim() : "";
        if (!rawName) errors.push(`第 ${no} 条职业／技能名称不能为空`);
        if (rawName.length > MAX_OCCUPATION_NAME_LENGTH) errors.push(`第 ${no} 条名称不能超过 ${MAX_OCCUPATION_NAME_LENGTH} 字`);
        if (/[\u0000-\u001f\u007f\r\n]/.test(rawName)) errors.push(`第 ${no} 条名称必须为单行文本`);
        if (typeof rec.kind !== "string" || !KIND_SET.has(rec.kind)) errors.push(`第 ${no} 条类型必须为职业或技能专长`);
        if (rec.level !== undefined && rec.level !== "" && (typeof rec.level !== "string" || !LEVEL_SET.has(rec.level))) {
            errors.push(`第 ${no} 条主次/熟练度取值无效`);
        }
        if (rec.note !== undefined && rec.note !== null) {
            if (typeof rec.note !== "string") errors.push(`第 ${no} 条备注格式无效`);
            else {
                if (rec.note.length > MAX_OCCUPATION_NOTE_LENGTH) errors.push(`第 ${no} 条备注不能超过 ${MAX_OCCUPATION_NOTE_LENGTH} 字`);
                if (/[\u0000-\u001f\u007f\r\n]/.test(rec.note)) errors.push(`第 ${no} 条备注必须为单行文本`);
            }
        }
        if (rawName && KIND_SET.has(String(rec.kind))) {
            const key = occupationKey(rec.kind as OccupationKind, rawName.replace(/\s+/g, " "));
            if (seen.has(key)) errors.push(`第 ${no} 条与前面条目重复（同类型同名）`);
            seen.add(key);
        }
    });
    return errors;
}

/** 容错归一（读取属性/外部导入）：去空、规范字段、同 kind+name 去重、保序、最多 20 条。 */
export function normalizePersonOccupations(raw: unknown): PersonOccupation[] {
    const list = Array.isArray(raw) ? raw : [];
    const out: PersonOccupation[] = [];
    const seen = new Set<string>();
    for (const entry of list) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const rec = entry as Record<string, unknown>;
        const name = cleanOccupationText(rec.name, MAX_OCCUPATION_NAME_LENGTH);
        if (!name) continue;
        const kind: OccupationKind = rec.kind === "skill" ? "skill" : "job";
        const key = occupationKey(kind, name);
        if (seen.has(key)) continue;
        seen.add(key);
        const level = typeof rec.level === "string" && LEVEL_SET.has(rec.level) ? rec.level as OccupationLevel : undefined;
        const note = cleanOccupationText(rec.note, MAX_OCCUPATION_NOTE_LENGTH);
        out.push({ name, kind, ...(level ? { level } : {}), ...(note ? { note } : {}) });
        if (out.length >= MAX_OCCUPATIONS) break;
    }
    return out;
}

export interface OccupationsAttrPayload {
    schemaVersion: 1;
    items: PersonOccupation[];
}

export function parseOccupationsAttr(raw: string | undefined): PersonOccupation[] {
    if (!raw || typeof raw !== "string") return [];
    const unescaped = raw.replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim();
    if (!unescaped) return [];
    let parsed: unknown;
    try {
        parsed = JSON.parse(decodeURIComponent(unescaped));
    } catch {
        try { parsed = JSON.parse(unescaped); } catch { return []; }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    const rec = parsed as Record<string, unknown>;
    if (rec.schemaVersion !== 1) return [];
    return normalizePersonOccupations(rec.items);
}

export function serializeOccupationsAttr(items: readonly PersonOccupation[]): string {
    const normalized = normalizePersonOccupations(items);
    if (normalized.length === 0) return "";
    const payload: OccupationsAttrPayload = { schemaVersion: 1, items: normalized };
    return encodeURIComponent(JSON.stringify(payload));
}

const QUICK_LEVEL_RE = /^(.*?)\s*[（(]\s*(主职|兼职|主要|主|兼|副|会|入门|基础|熟练|精通|专家)\s*[)）]\s*$/;
const QUICK_KIND_PREFIX_RE = /^(职业|工作|技能专长|技能|专长)\s*[:：]\s*/;

export interface QuickOccupationInput {
    items: PersonOccupation[];
    errors: string[];
}

/**
 * 新建表单快捷多条输入：顿号/逗号/分号/斜杠/换行分隔；支持「泥瓦工（主）」「电工（会）」写法。
 * lookupKind 可选：命中词库时用于决定默认职业/技能类型，未命中默认 job。
 */
export function parseOccupationQuickInput(
    text: string | undefined,
    lookupKind?: (name: string) => OccupationKind | undefined,
): QuickOccupationInput {
    const cleaned = (text ?? "").trim();
    if (!cleaned) return { items: [], errors: [] };
    const tokens = cleaned.split(/[、,，;；/\n]+/).map((t) => t.trim()).filter(Boolean);
    const items: PersonOccupation[] = [];
    const errors: string[] = [];
    const seen = new Set<string>();
    for (const token of tokens) {
        let body = token;
        let kindPrefix: OccupationKind | undefined;
        const km = QUICK_KIND_PREFIX_RE.exec(body);
        if (km) {
            kindPrefix = /技能|专长/.test(km[1]) ? "skill" : "job";
            body = body.slice(km[0].length).trim();
        }
        let name = body;
        let level: OccupationLevel | undefined;
        const m = QUICK_LEVEL_RE.exec(body);
        if (m) {
            name = m[1].trim();
            level = LEVEL_WORD_TO_KEY[m[2]];
        }
        if (!name) { errors.push(`「${token}」缺少职业／技能名称`); continue; }
        if (name.length > MAX_OCCUPATION_NAME_LENGTH) { errors.push(`「${name}」超过 ${MAX_OCCUPATION_NAME_LENGTH} 字`); continue; }
        if (/[\u0000-\u001f\u007f\r\n]/.test(name)) { errors.push(`「${name}」包含无效字符`); continue; }
        const kind: OccupationKind = kindPrefix ?? (lookupKind?.(name) === "skill" ? "skill" : "job");
        const key = occupationKey(kind, name);
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ name, kind, ...(level ? { level } : {}) });
        if (items.length > MAX_OCCUPATIONS) { errors.push(`职业／技能专长最多 ${MAX_OCCUPATIONS} 条`); break; }
    }
    return { items: items.slice(0, MAX_OCCUPATIONS), errors };
}

export function formatOccupationLabel(item: Pick<PersonOccupation, "name" | "level">, zh = true): string {
    const level = occupationLevelLabel(item.level, zh);
    return level ? `${item.name}（${level}）` : item.name;
}

/** CSV 导出文本：保留类型前缀与主次/熟练度，可被快捷输入无损解析。 */
export function formatOccupationsText(items: readonly PersonOccupation[] | undefined): string {
    return (items ?? [])
        .map((item) => `${item.kind === "skill" ? "技能" : "职业"}:${formatOccupationLabel(item)}`)
        .join("、");
}

export interface OccupationUsage {
    name: string;
    kind: OccupationKind;
    count: number;
}

/** 名册派生统计：按名称聚合人数（同人同类型同名只计一次），按人数降序、名称排序。 */
export function collectOccupationUsage(people: readonly { occupations?: readonly PersonOccupation[] }[]): OccupationUsage[] {
    const counts = new Map<string, { name: string; kind: OccupationKind; count: number }>();
    for (const person of people) {
        const perPerson = new Set<string>();
        for (const occ of person.occupations ?? []) {
            const name = occ.name?.trim();
            if (!name) continue;
            const key = occupationKey(occ.kind, name);
            if (perPerson.has(key)) continue;
            perPerson.add(key);
            const existing = counts.get(key);
            if (existing) existing.count += 1;
            else counts.set(key, { name: name.replace(/\s+/g, " "), kind: occ.kind, count: 1 });
        }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
}

/** 名册筛选匹配：tokens 为空=通过；all=全部命中，any=任一命中；按名称/备注包含（忽略大小写）。 */
export function matchesOccupationFilter(
    person: { occupations?: readonly PersonOccupation[] },
    tokens: readonly string[] | undefined,
    mode: "all" | "any" = "all",
): boolean {
    const clean = (tokens ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (clean.length === 0) return true;
    const texts: string[] = [];
    for (const occ of person.occupations ?? []) {
        texts.push(occ.name.toLowerCase());
        if (occ.note) texts.push(occ.note.toLowerCase());
    }
    const hit = (token: string) => texts.some((text) => text.includes(token));
    return mode === "any" ? clean.some(hit) : clean.every(hit);
}

/* ---------- 词库与联想（纯函数，词库 JSON 由 loader 按需加载） ---------- */

export interface OccupationDictionaryItem {
    name: string;
    kind: OccupationKind;
    category: string;
    aliases?: string[];
}

export interface OccupationDictionary {
    version: 1;
    items: OccupationDictionaryItem[];
}

export function isValidOccupationDictionary(raw: unknown): raw is OccupationDictionary {
    if (!raw || typeof raw !== "object") return false;
    const rec = raw as Record<string, unknown>;
    if (rec.version !== 1 || !Array.isArray(rec.items)) return false;
    return rec.items.length > 0 && rec.items.every((item) => {
        if (!item || typeof item !== "object") return false;
        const it = item as Record<string, unknown>;
        return typeof it.name === "string" && it.name.trim().length > 0
            && (it.kind === "job" || it.kind === "skill")
            && typeof it.category === "string";
    });
}

export function normalizeOccupationDictionary(raw: unknown): OccupationDictionary {
    if (!isValidOccupationDictionary(raw)) return { version: 1, items: [] };
    const seen = new Set<string>();
    const items: OccupationDictionaryItem[] = [];
    for (const entry of raw.items) {
        const name = cleanOccupationText(entry.name, MAX_OCCUPATION_NAME_LENGTH);
        if (!name) continue;
        const kind: OccupationKind = entry.kind === "skill" ? "skill" : "job";
        const key = `${kind}\0${name.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const aliases = Array.isArray(entry.aliases)
            ? [...new Set(entry.aliases.map((a) => cleanOccupationText(a, MAX_OCCUPATION_NAME_LENGTH)).filter(Boolean))]
            : [];
        items.push({ name, kind, category: cleanOccupationText(entry.category, 20) || "其他", ...(aliases.length ? { aliases } : {}) });
    }
    return { version: 1, items };
}

export function lookupDictionaryKind(dictionary: OccupationDictionary | undefined, name: string): OccupationKind | undefined {
    if (!dictionary) return undefined;
    const key = name.trim().toLowerCase();
    if (!key) return undefined;
    const exact = dictionary.items.find((item) => item.name.toLowerCase() === key || item.aliases?.some((a) => a.toLowerCase() === key));
    return exact?.kind;
}

export interface OccupationSuggestion {
    name: string;
    kind: OccupationKind;
    source: "recent" | "roster" | "dictionary";
    category?: string;
    count?: number;
    viaAlias?: string;
}

export interface OccupationSuggestionInput {
    recent?: readonly Pick<PersonOccupation, "name" | "kind">[];
    usage?: readonly OccupationUsage[];
    dictionary?: readonly OccupationDictionaryItem[];
    limit?: number;
}

function occupationQueryMatches(query: string, name: string, aliases: readonly string[], category: string): boolean {
    if (!query) return true;
    const q = query.toLowerCase();
    if (name.toLowerCase().includes(q) || aliases.some((a) => a.toLowerCase().includes(q))) return true;
    if (category.toLowerCase().includes(q)) return true;
    if (/^[a-z0-9]+$/i.test(query)) {
        if (getPinyinInitials(name).includes(q)) return true;
        if (aliases.some((a) => getPinyinInitials(a).includes(q))) return true;
    }
    return false;
}

/**
 * 联想顺序：本人最近/常用 → 名册已用词（按人数）→ 内置词库（名称/别名/类别/拼音首字母）。
 * 同名同类型只展示一次，以更靠前的来源为准。
 */
export function rankOccupationSuggestions(query: string, input: OccupationSuggestionInput): OccupationSuggestion[] {
    const q = (query ?? "").trim();
    const limit = Math.max(1, Math.min(30, input.limit ?? 12));
    const out: OccupationSuggestion[] = [];
    const seen = new Set<string>();
    const push = (item: OccupationSuggestion) => {
        if (out.length >= limit) return;
        const key = occupationKey(item.kind, item.name);
        if (seen.has(key)) return;
        seen.add(key);
        out.push(item);
    };
    let recent = input.recent ?? [];
    if (q) {
        recent = recent.filter((item) => occupationQueryMatches(q, item.name, [], ""));
    }
    for (const item of recent) push({ name: item.name, kind: item.kind, source: "recent" });
    const usage = [...(input.usage ?? [])].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
    for (const item of usage) {
        if (!occupationQueryMatches(q, item.name, [], "")) continue;
        push({ name: item.name, kind: item.kind, source: "roster", count: item.count });
    }
    for (const item of input.dictionary ?? []) {
        const aliases = item.aliases ?? [];
        if (!occupationQueryMatches(q, item.name, aliases, item.category)) continue;
        const viaAlias = q && !item.name.toLowerCase().includes(q.toLowerCase()) && aliases.some((a) => a.toLowerCase().includes(q.toLowerCase()));
        push({
            name: item.name, kind: item.kind, source: "dictionary", category: item.category,
            ...(viaAlias ? { viaAlias: aliases.find((a) => a.toLowerCase().includes(q.toLowerCase())) } : {}),
        });
    }
    return out;
}
