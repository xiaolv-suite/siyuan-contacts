/**
 * 人（联系人）的纯函数域逻辑：草稿校验、字段映射换算、行→摘要投影。
 * 无 DOM、无 IO，node --test 直接可测。
 */
import type { AvRow, AvValue } from "../api/av";
import type { FieldKey } from "./fields";
import { validatePersonName } from "./format.ts";
import type { PersonProfile } from "./people-profiles.ts";
import { BirthDateCodec, LUNAR_BIRTHDAY_ATTR } from "./birth-date-codec.ts";
import type { ContactLocations } from "./china-regions.ts";

export { LUNAR_BIRTHDAY_ATTR };

/** 新建联系人表单草稿 */
export interface ContactDraft {
    name: string;
    phone: string;
    email: string;
    wechat: string;
    website: string;
    /**
     * YYYY-MM-DD；公历时为完整公历日期，isLunar=true 时年份作为出生年份、月日作为农历月日。
     * 这样同一日期输入不会在换算前被再次当作公历解释。
     */
    birthday: string;
    isLunar: boolean;
    /** 农历生日是否为闰月（需配合 isLunar=true 使用） */
    lunarLeap?: boolean;
    group: string;
    tags: string[];
}

export function emptyDraft(): ContactDraft {
    return { name: "", phone: "", email: "", wechat: "", website: "", birthday: "", isLunar: false, lunarLeap: false, group: "", tags: [] };
}

export function formatLunarBirthdayAttr(birthday: string, isLunar: boolean, lunarLeap = false): string {
    return BirthDateCodec.encodeAttr({ birthday, isLunar, lunarLeap });
}

export function parseLunarBirthdayAttr(raw: string | undefined): { birthday: string; lunarLeap: boolean } | null {
    return BirthDateCodec.decodeAttr(raw);
}

export function validateDraft(draft: ContactDraft, onlyFields?: readonly string[]): string[] {
    const errors: string[] = [];
    const checkAll = !onlyFields;
    if (checkAll || onlyFields.includes("name")) {
        const nameError = validatePersonName(draft.name ?? "");
        if (nameError) errors.push(nameError);
    }
    if (checkAll || onlyFields.includes("email")) {
        const email = (draft.email ?? "").trim();
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push("邮箱格式不正确");
    }
    if (checkAll || onlyFields.includes("birthday") || onlyFields.includes("isLunar") || onlyFields.includes("lunarBirthday")) {
        const bdayError = BirthDateCodec.validate({
            birthday: draft.birthday ?? "",
            isLunar: Boolean(draft.isLunar),
            lunarLeap: Boolean(draft.lunarLeap),
        });
        if (bdayError) errors.push(bdayError);
    }
    return errors;
}

/** "YYYY-MM-DD" → 当地时区当日零点的毫秒时间戳；未知年份（0000）农历按基准年 2000 换算；无效返回 null */
export function birthdayToMs(birthday: string, isLunar = false, lunarLeap = false): number | null {
    return BirthDateCodec.toAvTimestampMs({ birthday, isLunar, lunarLeap });
}

export function msToBirthday(ms: number | undefined): string {
    return BirthDateCodec.fromAvTimestampMs(ms);
}

/** fieldMap(稳定键→keyID) 的逆映射：keyID→稳定键，用于渲染行投影视角 */
export function invertFieldMap(fieldMap: Readonly<Record<FieldKey, string>>): Record<string, FieldKey> {
    const inverted: Record<string, FieldKey> = {};
    for (const [key, keyId] of Object.entries(fieldMap)) {
        inverted[keyId] = key as FieldKey;
    }
    return inverted;
}

/** 联系人列表摘要（卡片与表格共用） */
export interface ContactSummary {
    docId: string;
    itemId: string;
    name: string;
    phone: string;
    email: string;
    wechat: string;
    website: string;
    /** YYYY-MM-DD；公历为完整日期，农历时月日按农历解释；空串表示未填 */
    birthday: string;
    isLunar: boolean;
    /** 农历生日是否为闰月 */
    lunarLeap?: boolean;
    group: string;
    tags: string[];
    /** 相关人 itemID 列表（M3 图谱直接消费） */
    relatedItemIds: string[];
    /** T-P1-08：实体类型；缺省视为现实人脉，creator 永不进入降温/生日/往来/久未联系 */
    entityKind?: "person" | "creator";
    /** B11：该条目是本人档案（名册投影时按 self-identity 标记） */
    isSelf?: boolean;
    /** 最近编辑更新时间戳（毫秒，由块表 updated 投影，非必填） */
    updatedAt?: number;
    /** 创建时间戳（毫秒，由块表 created 或 docId 投影，非必填） */
    createdAt?: number;
    profile?: PersonProfile;
    aliasProfile?: { state: "known"; values: string[] } | { state: "unknown"; message: string };
    avatar?: string;
    channels?: import("./person-channels.ts").ContactChannel[];
    address?: string;
    /** 结构化常住地与籍贯（由文档 IAL custom-lv-locations 批量投影） */
    locations?: ContactLocations;
    /** 轻量单位与职务（无需新建独立机构文档，由文档 IAL custom-lvct-lightweight-orgs 批量投影） */
    lightweightOrgs?: import("./lightweight-org.ts").LightweightAffiliation[];
    /** 职业／技能专长（独立多值，由人物文档 IAL custom-lv-occupations 批量投影） */
    occupations?: import("./occupations.ts").PersonOccupation[];
    /** 家庭与亲属成员投影（用于全要素搜索与亲属关联命中提示） */
    kinshipMembers?: Array<{
        name: string;
        role: import("./kinship.ts").KinshipRole;
        relationLabel?: string;
        linkedDocId?: string;
        note?: string;
    }>;
    /** 导入自 vCard 且未映射到插件标准字段的扩展属性原文行（有界持久化于 custom-lvct-vcard-rawext，用于回导保真） */
    vcardRawExt?: string[];
}

/** 渲染响应的一行 → 联系人摘要。纯函数，逐单元格容错（缺值/未知字段跳过） */
export function summaryFromRow(row: AvRow, keyToField: Record<string, FieldKey>): ContactSummary {
    const summary: ContactSummary = {
        docId: "",
        itemId: row.id,
        name: "",
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds: [],
    };
    for (const cell of row.cells) {
        const value: AvValue = cell.value;
        if (value.type === "block") {
            summary.docId = value.block?.id ?? "";
            summary.name = value.block?.content ?? "";
            continue;
        }
        const field = keyToField[value.keyID];
        if (!field) continue;
        switch (field) {
            case "phone":
                summary.phone = value.phone?.content ?? "";
                break;
            case "email":
                summary.email = value.email?.content ?? "";
                break;
            case "wechat":
                summary.wechat = value.text?.content ?? "";
                break;
            case "website":
                summary.website = value.url?.content ?? "";
                break;
            case "birthday":
                summary.birthday = value.date?.isNotEmpty === false ? "" : msToBirthday(value.date?.content);
                break;
            case "lunarBirthday":
                summary.isLunar = value.checkbox?.checked === true;
                break;
            case "group":
                summary.group = value.mSelect?.[0]?.content ?? "";
                break;
            case "tags":
                summary.tags = (value.mSelect ?? []).map((option) => option.content);
                break;
            case "related":
                summary.relatedItemIds = value.relation?.blockIDs ?? [];
                break;
        }
    }
    return summary;
}
