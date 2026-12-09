/** 工作台视图偏好：仅影响界面默认行为，不改变联系人数据库。 */
import { assertSavedViewsLimit, normalizeSavedViews } from "./saved-views.ts";
import type { SavedView } from "./saved-views";

export const VIEW_PREFERENCES_STORAGE_KEY = "view-preferences.json";
export const VIEW_PREFERENCES_VERSION = 1;

/** 品牌头像 data URL 的最大长度（约 1 MB 图片，避免偏好文件被大图拖慢）。 */
export const BRAND_AVATAR_IMAGE_MAX_LENGTH = 1_500_000;
const BRAND_AVATAR_IMAGE_PATTERN = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

import { isPeopleSortMode, type PeopleSortMode } from "./sort-modes.ts";
export type DefaultView = "home" | "people" | "graph" | "orgs";
export type { PeopleSortMode };
/** 联系人默认形态（F02）：卡片 / 表格 */
export type PeopleViewMode = "card" | "table";
/** 表格可选列（F02）。「姓名」是固定列，不参与显隐与排序，恒为首列。
 *  B12 新增「org」虚拟列：值来自成员索引投影（组织名 · 部门），不在数据库 fieldMap 中。 */
export type PeopleTableColumn = "group" | "phone" | "wechat" | "birthday" | "recent" | "tags" | "org" | "school" | "relationship";
/** 图谱数据源模式（B14.5）：relations=关系图（related 边）；native=文档引用图（内核图数据，边=块引用） */
export type GraphViewMode = "relations" | "native";
/** 文档引用图范围（B14.8/B14.4）：self=以本人为中心一度；person=以指定联系人为中心一度；global=全部登记文档 */
export type NativeGraphScope = "self" | "person" | "global";

/** 主题色彩方案预设 */
export type ThemeScheme = "cognac" | "emerald" | "ocean" | "violet" | "amber";

export interface ThemeSchemeMeta {
    id: ThemeScheme;
    label: string;
    brandColor: string;
    accentColor: string;
    description: string;
}

export const THEME_SCHEMES: readonly ThemeSchemeMeta[] = [
    {
        id: "cognac",
        label: "暖干邑橙",
        brandColor: "#EA580C",
        accentColor: "#0284C7",
        description: "爱马仕轻奢暖橙与天青宝珠（默认经典）",
    },
    {
        id: "emerald",
        label: "生机翡翠",
        brandColor: "#059669",
        accentColor: "#D97706",
        description: "清新典雅翡翠绿与温润落叶金",
    },
    {
        id: "ocean",
        label: "深海蔚蓝",
        brandColor: "#2563EB",
        accentColor: "#0D9488",
        description: "现代克制商务蓝与松石青点缀",
    },
    {
        id: "violet",
        label: "极光紫罗兰",
        brandColor: "#7C3AED",
        accentColor: "#DB2777",
        description: "深邃灵动极光紫与绮丽玫瑰",
    },
    {
        id: "amber",
        label: "暗金落叶",
        brandColor: "#D97706",
        accentColor: "#0284C7",
        description: "沉稳内敛琥珀金与天青灵珠",
    },
] as const;

/** 人物详情可选折叠区块键值（E-14 & Wave 2 完整档案 4 分组） */
export type DetailSectionKey =
    | "topics"
    | "projects"
    | "anniversaries"
    | "gifts"
    | "commonOrgs"
    | "notes"
    | "followUps"
    | "exchanges"
    | "facts"
    | "advanced"
    | "identity"
    | "memory"
    | "social"
    | "assets";

export const DETAIL_SECTION_KEYS: readonly DetailSectionKey[] = [
    "topics",
    "projects",
    "anniversaries",
    "gifts",
    "commonOrgs",
    "notes",
    "followUps",
    "exchanges",
    "facts",
    "advanced",
    "identity",
    "memory",
    "social",
    "assets",
] as const;

export type DetailCollapsedSections = Partial<Record<DetailSectionKey, boolean>>;

