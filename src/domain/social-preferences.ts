/**
 * 联系人自管社交偏好与交往忌口档案（Personal Social Preferences & Taboos）纯函数域模型。
 * 纯函数：零外部依赖，严格遵守 domain/ 架构约束。
 * 将饮食忌口、茶酒偏好、社交习惯与谈话禁忌雷区进行多维结构化管理，提供红线警示与会前备忘。
 */

export type SocialPreferenceCategory = "dietary" | "beverage" | "habits" | "taboos";

export interface SocialPreferenceCategoryMeta {
    key: SocialPreferenceCategory;
    label: string;
    icon: string;
    placeholder: string;
}

export const PREFERENCE_STORE_VERSION = 1;

export const SOCIAL_PREFERENCE_CATEGORIES: readonly SocialPreferenceCategoryMeta[] = [
    {
        key: "dietary",
        label: "饮食偏好与忌口",
        icon: "🍲",
        placeholder: "如：海鲜过敏、不吃香菜、严格素食、偏好粤菜清淡",
    },
    {
        key: "beverage",
        label: "茶酒咖啡饮品",
        icon: "☕",
        placeholder: "如：喜冰美式不加糖、偏好普洱生茶、不喝高度白酒",
    },
    {
        key: "habits",
        label: "会面与交往习惯",
        icon: "🤝",
        placeholder: "如：喜安静独立包间、讨厌迟到、习惯上午开会直接切题",
    },
    {
        key: "taboos",
        label: "敏感话题与雷区",
        icon: "🚫",
        placeholder: "如：请勿提及前东家纠纷、新业务筹备中暂保密",
    },
];

const CATEGORY_MAP = new Map<SocialPreferenceCategory, SocialPreferenceCategoryMeta>(
    SOCIAL_PREFERENCE_CATEGORIES.map((c) => [c.key, c])
);

export function getCategoryMeta(category: unknown): SocialPreferenceCategoryMeta {
    if (typeof category === "string" && CATEGORY_MAP.has(category as SocialPreferenceCategory)) {
        return CATEGORY_MAP.get(category as SocialPreferenceCategory)!;
    }
    return CATEGORY_MAP.get("dietary")!;
}

export function isValidCategory(val: unknown): val is SocialPreferenceCategory {
    return typeof val === "string" && CATEGORY_MAP.has(val as SocialPreferenceCategory);
}

export interface PersonSocialPreferenceItem {
    id: string; // "spf-xxxx"
    personDocId: string;
    category: SocialPreferenceCategory;
    content: string;
    isTaboo: boolean;
    createdAt: number;
    updatedAt: number;
}

export interface PersonSocialPreferencesStore {
    schemaVersion: 1;
    preferences: Record<string, PersonSocialPreferenceItem[]>;
    /** 单项删除墓碑：跨端/旧备份合并时不得复活（RM4） */
    deletedIds?: string[];
    /** 整人清除墓碑：该人物的旧偏好即使出现在旧备份中也不合并（RM4） */
    deletedAll?: string[];
}

const PERSON_DOC_ID_PATTERN = /^\d{14}-[0-9a-z]{7}$/;

function validDeletedId(value: unknown): value is string {
    return typeof value === "string" && value.trim().length > 0;
}

function validDeletedPerson(value: unknown): value is string {
    return typeof value === "string" && PERSON_DOC_ID_PATTERN.test(value);
}

/** 写前严格读取墓碑：损坏、重复一律拒绝，绝不静默丢弃删除意图。 */
function readTombstonesForWrite(raw: Record<string, unknown>): { deletedIds?: string[]; deletedAll?: string[] } {
    const read = (value: unknown, label: string, valid: (entry: unknown) => entry is string): string[] | undefined => {
        if (value === undefined) return undefined;
        if (!Array.isArray(value) || value.some((entry) => !valid(entry)) || new Set(value).size !== value.length) {
            throw new Error(`社交偏好与忌口存储删除标记损坏（${label}），拒绝覆盖`);
        }
        return [...value];
    };
    return {
        deletedIds: read(raw.deletedIds, "deletedIds", validDeletedId),
        deletedAll: read(raw.deletedAll, "deletedAll", validDeletedPerson),
    };
}

