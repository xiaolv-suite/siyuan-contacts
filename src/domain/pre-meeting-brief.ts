/**
 * 会前 30 秒破冰速览纯函数域模型（Monica 标杆融合）。
 * 纯函数：零 DOM、零 IO，node --test 直接可测。
 * 针对即将见面的联系人，极速汇总：上次聊了什么、对方近期近况、喜好忌口与共同熟人。
 */
import type { ContactSummary } from "./person.ts";
import type { PersonOrigin } from "./person-origin.ts";
import type { PersonSocialPreferenceItem } from "./social-preferences.ts";
import type { PersonFactItem } from "./doc-section.ts";
import { INTERACTION_TYPE_LABELS, type TimelineItem } from "./interactions.ts";
import type { PersonPromiseItem } from "./promises.ts";
import type { PersonTopicItem } from "./topics.ts";
import type { ExchangeRecord } from "./exchanges.ts";
import { computeRelationshipHealth } from "./cadence.ts";

export interface RecentInteractionBriefItem {
    id: string;
    localDate: string;
    daysDesc: string;
    typeLabel: string;
    summary: string;
    groupSize: number;
}

export interface PreMeetingBrief {
    personName: string;
    /** 上次聊了什么（最近互动记录的日期、类型、备注摘要） */
    lastMetText: string;
    /** 最近 3 条互动摘要（会前 3 分钟破冰速览） */
    recentInteractions: RecentInteractionBriefItem[];
    /** 称谓与关系圈（分组 / 与我的关系称谓 / 组织） */
    relationshipCircle: string;
    /** 关系状态与近期近况（健康度分级、过去 30 天互动频次） */
    statusSummary: string;
    /** 初识溯源与引荐人（如何认识、谁引荐的） */
    originText: string;
    /** 喜好与忌口（饮食、饮品、交往习惯） */
    dietAndPreferences: string[];
    /** 敏感话题与禁忌雷区 */
    taboos: string[];
    /** 共同熟人 / 引荐伙伴 */
    sharedNetwork: string[];
    /** 待履约双向承诺 */
    pendingPromises: string[];
    /** 下次要聊的谈资备忘 */
    topics: string[];
    /** 未结人情往来 */
    openExchanges: string[];
    /** 近期纪念日或生日提示 */
    upcomingMilestoneText?: string;
    /** 个性化开场白（可直接一键复制发送） */
    icebreakerOpener: string;
}

export interface BuildPreMeetingBriefOptions {
    person: ContactSummary;
    origin?: PersonOrigin;
    socialPreferences?: readonly PersonSocialPreferenceItem[];
    facts?: readonly PersonFactItem[];
    timeline?: readonly TimelineItem[];
    coAttendance?: readonly { name: string; count: number }[];
    promises?: readonly PersonPromiseItem[];
    topics?: readonly PersonTopicItem[];
    exchanges?: readonly ExchangeRecord[];
    introducerName?: string;
    relationshipLabel?: string;
    orgText?: string;
    upcomingMilestoneText?: string;
    cadenceDays?: number;
    nowTime?: number;
}

function formatRelativeDaysDesc(occurredAt: number | undefined, localDate: string | undefined, nowTime: number): string {
    const t = occurredAt ?? (localDate ? new Date(localDate.replace(/-/g, "/")).getTime() : undefined);
    if (t === undefined || Number.isNaN(t)) return "";
    const daysAgo = Math.floor(Math.max(0, nowTime - t) / (86400 * 1000));
    return daysAgo === 0 ? "今天" : daysAgo === 1 ? "昨天" : `${daysAgo}天前`;
}