export function normalizeDetailCollapsedSections(raw: unknown): DetailCollapsedSections {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const record = raw as Record<string, unknown>;
    const result: DetailCollapsedSections = {};
    for (const key of DETAIL_SECTION_KEYS) {
        if (typeof record[key] === "boolean" && record[key] === true) {
            result[key] = true;
        }
    }
    return result;
}

/** 仅接受可内嵌的常见位图，避免把远程资源或任意内容写进偏好。 */
export function isValidBrandAvatarImage(value: unknown): boolean {
    return typeof value === "string"
        && value.length > 0
        && value.length <= BRAND_AVATAR_IMAGE_MAX_LENGTH
        && BRAND_AVATAR_IMAGE_PATTERN.test(value)
        && ((value.slice(value.indexOf(",") + 1).length % 4) === 0);
}

function normalizeBrandAvatarText(value: unknown): string {
    if (typeof value !== "string") return DEFAULT_VIEW_PREFERENCES.brandAvatar;
    const text = Array.from(value.trim()).slice(0, 4).join("");
    return text || DEFAULT_VIEW_PREFERENCES.brandAvatar;
}

/** 表格可选列的展示顺序默认值（常用常驻、次要折叠的排序基础） */
export const PEOPLE_TABLE_COLUMNS: readonly PeopleTableColumn[] = ["group", "phone", "wechat", "birthday", "recent", "tags", "org", "school", "relationship"];

/** 名册卡片可选字段类型（IDEA-06） */
export type PersonCardField = "birthday" | "phone" | "wechat" | "email" | "org" | "recent" | "tags" | "region";
export const PERSON_CARD_FIELDS: readonly PersonCardField[] = ["birthday", "phone", "wechat", "email", "org", "recent", "tags", "region"];
export const DEFAULT_CARD_FIELDS: readonly PersonCardField[] = ["birthday", "phone", "wechat", "email", "org", "recent", "tags"];

export interface ViewPreferences {
    readonly schemaVersion: number;
    readonly revision: number;
    readonly defaultView: DefaultView;
    readonly peopleSort: PeopleSortMode;
    readonly openOnStartup: boolean;
    readonly aiEnabled: boolean;
    readonly birthdayWindowDays: number;
    readonly staleThresholdDays: number;
    readonly peopleView: PeopleViewMode;
    /** 表格可见列（有序）。归一化保证只含可选键、无重复且非空。 */
    readonly tableColumns: PeopleTableColumn[];
    /** 名册卡片可见字段（IDEA-06）：控制名册卡片展示的辅助字段 */
    readonly cardFields: readonly PersonCardField[];
    /** 图谱数据源模式（B14.5）：重开工作台仍使用用户选定模式 */
    readonly graphMode: GraphViewMode;
    /** 文档引用图范围（B14.8）：中心语义与 global 入口，重开保留 */
    readonly nativeScope: NativeGraphScope;
    /** 文档引用图中心人物文档 ID（nativeScope="person" 时生效；失效由加载侧回退本人） */
    readonly nativeCenterDocId: string;
    /** 保存的联系人视图（F04）：规则快照，应用时重新求值 */
    readonly savedViews: readonly SavedView[];
    /** 打开工作台时的关注摘要开关（F08） */
    readonly summaryEnabled: boolean;
    /** 首页今日关注摘要默认折叠偏好（IDEA-05）：true 时默认收起大横幅，留给行动清单更多垂直空间 */
    readonly dashSummaryDefaultCollapsed: boolean;
    /** 摘要「当日不再展示」标记（YYYY-MM-DD）；空串表示未忽略 */
    readonly summaryDismissedOn: string;
    /** C02 收编宽限期（天）：新收编联系人在此期限内不计入「从未互动」提醒；0 = 关闭 */
    readonly reminderGraceDays: number;
    /** 新用户首页快速开始引导是否已关闭。 */
    readonly onboardingDismissed: boolean;
    /** 首页「统计、生日和待联系提醒已排除本人」提示条是否已关闭。 */
    readonly selfExcludedNoticeDismissed: boolean;
    /** 工作台左上角品牌头像文字；仅影响品牌标记，不改变联系人头像。 */
    readonly brandAvatar: string;
    /** 工作台左上角品牌头像图片；仅接受受限 data URL，空串表示使用文字头像。 */
    readonly brandAvatarImage: string;
    /** 人物详情各区块的折叠偏好（E-14）：true 表示折叠，缺省或 false 表示展开 */
    readonly detailCollapsedSections: DetailCollapsedSections;
    /** 人物详情「完整档案」页签：是否自动将有内容模块排前、0 内容空模块沉底收纳（默认 true） */
    readonly autoSortPopulatedSections: boolean;
    /** 星标常用联系人文档 ID 列表（收藏置顶） */
    readonly starredDocIds: readonly string[];
    /** 联系人列表是否将星标常用联系人优先置顶 */
    readonly pinStarredFirst: boolean;
    /** 主题色彩风格偏好 */
    readonly themeScheme: ThemeScheme;
    /** 名片私密信息离席隐私保护盾默认开启偏好（为 false 时不默认遮挡，需要保护的用户可自由开启） */
    readonly privacyShieldEnabled: boolean;
    /** 是否将联系人生日与纪念日主动推送到小驴打卡（能力探测 + 幂等） */
    readonly syncOccasionsToCheckin: boolean;
    /** Phase 2B：是否启用高德地址搜索补全与精准选点（默认彻底关闭，关闭时零外网请求） */
    readonly amapAddressSearchEnabled: boolean;
}