/** 读时宽容：忽略坏墓碑值，保留可核实的删除意图。 */
function readTombstonesForRead(raw: Record<string, unknown>): { deletedIds: string[]; deletedAll: string[] } {
    const ids = Array.isArray(raw.deletedIds) ? raw.deletedIds.filter(validDeletedId) : [];
    const all = Array.isArray(raw.deletedAll) ? raw.deletedAll.filter(validDeletedPerson) : [];
    return { deletedIds: [...new Set(ids)], deletedAll: [...new Set(all)] };
}


export function newSocialPreferenceId(): string {
    return `spf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function emptySocialPreferencesStore(): PersonSocialPreferencesStore {
    return {
        schemaVersion: PREFERENCE_STORE_VERSION,
        preferences: {},
    };
}

function sanitizePreferenceItem(raw: unknown, expectedPersonDocId?: string): PersonSocialPreferenceItem | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;

    const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : newSocialPreferenceId();
    const personDocId = typeof r.personDocId === "string" && r.personDocId.trim()
        ? r.personDocId.trim()
        : expectedPersonDocId || "";
    if (!personDocId) return null;

    const content = typeof r.content === "string" ? r.content.trim() : "";
    if (!content) return null;

    const category: SocialPreferenceCategory = isValidCategory(r.category) ? r.category : "dietary";
    const isTaboo = category === "taboos" ? true : Boolean(r.isTaboo);
    const createdAt = typeof r.createdAt === "number" && r.createdAt > 0 ? r.createdAt : Date.now();
    const updatedAt = typeof r.updatedAt === "number" && r.updatedAt > 0 ? r.updatedAt : Date.now();

    return {
        id,
        personDocId,
        category,
        content,
        isTaboo,
        createdAt,
        updatedAt,
    };
}

export function groupPreferencesByCategory(
    items: readonly PersonSocialPreferenceItem[],
): Record<SocialPreferenceCategory, PersonSocialPreferenceItem[]> {
    const grouped: Record<SocialPreferenceCategory, PersonSocialPreferenceItem[]> = {
        dietary: [],
        beverage: [],
        habits: [],
        taboos: [],
    };
    for (const item of items) {
        if (grouped[item.category]) {
            grouped[item.category].push(item);
        }
    }
    return grouped;
}

export function normalizeSocialPreferencesStore(raw: unknown): PersonSocialPreferencesStore {
    if (!raw || typeof raw !== "object") return emptySocialPreferencesStore();
    const r = raw as Record<string, unknown>;
    const preferences: Record<string, PersonSocialPreferenceItem[]> = {};
    const { deletedIds, deletedAll } = readTombstonesForRead(r);
    const deletedIdSet = new Set(deletedIds);
    const deletedAllSet = new Set(deletedAll);

    if (r.preferences && typeof r.preferences === "object" && !Array.isArray(r.preferences)) {
        for (const [docId, list] of Object.entries(r.preferences as Record<string, unknown>)) {
            if (deletedAllSet.has(docId)) continue;
            if (Array.isArray(list)) {
                const validList: PersonSocialPreferenceItem[] = [];
                for (const item of list) {
                    const sanitized = sanitizePreferenceItem(item, docId);
                    if (sanitized && !deletedIdSet.has(sanitized.id)) validList.push(sanitized);
                }
                if (validList.length > 0) {
                    preferences[docId] = validList;
                }
            }
        }
    }

    return {
        schemaVersion: PREFERENCE_STORE_VERSION,
        preferences,
        ...(deletedIds.length > 0 ? { deletedIds } : {}),
        ...(deletedAll.length > 0 ? { deletedAll } : {}),
    };
}

export function normalizeSocialPreferencesStoreForWrite(raw: unknown): PersonSocialPreferencesStore {
    if (!raw || typeof raw !== "object") return emptySocialPreferencesStore();
    const r = raw as Record<string, unknown>;
    if ("schemaVersion" in r && r.schemaVersion !== PREFERENCE_STORE_VERSION) {
        throw new Error(`社交偏好与忌口存储版本不支持（schemaVersion: ${String(r.schemaVersion)}）`);
    }
    readTombstonesForWrite(r);
    return normalizeSocialPreferencesStore(raw);
}


export function addSocialPreference(
    store: PersonSocialPreferencesStore,
    item: PersonSocialPreferenceItem,
): PersonSocialPreferencesStore {
    const sanitized = sanitizePreferenceItem(item);
    if (!sanitized) throw new Error("偏好或忌口内容不能为空");
    if (store.deletedIds?.includes(sanitized.id)) {
        throw new Error("该偏好已删除，未复活旧记录（删除标记仍保留）");
    }
    if (store.deletedAll?.includes(sanitized.personDocId)) {
        throw new Error("该人物的偏好已整组清除，未复活旧记录（删除标记仍保留）");
    }

    const existingList = store.preferences[sanitized.personDocId] ? [...store.preferences[sanitized.personDocId]] : [];
    const idx = existingList.findIndex((p) => p.id === sanitized.id);
    if (idx >= 0) {
        existingList[idx] = sanitized;
    } else {
        existingList.unshift(sanitized);
    }

    return {
        ...store,
        preferences: {
            ...store.preferences,
            [sanitized.personDocId]: existingList,
        },
    };
}

export function updateSocialPreference(
    store: PersonSocialPreferencesStore,
    personDocId: string,
    prefId: string,
    patch: Partial<Omit<PersonSocialPreferenceItem, "id" | "personDocId" | "createdAt">>,
): PersonSocialPreferencesStore {
    if (!personDocId || !prefId) return store;
    const existingList = store.preferences[personDocId];
    if (!existingList) return store;

    const idx = existingList.findIndex((p) => p.id === prefId);
    if (idx < 0) return store;

    const cur = existingList[idx];
    const category = patch.category ? (isValidCategory(patch.category) ? patch.category : cur.category) : cur.category;
    const isTaboo = category === "taboos" ? true : (patch.isTaboo !== undefined ? patch.isTaboo : cur.isTaboo);

    const updated: PersonSocialPreferenceItem = {
        ...cur,
        ...patch,
        category,
        isTaboo,
        updatedAt: Date.now(),
    };

    const nextList = [...existingList];
    nextList[idx] = updated;

    return {
        ...store,
        preferences: {
            ...store.preferences,
            [personDocId]: nextList,
        },
    };
}

export function removeSocialPreference(
    store: PersonSocialPreferencesStore,
    personDocId: string,
    prefId: string,
): PersonSocialPreferencesStore {
    if (!personDocId || !prefId) return store;
    const existingList = store.preferences[personDocId];
    if (!existingList) return store;

    const filtered = existingList.filter((p) => p.id !== prefId);
    if (filtered.length === existingList.length) return store;
    const updated = { ...store.preferences };
    if (filtered.length > 0) {
        updated[personDocId] = filtered;
    } else {
        delete updated[personDocId];
    }

    return {
        ...store,
        preferences: updated,
        deletedIds: [...new Set([...(store.deletedIds ?? []), prefId])],
    };
}

/** 整人清除偏好并留下 deletedAll 墓碑：之后任何旧备份/另一端的同人偏好都不得合并回来。 */
export function purgePersonSocialPreferencesStore(
    store: PersonSocialPreferencesStore,
    personDocId: string,
): PersonSocialPreferencesStore {
    if (!personDocId) return store;
    const preferences = { ...store.preferences };
    const hadList = personDocId in preferences;
    delete preferences[personDocId];
    const deletedAll = [...new Set([...(store.deletedAll ?? []), personDocId])];
    if (!hadList && (store.deletedAll?.length ?? 0) === deletedAll.length) return store;
    return { ...store, preferences, deletedAll };
}

/** 过滤掉已被墓碑删除的偏好（读回退、文档回填与合并共用）。 */
export function filterDeletedSocialPreferences(
    store: PersonSocialPreferencesStore,
    personDocId: string,
    items: readonly PersonSocialPreferenceItem[],
): PersonSocialPreferenceItem[] {
    if (store.deletedAll?.includes(personDocId)) return [];
    const deletedIds = new Set(store.deletedIds ?? []);
    const seen = new Set<string>();
    const visible: PersonSocialPreferenceItem[] = [];
    for (const item of items) {
        if (item.personDocId !== personDocId || deletedIds.has(item.id) || seen.has(item.id)) continue;
        seen.add(item.id);
        visible.push(item);
    }
    return visible;
}

export interface SocialPreferencesMergeResult {
    store: PersonSocialPreferencesStore;
    merged: number;
    skipped: number;
    removed: number;
    /** 受影响的详情文档（人物 docId），供调用方逐个刷新正文区块。 */
    personDocIds: string[];
}

/**
 * 双端离线合并（纯函数）：墓碑取并集且优先于任何一侧的旧数据；
 * 先把本机被删除项清掉，再只补充本机没有的新项，绝不复活删除项。
 */
export function mergeSocialPreferencesStoreData(
    current: PersonSocialPreferencesStore,
    incoming: PersonSocialPreferencesStore,
): SocialPreferencesMergeResult {
    const deletedIds = [...new Set([...(current.deletedIds ?? []), ...(incoming.deletedIds ?? [])])];
    const deletedAll = [...new Set([...(current.deletedAll ?? []), ...(incoming.deletedAll ?? [])])];
    const deletedIdSet = new Set(deletedIds);
    const deletedAllSet = new Set(deletedAll);
    const touched = new Set<string>();

    const preferences: Record<string, PersonSocialPreferenceItem[]> = {};
    let removed = 0;
    for (const [docId, list] of Object.entries(current.preferences ?? {})) {
        touched.add(docId);
        if (deletedAllSet.has(docId)) {
            removed += list.length;
            continue;
        }
        const kept = list.filter((item) => !deletedIdSet.has(item.id));
        removed += list.length - kept.length;
        if (kept.length > 0) preferences[docId] = kept;
    }

    let merged = 0;
    let skipped = 0;
    for (const [docId, list] of Object.entries(incoming.preferences ?? {})) {
        touched.add(docId);
        if (deletedAllSet.has(docId)) {
            skipped += list.length;
            continue;
        }
        const currentList = preferences[docId] ? [...preferences[docId]] : [];
        for (const item of list) {
            if (deletedIdSet.has(item.id)) {
                skipped += 1;
                continue;
            }
            if (currentList.some((existing) => existing.id === item.id || existing.content === item.content)) {
                skipped += 1;
                continue;
            }
            currentList.push(item);
            merged += 1;
        }
        if (currentList.length > 0) preferences[docId] = currentList;
    }
    for (const docId of deletedAll) touched.add(docId);

    return {
        store: {
            schemaVersion: PREFERENCE_STORE_VERSION,
            preferences,
            ...(deletedIds.length > 0 ? { deletedIds } : {}),
            ...(deletedAll.length > 0 ? { deletedAll } : {}),
        },
        merged,
        skipped,
        removed,
        personDocIds: [...touched],
    };
}


export interface SocialPreferenceMicroTag {
    id: string;
    category: SocialPreferenceCategory;
    icon: string;
    text: string;
    isTaboo: boolean;
}

/**
 * 纯函数：提取高优先级社交偏好与忌口微标签
 * 优先排布红线禁忌（isTaboo），其次排布茶酒咖啡与饮食日常偏好，截取前 maxCount 项
 */
export function extractPreferenceMicroTags(
    items: readonly PersonSocialPreferenceItem[],
    maxCount: number = 4,
): SocialPreferenceMicroTag[] {
    const taboos = items.filter((item) => item.isTaboo || item.category === "taboos");
    const normals = items.filter((item) => !item.isTaboo && item.category !== "taboos");

    const sorted = [...taboos, ...normals];
    const categoryIcons: Record<SocialPreferenceCategory, string> = {
        dietary: "🍲",
        beverage: "☕",
        habits: "🤝",
        taboos: "🚫",
    };

    return sorted.slice(0, maxCount).map((item) => ({
        id: item.id,
        category: item.category,
        icon: item.isTaboo || item.category === "taboos" ? "🚫" : (categoryIcons[item.category] || "📌"),
        text: item.content.trim(),
        isTaboo: item.isTaboo || item.category === "taboos",
    }));
}
