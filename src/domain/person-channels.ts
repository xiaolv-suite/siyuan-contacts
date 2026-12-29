/**
 * 多通讯条目与自定义信息条目领域逻辑（纯函数，无 DOM/IO，Node --test 即可测）
 * 支持每人创建/修改多种类型的多个条目（多个手机号、多个微信号、多个邮箱、社交账号、地址、自定义等）
 */

import { normalizePreciseCoords } from "./china-regions.ts";

export type ChannelType =
    | "phone"
    | "wechat"
    | "email"
    | "landline"
    | "im"
    | "social"
    | "address"
    | "custom";

export interface ContactChannel {
    id: string;
    type: ChannelType;
    label: string;
    value: string;
    isPrimary?: boolean;
    /** Phase 2B：仅 address 渠道可携带的精确坐标（GCJ-02，本地结构化保存，不进正文） */
    lng?: number;
    lat?: number;
    createdAt?: number;
}

/** 通讯渠道属性/受控区块数据损坏时的显式恢复错误；调用方不得把它静默降级为空数组。 */
export class PersonChannelsCorruptError extends Error {
    constructor(detail: string) {
        super(`联系人通讯渠道数据损坏：${detail}。原数据已保留未覆盖；请修复人物文档属性 custom-lvct-channels 或「通讯与联系」受控区块，或从备份恢复后重试。`);
        this.name = "PersonChannelsCorruptError";
    }
}

export interface ChannelTypeMeta {
    type: ChannelType;
    label: string;
    icon: string;
    placeholder: string;
    presetLabels: readonly string[];
}

export const CHANNEL_TYPES: readonly ChannelTypeMeta[] = [
    {
        type: "phone",
        label: "手机号",
        icon: "📱",
        placeholder: "请输入手机号码",
        presetLabels: ["手机", "工作手机", "个人手机", "常用手机", "备用号码"],
    },
    {
        type: "wechat",
        label: "微信号",
        icon: "💬",
        placeholder: "请输入微信号",
        presetLabels: ["微信", "工作微信", "生活微信", "微信小号"],
    },
    {
        type: "email",
        label: "电子邮箱",
        icon: "✉️",
        placeholder: "name@example.com",
        presetLabels: ["常用邮箱", "工作邮箱", "个人邮箱", "企业邮箱"],
    },
    {
        type: "landline",
        label: "电话/座机",
        icon: "☎️",
        placeholder: "如 010-88888888 或分机号",
        presetLabels: ["公司座机", "办公室电话", "家庭座机", "传真"],
    },
    {
        type: "im",
        label: "即时通讯",
        icon: "🗨️",
        placeholder: "QQ、钉钉、飞书、Telegram 等",
        presetLabels: ["QQ", "飞书", "钉钉", "企业微信", "Telegram", "WhatsApp"],
    },
    {
        type: "social",
        label: "社交主页",
        icon: "🌐",
        placeholder: "主页链接或社交账号",
        presetLabels: ["领英 LinkedIn", "即刻", "小红书", "GitHub", "知乎", "微博", "Twitter / X", "个人博客"],
    },
    {
        type: "address",
        label: "地址",
        icon: "📍",
        placeholder: "常驻办公地址、住址或收件地址",
        presetLabels: ["公司地址", "家庭住址", "常驻地", "收发快递地址"],
    },
    {
        type: "custom",
        label: "自定义",
        icon: "🏷️",
        placeholder: "请输入条目内容",
        presetLabels: ["工号", "会员卡号", "其他联系方式", "车牌号"],
    },
];

export const CHANNEL_TYPE_MAP: Readonly<Record<ChannelType, ChannelTypeMeta>> = Object.fromEntries(
    CHANNEL_TYPES.map((meta) => [meta.type, meta]),
) as Record<ChannelType, ChannelTypeMeta>;

const VALUE_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