export const DEFAULT_VIEW_PREFERENCES: ViewPreferences = {
    schemaVersion: VIEW_PREFERENCES_VERSION,
    revision: 0,
    defaultView: "home",
    peopleSort: "name",
    openOnStartup: false,
    aiEnabled: true,
    birthdayWindowDays: 30,
    staleThresholdDays: 30,
    peopleView: "card",
    tableColumns: ["group", "phone", "wechat", "birthday", "recent", "tags", "org"],
    cardFields: [...DEFAULT_CARD_FIELDS],
    graphMode: "relations",
    nativeScope: "self",
    nativeCenterDocId: "",
    savedViews: [],
    summaryEnabled: true,
    dashSummaryDefaultCollapsed: false,
    summaryDismissedOn: "",
    reminderGraceDays: 14,
    onboardingDismissed: false,
    selfExcludedNoticeDismissed: false,
    brandAvatar: "驴",
    brandAvatarImage: "",
    detailCollapsedSections: {},
    autoSortPopulatedSections: true,
    starredDocIds: [],
    pinStarredFirst: false,
    themeScheme: "cognac",
    privacyShieldEnabled: false,
    syncOccasionsToCheckin: true,
    amapAddressSearchEnabled: false,
};

/** 设置页数字输入的保存前校验：必须是 0–365 的整数。 */
export function isValidPreferenceDays(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0 && value <= 365;
}

function isDefaultView(value: unknown): value is DefaultView {
    return value === "home" || value === "people" || value === "graph" || value === "orgs";
}

function isPeopleViewMode(value: unknown): value is PeopleViewMode {
    return value === "card" || value === "table";
}

function isGraphViewMode(value: unknown): value is GraphViewMode {
    return value === "relations" || value === "native";
}

function isNativeGraphScope(value: unknown): value is NativeGraphScope {
    return value === "self" || value === "person" || value === "global";
}

function boundedDays(value: unknown, fallback: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
    return Math.max(0, Math.min(365, Math.round(value)));
}