export function buildPersonalizedIcebreaker(params: {
    personName: string;
    relationshipLabel?: string;
    recentInteractions: readonly RecentInteractionBriefItem[];
    topics: readonly string[];
    dietAndPreferences: readonly string[];
    upcomingMilestoneText?: string;
    introducerName?: string;
}): string {
    const salutation = params.relationshipLabel?.trim()
        ? `${params.personName}（${params.relationshipLabel.trim()}）`
        : params.personName;
    if (params.upcomingMilestoneText) {
        return `${salutation}，最近正值${params.upcomingMilestoneText}，提前祝您顺心如意！这阵子忙得怎样，方便抽空聚聚吗？`;
    }
    if (params.topics.length > 0) {
        return `${salutation}您好！一直惦记着跟您聊聊「${params.topics[0]}」，最近方便的话一起约个时间交流下？`;
    }
    const latest = params.recentInteractions[0];
    if (latest && latest.summary && latest.summary !== "已记录互动") {
        const cleanSummary = latest.summary.replace(/^“|”$/g, "");
        return `${salutation}，上次${latest.daysDesc ? `（${latest.daysDesc}）` : ""}聊到「${cleanSummary}」，最近进展如何？有空再续续～`;
    }
    if (params.dietAndPreferences.length > 0) {
        const prefClean = params.dietAndPreferences[0].replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "").trim();
        if (prefClean) {
            return `${salutation}，好久没见了！记得您平时偏爱${prefClean}，这周有空的话我请您小聚聊聊近况？`;
        }
    }
    if (params.introducerName) {
        return `${salutation}您好！前阵子多亏 ${params.introducerName} 牵线认识，最近近况如何？期待有机会深入交流～`;
    }
    return `${salutation}，最近工作生活一切顺利吗？好久没碰面了，方便的时候一起喝杯茶叙叙旧！`;
}

