/**
 * T-P1-08 / T-P207-02 自媒体博主信任清单（独立信息源视口）纯函数域模型。
 * 硬隔离：entityKind="creator" 永不进入降温雷达、人情往来、生日提醒与久未联系。
 * 一人一思源文档纯 Markdown 留存；本文件无 DOM / IO / 运行时依赖。
 */
import { isValidDateKey } from "./date-key.ts";
import { escapeLinkLabel, escapeMarkdown, qualifyContactsSubHPath, sanitizeHPathSegment } from "./format.ts";

export type EntityKind = "person" | "creator";
export type CreatorTrustLevel = "core" | "recommended" | "watch" | "avoid";
export type CreatorPlatform = "wechat" | "bilibili" | "xiaohongshu" | "douyin" | "zhihu" | "x" | "youtube" | "blog" | "podcast" | "other";

export interface CreatorTrustLevelMeta {
    value: CreatorTrustLevel;
    label: string;
    emoji: string;
    tone: "success" | "brand" | "warning" | "danger";
}

export const CREATOR_TRUST_LEVELS: readonly CreatorTrustLevelMeta[] = Object.freeze([
    { value: "core", label: "核心信任", emoji: "🛡️", tone: "success" },
    { value: "recommended", label: "值得参考", emoji: "👍", tone: "brand" },
    { value: "watch", label: "持续观察", emoji: "🔍", tone: "warning" },
    { value: "avoid", label: "避雷拉黑", emoji: "⛔", tone: "danger" },
]);

export const CREATOR_PLATFORMS: readonly CreatorPlatform[] = Object.freeze([
    "wechat", "bilibili", "xiaohongshu", "douyin", "zhihu", "x", "youtube", "blog", "podcast", "other",
]);

export const CREATOR_DOMAIN_PRESETS: readonly string[] = Object.freeze([
    "AI", "科技", "财经", "职场", "健康", "生活", "教育", "文化", "投资", "其他",
]);

export const CREATOR_VERIFICATION_INTERVAL_DAYS = 90;
export const CREATOR_TRUST_STORAGE_KEY = "creator-trust.json";
export const CREATOR_DOC_FOLDER_TITLE = "信任博主";

export interface CreatorAccount {
    id: string;
    platform: CreatorPlatform;
    handle: string;
    url: string;
    normalizedUrl: string;
    normalizedHandle: string;
}

export interface CreatorVerificationEvent {
    id: string;
    date: string;
    summary: string;
    blockRef: string;
    sourceUrl: string;
}

export interface CreatorWorkLink {
    id: string;
    title: string;
    url: string;
}

export interface CreatorTrustRecord {
    id: string;
    entityKind: "creator";
    name: string;
    accounts: CreatorAccount[];
    domains: string[];
    trustLevel: CreatorTrustLevel;
    positioning: string;
    verificationTrail: CreatorVerificationEvent[];
    sponsorshipNotes: string;
    representativeWorks: CreatorWorkLink[];
    lastVerifiedDate: string;
    verificationReminderEnabled: boolean;
    docId: string;
    hpath: string;
    createdAt: number;
    updatedAt: number;
}

export interface CreatorTrustStore {
    schemaVersion: 1;
    records: CreatorTrustRecord[];
}

export interface CreatorTrustLookupQuery {
    platform?: string;
    accountId?: string;
    name?: string;
}

export interface CreatorAccountConflict {
    record: CreatorTrustRecord;
    account: CreatorAccount;
}

export class CreatorTrustStoreError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "CreatorTrustStoreError";
    }
}

