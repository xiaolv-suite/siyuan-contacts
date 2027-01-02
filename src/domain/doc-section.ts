/**
 * 人脉文档各原子区块的 Markdown 纯函数渲染与属性标记契约。
 * 纯函数，零外部依赖（严格遵守 domain/ 架构约束）。
 */
import type { ContactSummary } from "./person.ts";
import { interactionTypeLabel } from "./interactions.ts";
import type { InteractionEvent } from "./interactions.ts";
import { profileText } from "./people-profiles.ts";
import type { FollowUpItem } from "./followups.ts";
import type { ExchangeRecord } from "./exchanges.ts";
import type { AnniversaryItem } from "./anniversaries.ts";
import { escapeLinkLabel, escapeMarkdown } from "./format.ts";
import { CHANNEL_TYPE_MAP, type ChannelType, type ContactChannel } from "./person-channels.ts";
import { getCategoryMeta, newSocialPreferenceId, type PersonSocialPreferenceItem, type SocialPreferenceCategory } from "./social-preferences.ts";
import { newPromiseId, type PersonPromiseItem, type PromiseDirection } from "./promises.ts";
import { formatContactLocation, type ContactLocations } from "./china-regions.ts";
import { newProjectId, getProjectStatusMeta, type PersonProjectItem, type ProjectStatus } from "./projects.ts";
import type { PersonTopicItem } from "./topics.ts";
import type { GiftIdeaItem } from "./gift-ideas.ts";
import type { PersonScratchpadItem } from "./person-scratchpad.ts";
import type { PersonCadence } from "./cadence.ts";
import type { ItineraryChecklistItem, ItineraryStatus, PersonItineraryItem } from "./itineraries.ts";
import { getStageMeta, type PersonLifecycleRecord, type RelationshipStageKey, type StageTransitionRecord } from "./lifecycle-stage.ts";
import type { PersonAlias } from "./alias-core.ts";
import type { PersonRelationshipLabels } from "./person-relationship-labels.ts";
import type { ReminderDismissal, ReminderKind } from "./reminder-dismissals.ts";
import {
    LIGHTWEIGHT_ORGS_SECTION_ATTR,
    normalizeLightweightAffiliations,
    type LightweightAffiliation,
} from "./lightweight-org.ts";
import { isOrgAffiliationKind, type OrgAffiliationKind } from "./org-membership.ts";
import { formatIalLine } from "../libs/core/lv-ial.ts";
import { neutralizeImportedMarkdown as safeMd } from "./import-guards.ts";

export const RELATED_SECTION_ATTR = "custom-lvct-related";
export const INTERACTIONS_SECTION_ATTR = "custom-lvct-interactions";
export const PROFILE_SECTION_ATTR = "custom-lvct-profile";
export const FOLLOWUPS_SECTION_ATTR = "custom-lvct-followups";
export const EXCHANGES_SECTION_ATTR = "custom-lvct-exchanges";
export const ANNIVERSARIES_SECTION_ATTR = "custom-lvct-anniversaries";
export const FACTS_SECTION_ATTR = "custom-lvct-facts";
export const CHANNELS_SECTION_ATTR = "custom-lvct-channels-section";
export const SOCIAL_PREFERENCES_SECTION_ATTR = "custom-lvct-social-preferences";
export const PROMISES_SECTION_ATTR = "custom-lvct-promises";
export const PROJECTS_SECTION_ATTR = "custom-lv-projects-section";
export const TOPICS_SECTION_ATTR = "custom-lv-topics-section";
export const GIFT_IDEAS_SECTION_ATTR = "custom-lv-gift-ideas-section";
export const SCRATCHPAD_SECTION_ATTR = "custom-lv-scratchpad-section";
export const CADENCE_SECTION_ATTR = "custom-lv-cadence-section";
export const ITINERARIES_SECTION_ATTR = "custom-lv-itineraries-section";
export const LIFECYCLE_STAGE_SECTION_ATTR = "custom-lv-lifecycle-section";
export const ALIASES_SECTION_ATTR = "custom-lv-aliases-section";
export const RELATIONSHIP_LABELS_SECTION_ATTR = "custom-lv-rel-labels-section";
export const REMINDER_DISMISSALS_SECTION_ATTR = "custom-lv-dismissals-section";
export const REGISTRY_SECTION_ATTR = "custom-lv-registry-section";
export { LIGHTWEIGHT_ORGS_SECTION_ATTR };

export type FactCategory = "quote" | "preference" | "background" | "fact";

export interface PersonFactItem {
    id: string;
    text: string;
    category: FactCategory;
    date: string;
    sourceRef?: string;
    /** 当 category === "preference" 且为饮食过敏或社交敏感禁忌时为 true */
    isTaboo?: boolean;
}

/** 追加事实时的输入草稿：id/date 缺省由服务生成，category 非法时收敛为 fact。 */
export interface PersonFactDraft {
    id?: string;
    text: string;
    category?: FactCategory | string;
    date?: string;
    sourceRef?: string;
    isTaboo?: boolean;
}

export const FACT_CATEGORY_META: Record<FactCategory, { label: string; icon: string }> = {
    quote: { label: "观点", icon: "💡" },
    preference: { label: "喜好/忌口", icon: "❤️" },
    background: { label: "背景经历", icon: "💼" },
    fact: { label: "关键事实", icon: "📌" },
};

export interface ProfileSectionDetails {
    origin?: {
        metAt?: string;
        introducedByDocId?: string;
        introducedByName?: string;
    } | null;
    kinships?: readonly {
        role?: string;
        relationLabel?: string;
        relation?: string;
        name: string;
        linkedDocId?: string;
        note?: string;
    }[];
    locations?: ContactLocations | null;
}