export function buildPreMeetingBrief(options: BuildPreMeetingBriefOptions): PreMeetingBrief {
    const {
        person,
        origin,
        socialPreferences = [],
        facts = [],
        timeline = [],
        coAttendance = [],
        promises = [],
        topics = [],
        exchanges = [],
        introducerName,
        relationshipLabel,
        orgText,
        upcomingMilestoneText,
        cadenceDays = 30,
        nowTime = Date.now(),
    } = options;

    // 1. 最近 3 条互动摘要 + 上次聊了什么
    const recentInteractions: RecentInteractionBriefItem[] = timeline.slice(0, 3).map((item) => {
        const daysDesc = formatRelativeDaysDesc(item.occurredAt, item.localDate, nowTime);
        const typeMeta = item.type ? INTERACTION_TYPE_LABELS[item.type] : undefined;
        const typeLabel = typeMeta?.label ?? "互动";
        const summary = item.note?.trim() ? item.note.trim() : "已记录互动";
        return {
            id: item.eventId,
            localDate: item.localDate,
            daysDesc,
            typeLabel,
            summary,
            groupSize: item.groupSize ?? 1,
        };
    });

    let lastMetText = "暂无往期互动记录";
    const latest = timeline[0];
    const latestTime = latest?.occurredAt ?? (latest?.localDate ? new Date(latest.localDate.replace(/-/g, "/")).getTime() : undefined);
    if (latest && latestTime !== undefined) {
        const daysDesc = formatRelativeDaysDesc(latest.occurredAt, latest.localDate, nowTime) || "近期";
        const note = latest.note ? `“${latest.note.trim()}”` : "已记录互动";
        const groupDesc = latest.groupSize > 1 ? ` (${latest.groupSize}人同场)` : "";
        lastMetText = `${latest.localDate} (${daysDesc})${groupDesc} · ${note}`;
    }

    // 2. 关系状态与近况
    const health = computeRelationshipHealth({
        cadenceDays,
        lastInteractionTime: latestTime,
        nowTime,
    });
    const levelMap: Record<string, string> = {
        hot: "🔥 温热亲密",
        warm: "🍃 常温良好",
        cool: "🌬️ 微凉逾期",
        cold: "❄️ 渐冻疏离",
        paused: "⏸️ 已暂停提醒",
        unknown: "⚪ 尚未建立联系",
    };
    const thirtyDaysAgo = nowTime - 30 * 86400 * 1000;
    const recent30dCount = timeline.filter((item) => {
        const t = item.occurredAt ?? (item.localDate ? new Date(item.localDate.replace(/-/g, "/")).getTime() : 0);
        return t >= thirtyDaysAgo;
    }).length;
    const statusSummary = `${levelMap[health.level] || "良好"} · 过去30天互动 ${recent30dCount} 次`;

    // 3. 初识溯源
    const originParts: string[] = [];
    if (origin?.metAt) {
        originParts.push(`初识于 ${origin.metAt}`);
    }
    if (introducerName) {
        originParts.push(`由 ${introducerName} 引荐`);
    }
    const originText = originParts.length > 0 ? originParts.join(" · ") : "尚未记录初识场合与引荐人";

    // 4. 喜好忌口与雷区（合并人物文档事实段 preference/isTaboo 与存量社交偏好）
    const dietAndPreferences: string[] = [];
    const taboos: string[] = [];
    const seenPrefTexts = new Set<string>();
    const seenTabooTexts = new Set<string>();

    if (origin?.preferences) {
        const trimmed = origin.preferences.trim();
        if (trimmed) {
            seenPrefTexts.add(trimmed);
            dietAndPreferences.push(trimmed);
        }
    }

    for (const fact of facts) {
        if (fact.category !== "preference") continue;
        const trimmed = fact.text.trim();
        if (!trimmed) continue;
        if (fact.isTaboo) {
            if (!seenTabooTexts.has(trimmed)) {
                seenTabooTexts.add(trimmed);
                taboos.push(`🚫 ${trimmed}`);
            }
        } else if (!seenPrefTexts.has(trimmed)) {
            seenPrefTexts.add(trimmed);
            dietAndPreferences.push(`❤️ ${trimmed}`);
        }
    }

    for (const item of socialPreferences) {
        const trimmed = item.content.trim();
        if (!trimmed) continue;
        if (item.isTaboo || item.category === "taboos") {
            if (!seenTabooTexts.has(trimmed)) {
                seenTabooTexts.add(trimmed);
                taboos.push(`🚫 ${trimmed}`);
            }
        } else if (!seenPrefTexts.has(trimmed)) {
            seenPrefTexts.add(trimmed);
            const icon = item.category === "dietary" ? "🍲" : item.category === "beverage" ? "☕" : "🤝";
            dietAndPreferences.push(`${icon} ${trimmed}`);
        }
    }

    // 5. 共同熟人
    const sharedNetwork: string[] = [];
    if (introducerName) {
        sharedNetwork.push(`🤝 引荐人: ${introducerName}`);
    }
    for (const co of coAttendance.slice(0, 3)) {
        sharedNetwork.push(`${co.name} (同场 ${co.count} 次)`);
    }

    // 6. 待履约承诺、谈资与未结人情
    const pendingPromises = promises
        .filter((p) => p.status === "pending")
        .slice(0, 5)
        .map((p) => `${p.direction === "i_promised" ? "我承诺" : "对方承诺"}：${p.title}${p.dueOn ? ` (${p.dueOn})` : ""}`);
    const topicLines = topics.slice(0, 5).map((t) => t.text.trim()).filter(Boolean);
    const openExchanges = exchanges
        .filter((e) => e.status === "open")
        .slice(0, 5)
        .map((e) => {
            const dir = e.direction === "receivable" ? "对方待还/应收" : "我方待还/应付";
            const amt = typeof e.amount === "number" ? ` ¥${e.amount}` : "";
            return `${dir}：${e.description}${amt}`;
        });

    const relationshipCircle = [
        relationshipLabel?.trim(),
        person.group?.trim(),
        orgText?.trim(),
    ].filter(Boolean).join(" · ") || "常规人脉";

    const icebreakerOpener = buildPersonalizedIcebreaker({
        personName: person.name,
        relationshipLabel,
        recentInteractions,
        topics: topicLines,
        dietAndPreferences,
        upcomingMilestoneText,
        introducerName,
    });

    return {
        personName: person.name,
        lastMetText,
        recentInteractions,
        relationshipCircle,
        statusSummary,
        originText,
        dietAndPreferences,
        taboos,
        sharedNetwork,
        pendingPromises,
        topics: topicLines,
        openExchanges,
        ...(upcomingMilestoneText ? { upcomingMilestoneText } : {}),
        icebreakerOpener,
    };
}

/**
 * 组装便于一键复制的 Markdown 纯文本会前备忘录
 */