/** 表格列归一化：剔除非法与重复键，保留用户顺序；全部无效时回退全列默认。 */
export function normalizeTableColumns(raw: unknown): PeopleTableColumn[] {
    if (!Array.isArray(raw)) return [...DEFAULT_VIEW_PREFERENCES.tableColumns];
    const seen = new Set<string>();
    const result: PeopleTableColumn[] = [];
    for (const item of raw) {
        if (typeof item !== "string" || !PEOPLE_TABLE_COLUMNS.includes(item as PeopleTableColumn) || seen.has(item)) continue;
        seen.add(item);
        result.push(item as PeopleTableColumn);
    }
    return result.length > 0 ? result : [...DEFAULT_VIEW_PREFERENCES.tableColumns];
}

/** 名册卡片展示字段归一化（IDEA-06）：剔除非法与重复键，保留顺序；非法或空时回退默认字段。 */
export function normalizeCardFields(raw: unknown): readonly PersonCardField[] {
    if (!Array.isArray(raw)) return [...DEFAULT_CARD_FIELDS];
    const allowed = new Set(PERSON_CARD_FIELDS);
    const seen = new Set<string>();
    const result: PersonCardField[] = [];
    for (const item of raw) {
        if (typeof item === "string" && allowed.has(item as PersonCardField) && !seen.has(item)) {
            seen.add(item);
            result.push(item as PersonCardField);
        }
    }
    return result.length > 0 ? result : [...DEFAULT_CARD_FIELDS];
}

export function normalizeViewPreferences(raw: unknown): ViewPreferences {
    if (raw === null || typeof raw !== "object") return DEFAULT_VIEW_PREFERENCES;
    const record = raw as Record<string, unknown>;
    return {
        schemaVersion: VIEW_PREFERENCES_VERSION,
        revision: typeof record.revision === "number" && Number.isSafeInteger(record.revision) && record.revision >= 0 ? record.revision : 0,
        defaultView: isDefaultView(record.defaultView) ? record.defaultView : DEFAULT_VIEW_PREFERENCES.defaultView,
        peopleSort: isPeopleSortMode(record.peopleSort) ? record.peopleSort : DEFAULT_VIEW_PREFERENCES.peopleSort,
        openOnStartup: typeof record.openOnStartup === "boolean" ? record.openOnStartup : DEFAULT_VIEW_PREFERENCES.openOnStartup,
        aiEnabled: typeof record.aiEnabled === "boolean" ? record.aiEnabled : DEFAULT_VIEW_PREFERENCES.aiEnabled,
        birthdayWindowDays: boundedDays(record.birthdayWindowDays, DEFAULT_VIEW_PREFERENCES.birthdayWindowDays),
        staleThresholdDays: boundedDays(record.staleThresholdDays, DEFAULT_VIEW_PREFERENCES.staleThresholdDays),
        peopleView: isPeopleViewMode(record.peopleView) ? record.peopleView : DEFAULT_VIEW_PREFERENCES.peopleView,
        // 旧偏好缺字段取默认；已有值仍逐键校验
        tableColumns: record.tableColumns === undefined ? [...DEFAULT_VIEW_PREFERENCES.tableColumns] : normalizeTableColumns(record.tableColumns),
        cardFields: normalizeCardFields(record.cardFields),
        graphMode: isGraphViewMode(record.graphMode) ? record.graphMode : DEFAULT_VIEW_PREFERENCES.graphMode,
        nativeScope: isNativeGraphScope(record.nativeScope) ? record.nativeScope : DEFAULT_VIEW_PREFERENCES.nativeScope,
        // 中心文档 ID 透传字符串；加载侧按名册校验，失效回退本人
        nativeCenterDocId: typeof record.nativeCenterDocId === "string" ? record.nativeCenterDocId : "",
        // 旧偏好缺字段取空列表；已有值逐条归一化
        savedViews: record.savedViews === undefined ? [] : normalizeSavedViews(record.savedViews),
        summaryEnabled: typeof record.summaryEnabled === "boolean" ? record.summaryEnabled : DEFAULT_VIEW_PREFERENCES.summaryEnabled,
        dashSummaryDefaultCollapsed: typeof record.dashSummaryDefaultCollapsed === "boolean"
            ? record.dashSummaryDefaultCollapsed
            : DEFAULT_VIEW_PREFERENCES.dashSummaryDefaultCollapsed,
        summaryDismissedOn: typeof record.summaryDismissedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.summaryDismissedOn)
            ? record.summaryDismissedOn
            : "",
        reminderGraceDays: clampGraceDays(record.reminderGraceDays),
        onboardingDismissed: typeof record.onboardingDismissed === "boolean"
            ? record.onboardingDismissed
            : DEFAULT_VIEW_PREFERENCES.onboardingDismissed,
        selfExcludedNoticeDismissed: typeof record.selfExcludedNoticeDismissed === "boolean"
            ? record.selfExcludedNoticeDismissed
            : DEFAULT_VIEW_PREFERENCES.selfExcludedNoticeDismissed,
        brandAvatar: normalizeBrandAvatarText(record.brandAvatar),
        brandAvatarImage: isValidBrandAvatarImage(record.brandAvatarImage) ? record.brandAvatarImage as string : "",
        detailCollapsedSections: record.detailCollapsedSections === undefined
            ? DEFAULT_VIEW_PREFERENCES.detailCollapsedSections
            : normalizeDetailCollapsedSections(record.detailCollapsedSections),
        autoSortPopulatedSections: typeof record.autoSortPopulatedSections === "boolean"
            ? record.autoSortPopulatedSections
            : DEFAULT_VIEW_PREFERENCES.autoSortPopulatedSections,
        starredDocIds: normalizeStarredDocIds(record.starredDocIds),
        pinStarredFirst: typeof record.pinStarredFirst === "boolean"
            ? record.pinStarredFirst
            : DEFAULT_VIEW_PREFERENCES.pinStarredFirst,
        themeScheme: isThemeScheme(record.themeScheme) ? record.themeScheme : DEFAULT_VIEW_PREFERENCES.themeScheme,
        privacyShieldEnabled: typeof record.privacyShieldEnabled === "boolean" ? record.privacyShieldEnabled : DEFAULT_VIEW_PREFERENCES.privacyShieldEnabled,
        syncOccasionsToCheckin: typeof record.syncOccasionsToCheckin === "boolean" ? record.syncOccasionsToCheckin : DEFAULT_VIEW_PREFERENCES.syncOccasionsToCheckin,
        // Phase 2B 安全默认：缺字段/脏值一律视为关闭；Key 存设备本地 localStorage，不进入偏好文件。
        amapAddressSearchEnabled: record.amapAddressSearchEnabled === true,
    };
}