export function newChannelId(): string {
    return `chan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** 多电话录入分隔符：顿号、中英文分号/逗号、斜杠、竖线与换行（不拆空格/连字符/加号）。 */
const PHONE_INPUT_SEPARATOR = /[、;；,，/／|｜\r\n]+/;

function cleanPhoneToken(value: unknown): string {
    return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** 去空、去重、保序；输入可以是数组或已拆分的字符串列表。 */
export function normalizePhoneValues(values: readonly unknown[]): string[] {
    const result: string[] = [];
    const seen = new Set<string>();
    for (const item of values) {
        const value = cleanPhoneToken(item);
        if (!value || seen.has(value)) continue;
        seen.add(value);
        result.push(value);
    }
    return result;
}

/** 表单电话框解析：支持一次粘贴/输入多个号码，用顿号、分号、逗号、斜杠等分隔。 */
export function splitPhoneInput(raw: string | undefined | null): string[] {
    const text = String(raw ?? "");
    if (!text.trim()) return [];
    return normalizePhoneValues(text.split(PHONE_INPUT_SEPARATOR));
}

/** 编辑表单回显：以电话渠道顺序为准；渠道未加载/为空时回退总表主电话（可能含旧版分隔符）。 */
export function phoneValuesFromChannels(channels: readonly ContactChannel[] | undefined, fallbackPrimary?: string): string[] {
    const fromChannels = (channels ?? [])
        .filter((channel) => channel.type === "phone")
        .map((channel) => cleanPhoneToken(channel.value))
        .filter(Boolean);
    return normalizePhoneValues([...splitPhoneInput(fallbackPrimary), ...fromChannels]);
}

/**
 * 以电话输入框为准对齐电话渠道：
 * - 第一个号码为 isPrimary（总表主电话），其余为普通 phone 渠道；
 * - 相同号码尽量复用原渠道 id/标签/createdAt；
 * - 非电话渠道原样保留，电话渠道替换在原第一个电话槽位（无则前置）；
 * - 空列表表示清空全部电话渠道（由调用方决定是否写总表 phone=""）。
 */
export function upsertPhoneChannels(channels: readonly ContactChannel[], phoneValues: readonly string[]): ContactChannel[] {
    const values = normalizePhoneValues(phoneValues);
    const existingPhones = channels.filter((channel) => channel.type === "phone");
    const usedIds = new Set<string>();
    const meta = CHANNEL_TYPE_MAP.phone;
    const nextPhones: ContactChannel[] = values.map((value, index) => {
        const matched = existingPhones.find((channel) => channel.value === value && !usedIds.has(channel.id));
        if (matched) {
            usedIds.add(matched.id);
            const next: ContactChannel = { ...matched, value };
            if (index === 0) next.isPrimary = true;
            else delete next.isPrimary;
            return next;
        }
        return {
            id: newChannelId(),
            type: "phone",
            label: index === 0 ? (meta.presetLabels[0] || meta.label) : (meta.presetLabels[4] || meta.label),
            value,
            ...(index === 0 ? { isPrimary: true } : {}),
            createdAt: Date.now(),
        };
    });

    const result: ContactChannel[] = [];
    let inserted = false;
    for (const channel of channels) {
        if (channel.type === "phone") {
            if (!inserted) {
                result.push(...nextPhones);
                inserted = true;
            }
            continue;
        }
        result.push({ ...channel });
    }
    if (!inserted && nextPhones.length > 0) result.unshift(...nextPhones);
    return result;
}

/**
 * 严格解析 custom-lvct-channels 属性（兼容 URL 编码与原始 JSON）：
 * 无效 JSON / 非数组一律抛出带恢复提示的 PersonChannelsCorruptError，绝不静默返回 []。
 */
export function parseChannelsAttribute(raw: unknown, context = "custom-lvct-channels"): ContactChannel[] {
    const text = String(raw ?? "").trim();
    if (!text) return [];
    let parsed: unknown;
    try {
        parsed = JSON.parse(decodeURIComponent(text));
    } catch {
        try {
            parsed = JSON.parse(text);
        } catch (err) {
            throw new PersonChannelsCorruptError(
                `${context} 不是合法 JSON（${err instanceof Error ? err.message : String(err)}）`,
            );
        }
    }
    if (!Array.isArray(parsed)) {
        throw new PersonChannelsCorruptError(
            `${context} 应为 JSON 数组，实际为 ${parsed === null ? "null" : typeof parsed}`,
        );
    }
    return normalizeChannels(parsed);
}

/**
 * 校验并规范化条目列表
 */
export function normalizeChannels(raw: unknown): ContactChannel[] {
    if (!Array.isArray(raw)) return [];
    const result: ContactChannel[] = [];
    const seenIds = new Set<string>();

    for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const entry = item as Partial<ContactChannel>;
        const rawType = String(entry.type || "custom").toLowerCase() as ChannelType;
        const type: ChannelType = CHANNEL_TYPE_MAP[rawType] ? rawType : "custom";
        const label = String(entry.label || CHANNEL_TYPE_MAP[type].label).trim().slice(0, 40);
        const rawValue = String(entry.value || "").trim();
        if (!rawValue) continue;
        const value = rawValue.replace(/\r\n?/g, " ").replace(VALUE_CONTROLS, "").slice(0, 500);
        if (!value) continue;

        let id = String(entry.id || "").trim();
        if (!id || seenIds.has(id)) {
            id = newChannelId();
        }
        seenIds.add(id);

        const coords = type === "address" ? normalizePreciseCoords(entry.lng, entry.lat) : null;

        result.push({
            id,
            type,
            label: label || CHANNEL_TYPE_MAP[type].label,
            value,
            ...(entry.isPrimary ? { isPrimary: true } : {}),
            ...(coords ? { lng: coords.lng, lat: coords.lat } : {}),
            createdAt: typeof entry.createdAt === "number" ? entry.createdAt : Date.now(),
        });
    }

    return result;
}

/**
 * 新建/编辑弹窗直录详细地址：把文本写回同一条地址渠道。
 * - 已有地址渠道时原地更新（保留 id、label、主条目标记），避免详情页出现重复地址；
 * - 空文本时移除地址渠道（清空）；
 * - 永不影响非地址渠道。
 */
export function upsertAddressChannel(
    channels: readonly ContactChannel[],
    address: string | undefined | null,
    coords?: { lng?: number; lat?: number } | null,
): ContactChannel[] {
    const value = String(address ?? "").replace(/\r\n?/g, " ").replace(VALUE_CONTROLS, "").trim().slice(0, 200);
    const list = channels.map((channel) => ({ ...channel }));
    const index = list.findIndex((channel) => channel.type === "address" && channel.isPrimary);
    const targetIndex = index >= 0 ? index : list.findIndex((channel) => channel.type === "address");
    if (!value) {
        return targetIndex >= 0 ? list.filter((_, i) => i !== targetIndex) : list;
    }
    const safeCoords = normalizePreciseCoords(coords?.lng, coords?.lat);
    if (targetIndex >= 0) {
        const previous = list[targetIndex];
        // 文本被手改后不沿用旧坐标；只有本次选点携带的坐标或未改文本才保留。
        const keepOld = previous.value === value;
        const next = { ...previous, value };
        if (safeCoords) {
            next.lng = safeCoords.lng;
            next.lat = safeCoords.lat;
        } else if (!keepOld) {
            delete next.lng;
            delete next.lat;
        }
        list[targetIndex] = next;
        return list;
    }
    list.push({
        id: newChannelId(),
        type: "address",
        label: "地址",
        value,
        isPrimary: true,
        ...(safeCoords ? { lng: safeCoords.lng, lat: safeCoords.lat } : {}),
        createdAt: Date.now(),
    });
    return list;
}

/** 读取联系人当前的首条地址渠道文本（无则空串）。 */
export function primaryAddressChannelValue(channels: readonly ContactChannel[] | undefined): string {
    const entry = channels?.find((channel) => channel.type === "address");
    return entry?.value?.trim() ?? "";
}

/**
 * 按角色/渠道定位写回地址（导航补充地址专用）：
 * - 优先 channelId，其次 match 标签，最后可选 fallbackPrimary；
 * - 只更新命中的那条地址渠道，绝不误改其他角色地址；
 * - 无新坐标且文本变更时删除旧 lng/lat。
 */
export function upsertAddressChannelMatching(
    channels: readonly ContactChannel[],
    address: string | undefined | null,
    coords: { lng?: number; lat?: number } | null,
    options: {
        channelId?: string;
        match?: RegExp;
        fallbackPrimary?: boolean;
        fallbackPrimaryExclude?: RegExp;
        createLabel: string;
        createPrimary?: boolean;
    },
): ContactChannel[] {
    const value = String(address ?? "").replace(/\r\n?/g, " ").replace(VALUE_CONTROLS, "").trim().slice(0, 200);
    const list = channels.map((channel) => ({ ...channel }));
    let index = -1;
    if (options.channelId) index = list.findIndex((channel) => channel.id === options.channelId && channel.type === "address");
    if (index < 0 && options.match) index = list.findIndex((channel) => channel.type === "address" && options.match!.test(channel.label || ""));
    if (index < 0 && options.fallbackPrimary) {
        index = list.findIndex((channel) => channel.type === "address"
            && channel.isPrimary
            && !(options.fallbackPrimaryExclude?.test(channel.label || "") ?? false));
    }
    const safeCoords = normalizePreciseCoords(coords?.lng, coords?.lat);
    if (!value) {
        return index >= 0 ? list.filter((_, i) => i !== index) : list;
    }
    if (index >= 0) {
        const previous = list[index];
        const keepOld = previous.value === value;
        const next = { ...previous, value };
        if (safeCoords) {
            next.lng = safeCoords.lng;
            next.lat = safeCoords.lat;
        } else if (!keepOld) {
            delete next.lng;
            delete next.lat;
        }
        list[index] = next;
        return list;
    }
    list.push({
        id: newChannelId(),
        type: "address",
        label: options.createLabel,
        value,
        ...(options.createPrimary ? { isPrimary: true } : {}),
        ...(safeCoords ? { lng: safeCoords.lng, lat: safeCoords.lat } : {}),
        createdAt: Date.now(),
    });
    return list;
}

/**
 * 将联系人总表中的核心单值联系方式与已存多条目无缝对齐
 * 如果已有条目库中尚无主手机/主微信，自动合成带有 isPrimary 标志的基准条目
 */
export function alignChannelsWithContact(
    contact: { phone?: string; wechat?: string; email?: string; website?: string },
    channels: readonly ContactChannel[],
): ContactChannel[] {
    const list = channels.map((c) => ({ ...c }));
    const phoneVal = contact.phone?.trim() || "";
    const wechatVal = contact.wechat?.trim() || "";
    const emailVal = contact.email?.trim() || "";
    const websiteVal = contact.website?.trim() || "";

    const syncPrimaryField = (
        type: ChannelType,
        val: string,
        defaultLabel: string,
        idPrefix: string,
        prepend: boolean,
        matchesType: (c: ContactChannel) => boolean,
    ) => {
        if (!val) return;
        const exact = list.find((c) => matchesType(c) && c.value === val);
        if (exact) return;

        const existingPrimary = list.find((c) => matchesType(c) && c.isPrimary);
        if (existingPrimary) {
            if (existingPrimary.id.startsWith(`${idPrefix}-`)) {
                existingPrimary.value = val;
                return;
            }
            existingPrimary.isPrimary = false;
        }

        const entry: ContactChannel = {
            id: `${idPrefix}-${Date.now().toString(36)}`,
            type,
            label: defaultLabel,
            value: val,
            isPrimary: true,
            createdAt: Date.now(),
        };
        if (prepend) list.unshift(entry);
        else list.push(entry);
    };

    syncPrimaryField("phone", phoneVal, "手机", "primary-phone", true, (c) => c.type === "phone");
    syncPrimaryField("wechat", wechatVal, "微信", "primary-wechat", false, (c) => c.type === "wechat");
    syncPrimaryField("email", emailVal, "邮箱", "primary-email", false, (c) => c.type === "email");
    syncPrimaryField(
        "social",
        websiteVal,
        "个人网站",
        "primary-website",
        false,
        (c) => c.type === "social" || c.type === "custom",
    );

    return list;
}

/**
 * 根据条目类型生成一键点击动作链接（如拨打电话、发邮件、跳转网址）
 */
export function getChannelActionHref(channel: ContactChannel): string | null {
    const val = channel.value.trim();
    if (!val) return null;
    if (channel.type === "phone" || channel.type === "landline") {
        const clean = val.replace(/[^\d+]/g, "");
        return clean ? `tel:${clean}` : `tel:${val}`;
    }
    if (channel.type === "email") {
        return `mailto:${val}`;
    }
    if (channel.type === "social" || (channel.type === "custom" && /^https?:\/\//i.test(val))) {
        if (/^https?:\/\//i.test(val)) return val;
        if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(val)) return `https://${val}`;
    }
    return null;
}