export function profileSectionMarkdown(person: ContactSummary, details?: ProfileSectionDetails): string {
    const lines = ["## 人脉基本档案", ""];
    if (person.phone) lines.push(`- **电话**：${person.phone}`);
    if (person.wechat) lines.push(`- **微信**：${person.wechat}`);
    if (person.email) lines.push(`- **邮箱**：${person.email}`);
    if (person.birthday) {
        const bdayStr = person.isLunar
            ? `${person.birthday}（农历${person.lunarLeap ? "·闰月" : ""}）`
            : person.birthday;
        lines.push(`- **生日**：${bdayStr}`);
    }
    const locations = details?.locations ?? person.locations;
    const residentText = formatContactLocation(locations?.resident);
    const hometownText = formatContactLocation(locations?.hometown);
    if (residentText) lines.push(`- **常住地**：${residentText}`);
    if (hometownText) lines.push(`- **籍贯**：${hometownText}`);
    if (person.group) lines.push(`- **分组**：${person.group}`);
    if (person.tags?.length) lines.push(`- **标签**：${person.tags.map((t) => `#${t}`).join(" ")}`);
    if (person.profile) {
        const work = profileText(person.profile, "work");
        const edu = profileText(person.profile, "education");
        const fam = profileText(person.profile, "family");
        const rel = profileText(person.profile, "relationship");
        const valid = (text: string) => text && text !== "—" && text !== "未填写" && text !== "尚未核实" && text !== "组织归属尚未核实" ? text : "";
        const workText = valid(work);
        const eduText = valid(edu);
        if (workText) lines.push(`- **工作单位**：${workText}`);
        if (eduText) lines.push(`- **学校**：${eduText}`);
        if (fam && fam !== "—") lines.push(`- **家庭**：${fam}`);
        if (rel && rel !== "—") lines.push(`- **与我的关系**：${rel}`);
    }
    if (details?.origin) {
        const parts: string[] = [];
        if (details.origin.metAt) parts.push(details.origin.metAt);
        if (details.origin.introducedByDocId) {
            const anchor = details.origin.introducedByName ? ` '${escapeLinkLabel(details.origin.introducedByName)}'` : "";
            parts.push(`引荐人 ((${details.origin.introducedByDocId}${anchor}))`);
        } else if (details.origin.introducedByName) {
            parts.push(`引荐人 ${escapeLinkLabel(details.origin.introducedByName)}`);
        }
        if (parts.length) {
            lines.push(`- **初识与引荐**：${parts.join(" · ")}`);
        }
    }
    if (details?.kinships?.length) {
        const roleLabels: Record<string, string> = {
            parent: "长辈",
            spouse: "配偶",
            sibling: "兄弟姐妹",
            child: "子女",
            relative: "亲属",
        };
        const kinItems = details.kinships.map((k) => {
            const rel = k.relation || k.relationLabel || (k.role && roleLabels[k.role]) || "亲属";
            const note = typeof k.note === "string" ? k.note.replace(/[\r\n]+/g, " ").trim() : "";
            const target = k.linkedDocId
                ? `((${k.linkedDocId} '${escapeLinkLabel(k.name)}'))`
                : escapeLinkLabel(k.name);
            return `${rel} ${target}${note ? `：${escapeMarkdown(note)}` : ""}`;
        });
        lines.push(`- **家庭亲属**：${kinItems.join(" · ")}`);
    }
    if (lines.length <= 2) return "";
    return safeMd(lines.join("\n"));
}

function cleanMarkdownLine(text: string | undefined): string {
    if (!text) return "";
    return safeMd(text.replace(/\r\n?/g, "\n")).replace(/\n+/g, " <br /> ").trim();
}

const INTERACTION_ICONS: Record<string, string> = {
    meeting: "🤝",
    meet: "🤝",
    call: "📞",
    message: "💬",
    meal: "🍽️",
    gift: "🎁",
    email: "✉️",
    mail: "✉️",
    other: "📝",
};

export function interactionSectionMarkdown(events: readonly InteractionEvent[]): string {
    if (!events.length) return "";
    const lines = ["## 往来记录", ""];
    for (const event of events) {
        const icon = (event.type && INTERACTION_ICONS[event.type]) ? INTERACTION_ICONS[event.type] : "📝";
        const legacyMeet = (event.type as string | undefined) === "meet";
        const typeStr = `${icon} ${legacyMeet ? "见面" : event.type ? interactionTypeLabel(event.type, event.direction) : "互动"}`;
        let note = cleanMarkdownLine(event.note);
        if (event.externalRef?.startsWith("block:")) {
            const blockId = event.externalRef.slice("block:".length);
            if (/^\d{14}-[0-9a-z]{7}$/.test(blockId)) {
                if (/（源自笔记《(.*?)》）/.test(note)) {
                    note = note.replace(/（源自笔记《(.*?)》）/, `（源自笔记 [《$1》](siyuan://blocks/${blockId})）`);
                } else if (!note.includes("siyuan://blocks/")) {
                    note = note ? `${note} [🔗 原文](siyuan://blocks/${blockId})` : `[🔗 原文](siyuan://blocks/${blockId})`;
                }
            }
        }
        const noteStr = note ? `：${note}` : "";
        lines.push(`- ${event.localDate} ${typeStr}${noteStr}`);
    }
    return lines.join("\n");
}

/**
 * SSOT 人物页动态 SQL 嵌入查询块（零双写抄录正文，实时汇聚各日日记中的互动流水）
 */
export function interactionSqlEmbedSectionMarkdown(personDocId: string): string {
    const id = String(personDocId || "").trim();
    if (!/^\d{14}-[0-9a-z]{7}$/.test(id)) return "";
    const sqlStmt = `SELECT * FROM blocks WHERE root_id != '${id}' AND (instr(ial, 'custom-lv-target="${id}"') > 0 OR instr(markdown, '${id}') > 0) AND (instr(ial, 'custom-lv-module="interactions"') > 0 OR instr(ial, 'custom-lvct-event-id=') > 0) AND type IN ('p', 'i', 'l') ORDER BY created DESC LIMIT 64`;
    return [
        "## 往来记录",
        "",
        `{{${sqlStmt}}}`,
    ].join("\n");
}

export function followupsSectionMarkdown(items: readonly FollowUpItem[], personDocId?: string, personName?: string): string {
    const valid = items.filter((item) => item.status !== "cancelled");
    if (!valid.length) return "";
    const lines = ["## 待办跟进", ""];
    for (const item of valid) {
        const checked = item.status === "done" ? "[x]" : "[ ]";
        const title = cleanMarkdownLine(item.title) || "保持联系";
        const status = item.status === "done" ? "done" : "todo";
        const cleanName = personName ? escapeLinkLabel(personName) : "";
        const attrs: Record<string, unknown> = {
            "custom-status": status,
            "custom-priority": "medium",
            "custom-completion-time": item.dueDate,
        };
        if (personDocId) attrs["custom-remark"] = `(( ${personDocId} '${cleanName}名片' ))`;
        lines.push(`- ${checked} 📅${item.dueDate} ${title} ${formatIalLine(attrs)}`);
    }
    return lines.join("\n");
}

const DIRECTION_LABELS: Record<string, string> = {
    receivable: "应收/收到",
    payable: "应付/送出",
};
const STATUS_LABELS: Record<string, string> = {
    open: "进行中",
    settled: "已结清",
    cancelled: "已取消",
};

export function exchangesSectionMarkdown(items: readonly ExchangeRecord[]): string {
    const valid = items.filter((item) => item.status !== "cancelled");
    if (!valid.length) return "";
    const lines = ["## 人情往来", ""];
    for (const item of valid) {
        const dir = DIRECTION_LABELS[item.direction] || "往来";
        const amountStr = item.amount ? ` (${safeMd(item.currency || "¥")}${item.amount})` : "";
        const statusStr = STATUS_LABELS[item.status] ? ` [${STATUS_LABELS[item.status]}]` : "";
        const dateStr = safeMd(item.occurredOn || item.dueOn || "");
        const desc = cleanMarkdownLine(item.description);
        lines.push(`- ${dateStr} ${dir}：${desc}${amountStr}${statusStr}`);
    }
    return lines.join("\n");
}

export function anniversariesSectionMarkdown(items: readonly AnniversaryItem[]): string {
    if (items.length === 0) return "";
    const lines = ["## 重要纪念日", ""];
    for (const item of items) {
        const lunarTag = item.isLunar ? "（农历）" : "";
        lines.push(`- ${safeMd(item.title)}：${item.date}${lunarTag}`);
    }
    return lines.join("\n");
}

export function relatedSectionMarkdown(related: readonly ContactSummary[]): string {
    const links = related.map((item) => `((${item.docId} '${escapeLinkLabel(safeMd(item.name))}'))`);
    return `**相关人物**：${links.join("、")}`;
}

export function buildFactsSectionMarkdown(items: readonly PersonFactItem[]): string {
    if (!items || items.length === 0) return "";
    const lines = ["## 谈资与关键事实", ""];
    for (const item of items) {
        const cat = FACT_CATEGORY_META[item.category] || FACT_CATEGORY_META.fact;
        const cleanText = cleanMarkdownLine(item.text);
        if (!cleanText) continue;
        const isTaboo = item.category === "preference" && Boolean(item.isTaboo);
        const icon = isTaboo ? "🚫" : cat.icon;
        const label = isTaboo ? "忌口红线" : cat.label;
        const source = item.sourceRef ? ` （出处：${escapeLinkLabel(item.sourceRef)}）` : "";
        lines.push(`- ${icon} [${label}] ${item.date}：${cleanText}${source} <!-- id:${item.id} -->`);
    }
    return lines.join("\n");
}

export function parseFactsSectionMarkdown(markdown: string): PersonFactItem[] {
    if (!markdown) return [];
    const items: PersonFactItem[] = [];
    const lines = markdown.split(/\r?\n/);
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("- ")) continue;
        const match = trimmed.match(/^- (?:(💡|❤️|💼|📌|🚫)\s*)?\[(.*?)\]\s*(\d{4}-\d{2}-\d{2})[：:]\s*(.*?)(?:\s*<!--\s*id:([a-zA-Z0-9_-]+)\s*-->)?$/);
        if (match) {
            const leadIcon = match[1]?.trim();
            const label = match[2]?.trim() || "";
            const date = match[3]?.trim();
            let rawContent = match[4]?.trim() || "";
            const id = match[5]?.trim() || `fact-${date}-${Math.random().toString(36).slice(2, 8)}`;

            let sourceRef: string | undefined;
            const sourceMatch = rawContent.match(/（出处：(.*?)）$/);
            if (sourceMatch) {
                sourceRef = sourceMatch[1];
                rawContent = rawContent.replace(/（出处：(.*?)）$/, "").trim();
            }

            const isTaboo = leadIcon === "🚫" || label.includes("忌口红线") || label.includes("禁忌");
            let category: FactCategory = "fact";
            if (isTaboo) category = "preference";
            else if (label.includes("观点")) category = "quote";
            else if (label.includes("喜好") || label.includes("忌口") || label.includes("偏好")) category = "preference";
            else if (label.includes("背景") || label.includes("经历")) category = "background";

            items.push({
                id,
                date,
                category,
                text: rawContent,
                ...(sourceRef ? { sourceRef } : {}),
                ...(isTaboo ? { isTaboo: true } : {}),
            });
        }
    }
    return items;
}