function isThemeScheme(value: unknown): value is ThemeScheme {
    return value === "cognac" || value === "emerald" || value === "ocean" || value === "violet" || value === "amber";
}

function normalizeStarredDocIds(raw: unknown): readonly string[] {
    if (!Array.isArray(raw)) return [];
    return Array.from(new Set(raw.filter((id): id is string => typeof id === "string" && id.trim().length > 0)));
}

export function isPersonStarred(preferences: ViewPreferences, docId: string): boolean {
    return preferences.starredDocIds ? preferences.starredDocIds.includes(docId) : false;
}

export function togglePersonStarred(preferences: ViewPreferences, docId: string): ViewPreferences {
    const set = new Set(preferences.starredDocIds || []);
    if (set.has(docId)) {
        set.delete(docId);
    } else {
        set.add(docId);
    }
    return {
        ...preferences,
        starredDocIds: Array.from(set),
    };
}

/** 写入候选不可静默截断保存视图；旧文件的读取仍沿用容错归一化。 */
export function normalizeViewPreferencesForWrite(raw: ViewPreferences): ViewPreferences {
    assertSavedViewsLimit(raw.savedViews);
    return normalizeViewPreferences(raw);
}

/** C02：宽限期 0–365 天，非法/缺省回退 14 */
function clampGraceDays(value: unknown): number {
    if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_VIEW_PREFERENCES.reminderGraceDays;
    return Math.max(0, Math.min(365, Math.round(value)));
}