function textOf(value: unknown, maxLen = 500): string {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function numberOrZero(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function dedupeStrings(values: readonly string[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const value of values) {
        const trimmed = value.trim();
        const key = trimmed.toLowerCase();
        if (!trimmed || seen.has(key)) continue;
        seen.add(key);
        out.push(trimmed);
    }
    return out;
}

export function creatorTrustLevelMeta(level: CreatorTrustLevel): CreatorTrustLevelMeta {
    return CREATOR_TRUST_LEVELS.find((item) => item.value === level) ?? CREATOR_TRUST_LEVELS[2];
}

export function normalizeCreatorTrustLevel(value: unknown): CreatorTrustLevel {
    const raw = String(value ?? "").trim();
    if (!raw) return "watch";
    const lower = raw.toLowerCase();
    for (const meta of CREATOR_TRUST_LEVELS) {
        if (meta.value === lower || raw === meta.label || raw === `${meta.emoji} ${meta.label}` || raw === meta.emoji) return meta.value;
    }
    if (lower === "trusted" || lower === "core_trust") return "core";
    if (lower === "reference" || lower === "recommend" || lower === "worthy") return "recommended";
    if (lower === "observe" || lower === "watching") return "watch";
    if (lower === "avoid" || lower === "blacklist" || lower === "block") return "avoid";
    return "watch";
}

export function normalizeCreatorPlatform(value: unknown): CreatorPlatform {
    const raw = String(value ?? "").trim().toLowerCase();
    if (!raw) return "other";
    if (["wechat", "weixin", "wechat_mp", "公众号", "微信公众号", "微信"].includes(raw)) return "wechat";
    if (["bilibili", "bili", "b站", "bilibili.com"].includes(raw)) return "bilibili";
    if (["xiaohongshu", "xhs", "red", "小红书"].includes(raw)) return "xiaohongshu";
    if (["douyin", "dy", "抖音"].includes(raw)) return "douyin";
    if (["zhihu", "知乎"].includes(raw)) return "zhihu";
    if (["x", "twitter", "x.com", "twitter.com"].includes(raw)) return "x";
    if (["youtube", "yt", "youtu.be"].includes(raw)) return "youtube";
    if (["blog", "website", "博客", "官网"].includes(raw)) return "blog";
    if (["podcast", "播客"].includes(raw)) return "podcast";
    if ((CREATOR_PLATFORMS as readonly string[]).includes(raw)) return raw as CreatorPlatform;
    return "other";
}

/**
 * 规范化主页 URL 用于查重：去协议/大小写域名/末尾斜杠/跟踪参数/移动端与 www 前缀；twitter 归并至 x.com。
 * 手写解析而非 new URL：内核 MCP 运行在 goja/ES2015，禁用了全局 URL 构造器。
 */
export function normalizeCreatorUrl(raw: unknown): string {
    const input = textOf(raw, 1000);
    if (!input) return "";
    const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`;
    const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(candidate);
    const scheme = (schemeMatch?.[1] ?? "https").toLowerCase();
    if (scheme !== "http" && scheme !== "https") return input.toLowerCase();
    const afterScheme = schemeMatch ? candidate.slice(schemeMatch[0].length) : candidate;
    const withoutHash = afterScheme.split("#")[0] ?? "";
    const slashIndex = withoutHash.indexOf("/");
    const qIndexRaw = withoutHash.indexOf("?");
    const authorityEnd = Math.min(
        slashIndex >= 0 ? slashIndex : withoutHash.length,
        qIndexRaw >= 0 ? qIndexRaw : withoutHash.length,
    );
    let authority = withoutHash.slice(0, authorityEnd);
    const remainder = withoutHash.slice(authorityEnd);
    const atIndex = authority.lastIndexOf("@");
    if (atIndex >= 0) authority = authority.slice(atIndex + 1);
    let host = authority.toLowerCase().replace(/:\d+$/, "").replace(/^www\./, "").replace(/^(?:m|mobile)\./, "");
    if (!host) return input.toLowerCase();
    if (host === "twitter.com") host = "x.com";
    let path = remainder;
    let query = "";
    const qIndex = remainder.indexOf("?");
    if (qIndex >= 0) {
        path = remainder.slice(0, qIndex);
        query = remainder.slice(qIndex + 1);
    }
    path = path.replace(/\/+$/, "");
    const kept: Array<[string, string]> = [];
    const drop = new Set(["spm", "from", "share_source", "share_medium", "share_token", "share_from", "fbclid", "gclid", "vd_source", "track", "ref", "source"]);
    const decode = (value: string): string => {
        try {
            return decodeURIComponent(value.replace(/\+/g, " "));
        } catch {
            return value;
        }
    };
    for (const part of query.split("&")) {
        if (!part) continue;
        const eq = part.indexOf("=");
        const rawKey = eq >= 0 ? part.slice(0, eq) : part;
        const rawValue = eq >= 0 ? part.slice(eq + 1) : "";
        const key = decode(rawKey);
        if (!key) continue;
        const lower = key.toLowerCase();
        if (lower.startsWith("utm_") || lower === "spm" || lower.startsWith("spm_") || drop.has(lower)) continue;
        kept.push([key, decode(rawValue)]);
    }
    kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    const queryOut = kept.map(([key, value]) => (value === "" ? key : `${key}=${value}`)).join("&");
    return `${host}${path}${queryOut ? `?${queryOut}` : ""}`;
}

export function normalizeCreatorHandle(raw: unknown): string {
    return String(raw ?? "").trim().replace(/^@+/, "").trim().toLowerCase();
}

function normalizeBlockRef(raw: unknown): string {
    const value = String(raw ?? "").trim().replace(/^\(\(\s*/, "").replace(/\s*\)\)$/, "").trim();
    return /^[A-Za-z0-9_-]{1,80}$/.test(value) ? value : "";
}

function normalizeAccount(raw: unknown, index: number): CreatorAccount | null {
    if (typeof raw === "string") {
        const url = normalizeCreatorUrl(raw);
        if (!url) return null;
        return {
            id: `acc-${index + 1}`,
            platform: normalizeCreatorPlatform(""),
            handle: "",
            url: textOf(raw, 500),
            normalizedUrl: url,
            normalizedHandle: "",
        };
    }
    if (!raw || typeof raw !== "object") return null;
    const record = raw as Record<string, unknown>;
    const url = textOf(record.url, 500);
    const handle = textOf(record.handle ?? record.account ?? record.idValue, 120);
    const normalizedUrl = normalizeCreatorUrl(url);
    const platform = record.platform ? normalizeCreatorPlatform(record.platform) : normalizeCreatorPlatform(inferPlatformFromUrl(url));
    const normalizedHandle = normalizeCreatorHandle(handle);
    if (!url && !handle) return null;
    return {
        id: textOf(record.id, 80) || `acc-${index + 1}`,
        platform,
        handle,
        url,
        normalizedUrl,
        normalizedHandle,
    };
}

function inferPlatformFromUrl(url: string): CreatorPlatform {
    const normalized = normalizeCreatorUrl(url);
    if (!normalized) return "other";
    const host = normalized.split("/")[0];
    if (host.endsWith("mp.weixin.qq.com") || host.endsWith("weixin.qq.com")) return "wechat";
    if (host.endsWith("bilibili.com") || host === "b23.tv") return "bilibili";
    if (host.endsWith("xiaohongshu.com") || host === "xhslink.com") return "xiaohongshu";
    if (host.endsWith("douyin.com")) return "douyin";
    if (host.endsWith("zhihu.com")) return "zhihu";
    if (host === "x.com" || host.endsWith(".x.com")) return "x";
    if (host.endsWith("youtube.com") || host === "youtu.be") return "youtube";
    if (host.endsWith("podcasts.apple.com") || host.endsWith("xiaoyuzhoufm.com")) return "podcast";
    if (host.endsWith("medium.com") || host.endsWith("substack.com") || host.endsWith("github.io") || host.endsWith("wordpress.com")) return "blog";
    return "other";
}

export function creatorAccountKeys(account: CreatorAccount): string[] {
    const keys: string[] = [];
    if (account.normalizedUrl) keys.push(`url:${account.normalizedUrl}`);
    if (account.normalizedHandle) keys.push(`handle:${account.platform}:${account.normalizedHandle}`);
    return keys;
}

export function dedupeCreatorAccounts(accounts: readonly CreatorAccount[]): CreatorAccount[] {
    const out: CreatorAccount[] = [];
    const seen = new Set<string>();
    const seenIds = new Set<string>();
    for (const account of accounts) {
        const keys = creatorAccountKeys(account);
        if (!keys.length) continue;
        if (keys.some((key) => seen.has(key))) continue;
        keys.forEach((key) => seen.add(key));
        let id = account.id || `acc-${out.length + 1}`;
        if (seenIds.has(id)) id = `${id}-${out.length + 1}`;
        seenIds.add(id);
        out.push({ ...account, id });
    }
    return out;
}

function normalizeAccounts(raw: unknown): CreatorAccount[] {
    if (!Array.isArray(raw)) return [];
    return dedupeCreatorAccounts(raw.map((item, index) => normalizeAccount(item, index)).filter((item): item is CreatorAccount => item !== null));
}

function normalizeVerificationTrail(raw: unknown): CreatorVerificationEvent[] {
    if (!Array.isArray(raw)) return [];
    const out: CreatorVerificationEvent[] = [];
    const seen = new Set<string>();
    for (const [index, item] of raw.entries()) {
        if (!item || typeof item !== "object") continue;
        const record = item as Record<string, unknown>;
        const summary = textOf(record.summary ?? record.text ?? record.fact, 600);
        const blockRef = normalizeBlockRef(record.blockRef ?? record.blockId);
        if (!summary && !blockRef) continue;
        const date = textOf(record.date, 10);
        let id = textOf(record.id, 80) || `evt-${index + 1}`;
        if (seen.has(id)) id = `${id}-${index + 1}`;
        seen.add(id);
        out.push({
            id,
            date: isValidDateKey(date) ? date : "",
            summary,
            blockRef,
            sourceUrl: textOf(record.sourceUrl, 500),
        });
    }
    return out.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}

function normalizeWorkLinks(raw: unknown): CreatorWorkLink[] {
    if (!Array.isArray(raw)) return [];
    const out: CreatorWorkLink[] = [];
    const seen = new Set<string>();
    for (const [index, item] of raw.entries()) {
        let title = "";
        let url = "";
        if (typeof item === "string") url = textOf(item, 500);
        else if (item && typeof item === "object") {
            const record = item as Record<string, unknown>;
            title = textOf(record.title, 200);
            url = textOf(record.url, 500);
        }
        if (!url && !title) continue;
        const key = `${title.toLowerCase()}|${normalizeCreatorUrl(url)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        let id = item && typeof item === "object" ? textOf((item as Record<string, unknown>).id, 80) : "";
        if (!id || out.some((work) => work.id === id)) id = `work-${index + 1}`;
        out.push({ id, title, url });
    }
    return out;
}

export function normalizeCreatorTrustRecord(raw: unknown, index = 0): CreatorTrustRecord | null {
    if (!raw || typeof raw !== "object") return null;
    const record = raw as Record<string, unknown>;
    const name = textOf(record.name ?? record.creatorName, 120);
    if (!name) return null;
    const domains = dedupeStrings((Array.isArray(record.domains) ? record.domains : []).map((item) => textOf(item, 40)).filter(Boolean)).slice(0, 20);
    const lastVerifiedDate = textOf(record.lastVerifiedDate, 10);
    return {
        id: textOf(record.id, 80) || `creator-${index + 1}`,
        entityKind: "creator",
        name,
        accounts: normalizeAccounts(record.accounts),
        domains,
        trustLevel: normalizeCreatorTrustLevel(record.trustLevel),
        positioning: textOf(record.positioning, 300),
        verificationTrail: normalizeVerificationTrail(record.verificationTrail),
        sponsorshipNotes: textOf(record.sponsorshipNotes, 1000),
        representativeWorks: normalizeWorkLinks(record.representativeWorks),
        lastVerifiedDate: isValidDateKey(lastVerifiedDate) ? lastVerifiedDate : "",
        verificationReminderEnabled: record.verificationReminderEnabled === true,
        docId: textOf(record.docId, 80),
        hpath: textOf(record.hpath, 500),
        createdAt: numberOrZero(record.createdAt),
        updatedAt: numberOrZero(record.updatedAt),
    };
}

/** 宽松读取（展示/查询用）：异常结构降级为空库。 */
export function normalizeCreatorTrustStore(raw: unknown): CreatorTrustStore {
    if (!raw || typeof raw !== "object") return { schemaVersion: 1, records: [] };
    const record = raw as Record<string, unknown>;
    if (!Array.isArray(record.records)) return { schemaVersion: 1, records: [] };
    const records: CreatorTrustRecord[] = [];
    for (const [index, item] of record.records.entries()) {
        const normalized = normalizeCreatorTrustRecord(item, index);
        if (normalized) records.push(normalized);
    }
    return { schemaVersion: 1, records };
}

/** 严格读取（写前检查用）：已有存储损坏时拒绝按空库覆盖。 */
export function parseCreatorTrustStoreForWrite(raw: unknown): CreatorTrustStore {
    if (raw === null || raw === undefined) return { schemaVersion: 1, records: [] };
    if (typeof raw === "string") {
        try {
            return parseCreatorTrustStoreForWrite(JSON.parse(raw));
        } catch {
            throw new CreatorTrustStoreError("信任博主存储不是合法 JSON，已停止写入");
        }
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new CreatorTrustStoreError("信任博主存储结构异常，已停止写入");
    }
    const record = raw as Record<string, unknown>;
    if (record.records !== undefined && !Array.isArray(record.records)) {
        throw new CreatorTrustStoreError("信任博主存储 records 字段异常，已停止写入");
    }
    return normalizeCreatorTrustStore(raw);
}

export function creatorAccountConflict(store: CreatorTrustStore, candidate: Pick<CreatorTrustRecord, "id" | "accounts">): CreatorAccountConflict | null {
    const keys = new Set<string>();
    for (const account of candidate.accounts) {
        for (const key of creatorAccountKeys(account)) keys.add(key);
    }
    if (!keys.size) return null;
    for (const record of store.records) {
        if (record.id === candidate.id) continue;
        for (const account of record.accounts) {
            if (creatorAccountKeys(account).some((key) => keys.has(key))) return { record, account };
        }
    }
    return null;
}

export function normalizeCreatorTrustLookup(raw: unknown): CreatorTrustLookupQuery {
    if (!raw || typeof raw !== "object") return {};
    const record = raw as Record<string, unknown>;
    const platform = textOf(record.platform, 40);
    const accountId = textOf(record.accountId ?? record.account, 500);
    const name = textOf(record.name, 120);
    return {
        ...(platform ? { platform: normalizeCreatorPlatform(platform) } : {}),
        ...(accountId ? { accountId } : {}),
        ...(name ? { name } : {}),
    };
}

export function lookupCreatorTrust(store: CreatorTrustStore, query: CreatorTrustLookupQuery | unknown): CreatorTrustRecord | null {
    const q = normalizeCreatorTrustLookup(query);
    if (!q.platform && !q.accountId && !q.name) return null;
    const accountQuery = q.accountId ? textOf(q.accountId, 500) : "";
    const normalizedQueryUrl = accountQuery ? normalizeCreatorUrl(accountQuery) : "";
    const queryHandle = accountQuery ? normalizeCreatorHandle(accountQuery) : "";
    const queryName = q.name ? q.name.trim().toLowerCase() : "";
    const candidates = store.records.filter((record) => {
        if (q.platform && !record.accounts.some((account) => account.platform === q.platform)) return false;
        if (accountQuery) {
            const matched = record.accounts.some((account) => {
                if (q.platform && account.platform !== q.platform) return false;
                if (account.id === accountQuery) return true;
                if (account.normalizedUrl && normalizedQueryUrl && account.normalizedUrl === normalizedQueryUrl) return true;
                if (queryHandle && account.normalizedHandle && account.normalizedHandle === queryHandle) return true;
                return false;
            });
            if (!matched) return false;
        }
        if (queryName && record.name.trim().toLowerCase() !== queryName) return false;
        return true;
    });
    if (!candidates.length) return null;
    return candidates.slice().sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))[0];
}