export function formatPreMeetingBriefText(brief: PreMeetingBrief): string {
    const lines: string[] = [
        `⚡ 会前 30 秒破冰速览 · ${brief.personName}`,
        `━━━━━━━━━━━━━━━━━━━━━━━━━`,
        `💬 上次互动: ${brief.lastMetText}`,
        `📊 状态近况: ${brief.statusSummary}`,
        `🌱 初识溯源: ${brief.originText}`,
    ];

    if ((brief.pendingPromises ?? []).length > 0) {
        lines.push(`🤝 待履约承诺: ${(brief.pendingPromises ?? []).join("；")}`);
    }
    if ((brief.topics ?? []).length > 0) {
        lines.push(`💡 会面谈资: ${(brief.topics ?? []).join("；")}`);
    }
    if ((brief.openExchanges ?? []).length > 0) {
        lines.push(`🧧 未结人情: ${(brief.openExchanges ?? []).join("；")}`);
    }
    if (brief.dietAndPreferences.length > 0) {
        lines.push(`❤️ 喜好习惯: ${brief.dietAndPreferences.join("；")}`);
    }
    if (brief.taboos.length > 0) {
        lines.push(`⚠️ 禁忌雷区: ${brief.taboos.join("；")}`);
    }
    if (brief.sharedNetwork.length > 0) {
        lines.push(`👥 共同熟人: ${brief.sharedNetwork.join("、")}`);
    }

    return lines.join("\n");
}

/**
 * 组装便于直接粘贴入思源笔记会议纪要的 Callout 引述块 Markdown（>>> 语法）
 */
export function formatPreMeetingBriefCallout(brief: PreMeetingBrief): string {
    const lines: string[] = [
        ">>>",
        `⚡ **会前 30 秒破冰速览 · ${brief.personName}**`,
        "",
        `- 💬 **上次互动**：${brief.lastMetText}`,
        `- 📊 **状态近况**：${brief.statusSummary}`,
        `- 🌱 **初识溯源**：${brief.originText}`,
    ];

    if ((brief.pendingPromises ?? []).length > 0) {
        lines.push(`- 🤝 **待履约承诺**：${(brief.pendingPromises ?? []).join("；")}`);
    }
    if ((brief.topics ?? []).length > 0) {
        lines.push(`- 💡 **会面谈资**：${(brief.topics ?? []).join("；")}`);
    }
    if ((brief.openExchanges ?? []).length > 0) {
        lines.push(`- 🧧 **未结人情**：${(brief.openExchanges ?? []).join("；")}`);
    }
    if (brief.dietAndPreferences.length > 0) {
        lines.push(`- ❤️ **喜好习惯**：${brief.dietAndPreferences.join("；")}`);
    }
    if (brief.taboos.length > 0) {
        lines.push(`- ⚠️ **禁忌雷区**：${brief.taboos.join("；")}`);
    }
    if (brief.sharedNetwork.length > 0) {
        lines.push(`- 👥 **共同熟人**：${brief.sharedNetwork.join("、")}`);
    }

    lines.push(">>>");
    return lines.join("\n");
}

/**
 * 组装便于直接追加进今日日记（Daily Note）的结构化速览块（带原生双链与 IAL 标记）
 */
export function formatPreMeetingBriefDailyNote(brief: PreMeetingBrief): string {
    const safeName = (brief.personName || "联系人").trim().replace("[", "【").replace("]", "】");
    const lines: string[] = [
        `### ⚡ 会前 30 秒破冰速览 · [[${safeName}]]`,
        "",
        `- 💬 **上次互动**：${brief.lastMetText}`,
        `- 📊 **状态近况**：${brief.statusSummary}`,
        `- 🌱 **初识溯源**：${brief.originText}`,
    ];

    if (brief.dietAndPreferences.length > 0) {
        lines.push(`- ❤️ **喜好习惯**：${brief.dietAndPreferences.join("；")}`);
    }
    if (brief.taboos.length > 0) {
        lines.push(`- ⚠️ **禁忌雷区**：${brief.taboos.join("；")}`);
    }
    if (brief.sharedNetwork.length > 0) {
        lines.push(`- 👥 **共同熟人**：${brief.sharedNetwork.join("、")}`);
    }

    lines.push(`{: custom-type="meeting-brief" custom-person="${safeName.replace(/"/g, "")}" }`);
    return lines.join("\n");
}