const PERSON_FACT_CATEGORIES: readonly FactCategory[] = ["quote", "preference", "background", "fact"];

export function normalizePersonFactCategory(value: unknown): FactCategory {
    return typeof value === "string" && (PERSON_FACT_CATEGORIES as readonly string[]).includes(value)
        ? value as FactCategory
        : "fact";
}

export function normalizePersonFactSourceRef(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

/** 事实幂等键：稳定 id 相同，或非空 sourceRef 相同（后者供拾遗/闪卡等重试去重）。 */
export function findDuplicatePersonFact(
    items: readonly PersonFactItem[],
    candidate: Pick<PersonFactItem, "id" | "sourceRef">,
): PersonFactItem | null {
    const id = (candidate.id ?? "").trim();
    const sourceRef = normalizePersonFactSourceRef(candidate.sourceRef);
    for (const item of items) {
        if (id && item.id === id) return item;
        if (sourceRef && normalizePersonFactSourceRef(item.sourceRef) === sourceRef) return item;
    }
    return null;
}

/** 按 id 与非空 sourceRef 去重，保留首次出现顺序（新事实在前时保留最新那条）。 */
export function dedupePersonFacts(items: readonly PersonFactItem[]): PersonFactItem[] {
    const ids = new Set<string>();
    const sourceRefs = new Set<string>();
    const result: PersonFactItem[] = [];
    for (const item of items) {
        if (!item || typeof item.text !== "string" || !item.text.trim()) continue;
        const id = (item.id ?? "").trim();
        const sourceRef = normalizePersonFactSourceRef(item.sourceRef);
        if (id && ids.has(id)) continue;
        if (sourceRef && sourceRefs.has(sourceRef)) continue;
        if (id) ids.add(id);
        if (sourceRef) sourceRefs.add(sourceRef);
        result.push(item);
    }
    return result;
}

/** 与受控 Markdown 往返后的事实序列一致（用于跳过无变化写入与写后回读核验）。 */
export function canonicalizePersonFacts(items: readonly PersonFactItem[]): PersonFactItem[] {
    return parseFactsSectionMarkdown(buildFactsSectionMarkdown(items));
}

export function samePersonFacts(a: readonly PersonFactItem[], b: readonly PersonFactItem[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        const left = a[i];
        const right = b[i];
        if (!left || !right) return false;
        if (left.id !== right.id || left.text !== right.text || left.category !== right.category
            || left.date !== right.date || normalizePersonFactSourceRef(left.sourceRef) !== normalizePersonFactSourceRef(right.sourceRef)
            || Boolean(left.isTaboo) !== Boolean(right.isTaboo)) return false;
    }
    return true;
}

const CHANNEL_ICON_FALLBACK: Record<ChannelType, string> = {
    phone: "📱",
    wechat: "💬",
    email: "✉️",
    landline: "☎️",
    im: "🗨️",
    social: "🌐",
    address: "📍",
    custom: "🏷️",
};

/**
 * 将多维通讯条目渲染为思源原生 Markdown 受控区块。
 * 标题使用 ## 📞 通讯与联系方式，条目包含图标、类型标签、值与主条目标记。
 * 条目 ID 通过每个列表项后独立的块 IAL 保存，避免内部标识污染用户正文，且兼容旧注释回读。
 */
export function channelsSectionMarkdown(channels: readonly ContactChannel[]): string {
    if (!channels || channels.length === 0) return "";
    const lines = ["## 📞 通讯与联系方式", ""];
    for (const ch of channels) {
        if (!ch || !ch.value?.trim()) continue;
        const icon = (CHANNEL_TYPE_MAP[ch.type]?.icon) || CHANNEL_ICON_FALLBACK[ch.type] || "🏷️";
        const typeLabel = CHANNEL_TYPE_MAP[ch.type]?.label || "联系方式";
        const isDefaultLabel = !ch.label
            || ch.label.trim() === typeLabel
            || (ch.type === "phone" && (ch.label === "手机" || ch.label === "手机号"))
            || (ch.type === "wechat" && (ch.label === "微信" || ch.label === "微信号"))
            || (ch.type === "email" && (ch.label === "邮箱" || ch.label === "电子邮箱"))
            || (ch.type === "address" && ch.label === "地址");
        const tag = !isDefaultLabel ? ` [${ch.label.trim()}]` : "";
        const primaryTag = ch.isPrimary ? " *(主)*" : "";
        // HTML 注释会被思源 Lute 转义并显示出来。每条单独成列表块，使用块 IAL
        // 隐藏保存条目 ID；正文仍只呈现可读内容，并可在缺少文档属性时稳定回读。
        const channelIdIal = ch.id ? `\n${formatIalLine({ "custom-lvct-channel-id": ch.id })}\n` : "";
        lines.push(`- ${icon} **${typeLabel}**${tag}：${ch.value.trim()}${primaryTag}${channelIdIal}`);
    }
    if (lines.length <= 2) return "";
    return lines.join("\n");
}

/**
 * 反向解析：从文档正文的通讯与联系方式受控区块还原为 ContactChannel 列表。
 * 具备高度容错性，即使用户手动在思源中增删改条目也能安全识别。
 */
export function parseChannelsSectionMarkdown(markdown: string): ContactChannel[] {
    if (!markdown) return [];
    const channels: ContactChannel[] = [];
    const lines = markdown.split(/\r?\n/);

    const iconToType: Record<string, ChannelType> = {
        "📱": "phone",
        "💬": "wechat",
        "✉️": "email",
        "☎️": "landline",
        "🗨️": "im",
        "🌐": "social",
        "📍": "address",
        "🏷️": "custom",
    };

    const labelToType: Record<string, ChannelType> = {
        手机号: "phone",
        手机: "phone",
        微信号: "wechat",
        微信: "wechat",
        电子邮箱: "email",
        邮箱: "email",
        "电话/座机": "landline",
        座机: "landline",
        电话: "landline",
        即时通讯: "im",
        社交主页: "social",
        社交: "social",
        地址: "address",
        常驻地: "address",
        自定义: "custom",
    };

    for (let index = 0; index < lines.length; index += 1) {
        const trimmed = lines[index].trim();
        if (!trimmed.startsWith("- ")) continue;

        const legacyIdMatch = trimmed.match(/<!--\s*id:([a-zA-Z0-9_-]+)\s*-->/);
        const ialIdMatch = lines[index + 1]?.match(/^\s*\{:\s*custom-lvct-channel-id="([a-zA-Z0-9_-]+)"\s*\}\s*$/);
        const id = ialIdMatch?.[1] || legacyIdMatch?.[1]
            || `chan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const cleanLine = trimmed.replace(/<!--\s*id:[a-zA-Z0-9_-]+\s*-->/, "").trim();

        const match = cleanLine.match(/^- (?:([^\*]+?)\s+)?\*\*(.*?)\*\*(?:\s*\[(.*?)\])?[：:]\s*(.*?)$/);
        if (match) {
            const icon = match[1]?.trim();
            const rawTypeStr = match[2]?.trim() || "";
            const customLabel = match[3]?.trim();
            let valueWithPrimary = match[4]?.trim() || "";

            const isPrimary = /\*\(主\)\*|\(主\)|\[主\]/i.test(valueWithPrimary);
            const value = valueWithPrimary.replace(/\s*(\*\(主\)\*|\(主\)|\[主\])\s*$/i, "").trim();

            if (!value) continue;

            let type: ChannelType = "custom";
            if (icon && iconToType[icon]) {
                type = iconToType[icon];
            } else if (labelToType[rawTypeStr]) {
                type = labelToType[rawTypeStr];
            } else if (/phone|tel/i.test(rawTypeStr)) {
                type = "phone";
            } else if (/wechat|wx/i.test(rawTypeStr)) {
                type = "wechat";
            } else if (/mail/i.test(rawTypeStr)) {
                type = "email";
            } else if (/address|addr/i.test(rawTypeStr)) {
                type = "address";
            }

            const label = customLabel || rawTypeStr || CHANNEL_TYPE_MAP[type]?.label || "联系方式";

            channels.push({
                id,
                type,
                label,
                value,
                ...(isPrimary ? { isPrimary: true } : {}),
            });
        }
    }

    return channels;
}

/**
 * 将联系人自管社交偏好与交往忌口档案渲染为思源原生 Markdown 受控区块。
 * 包含饮食、饮品、会面习惯与敏感雷区等红线标注，末尾附带 <!-- id:... --> 注释。
 */
export function socialPreferencesSectionMarkdown(items: readonly PersonSocialPreferenceItem[]): string {
    if (!items || items.length === 0) return "";
    const lines = ["## 🌟 个人偏好与交往禁忌", ""];
    for (const item of items) {
        if (!item || !item.content?.trim()) continue;
        const meta = getCategoryMeta(item.category);
        const isTaboo = item.isTaboo || item.category === "taboos";
        const icon = isTaboo ? "🚫" : meta.icon;
        const tabooTag = isTaboo ? " *(忌口/雷区)*" : "";
        const idComment = item.id ? ` <!-- id:${item.id} -->` : "";
        lines.push(`- ${icon} **${meta.label}**：${item.content.trim()}${tabooTag}${idComment}`);
    }
    if (lines.length <= 2) return "";
    return lines.join("\n");
}

/**
 * 将双向承诺与信诺履约追踪记录渲染为思源原生 Markdown 受控区块。
 * 区分“我承诺对方”与“对方承诺我”，以及待履行 - [ ] 与已兑现 - [x] 任务语法。
 */
export function promisesSectionMarkdown(items: readonly PersonPromiseItem[]): string {
    if (!items || items.length === 0) return "";
    const lines = ["## 🤝 彼此承诺与信诺约定", ""];
    for (const item of items) {
        if (!item || !item.title?.trim()) continue;
        const checked = item.status === "fulfilled" ? "[x]" : "[ ]";
        const dirLabel = item.direction === "they_promised" ? "【对方承诺我】" : "【我承诺对方】";
        const dateStr = item.promisedOn ? `${item.promisedOn} ` : "";
        const dueStr = item.dueOn ? ` (约定：${item.dueOn})` : "";
        const fulfilledStr = item.fulfilledOn ? ` (已兑现：${item.fulfilledOn})` : "";
        const detailStr = item.detail ? ` —— ${cleanMarkdownLine(item.detail)}` : "";
        const idComment = item.id ? ` <!-- id:${item.id} -->` : "";
        lines.push(`- ${checked} ${dateStr}${dirLabel}${item.title.trim()}${detailStr}${dueStr}${fulfilledStr}${idComment}`);
    }
    if (lines.length <= 2) return "";
    return lines.join("\n");
}

/**
 * 反向解析：从文档正文的个人偏好受控区块还原为 PersonSocialPreferenceItem 列表（自愈读取）
 */
export function parseSocialPreferencesSectionMarkdown(markdown: string, personDocId: string): PersonSocialPreferenceItem[] {
    if (!markdown) return [];
    const items: PersonSocialPreferenceItem[] = [];
    const lines = markdown.split(/\r?\n/);

    const labelToCategory: Record<string, SocialPreferenceCategory> = {
        "饮食偏好与忌口": "dietary",
        "饮食偏好": "dietary",
        "饮食忌口": "dietary",
        "忌口": "dietary",
        "茶酒咖啡饮品": "beverage",
        "茶酒咖啡": "beverage",
        "饮品偏好": "beverage",
        "饮品": "beverage",
        "会面与交往习惯": "habits",
        "交往习惯": "habits",
        "会面习惯": "habits",
        "习惯": "habits",
        "敏感话题与雷区": "taboos",
        "敏感话题": "taboos",
        "雷区": "taboos",
        "禁忌": "taboos",
    };

    const iconToCategory: Record<string, SocialPreferenceCategory> = {
        "🍲": "dietary",
        "☕": "beverage",
        "🤝": "habits",
        "🚫": "taboos",
    };

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("- ")) continue;

        const idMatch = trimmed.match(/<!--\s*id:([a-zA-Z0-9_-]+)\s*-->/);
        const id = idMatch ? idMatch[1] : newSocialPreferenceId();
        const cleanLine = trimmed.replace(/<!--\s*id:[a-zA-Z0-9_-]+\s*-->/, "").trim();

        const match = cleanLine.match(/^- (?:([^\*]+?)\s+)?\*\*(.*?)\*\*[：:]\s*(.*?)$/);
        if (match) {
            const icon = match[1]?.trim();
            const label = match[2]?.trim();
            let rawContent = match[3]?.trim() || "";

            const isTaboo = /\*\(忌口\/雷区\)\*|\(忌口\/雷区\)|\(雷区\)|\[雷区\]/i.test(rawContent) || icon === "🚫" || label === "敏感话题与雷区";
            const content = rawContent.replace(/\s*(\*\(忌口\/雷区\)\*|\(忌口\/雷区\)|\(雷区\)|\[雷区\])\s*$/i, "").trim();
            if (!content) continue;

            let category: SocialPreferenceCategory = "dietary";
            if (icon && iconToCategory[icon]) category = iconToCategory[icon];
            else if (label && labelToCategory[label]) category = labelToCategory[label];

            items.push({
                id,
                personDocId,
                category,
                content,
                isTaboo,
                createdAt: Date.now(),
                updatedAt: Date.now(),
            });
        }
    }
    return items;
}

/**
 * 反向解析：从文档正文的信诺履约受控区块还原为 PersonPromiseItem 列表（自愈读取）
 */
export function parsePromisesSectionMarkdown(markdown: string, personDocId: string): PersonPromiseItem[] {
    if (!markdown) return [];
    const items: PersonPromiseItem[] = [];
    const lines = markdown.split(/\r?\n/);

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("- [ ]") && !trimmed.startsWith("- [x]") && !trimmed.startsWith("- [X]")) continue;

        const idMatch = trimmed.match(/<!--\s*id:([a-zA-Z0-9_-]+)\s*-->/);
        const id = idMatch ? idMatch[1] : newPromiseId();
        const cleanLine = trimmed.replace(/<!--\s*id:[a-zA-Z0-9_-]+\s*-->/, "").trim();

        const isFulfilled = cleanLine.startsWith("- [x]") || cleanLine.startsWith("- [X]");
        const rest = cleanLine.slice(5).trim();

        const dateMatch = rest.match(/^(\d{4}-\d{2}-\d{2})\s+/);
        const promisedOn = dateMatch ? dateMatch[1] : "";
        let body = dateMatch ? rest.slice(dateMatch[0].length).trim() : rest;

        let direction: PromiseDirection = "i_promised";
        if (body.startsWith("【对方承诺我】")) {
            direction = "they_promised";
            body = body.slice("【对方承诺我】".length).trim();
        } else if (body.startsWith("【我承诺对方】")) {
            direction = "i_promised";
            body = body.slice("【我承诺对方】".length).trim();
        }

        let dueOn: string | undefined;
        const dueMatch = body.match(/\(约定[：:]\s*(\d{4}-\d{2}-\d{2})\)/);
        if (dueMatch) {
            dueOn = dueMatch[1];
            body = body.replace(/\(约定[：:]\s*(\d{4}-\d{2}-\d{2})\)/, "").trim();
        }

        let fulfilledOn: string | undefined;
        const fulMatch = body.match(/\(已兑现[：:]\s*(\d{4}-\d{2}-\d{2})\)/);
        if (fulMatch) {
            fulfilledOn = fulMatch[1];
            body = body.replace(/\(已兑现[：:]\s*(\d{4}-\d{2}-\d{2})\)/, "").trim();
        }

        let title = body;
        let detail: string | undefined;
        if (body.includes(" —— ")) {
            const parts = body.split(" —— ");
            title = parts[0].trim();
            detail = parts.slice(1).join(" —— ").trim();
        }

        if (!title) continue;

        items.push({
            id,
            personDocId,
            direction,
            title,
            ...(detail ? { detail } : {}),
            promisedOn,
            ...(dueOn ? { dueOn } : {}),
            status: isFulfilled ? "fulfilled" : "pending",
            ...(fulfilledOn ? { fulfilledOn } : {}),
            createdAt: Date.now(),
            updatedAt: Date.now(),
        });
    }
    return items;
}

/**
 * 将「协作项目与主题」渲染为思源原生 Markdown 受控区块（custom-lv-projects-section）。
 * 保持可读性且支持双向无损解析与用户手工编辑兼容。
 */
export function projectsSectionMarkdown(items: readonly PersonProjectItem[]): string {
    if (!items || items.length === 0) return "";
    const lines = ["## 📁 协作项目与主题", ""];
    for (const item of items) {
        if (!item || !item.title?.trim()) continue;
        const meta = getProjectStatusMeta(item.status);
        const cleanTitle = cleanMarkdownLine(item.title);
        const roleStr = item.role?.trim() ? ` （角色：${cleanMarkdownLine(item.role)}）` : "";
        const docStr = item.docId ? ` · ((${item.docId} '关联文档'))` : "";
        const noteStr = item.note?.trim() ? ` —— ${cleanMarkdownLine(item.note)}` : "";
        const idComment = item.id ? ` <!-- id:${item.id} -->` : "";
        lines.push(`- **${meta.label}**：${cleanTitle}${roleStr}${docStr}${noteStr}${idComment}`);
    }
    if (lines.length <= 2) return "";
    return lines.join("\n");
}

/**
 * 反向解析：从人物文档正文的「协作项目与主题」受控区块还原为 PersonProjectItem 列表。
 * 兼容插件写入格式与用户手工在思源正文增删改后的 Markdown 条目。
 */
export function parseProjectsSectionMarkdown(markdown: string, personDocId: string): PersonProjectItem[] {
    if (!markdown) return [];
    const items: PersonProjectItem[] = [];
    const lines = markdown.split(/\r?\n/);

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("- ")) continue;

        const idMatch = trimmed.match(/<!--\s*id:([a-zA-Z0-9_-]+)\s*-->/);
        const id = idMatch ? idMatch[1] : newProjectId();
        let body = trimmed.replace(/<!--\s*id:[a-zA-Z0-9_-]+\s*-->/, "").slice(2).trim();

        let status: ProjectStatus = "active";
        const colonStatusMatch = body.match(/^(?:\*\*)?(进行中|已结项|已归档)(?:\*\*)?[：:]\s*/);
        const bracketStatusMatch = body.match(/^(?:(?:🚀|✅|📦)\s*)?(?:\*\*)?\[(进行中|已结项|已归档)\](?:\*\*)?\s*/);
        const statusMatch = colonStatusMatch ?? bracketStatusMatch;
        if (statusMatch) {
            const label = statusMatch[1];
            if (label === "已结项") status = "completed";
            else if (label === "已归档") status = "archived";
            else status = "active";
            body = body.slice(statusMatch[0].length).trim();
        }

        let note: string | undefined;
        const noteSepIdx = body.lastIndexOf(" —— ");
        if (noteSepIdx > 0) {
            note = body.slice(noteSepIdx + 4).replace(/\s*<br\s*\/?>\s*/gi, "\n").trim() || undefined;
            body = body.slice(0, noteSepIdx).trim();
        }

        let docId: string | undefined;
        const refMatch = body.match(/\s*·\s*\(\((\d{14}-[0-9a-z]{7})(?:\s+'[^']*')?\)\)\s*$/);
        if (refMatch) {
            docId = refMatch[1];
            body = body.slice(0, refMatch.index).trim();
        } else {
            const uriMatch = body.match(/\s*·\s*\[[^\]]*\]\(siyuan:\/\/blocks\/(\d{14}-[0-9a-z]{7})\)\s*$/);
            if (uriMatch) {
                docId = uriMatch[1];
                body = body.slice(0, uriMatch.index).trim();
            }
        }

        let role: string | undefined;
        const roleMatch = body.match(/\s*[（(]角色[：:]\s*([^）)]+)[）)]\s*$/);
        if (roleMatch) {
            role = roleMatch[1].trim() || undefined;
            body = body.slice(0, roleMatch.index).trim();
        }

        const title = body.replace(/^\*\*(.*)\*\*$/, "$1").trim();
        if (!title) continue;

        items.push({
            id,
            personDocId,
            title,
            ...(docId ? { docId } : {}),
            status,
            ...(role ? { role } : {}),
            ...(note ? { note } : {}),
            createdAt: Date.now(),
            updatedAt: Date.now(),
        });
    }
    return items;
}

/** 将会面谈资与备忘渲染为思源受控区块（custom-lv-topics-section） */
export function topicsSectionMarkdown(items: readonly PersonTopicItem[]): string {
    if (!items || items.length === 0) return "";
    const lines = ["## 💬 会面谈资与备忘", ""];
    for (const item of items) {
        if (!item || !item.text?.trim()) continue;
        const idComment = item.id ? ` <!-- id:${item.id} -->` : "";
        lines.push(`- ${cleanMarkdownLine(item.text)}${idComment}`);
    }
    return lines.length > 2 ? lines.join("\n") : "";
}

/** 将礼物点子与偏好渲染为思源受控区块（custom-lv-gift-ideas-section） */
export function giftIdeasSectionMarkdown(items: readonly GiftIdeaItem[]): string {
    if (!items || items.length === 0) return "";
    const lines = ["## 🎁 礼物点子与偏好", ""];
    for (const item of items) {
        if (!item || !item.title?.trim()) continue;
        const typeTag = item.type === "idea" ? "送礼点子" : "喜好偏好";
        const priceTag = item.priceEstimate !== undefined ? ` · 预算¥${item.priceEstimate}` : "";
        const occTag = item.targetOccasion ? ` · ${cleanMarkdownLine(item.targetOccasion)}` : "";
        const idComment = item.id ? ` <!-- id:${item.id} -->` : "";
        lines.push(`- [${typeTag}] ${cleanMarkdownLine(item.title)}${priceTag}${occTag}${idComment}`);
    }
    return lines.length > 2 ? lines.join("\n") : "";
}

/** 将闪念速记便签渲染为思源受控区块（custom-lv-scratchpad-section） */
export function scratchpadSectionMarkdown(items: readonly PersonScratchpadItem[]): string {
    if (!items || items.length === 0) return "";
    const lines = ["## 📝 闪念速记便签", ""];
    for (const item of items) {
        if (!item || !item.content?.trim()) continue;
        const pinTag = item.pinned ? "[置顶] " : "";
        const idComment = item.id ? ` <!-- id:${item.id} -->` : "";
        lines.push(`- ${pinTag}${cleanMarkdownLine(item.content)}${idComment}`);
    }
    return lines.length > 2 ? lines.join("\n") : "";
}

/** 1. 联系节奏（custom-lv-cadence-section） */
export function cadenceSectionMarkdown(cadence: PersonCadence | null | undefined): string {
    if (!cadence) return "";
    const days = Math.max(1, Math.min(365, Math.round(Number(cadence.days) || 30)));
    const statusText = cadence.paused ? "已暂停提醒" : "正常提醒";
    return [
        "## ⏱️ 联系节奏设置",
        "",
        `- **联系周期**：${days} 天`,
        `- **提醒状态**：${statusText}`,
    ].join("\n");
}

export function parseCadenceSectionMarkdown(markdown: string): PersonCadence | null {
    if (!markdown) return null;
    const daysMatch = markdown.match(/\*\*联系周期\*\*[：:]\s*(\d{1,3})\s*天/);
    if (!daysMatch) return null;
    const days = Math.max(1, Math.min(365, Number(daysMatch[1])));
    const paused = /已暂停提醒/.test(markdown);
    return { days, paused };
}

const ITINERARY_STATUS_LABELS: Record<ItineraryStatus, string> = {
    planned: "计划中",
    completed: "已完成",
    cancelled: "已取消",
};

/** 2. 会客拜访行程（custom-lv-itineraries-section） */
export function itinerariesSectionMarkdown(items: readonly PersonItineraryItem[]): string {
    if (!items || items.length === 0) return "";
    const lines = ["## 🗓️ 会客拜访行程", ""];
    for (const item of items) {
        if (!item || !item.title?.trim()) continue;
        const statusLabel = ITINERARY_STATUS_LABELS[item.status] || "计划中";
        const timePart = item.targetTime ? ` ${item.targetTime}` : "";
        const locPart = item.location ? ` @ ${cleanMarkdownLine(item.location)}` : "";
        const attPart = item.attendees ? ` · 同行：${cleanMarkdownLine(item.attendees)}` : "";
        const notePart = item.note ? ` —— ${cleanMarkdownLine(item.note)}` : "";
        const idComment = item.id ? ` <!-- id:${item.id} -->` : "";
        lines.push(`- [${statusLabel}] ${item.targetDate}${timePart} **${cleanMarkdownLine(item.title)}**${locPart}${attPart}${notePart}${idComment}`);
        for (const chk of item.checklists ?? []) {
            if (!chk?.text?.trim()) continue;
            const mark = chk.done ? "[x]" : "[ ]";
            lines.push(`  - ${mark} ${cleanMarkdownLine(chk.text)} <!-- chk:${chk.id} -->`);
        }
    }
    return lines.length > 2 ? lines.join("\n") : "";
}

export function parseItinerariesSectionMarkdown(markdown: string, personDocId: string): PersonItineraryItem[] {
    if (!markdown) return [];
    const items: PersonItineraryItem[] = [];
    const lines = markdown.split(/\r?\n/);
    let current: PersonItineraryItem | null = null;

    for (const rawLine of lines) {
        const chkMatch = rawLine.match(/^\s{2,}-\s+\[(x|X|\s)\]\s+(.*?)(?:\s*<!--\s*chk:([a-zA-Z0-9_-]+)\s*-->)?$/);
        if (chkMatch && current) {
            const done = chkMatch[1].toLowerCase() === "x";
            const text = chkMatch[2].trim();
            const chkId = chkMatch[3] || `chk-${current.checklists.length + 1}`;
            if (text) {
                (current.checklists as ItineraryChecklistItem[]).push({ id: chkId, text, done });
            }
            continue;
        }
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith("- ")) continue;
        const idMatch = trimmed.match(/<!--\s*id:([a-zA-Z0-9_-]+)\s*-->/);
        const id = idMatch ? idMatch[1] : `itin-${items.length + 1}`;
        let body = trimmed.replace(/<!--\s*id:[a-zA-Z0-9_-]+\s*-->/, "").slice(2).trim();

        let status: ItineraryStatus = "planned";
        const statusMatch = body.match(/^\[(计划中|已完成|已取消)\]\s*/);
        if (statusMatch) {
            if (statusMatch[1] === "已完成") status = "completed";
            else if (statusMatch[1] === "已取消") status = "cancelled";
            body = body.slice(statusMatch[0].length).trim();
        }
        const dateMatch = body.match(/^(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\s+(.*)$/);
        if (!dateMatch) continue;
        const targetDate = dateMatch[1];
        const targetTime = dateMatch[2] || undefined;
        let rest = dateMatch[3].trim();

        let note: string | undefined;
        const noteIdx = rest.lastIndexOf(" —— ");
        if (noteIdx > 0) {
            note = rest.slice(noteIdx + 4).trim() || undefined;
            rest = rest.slice(0, noteIdx).trim();
        }
        let attendees: string | undefined;
        const attIdx = rest.lastIndexOf(" · 同行：");
        if (attIdx > 0) {
            attendees = rest.slice(attIdx + 6).trim() || undefined;
            rest = rest.slice(0, attIdx).trim();
        }
        let location: string | undefined;
        const locIdx = rest.lastIndexOf(" @ ");
        if (locIdx > 0) {
            location = rest.slice(locIdx + 3).trim() || undefined;
            rest = rest.slice(0, locIdx).trim();
        }
        const title = rest.replace(/^\*\*(.*)\*\*$/, "$1").trim();
        if (!title) continue;

        current = {
            id,
            personDocId,
            title,
            targetDate,
            ...(targetTime ? { targetTime } : {}),
            ...(location ? { location } : {}),
            ...(attendees ? { attendees } : {}),
            ...(note ? { note } : {}),
            checklists: [],
            status,
            createdAt: Date.now(),
            updatedAt: Date.now(),
        };
        items.push(current);
    }
    return items;
}

const VALID_STAGE_KEYS = new Set<RelationshipStageKey>([
    "acquaintance",
    "connection",
    "collaboration",
    "close_ally",
    "dormant",
]);

/** 3. 交往生命周期阶段（custom-lv-lifecycle-section） */
export function lifecycleStageSectionMarkdown(record: PersonLifecycleRecord | null | undefined): string {
    if (!record || !VALID_STAGE_KEYS.has(record.currentStage)) return "";
    const meta = getStageMeta(record.currentStage);
    const lines = [
        "## 🌱 交往生命周期阶段",
        "",
        `- **当前阶段**：${meta.label} <!-- stage:${record.currentStage} -->`,
    ];
    for (const h of record.history ?? []) {
        if (!h || !VALID_STAGE_KEYS.has(h.stage)) continue;
        const hMeta = getStageMeta(h.stage);
        const notePart = h.note ? ` —— ${cleanMarkdownLine(h.note)}` : "";
        lines.push(`- ${h.changedAt} · ${hMeta.shortLabel}${notePart} <!-- stage:${h.stage} ts:${h.timestamp} -->`);
    }
    return lines.join("\n");
}

export function parseLifecycleStageSectionMarkdown(markdown: string, personDocId: string): PersonLifecycleRecord | null {
    if (!markdown) return null;
    const lines = markdown.split(/\r?\n/);
    let currentStage: RelationshipStageKey | null = null;
    const history: StageTransitionRecord[] = [];
    for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith("- ")) continue;
        const curMatch = trimmed.match(/^\-\s+\*\*当前阶段\*\*[：:].*?<!--\s*stage:([a-z_]+)\s*-->/);
        if (curMatch && VALID_STAGE_KEYS.has(curMatch[1] as RelationshipStageKey)) {
            currentStage = curMatch[1] as RelationshipStageKey;
            continue;
        }
        const histMatch = trimmed.match(/^\-\s+(\d{4}-\d{2}-\d{2})\s+·\s+.*?(?:\s+——\s+(.*?))?\s*<!--\s*stage:([a-z_]+)\s+ts:(\d+)\s*-->$/);
        if (histMatch && VALID_STAGE_KEYS.has(histMatch[3] as RelationshipStageKey)) {
            history.push({
                changedAt: histMatch[1],
                stage: histMatch[3] as RelationshipStageKey,
                ...(histMatch[2]?.trim() ? { note: histMatch[2].trim() } : {}),
                timestamp: Number(histMatch[4]) || Date.now(),
            });
        }
    }
    if (!currentStage) return null;
    return {
        personDocId,
        currentStage,
        history,
        updatedAt: history[history.length - 1]?.timestamp ?? Date.now(),
    };
}

/** 4. 常用称呼与别名（custom-lv-aliases-section） */
export function aliasesSectionMarkdown(items: readonly PersonAlias[]): string {
    if (!items || items.length === 0) return "";
    const lines = ["## 🏷️ 常用称呼与别名", ""];
    for (const item of items) {
        if (!item?.alias?.trim()) continue;
        const idComment = item.id ? ` <!-- id:${item.id} -->` : "";
        lines.push(`- ${cleanMarkdownLine(item.alias)}${idComment}`);
    }
    return lines.length > 2 ? lines.join("\n") : "";
}

export function parseAliasesSectionMarkdown(markdown: string, personDocId: string): PersonAlias[] {
    if (!markdown) return [];
    const out: PersonAlias[] = [];
    const now = Date.now();
    for (const rawLine of markdown.split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith("- ")) continue;
        const idMatch = trimmed.match(/<!--\s*id:([0-9a-z-]+)\s*-->/i);
        const alias = trimmed.replace(/<!--\s*id:[0-9a-z-]+\s*-->/i, "").slice(2).trim();
        if (!alias || !idMatch) continue;
        out.push({
            id: idMatch[1],
            personDocId,
            alias,
            createdAt: now,
            updatedAt: now,
        });
    }
    return out;
}

/** 5. 与我的关系称谓（custom-lv-rel-labels-section） */
export function relationshipLabelsSectionMarkdown(record: PersonRelationshipLabels | null | undefined): string {
    if (!record || !Array.isArray(record.labels) || record.labels.length === 0) return "";
    const labelsText = record.labels.map((l) => cleanMarkdownLine(l)).filter(Boolean).join("、");
    if (!labelsText) return "";
    return [
        "## 🧭 与我的关系称谓",
        "",
        `- **称谓标签**：${labelsText} <!-- id:${record.id} self:${record.selfDocId} -->`,
    ].join("\n");
}

export function parseRelationshipLabelsSectionMarkdown(markdown: string, personDocId: string): PersonRelationshipLabels | null {
    if (!markdown) return null;
    const m = markdown.match(/\*\*称谓标签\*\*[：:]\s*(.*?)\s*<!--\s*id:([0-9a-z-]+)\s+self:([0-9a-z-]+)\s*-->/i);
    if (!m) return null;
    const labels = m[1].split("、").map((s) => s.trim()).filter(Boolean);
    if (labels.length === 0) return null;
    const now = Date.now();
    return {
        id: m[2],
        selfDocId: m[3],
        personDocId,
        labels,
        createdAt: now,
        updatedAt: now,
    };
}

/** 6. 提醒暂缓设置（custom-lv-dismissals-section） */
export function reminderDismissalsSectionMarkdown(items: readonly ReminderDismissal[]): string {
    if (!items || items.length === 0) return "";
    const lines = ["## 🔕 提醒暂缓设置", ""];
    for (const d of items) {
        if (!d || (d.kind !== "birthday" && d.kind !== "stale")) continue;
        const kindLabel = d.kind === "birthday" ? "生日提醒" : "久未联系";
        const untilText = d.until ? `暂缓至 ${d.until}` : "长期暂缓";
        lines.push(`- [${kindLabel}] ${untilText} <!-- kind:${d.kind} until:${d.until} -->`);
    }
    return lines.length > 2 ? lines.join("\n") : "";
}

export function parseReminderDismissalsSectionMarkdown(markdown: string, personDocId: string): ReminderDismissal[] {
    if (!markdown) return [];
    const out: ReminderDismissal[] = [];
    for (const rawLine of markdown.split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith("- ")) continue;
        const meta = trimmed.match(/<!--\s*kind:(birthday|stale)\s+until:([^>\s]*)\s*-->/);
        if (!meta) continue;
        out.push({
            personDocId,
            kind: meta[1] as ReminderKind,
            until: meta[2] || "",
        });
    }
    return out;
}

/** 7. 收编登记时间（custom-lv-registry-section） */
export function registrySectionMarkdown(registeredAt: string | null | undefined): string {
    const clean = String(registeredAt || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return "";
    return [
        "## 📌 档案收编信息",
        "",
        `- **收编日期**：${clean}`,
    ].join("\n");
}

export function parseRegistrySectionMarkdown(markdown: string): string | null {
    if (!markdown) return null;
    const m = markdown.match(/\*\*收编日期\*\*[：:]\s*(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
}

const LIGHTWEIGHT_KIND_LABELS: Record<OrgAffiliationKind, string> = {
    work: "工作单位",
    education: "学校",
    family: "家庭",
    unspecified: "其他单位",
};

const LIGHTWEIGHT_LABEL_TO_KIND: Record<string, OrgAffiliationKind> = {
    工作单位: "work",
    学校: "education",
    家庭: "family",
    其他单位: "unspecified",
};

/** 8. 轻量单位与职务（custom-lv-lightweight-orgs-section） */
export function lightweightOrgsSectionMarkdown(items: readonly LightweightAffiliation[]): string {
    const normalized = normalizeLightweightAffiliations(items);
    if (normalized.length === 0) return "";
    const lines = ["## 🏢 单位与职务（轻量记录）", ""];
    for (const item of normalized) {
        const kind: OrgAffiliationKind = item.kind ?? "work";
        const kindLabel = LIGHTWEIGHT_KIND_LABELS[kind];
        let suffix = "";
        if (item.department && item.title) suffix = `（${cleanMarkdownLine(item.department)} · ${cleanMarkdownLine(item.title)}）`;
        else if (item.department) suffix = `（部门：${cleanMarkdownLine(item.department)}）`;
        else if (item.title) suffix = `（${cleanMarkdownLine(item.title)}）`;
        lines.push(`- **${kindLabel}**：${cleanMarkdownLine(item.company)}${suffix} <!-- id:${item.id} kind:${kind} -->`);
    }
    return lines.join("\n");
}

export function parseLightweightOrgsSectionMarkdown(markdown: string): LightweightAffiliation[] {
    if (!markdown) return [];
    const out: LightweightAffiliation[] = [];
    for (const rawLine of markdown.split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith("- ")) continue;
        const metaMatch = trimmed.match(/<!--\s*id:([a-zA-Z0-9_-]+)(?:\s+kind:([a-z]+))?\s*-->/);
        const clean = trimmed.replace(/<!--\s*id:[^>]*-->/, "").slice(2).trim();
        const match = clean.match(/^\*\*(.*?)\*\*[：:]\s*(.*?)$/);
        if (!match) continue;
        const label = match[1].trim();
        let body = match[2].trim();
        let department = "";
        let title = "";
        const parenMatch = body.match(/^(.*?)（([^（）]+)）$/);
        if (parenMatch) {
            body = parenMatch[1].trim();
            const inner = parenMatch[2].trim();
            if (inner.startsWith("部门：") || inner.startsWith("部门:")) {
                department = inner.slice(3).trim();
            } else {
                const parts = inner.split(" · ").map((s) => s.trim()).filter(Boolean);
                if (parts.length >= 2) {
                    department = parts[0];
                    title = parts.slice(1).join(" · ");
                } else if (parts.length === 1) {
                    title = parts[0];
                }
            }
        }
        const kindRaw = metaMatch?.[2] || LIGHTWEIGHT_LABEL_TO_KIND[label] || "work";
        const kind: OrgAffiliationKind = isOrgAffiliationKind(kindRaw) ? kindRaw : "work";
        if (!body) continue;
        out.push({
            id: metaMatch?.[1] || `lworg-${out.length + 1}`,
            company: body,
            ...(department ? { department } : {}),
            ...(title ? { title } : {}),
            kind,
        });
    }
    return normalizeLightweightAffiliations(out);
}