export function creatorTrustBadge(record: Pick<CreatorTrustRecord, "trustLevel" | "domains">): string {
    const meta = creatorTrustLevelMeta(record.trustLevel);
    const domains = record.domains.slice(0, 2).join(" / ");
    return domains ? `${meta.emoji} ${meta.label} · ${domains}` : `${meta.emoji} ${meta.label}`;
}

export function creatorIsDueForVerification(record: Pick<CreatorTrustRecord, "lastVerifiedDate" | "verificationReminderEnabled">, now: Date = new Date(), intervalDays = CREATOR_VERIFICATION_INTERVAL_DAYS): boolean {
    if (!record.verificationReminderEnabled) return false;
    if (!isValidDateKey(record.lastVerifiedDate)) return true;
    const [year, month, day] = record.lastVerifiedDate.split("-").map(Number);
    const verified = new Date(year, month - 1, day);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((today.getTime() - verified.getTime()) / 86400000);
    return days >= intervalDays;
}

export function creatorDocumentHPath(settings: { notebookName?: string; rootPath?: string } | null | undefined, name: string): string {
    const safeName = sanitizeHPathSegment(name) || "未命名博主";
    return qualifyContactsSubHPath(settings, `/${CREATOR_DOC_FOLDER_TITLE}/${safeName}`);
}

function mdLink(label: string, url: string): string {
    const safeLabel = escapeLinkLabel(label || url);
    const trimmed = url.trim();
    if (/^https?:\/\//i.test(trimmed)) return `[${safeLabel}](${trimmed.replace(/\)/g, "%29")})`;
    if (/^[^\s()]+\.\w{2,}/.test(trimmed)) return `[${safeLabel}](https://${trimmed.replace(/\)/g, "%29")})`;
    return trimmed ? `${escapeMarkdown(trimmed)}` : safeLabel;
}

/** 生成单博主纯 Markdown 文档正文（卸载插件后仍为完整可读的《我的高可信信息源百科》）。 */
export function renderCreatorTrustMarkdown(record: CreatorTrustRecord): string {
    const meta = creatorTrustLevelMeta(record.trustLevel);
    const lines: string[] = [];
    lines.push("> 实体类型：信任博主（信息源） · `entityKind: creator`");
    lines.push(`> 信任等级：${meta.emoji} ${meta.label}`);
    lines.push(`> 内容领域：${record.domains.length ? record.domains.map((domain) => escapeMarkdown(domain)).join("、") : "未分类"}`);
    lines.push(`> 最近核验日期：${record.lastVerifiedDate || "尚未核验"}`);
    lines.push(`> 每 90 天低频核验回访：${record.verificationReminderEnabled ? "已启用" : "未启用"}`);
    lines.push("");
    lines.push("## 一句话定位 / 擅长视角");
    lines.push(record.positioning ? escapeMarkdown(record.positioning) : "（未填写）");
    lines.push("");
    lines.push("## 多平台矩阵账号与主页链接");
    if (record.accounts.length) {
        for (const account of record.accounts) {
            const label = [account.platform, account.handle].filter(Boolean).join(" · ") || "主页";
            lines.push(`- ${escapeMarkdown(label)}${account.url ? `：${mdLink(account.url, account.url)}` : ""}`);
        }
    } else {
        lines.push("- （暂无）");
    }
    lines.push("");
    lines.push("## 信任依据与核验轨迹");
    if (record.verificationTrail.length) {
        for (const event of record.verificationTrail) {
            const parts = [`**${event.date || "未记日期"}**`];
            if (event.summary) parts.push(escapeMarkdown(event.summary));
            if (event.blockRef) parts.push(`原文块引：((${event.blockRef}))`);
            if (event.sourceUrl) parts.push(mdLink("来源", event.sourceUrl));
            lines.push(`- ${parts.join(" · ")}`);
        }
    } else {
        lines.push("- （暂无核验记录）");
    }
    lines.push("");
    lines.push("## 恰饭 / 立场偏向备注");
    lines.push(record.sponsorshipNotes ? escapeMarkdown(record.sponsorshipNotes) : "（未记录）");
    lines.push("");
    lines.push("## 代表作品链接");
    if (record.representativeWorks.length) {
        for (const work of record.representativeWorks) {
            lines.push(`- ${work.url ? mdLink(work.title || work.url, work.url) : escapeMarkdown(work.title)}`);
        }
    } else {
        lines.push("- （暂无）");
    }
    lines.push("");
    return lines.join("\n");
}

export function isCreatorEntity(entity: { entityKind?: EntityKind } | null | undefined): boolean {
    return entity?.entityKind === "creator";
}

export function isPersonEntity(entity: { entityKind?: EntityKind } | null | undefined): boolean {
    return !isCreatorEntity(entity);
}
