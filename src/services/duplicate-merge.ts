/**
 * E-31 重复人物字段级合并落地与实体关联迁移服务（Duplicate Merge Service）
 * 执行主次人物字段写回、次人物自管数据无损迁移至主人物、次人物移入回收站安全缓冲并解绑。
 */

import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model.ts";
import { formatLunarBirthdayAttr, LUNAR_BIRTHDAY_ATTR, type ContactDraft } from "../domain/person.ts";
import {
    resolveMergePlan,
    validateMergePlan,
    type ContactMergePlan,
    type MergeAuditSnapshot,
} from "../domain/duplicate-merge.ts";
import { writeDraftCells } from "./contacts.ts";
import { getRoster, invalidateRoster } from "./roster.ts";
import { enrichContactProfiles } from "./people-profiles.ts";
import { addRelation } from "./relations.ts";
import { removeContactToTrash } from "./trash-removal.ts";
import { loadTrashStoreStrict } from "../data/trash.ts";
import { addTrashEntries, createTrashEntry } from "../domain/trash.ts";
import { emitDataChanged } from "../libs/data-events.ts";
import { saveJsonVerified, withStoreLock } from "../data/storage.ts";
import { withDocLock } from "../libs/lv-notice-kit.ts";
import { INTERACTION_STORAGE_KEY, loadInteractionStoreStrict } from "../data/interactions.ts";
import { FOLLOW_UP_STORAGE_KEY, loadFollowUpStoreStrict } from "../data/followups.ts";
import { TOPICS_STORAGE_KEY, loadTopicsStoreStrict } from "../data/topics.ts";
import { GIFT_IDEAS_STORAGE_KEY, loadGiftIdeaStoreStrict } from "../data/gift-ideas.ts";
import { EXCHANGE_STORAGE_KEY } from "../data/exchanges.ts";
import { normalizeExchangeStoreForWrite } from "../domain/exchanges.ts";
import { loadJsonStrict } from "../data/storage.ts";
import { ORG_MEMBERSHIP_STORAGE_KEY, loadOrgMembershipStore } from "../data/org-membership.ts";
import { ANNIVERSARIES_STORAGE_KEY, loadAnniversaryStoreStrict } from "../data/anniversaries.ts";
import { PERSON_PROMISES_STORAGE_KEY, loadPromisesStoreStrict } from "../data/promises.ts";
import { PERSON_KINSHIP_STORAGE_KEY, loadKinshipStoreStrict } from "../data/kinship.ts";
import type { KinshipMemberItem } from "../domain/kinship.ts";
import { PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, loadSocialPreferencesStoreStrict } from "../data/social-preferences.ts";
import { PERSON_SCRATCHPAD_STORAGE_KEY, loadScratchpadStoreStrict } from "../data/person-scratchpad.ts";
import { ITINERARIES_STORAGE_KEY, loadItinerariesStoreStrict } from "../data/itineraries.ts";
import { PERSON_PROJECTS_STORAGE_KEY, loadPersonProjectsStoreStrict } from "../data/projects.ts";
import { CADENCE_STORAGE_KEY, loadCadenceMapStrict } from "../data/cadences.ts";
import { PERSON_LIFECYCLE_STORAGE_KEY, loadLifecycleStoreStrict } from "../data/lifecycle-stage.ts";
import { PERSON_ALIAS_STORAGE_KEY, loadPersonAliasStore } from "../data/person-aliases.ts";
import { PERSON_ORIGIN_STORAGE_KEY, loadPersonOriginStoreStrict } from "../data/person-origins.ts";
import { RELATIONSHIP_LABEL_STORAGE_KEY, loadRelationshipLabelStore } from "../data/person-relationship-labels.ts";
import { OCCASIONS_STORAGE_KEY, loadOccasionStoreStrict } from "../data/occasions.ts";
import { setBlockAttrs } from "../api/blocks.ts";
import { queryBlockIal } from "../api/sql-coalescer.ts";
import { organizationIalAttributes } from "../domain/organization-operations.ts";
import { readMediaAttributesFromIal } from "../domain/media-reference.ts";
import { normalizeChannels, type ContactChannel } from "../domain/person-channels.ts";
import { normalizePhoneKey } from "../domain/duplicate-check.ts";
import {
    LEGACY_LOCATIONS_ATTR,
    LOCATIONS_ATTR,
    normalizeContactLocations,
    parseContactLocationsAttr,
    serializeContactLocationsAttr,
    type ContactLocations,
} from "../domain/china-regions.ts";
import { channelsSectionMarkdown, computeManagedSectionHash, loadChannelsFromDoc, loadPersonFactsFromDoc, updatePersonFacts, syncChannelsDocSection, syncFullPersonDocument, loadLightweightOrgsFromDoc, lightweightOrgsSectionMarkdown, syncLightweightOrgsDocSection } from "./doc-section.ts";
import { loadPersonFields, savePersonFields } from "./person-fields.ts";
import {
    MAX_OCCUPATIONS,
    OCCUPATIONS_ATTR,
    occupationKey,
    parseOccupationsAttr,
    serializeOccupationsAttr,
} from "../domain/occupations.ts";
import { syncOrganizationDocSection } from "./org-dossier.ts";
import { syncPersonOrgLinksSection } from "./org.ts";
import {
    LIGHTWEIGHT_ORGS_ATTR,
    MAX_LIGHTWEIGHT_ORGS,
    parseLightweightOrgsAttr,
    serializeLightweightOrgsAttr,
    type LightweightAffiliation,
} from "../domain/lightweight-org.ts";
import { loadPersonNote, savePersonNote } from "./person-note.ts";
import { MAX_PERSON_NOTE_LENGTH } from "../domain/person-note.ts";
import { migrateRelationEdgeMetaForMerge } from "./relation-meta.ts";
import { REMINDER_DISMISSALS_STORAGE_KEY } from "../data/reminder-dismissals.ts";
import { normalizeDismissalStoreForWrite, reminderDismissalKey } from "../domain/reminder-dismissals.ts";
import { REGISTRY_STORAGE_KEY } from "../data/registry.ts";
import { normalizeRegistryStoreForWrite } from "../domain/registry.ts";
import {
    attachMergeRollbackReport,
    captureContactMergeSnapshot,
    finishMergeSnapshotFailure,
    markMergeSnapshotCommitted,
    rollbackMergeSnapshot,
} from "./merge-snapshot.ts";

export interface ExecuteMergeResult {
    primaryDocId: string;
    secondaryDocId: string;
    mergedDraft: ContactDraft;
    auditSnapshot: MergeAuditSnapshot;
    /** 合并前快照日志 id：7 天内在设置页「合并撤销」可恢复（失败自动回滚时仍留档）。 */
    snapshotId: string;
    /** 快照可撤销截止时间（合并前 7 天，epoch ms）。 */
    undoExpiresAt: number;
    migrated: {
        interactions: number;
        followUps: number;
        topics: number;
        giftIdeas: number;
        exchanges: number;
        memberships: number;
        anniversaries: number;
        promises: number;
        kinships: number;
        preferences: number;
        scratchpads: number;
        itineraries: number;
        projects: number;
        cadences: number;
        lifecycle: number;
        aliases: number;
        origins: number;
        relationshipLabels: number;
        occasions: number;
        channels: number;
        locations: number;
        facts: number;
        personFields: number;
        occupations: number;
        avatar: number;
        businessCard: number;
        lightweightOrgs: number;
        personNote: number;
        relationMeta: number;
        reminderDismissals: number;
        registry: number;
    };
    /** 回收站之后的文档投影/重读告警（不阻断已完成的数据迁移）。 */
    warnings: string[];
}

export interface MergeStepFailure {
    step: string;
    label: string;
    message: string;
}

/** 局部迁移失败汇总：显式上抛，且不把次人物移入回收站。 */
const MERGE_MIGRATED_LABELS: Record<keyof ExecuteMergeResult["migrated"], string> = {
    interactions: "互动事件",
    followUps: "跟进事项",
    topics: "谈资备忘",
    giftIdeas: "礼物点子",
    exchanges: "人情往来",
    memberships: "组织归属",
    anniversaries: "重要纪念日",
    promises: "双向承诺",
    kinships: "亲属谱系",
    preferences: "社交偏好",
    scratchpads: "便签速记",
    itineraries: "行程计划",
    projects: "协作项目",
    cadences: "联系节奏",
    lifecycle: "交往生命周期",
    aliases: "人物别名",
    origins: "初识溯源",
    relationshipLabels: "关系称谓",
    occasions: "群体活动",
    channels: "联系渠道",
    locations: "地点",
    facts: "事实要点",
    personFields: "补充资料",
    occupations: "职业/技能专长",
    avatar: "头像",
    businessCard: "名片",
    lightweightOrgs: "轻量单位与职务",
    personNote: "人物备注",
    relationMeta: "关系边补充信息",
    reminderDismissals: "提醒暂缓",
    registry: "收编时间索引",
};

export class ContactMergeIncompleteError extends Error {
    readonly failures: MergeStepFailure[];
    readonly migrated: ExecuteMergeResult["migrated"];

    constructor(detail: string, failures: MergeStepFailure[], migrated: ExecuteMergeResult["migrated"]) {
        const done = (Object.entries(migrated) as Array<[keyof ExecuteMergeResult["migrated"], number]>)
            .filter(([, count]) => count > 0)
            .map(([key, count]) => `${MERGE_MIGRATED_LABELS[key] ?? key} ${count}`)
            .join("、") || "无";
        super(`局部迁移失败，已中止合并以保护次人物「未移入回收站」：${detail}；已完成迁移：${done}。请核对后重试。`);
        this.name = "ContactMergeIncompleteError";
        this.failures = failures;
        this.migrated = migrated;
    }
}

function mergeErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * 执行定点字段级合并服务：
 * 1. 计划合法性校验（防同文档、防同行、防本人被销毁、防空姓名）；
 * 2. 计算决议 draft 与可逆审计快照；
 * 3. 写回主人物在属性视图（AV）中的字段；
 * 4. 锁内事务化迁移次人物的所有关联自管数据（互动事件、跟进待办、人情往来账本、谈资备忘、礼物点子偏好、组织归属）；
 * 5. 将次人物移入回收站缓冲 30 天，并从主库解绑行（思源人物文档安全保留）；
 * 6. 失效名册缓存并广播变更事件。
 */
export async function executeContactMerge(
    plugin: Plugin,
    settings: ContactsSettings,
    plan: ContactMergePlan,
): Promise<ExecuteMergeResult> {
    return runContactMerge(plugin, settings, plan, { trashSecondary: true });
}

/**
 * 回收站「恢复并合并」/其它已离册人物合并入口：复用同一全量迁移引擎与校验，
 * 但不再把次人物移入回收站或解绑（源文档可能已在归档/回收流程中）。
 */
export async function mergeContactRecords(
    plugin: Plugin,
    settings: ContactsSettings,
    plan: ContactMergePlan,
): Promise<ExecuteMergeResult> {
    return runContactMerge(plugin, settings, plan, { trashSecondary: false });
}

async function runContactMerge(
    plugin: Plugin,
    settings: ContactsSettings,
    plan: ContactMergePlan,
    options: { trashSecondary: boolean },
): Promise<ExecuteMergeResult> {
    const errors = validateMergePlan(plan);
    if (errors.length > 0) {
        throw new Error(`合并计划校验失败：${errors.join("；")}`);
    }

    const { draft, auditSnapshot } = resolveMergePlan(plan);
    const primary = plan.primary;
    const secondary = plan.secondary;

    // 0. 前置校验回收站容量（防止先迁空次人物 20 个存储后在最后移入回收站时抛 TrashCapacityError 造成半合并脏态）
    if (options.trashSecondary && typeof (plugin as any).loadData === "function") {
        const trashStore = await loadTrashStoreStrict(plugin);
        addTrashEntries(trashStore, [createTrashEntry(secondary)], Date.now());
    }

    // 0.5 合并前快照日志（在任何写操作之前落盘；捕获或落盘失败即中止，不产生任何改动）
    const snapshot = await captureContactMergeSnapshot(plugin, { primary, secondary });
    try {
    // 1. 写回主人物属性视图；未完全收敛前严禁迁移数据或解绑删除次人物
    const writeReport = await writeDraftCells(settings, primary.itemId, draft, {
        mode: "edit",
        expected: { docId: primary.docId, itemId: primary.itemId },
    });
    if (!writeReport.complete) {
        const failedDesc = writeReport.unresolved
            .map((u) => `${u.label}（${u.message}）`)
            .join("、") || "部分字段写入未核实";
        throw new Error(`主人物「${primary.name}」资料写入未完成（${failedDesc}），已中止合并以保护次人物「${secondary.name}」`);
    }

    const migrated = {
        interactions: 0,
        followUps: 0,
        topics: 0,
        giftIdeas: 0,
        exchanges: 0,
        memberships: 0,
        anniversaries: 0,
        promises: 0,
        kinships: 0,
        preferences: 0,
        scratchpads: 0,
        itineraries: 0,
        projects: 0,
        cadences: 0,
        lifecycle: 0,
        aliases: 0,
        origins: 0,
        relationshipLabels: 0,
        occasions: 0,
        channels: 0,
        locations: 0,
        facts: 0,
        personFields: 0,
        occupations: 0,
        avatar: 0,
        businessCard: 0,
        lightweightOrgs: 0,
        personNote: 0,
        relationMeta: 0,
        reminderDismissals: 0,
        registry: 0,
    };
    const failures: MergeStepFailure[] = [];
    const warnings: string[] = [];
    const runStep = async (step: string, label: string, task: () => Promise<void>): Promise<void> => {
        try {
            await task();
        } catch (error) {
            failures.push({ step, label, message: mergeErrorMessage(error) });
            console.warn(`[LvContacts] 合并迁移未完成（${label}）：`, error);
        }
    };

    // 2. 迁移互动事件（interaction-events.json）
    await runStep("interactions", "互动事件", () => withStoreLock(INTERACTION_STORAGE_KEY, async () => {
        const store = await loadInteractionStoreStrict(plugin);
        let changed = false;
        for (const event of store.events) {
            if (event.personDocId === secondary.docId) {
                event.personDocId = primary.docId;
                migrated.interactions += 1;
                changed = true;
            }
        }
        if (changed) {
            await saveJsonVerified(plugin, INTERACTION_STORAGE_KEY, store);
        }
    }));

    // 3. 迁移跟进事项（follow-ups.json）
    await runStep("followUps", "跟进事项", () => withStoreLock(FOLLOW_UP_STORAGE_KEY, async () => {
        const store = await loadFollowUpStoreStrict(plugin);
        let changed = false;
        for (const item of store.items) {
            if (item.personDocId === secondary.docId) {
                item.personDocId = primary.docId;
                item.updatedAt = Date.now();
                // 旧人物文档任务块归属已随主次合并失效：清理旧块指针并标记待重新对账同步到主人物文档
                delete item.docBlockId;
                delete item.docSyncBlockId;
                delete item.docMissing;
                item.docSyncPending = true;
                migrated.followUps += 1;
                changed = true;
            }
        }
        if (changed) {
            await saveJsonVerified(plugin, FOLLOW_UP_STORAGE_KEY, store);
        }
    }));

    // 4. 迁移会面谈资与备忘（person-topics.json）
    // 允许合并保留超出常规单人新增上限的去重条目，绝不静默丢失次人物唯一谈资
    await runStep("topics", "谈资备忘", () => withStoreLock(TOPICS_STORAGE_KEY, async () => {
        const store = await loadTopicsStoreStrict(plugin);
        const secondaryTopics = store.topics[secondary.docId];
        if (secondaryTopics && secondaryTopics.length > 0) {
            const primaryList = store.topics[primary.docId] ? [...store.topics[primary.docId]] : [];
            const remainingSecondary: typeof secondaryTopics = [];
            for (const item of secondaryTopics) {
                const isDuplicate = primaryList.some((t) => t.id === item.id || t.text === item.text);
                if (isDuplicate) continue;
                primaryList.push(item);
                migrated.topics += 1;
            }
            if (primaryList.length > 0) {
                store.topics[primary.docId] = primaryList;
            }
            if (remainingSecondary.length === 0) {
                delete store.topics[secondary.docId];
            } else {
                store.topics[secondary.docId] = remainingSecondary;
            }
            await saveJsonVerified(plugin, TOPICS_STORAGE_KEY, store);
        }
    }));

    // 5. 迁移礼物点子与偏好清单（gift-ideas.json）
    // 允许合并保留超出常规单人新增上限的去重条目，绝不静默丢失次人物唯一礼物点子/偏好
    await runStep("giftIdeas", "礼物点子", () => withStoreLock(GIFT_IDEAS_STORAGE_KEY, async () => {
        const store = await loadGiftIdeaStoreStrict(plugin);
        const secondaryIdeas = store.ideas[secondary.docId];
        if (secondaryIdeas && secondaryIdeas.length > 0) {
            const primaryList = store.ideas[primary.docId] ? [...store.ideas[primary.docId]] : [];
            const remainingSecondary: typeof secondaryIdeas = [];
            for (const item of secondaryIdeas) {
                const isDuplicate = primaryList.some((idea) => idea.id === item.id);
                if (isDuplicate) continue;
                primaryList.push({ ...item, personDocId: primary.docId, updatedAt: Date.now() });
                migrated.giftIdeas += 1;
            }
            if (primaryList.length > 0) {
                store.ideas[primary.docId] = primaryList;
            }
            if (remainingSecondary.length === 0) {
                delete store.ideas[secondary.docId];
            } else {
                store.ideas[secondary.docId] = remainingSecondary;
            }
            await saveJsonVerified(plugin, GIFT_IDEAS_STORAGE_KEY, store);
        }
    }));

    // 6. 迁移人情往来账本（exchange-records.json）
    await runStep("exchanges", "人情往来", () => withStoreLock(EXCHANGE_STORAGE_KEY, async () => {
        const raw = await loadJsonStrict(plugin, EXCHANGE_STORAGE_KEY);
        const store = normalizeExchangeStoreForWrite(raw);
        let changed = false;
        for (const record of store.records) {
            if (record.personDocId === secondary.docId) {
                record.personDocId = primary.docId;
                record.updatedAt = Date.now();
                migrated.exchanges += 1;
                changed = true;
            }
        }
        if (changed) {
            await saveJsonVerified(plugin, EXCHANGE_STORAGE_KEY, store);
        }
    }));

    // 7. 迁移组织成员归属（org-membership.json）：若主人物在同组织已存在 active 身份，避免产生重复活跃身份
    const affectedOrgDocIds = new Set<string>();
    await runStep("memberships", "组织归属", () => withStoreLock(ORG_MEMBERSHIP_STORAGE_KEY, async () => {
        const store = await loadOrgMembershipStore(plugin);
        const primaryActiveOrgs = new Set(
            store.memberships
                .filter((m) => m.personDocId === primary.docId && m.status === "active")
                .map((m) => m.orgDocId),
        );
        let changed = false;
        const nextMemberships = [];
        for (const membership of store.memberships) {
            if (membership.personDocId !== secondary.docId) {
                nextMemberships.push(membership);
                continue;
            }
            if (membership.orgDocId) affectedOrgDocIds.add(membership.orgDocId);
            if (membership.status === "active" && primaryActiveOrgs.has(membership.orgDocId)) {
                const duplicateExact = store.memberships.some(
                    (m) => m.personDocId === primary.docId
                        && m.orgDocId === membership.orgDocId
                        && m.status === "active"
                        && m.department === membership.department
                        && m.title === membership.title,
                );
                if (duplicateExact) {
                    changed = true;
                    continue;
                }
                membership.status = "former";
            } else if (membership.status === "active") {
                primaryActiveOrgs.add(membership.orgDocId);
            }
            membership.personDocId = primary.docId;
            migrated.memberships += 1;
            changed = true;
            nextMemberships.push(membership);
        }
        if (changed) {
            store.memberships = nextMemberships;
            await saveJsonVerified(plugin, ORG_MEMBERSHIP_STORAGE_KEY, store);
        }
    }));

    // 8. 迁移纪念日（person-anniversaries.json）
    await runStep("anniversaries", "纪念日", () => withStoreLock(ANNIVERSARIES_STORAGE_KEY, async () => {
        const store = await loadAnniversaryStoreStrict(plugin);
        const secondaryList = store.anniversaries[secondary.docId];
        if (secondaryList && secondaryList.length > 0) {
            const primaryList = store.anniversaries[primary.docId] ? [...store.anniversaries[primary.docId]] : [];
            for (const item of secondaryList) {
                if (!primaryList.some((a) => a.id === item.id || (a.title === item.title && a.date === item.date))) {
                    primaryList.push({ ...item, personDocId: primary.docId, updatedAt: Date.now() });
                    migrated.anniversaries += 1;
                }
            }
            store.anniversaries[primary.docId] = primaryList;
            delete store.anniversaries[secondary.docId];
            await saveJsonVerified(plugin, ANNIVERSARIES_STORAGE_KEY, store);
        }
    }));

    // 9. 迁移信诺承诺（person-promises.json）
    await runStep("promises", "信诺承诺", () => withStoreLock(PERSON_PROMISES_STORAGE_KEY, async () => {
        const store = await loadPromisesStoreStrict(plugin);
        const secondaryPromises = store.promises[secondary.docId];
        if (secondaryPromises && secondaryPromises.length > 0) {
            const primaryList = store.promises[primary.docId] ? [...store.promises[primary.docId]] : [];
            for (const p of secondaryPromises) {
                if (!primaryList.some((item) => item.id === p.id || (item.title === p.title && item.promisedOn === p.promisedOn))) {
                    primaryList.push({ ...p, personDocId: primary.docId, updatedAt: Date.now() });
                    migrated.promises += 1;
                }
            }
            store.promises[primary.docId] = primaryList;
            delete store.promises[secondary.docId];
            await saveJsonVerified(plugin, PERSON_PROMISES_STORAGE_KEY, store);
        }
    }));

    // 10. 迁移家庭与亲属谱系（person-kinship.json）
    await runStep("kinships", "亲属谱系", () => withStoreLock(PERSON_KINSHIP_STORAGE_KEY, async () => {
        const store = await loadKinshipStoreStrict(plugin);
        let changed = false;
        const secondaryKinships = store.kinships[secondary.docId];
        if (secondaryKinships && secondaryKinships.length > 0) {
            const primaryList = store.kinships[primary.docId] ? [...store.kinships[primary.docId]] : [];
            for (const k of secondaryKinships) {
                // 次人物与主人物代表同一人，两实体间的关联或自引用不能迁移为主人物的亲属
                if (k.linkedDocId === primary.docId || k.linkedDocId === secondary.docId) {
                    continue;
                }
                if (!primaryList.some((item) => item.id === k.id || (item.name === k.name && item.role === k.role))) {
                    primaryList.push({ ...k, personDocId: primary.docId });
                    migrated.kinships += 1;
                }
            }
            if (primaryList.length > 0) {
                store.kinships[primary.docId] = primaryList;
            } else {
                delete store.kinships[primary.docId];
            }
            delete store.kinships[secondary.docId];
            changed = true;
        }
        for (const [docId, list] of Object.entries(store.kinships)) {
            const nextList: KinshipMemberItem[] = [];
            const seen = new Set<string>();
            for (const item of list) {
                if (item.linkedDocId === secondary.docId) {
                    if (docId === primary.docId) {
                        // 主人物原本记录了次人物（自己与自己的关系），合并后直接剔除
                        changed = true;
                        continue;
                    }
                    item.linkedDocId = primary.docId;
                    changed = true;
                }
                // 剔除任何人物指向自身的自引用关系
                if (item.linkedDocId && item.linkedDocId === docId) {
                    changed = true;
                    continue;
                }
                // 去重：同一列表中指向同一个 linkedDocId 且 role 相同的冗余项
                const dedupeKey = item.linkedDocId ? `${item.role}:${item.linkedDocId}` : `${item.role}:${item.name}`;
                if (seen.has(dedupeKey)) {
                    changed = true;
                    continue;
                }
                seen.add(dedupeKey);
                nextList.push(item);
            }
            if (nextList.length > 0) {
                store.kinships[docId] = nextList;
            } else {
                delete store.kinships[docId];
                changed = true;
            }
        }
        if (changed) {
            await saveJsonVerified(plugin, PERSON_KINSHIP_STORAGE_KEY, store);
        }
    }));

    // 11. 迁移社交偏好与忌口档案（person-social-preferences.json）
    await runStep("preferences", "社交偏好", () => withStoreLock(PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, async () => {
        const store = await loadSocialPreferencesStoreStrict(plugin);
        const secondaryPrefs = store.preferences[secondary.docId];
        if (secondaryPrefs && secondaryPrefs.length > 0) {
            const primaryList = store.preferences[primary.docId] ? [...store.preferences[primary.docId]] : [];
            for (const p of secondaryPrefs) {
                if (!primaryList.some((item) => item.id === p.id || (item.category === p.category && item.content === p.content))) {
                    primaryList.push({ ...p, personDocId: primary.docId, updatedAt: Date.now() });
                    migrated.preferences += 1;
                }
            }
            store.preferences[primary.docId] = primaryList;
            delete store.preferences[secondary.docId];
            await saveJsonVerified(plugin, PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, store);
        }
    }));

    // 12. 迁移便签速记（person-scratchpads.json）
    await runStep("scratchpads", "便签速记", () => withStoreLock(PERSON_SCRATCHPAD_STORAGE_KEY, async () => {
        const store = await loadScratchpadStoreStrict(plugin);
        const secondaryNotes = store.notes[secondary.docId];
        if (secondaryNotes && secondaryNotes.length > 0) {
            const primaryList = store.notes[primary.docId] ? [...store.notes[primary.docId]] : [];
            for (const n of secondaryNotes) {
                if (!primaryList.some((item) => item.id === n.id)) {
                    primaryList.push({ ...n, personDocId: primary.docId, updatedAt: Date.now() });
                    migrated.scratchpads += 1;
                }
            }
            store.notes[primary.docId] = primaryList;
            delete store.notes[secondary.docId];
            await saveJsonVerified(plugin, PERSON_SCRATCHPAD_STORAGE_KEY, store);
        }
    }));

    // 13. 迁移行程计划（person-itineraries.json）
    await runStep("itineraries", "行程计划", () => withStoreLock(ITINERARIES_STORAGE_KEY, async () => {
        const store = await loadItinerariesStoreStrict(plugin);
        const secondaryItns = store.itineraries[secondary.docId];
        if (secondaryItns && secondaryItns.length > 0) {
            const primaryList = store.itineraries[primary.docId] ? [...store.itineraries[primary.docId]] : [];
            for (const itn of secondaryItns) {
                if (!primaryList.some((item) => item.id === itn.id)) {
                    primaryList.push({ ...itn, personDocId: primary.docId, updatedAt: Date.now() });
                    migrated.itineraries += 1;
                }
            }
            store.itineraries[primary.docId] = primaryList;
            delete store.itineraries[secondary.docId];
            await saveJsonVerified(plugin, ITINERARIES_STORAGE_KEY, store);
        }
    }));

    // 14. 迁移项目协作（person-projects.json）
    await runStep("projects", "项目协作", () => withStoreLock(PERSON_PROJECTS_STORAGE_KEY, async () => {
        const store = await loadPersonProjectsStoreStrict(plugin);
        const secondaryProjs = store.projects[secondary.docId];
        let changed = false;
        if (secondaryProjs && secondaryProjs.length > 0) {
            const primaryList = store.projects[primary.docId] ? [...store.projects[primary.docId]] : [];
            for (const proj of secondaryProjs) {
                if (!primaryList.some((item) => item.id === proj.id || item.title === proj.title)) {
                    primaryList.push({ ...proj, personDocId: primary.docId, updatedAt: Date.now() });
                    migrated.projects += 1;
                }
            }
            if (primaryList.length > 0) {
                store.projects[primary.docId] = primaryList;
                if (store.deletedAll) {
                    delete store.deletedAll[primary.docId];
                    if (Object.keys(store.deletedAll).length === 0) delete store.deletedAll;
                }
            }
            delete store.projects[secondary.docId];
            changed = true;
        }
        if (store.deletedAll?.[secondary.docId]) {
            delete store.deletedAll[secondary.docId];
            if (Object.keys(store.deletedAll).length === 0) delete store.deletedAll;
            changed = true;
        }
        if (store.docSyncPending?.[secondary.docId]) {
            delete store.docSyncPending[secondary.docId];
            if (Object.keys(store.docSyncPending).length === 0) delete store.docSyncPending;
            changed = true;
        }
        if (changed) {
            await saveJsonVerified(plugin, PERSON_PROJECTS_STORAGE_KEY, store);
        }
    }));

    // 15. 迁移联系节奏（person-cadences.json）
    await runStep("cadences", "联系节奏", () => withStoreLock(CADENCE_STORAGE_KEY, async () => {
        const store = await loadCadenceMapStrict(plugin);
        if (store[secondary.docId]) {
            if (!store[primary.docId]) {
                store[primary.docId] = store[secondary.docId];
                migrated.cadences += 1;
            }
            delete store[secondary.docId];
            await saveJsonVerified(plugin, CADENCE_STORAGE_KEY, {
                schemaVersion: 1,
                cadences: Object.keys(store).length > 0 ? store : {},
            });
        }
    }));

    // 16. 迁移交往生命周期（person-lifecycle-stage.json）
    await runStep("lifecycle", "交往生命周期", () => withStoreLock(PERSON_LIFECYCLE_STORAGE_KEY, async () => {
        const store = await loadLifecycleStoreStrict(plugin);
        const secondaryRecord = store.records[secondary.docId];
        if (secondaryRecord) {
            const primaryRecord = store.records[primary.docId];
            if (!primaryRecord) {
                store.records[primary.docId] = {
                    ...secondaryRecord,
                    personDocId: primary.docId,
                    updatedAt: Date.now(),
                };
                migrated.lifecycle += 1;
            } else {
                primaryRecord.history.push(...secondaryRecord.history);
                primaryRecord.updatedAt = Date.now();
                migrated.lifecycle += 1;
            }
            delete store.records[secondary.docId];
            await saveJsonVerified(plugin, PERSON_LIFECYCLE_STORAGE_KEY, store);
        }
    }));

    // 17. 迁移别名（person-aliases.json）
    await runStep("aliases", "别名", () => withStoreLock(PERSON_ALIAS_STORAGE_KEY, async () => {
        const store = await loadPersonAliasStore(plugin);
        let changed = false;
        for (const alias of store.aliases) {
            if (alias.personDocId === secondary.docId) {
                alias.personDocId = primary.docId;
                alias.updatedAt = Date.now();
                migrated.aliases += 1;
                changed = true;
            }
        }
        if (changed) {
            await saveJsonVerified(plugin, PERSON_ALIAS_STORAGE_KEY, store);
            try {
                const primaryAliases = store.aliases
                    .filter((a) => a.personDocId === primary.docId)
                    .map((a) => a.alias.trim())
                    .filter(Boolean);
                await setBlockAttrs(primary.docId, { alias: primaryAliases.join(",") });
            } catch (err) {
                failures.push({ step: "aliases", label: "人物别名", message: mergeErrorMessage(err) });
                console.warn("[LvContacts] 合并别名同步至主文档原生属性失败", err);
            }
        }
    }));

    // 18. 迁移初识溯源与引荐人链路（person-origins.json）
    await runStep("origins", "初识溯源", () => withStoreLock(PERSON_ORIGIN_STORAGE_KEY, async () => {
        const store = await loadPersonOriginStoreStrict(plugin);
        let changed = false;
        const secondaryOrigin = store.origins[secondary.docId];
        if (secondaryOrigin) {
            const primaryOrigin = store.origins[primary.docId];
            const safeIntroducer = secondaryOrigin.introducedByDocId === primary.docId
                ? undefined
                : secondaryOrigin.introducedByDocId;
            if (!primaryOrigin) {
                if (secondaryOrigin.metAt || safeIntroducer || secondaryOrigin.preferences) {
                    store.origins[primary.docId] = {
                        personDocId: primary.docId,
                        metAt: secondaryOrigin.metAt,
                        introducedByDocId: safeIntroducer,
                        preferences: secondaryOrigin.preferences,
                        createdAt: secondaryOrigin.createdAt ?? Date.now(),
                        updatedAt: Date.now(),
                    };
                    migrated.origins += 1;
                }
            } else {
                const nextMetAt = primaryOrigin.metAt || secondaryOrigin.metAt;
                const nextIntroducer = primaryOrigin.introducedByDocId || safeIntroducer;
                const nextPrefs = primaryOrigin.preferences || secondaryOrigin.preferences;
                if (
                    nextMetAt !== primaryOrigin.metAt ||
                    nextIntroducer !== primaryOrigin.introducedByDocId ||
                    nextPrefs !== primaryOrigin.preferences
                ) {
                    store.origins[primary.docId] = {
                        ...primaryOrigin,
                        metAt: nextMetAt,
                        introducedByDocId: nextIntroducer,
                        preferences: nextPrefs,
                        updatedAt: Date.now(),
                    };
                    migrated.origins += 1;
                }
            }
            delete store.origins[secondary.docId];
            changed = true;
        }
        for (const [docId, entry] of Object.entries(store.origins)) {
            if (entry.introducedByDocId === secondary.docId) {
                entry.introducedByDocId = docId === primary.docId ? undefined : primary.docId;
                entry.updatedAt = Date.now();
                changed = true;
            }
        }
        if (changed) {
            await saveJsonVerified(plugin, PERSON_ORIGIN_STORAGE_KEY, store);
        }
    }));

    // 19. 迁移与我的关系称谓（person-relationship-labels.json）
    await runStep("relationshipLabels", "关系称谓", () => withStoreLock(RELATIONSHIP_LABEL_STORAGE_KEY, async () => {
        const store = await loadRelationshipLabelStore(plugin);
        const secondaryRecords = store.labels.filter((r) => r.personDocId === secondary.docId);
        if (secondaryRecords.length > 0) {
            const nextLabels = store.labels.filter((r) => r.personDocId !== secondary.docId);
            for (const secRec of secondaryRecords) {
                const priRec = nextLabels.find(
                    (r) => r.selfDocId === secRec.selfDocId && r.personDocId === primary.docId,
                );
                if (!priRec) {
                    nextLabels.push({
                        ...secRec,
                        personDocId: primary.docId,
                        updatedAt: Date.now(),
                    });
                    migrated.relationshipLabels += 1;
                } else {
                    const mergedSet = new Set([...priRec.labels, ...secRec.labels]);
                    if (mergedSet.size > priRec.labels.length) {
                        priRec.labels = [...mergedSet];
                        priRec.updatedAt = Date.now();
                        migrated.relationshipLabels += 1;
                    }
                }
            }
            await saveJsonVerified(plugin, RELATIONSHIP_LABEL_STORAGE_KEY, {
                schemaVersion: 1,
                labels: nextLabels,
            });
        }
    }));

    // 20. 迁移群体活动与场合出席人（occasions.json）
    await runStep("occasions", "群体活动", () => withStoreLock(OCCASIONS_STORAGE_KEY, async () => {
        const store = await loadOccasionStoreStrict(plugin);
        let changed = false;
        for (const occ of store.occasions) {
            if (occ.attendees.some((a) => a.personDocId === secondary.docId)) {
                const seen = new Set<string>();
                const nextAttendees = [];
                for (const att of occ.attendees) {
                    const targetId = att.personDocId === secondary.docId ? primary.docId : att.personDocId;
                    if (seen.has(targetId)) continue;
                    seen.add(targetId);
                    nextAttendees.push(
                        att.personDocId === secondary.docId
                            ? { ...att, personDocId: primary.docId, name: draft.name || primary.name }
                            : att,
                    );
                }
                occ.attendees = nextAttendees;
                occ.updatedAt = Date.now();
                migrated.occasions += 1;
                changed = true;
            }
        }
        if (changed) {
            await saveJsonVerified(plugin, OCCASIONS_STORAGE_KEY, store);
        }
    }));

    // 20.5 迁移次人物在 AV 中的双向关联到主人物（避免解绑次人物后第三方丢失这段关系）
    await runStep("relations", "AV 双向关联", async () => {
        invalidateRoster();
        const roster = await getRoster(settings);
        const freshPrimary = roster.find((p) => p.itemId === primary.itemId) ?? primary;
        const freshSecondary = roster.find((p) => p.itemId === secondary.itemId) ?? secondary;
        const existingPrimaryLinks = new Set(freshPrimary.relatedItemIds ?? []);
        const relatedOthers = roster.filter(
            (other) => other.docId !== primary.docId && other.docId !== secondary.docId
                && other.itemId !== primary.itemId && other.itemId !== secondary.itemId
                && !existingPrimaryLinks.has(other.itemId)
                && ((freshSecondary.relatedItemIds ?? []).includes(other.itemId)
                    || (other.relatedItemIds ?? []).includes(secondary.itemId)),
        );
        for (const other of relatedOthers) {
            const report = await addRelation(settings, freshPrimary, other);
            const failedProjections = report.projections.filter((entry) => entry.status !== "applied");
            if (failedProjections.length > 0) {
                const detail = failedProjections.map((entry) => `${entry.docId}（${entry.message ?? entry.status}）`).join("、");
                warnings.push(`关联区块同步未完成（可重试）：${detail}`);
                console.warn("[LvContacts] 合并后关联区块同步未完成:", detail);
            }
        }
    });

    // 20.6 迁移次人物文档与 IAL 级资产（多渠道、常住地/籍贯、职业/技能、事实要点、补充资料、头像、名片、农历生日）
    let mergedChannelsForDocSync: ContactChannel[] | null = null;
    let mergedLocationsForDocSync: ContactLocations | null = null;
    let mergedLightweightOrgsForDocSync: LightweightAffiliation[] | null = null;
    let approvedChannelsHash: string | undefined;
    let approvedLightweightOrgsHash: string | undefined;
    let legacyChannelsForDocSync: ContactChannel[] | null = null;
    await runStep("docAssets", "文档 IAL 资产", async () => {
        const decodeChannels = (ialStr: string | null | undefined): ContactChannel[] => {
            if (!ialStr) return [];
            let attrs: Record<string, string> = {};
            try { attrs = organizationIalAttributes(ialStr); } catch {}
            const raw = attrs["custom-lvct-channels"]
                ?? ialStr.match(/custom-lvct-channels="([^"]*)"/)?.[1]?.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
            if (!raw) return [];
            try { return normalizeChannels(JSON.parse(decodeURIComponent(raw))); } catch {}
            try { return normalizeChannels(JSON.parse(raw)); } catch {}
            return [];
        };
        const decodeLocations = (ialStr: string | null | undefined): ContactLocations => {
            if (!ialStr) return {};
            let attrs: Record<string, string> = {};
            try { attrs = organizationIalAttributes(ialStr); } catch {}
            const raw = attrs[LOCATIONS_ATTR] || attrs[LEGACY_LOCATIONS_ATTR]
                || ialStr.match(new RegExp(`${LOCATIONS_ATTR}="([^"]*)"`))?.[1]
                || ialStr.match(new RegExp(`${LEGACY_LOCATIONS_ATTR}="([^"]*)"`))?.[1];
            return raw ? parseContactLocationsAttr(raw.replace(/&quot;/g, '"').replace(/&amp;/g, "&")) : {};
        };
        const parseAttrs = (ialStr: string | null | undefined): Record<string, string> => {
            if (!ialStr) return {};
            try { return organizationIalAttributes(ialStr); } catch { return readMediaAttributesFromIal(ialStr); }
        };

        const [priIal, secIal] = await Promise.all([
            queryBlockIal(primary.docId),
            queryBlockIal(secondary.docId),
        ]);
        const priAttrs = parseAttrs(priIal);
        const secAttrs = parseAttrs(secIal);

        let priChannels = decodeChannels(priIal);
        if (priChannels.length === 0) {
            priChannels = await loadChannelsFromDoc(primary.docId).catch(() => []);
        }
        let secChannels = decodeChannels(secIal);
        if (secChannels.length === 0) {
            secChannels = await loadChannelsFromDoc(secondary.docId).catch(() => []);
        }
        // 将次人物的 AV 主手机号/微信/邮箱/网址也视为可迁移渠道，避免仅存在 AV 字段的副信息丢失
        const secSynthetic: ContactChannel[] = [...secChannels];
        if (secondary.phone?.trim()) secSynthetic.push({ id: "sec-av-phone", type: "phone", label: "手机", value: secondary.phone.trim() });
        if (secondary.wechat?.trim()) secSynthetic.push({ id: "sec-av-wechat", type: "wechat", label: "微信", value: secondary.wechat.trim() });
        if (secondary.email?.trim()) secSynthetic.push({ id: "sec-av-email", type: "email", label: "邮箱", value: secondary.email.trim() });
        if (secondary.website?.trim()) secSynthetic.push({ id: "sec-av-web", type: "social", label: "个人网站", value: secondary.website.trim() });

        const channelDedupeKey = (ch: ContactChannel): string => {
            if (ch.type === "phone" || ch.type === "landline") {
                const nk = normalizePhoneKey(ch.value);
                return `phone:${nk || ch.value.trim().toLowerCase()}`;
            }
            return `${ch.type}:${ch.value.trim().toLowerCase()}`;
        };
        const seenChannelKeys = new Set<string>(priChannels.map(channelDedupeKey));
        if (draft.phone?.trim()) seenChannelKeys.add(`phone:${normalizePhoneKey(draft.phone) || draft.phone.trim().toLowerCase()}`);
        if (draft.wechat?.trim()) seenChannelKeys.add(`wechat:${draft.wechat.trim().toLowerCase()}`);
        if (draft.email?.trim()) seenChannelKeys.add(`email:${draft.email.trim().toLowerCase()}`);
        if (draft.website?.trim()) seenChannelKeys.add(`social:${draft.website.trim().toLowerCase()}`);

        const mergedChannels = [...priChannels];        for (const ch of secSynthetic) {
            const key = channelDedupeKey(ch);
            if (!seenChannelKeys.has(key)) {
                seenChannelKeys.add(key);
                mergedChannels.push({ ...ch, isPrimary: false });
                migrated.channels += 1;
            }
        }

        const priLocs = decodeLocations(priIal);
        const secLocs = decodeLocations(secIal);
        const nextLocs: ContactLocations = { ...priLocs };
        let locsChanged = false;
        if (!nextLocs.resident && secLocs.resident) {
            nextLocs.resident = secLocs.resident;
            locsChanged = true;
            migrated.locations += 1;
        }
        if (!nextLocs.hometown && secLocs.hometown) {
            nextLocs.hometown = secLocs.hometown;
            locsChanged = true;
            migrated.locations += 1;
        }

        if (priChannels.length > 0) {
            approvedChannelsHash = computeManagedSectionHash(channelsSectionMarkdown(priChannels));
            legacyChannelsForDocSync = priChannels;
        }
        const attrsToWrite: Record<string, string> = {};
        if (migrated.channels > 0) {
            attrsToWrite["custom-lvct-channels"] = encodeURIComponent(JSON.stringify(mergedChannels));
            mergedChannelsForDocSync = mergedChannels;
        }
        if (locsChanged) {
            const serialized = serializeContactLocationsAttr(normalizeContactLocations(nextLocs));
            attrsToWrite[LOCATIONS_ATTR] = serialized;
            attrsToWrite[LEGACY_LOCATIONS_ATTR] = serialized;
            mergedLocationsForDocSync = nextLocs;
        }
        const priAvatar = priAttrs["custom-lvct-avatar"] || primary.avatar || "";
        const secAvatar = secAttrs["custom-lvct-avatar"] || secondary.avatar || "";
        if (!priAvatar && secAvatar) {
            attrsToWrite["custom-lvct-avatar"] = secAvatar;
            attrsToWrite.icon = secAvatar;
            migrated.avatar += 1;
        }
        const priCard = priAttrs["custom-lvct-business-card"] || "";
        const secCard = secAttrs["custom-lvct-business-card"] || "";
        if (!priCard && secCard) {
            attrsToWrite["custom-lvct-business-card"] = secCard;
            migrated.businessCard += 1;
        }
        if (draft.isLunar && draft.birthday) {
            attrsToWrite[LUNAR_BIRTHDAY_ATTR] = formatLunarBirthdayAttr(draft.birthday, true, Boolean(draft.lunarLeap));
        } else if (priAttrs[LUNAR_BIRTHDAY_ATTR]) {
            attrsToWrite[LUNAR_BIRTHDAY_ATTR] = "";
        }
        if (Object.keys(attrsToWrite).length > 0) {
            await withDocLock(primary.docId, async () => {
                await setBlockAttrs(primary.docId, attrsToWrite);
            });
        }
        // 职业／技能专长（custom-lv-occupations）：与 occupations 服务共用 person-occupations 锁，锁内回读最新主人物值再合并
        const secOccupations = parseOccupationsAttr(secAttrs[OCCUPATIONS_ATTR]);
        if (secOccupations.length > 0) {
            await withStoreLock(`person-occupations:${primary.docId}`, async () => {
                let freshPriAttrs: Record<string, string> = priAttrs;
                try {
                    const freshIal = await queryBlockIal(primary.docId);
                    if (freshIal) freshPriAttrs = parseAttrs(freshIal);
                } catch {
                    /* 回读失败沿用已解析主人物属性，仍受锁保护 */
                }
                const priOccupations = parseOccupationsAttr(freshPriAttrs[OCCUPATIONS_ATTR]);
                const seenOccupationKeys = new Set(priOccupations.map((item) => occupationKey(item.kind, item.name)));
                const mergedOccupations = [...priOccupations];
                let addedOccupations = 0;
                let overflowOccupations = 0;
                for (const item of secOccupations) {
                    const key = occupationKey(item.kind, item.name);
                    if (seenOccupationKeys.has(key)) continue;
                    seenOccupationKeys.add(key);
                    if (mergedOccupations.length >= MAX_OCCUPATIONS) {
                        overflowOccupations += 1;
                        continue;
                    }
                    mergedOccupations.push(item);
                    addedOccupations += 1;
                }
                if (overflowOccupations > 0) {
                    failures.push({
                        step: "occupations",
                        label: "职业／技能专长",
                        message: `合并后超过 ${MAX_OCCUPATIONS} 条上限，仍有 ${overflowOccupations} 条未迁移，请先精简后再合并`,
                    });
                }
                if (addedOccupations > 0) {
                    await withDocLock(primary.docId, async () => {
                        await setBlockAttrs(primary.docId, { [OCCUPATIONS_ATTR]: serializeOccupationsAttr(mergedOccupations) });
                    });
                    migrated.occupations = addedOccupations;
                }
            });
        }
        // 轻量单位与职务（custom-lvct-lightweight-orgs）：主人物优先补齐不重复项，与 lightweight-org 服务共用锁
        const priLightweightRaw = parseLightweightOrgsAttr(priAttrs[LIGHTWEIGHT_ORGS_ATTR]);
        const secLightweightRaw = parseLightweightOrgsAttr(secAttrs[LIGHTWEIGHT_ORGS_ATTR]);
        const priLightweightFallback = priLightweightRaw.length > 0 ? priLightweightRaw : await loadLightweightOrgsFromDoc(primary.docId).catch(() => [] as LightweightAffiliation[]);
        const secLightweightFallback = secLightweightRaw.length > 0 ? secLightweightRaw : await loadLightweightOrgsFromDoc(secondary.docId).catch(() => [] as LightweightAffiliation[]);
        if (secLightweightFallback.length > 0) {
            await withStoreLock(`lightweight-org:${primary.docId}`, async () => {
                let currentPri = priLightweightFallback;
                try {
                    const freshIal = await queryBlockIal(primary.docId);
                    if (freshIal) {
                        const freshAttrs = parseAttrs(freshIal);
                        const freshList = parseLightweightOrgsAttr(freshAttrs[LIGHTWEIGHT_ORGS_ATTR]);
                        if (freshList.length > 0) currentPri = freshList;
                    }
                } catch {
                    /* 回读失败沿用已解析主人物值，仍受锁保护 */
                }
                if (currentPri.length > 0) {
                    approvedLightweightOrgsHash = computeManagedSectionHash(lightweightOrgsSectionMarkdown(currentPri));
                }
                const lwKey = (item: LightweightAffiliation): string => [
                    String(item.company ?? "").trim().toLowerCase(),
                    String(item.department ?? "").trim().toLowerCase(),
                    String(item.title ?? "").trim().toLowerCase(),
                    String(item.kind ?? "work"),
                ].join("|");
                const seenLw = new Set(currentPri.map(lwKey));
                const mergedLw = [...currentPri];
                let addedLw = 0;
                let overflowLw = 0;
                for (const item of secLightweightFallback) {
                    const key = lwKey(item);
                    if (seenLw.has(key)) continue;
                    seenLw.add(key);
                    if (mergedLw.length >= MAX_LIGHTWEIGHT_ORGS) {
                        overflowLw += 1;
                        continue;
                    }
                    mergedLw.push(item);
                    addedLw += 1;
                }
                if (overflowLw > 0) {
                    failures.push({
                        step: "lightweightOrgs",
                        label: "轻量单位与职务",
                        message: `合并后超过 ${MAX_LIGHTWEIGHT_ORGS} 条上限，仍有 ${overflowLw} 条未迁移，请先精简后再合并`,
                    });
                }
                if (addedLw > 0) {
                    const serialized = serializeLightweightOrgsAttr(mergedLw);
                    await withDocLock(primary.docId, async () => {
                        await setBlockAttrs(primary.docId, { [LIGHTWEIGHT_ORGS_ATTR]: serialized });
                    });
                    mergedLightweightOrgsForDocSync = mergedLw;
                    migrated.lightweightOrgs = addedLw;
                }
            });
        }
        if (mergedChannelsForDocSync) {
            await syncChannelsDocSection(primary.docId, mergedChannelsForDocSync, {
                plugin,
                approvedExistingHash: approvedChannelsHash,
                legacyChannels: legacyChannelsForDocSync ?? undefined,
                strict: true,
            });
        }
        if (mergedLightweightOrgsForDocSync) {
            try {
                await syncLightweightOrgsDocSection(primary.docId, mergedLightweightOrgsForDocSync, {
                    plugin,
                    approvedExistingHash: approvedLightweightOrgsHash,
                });
            } catch (err) {
                // 事实源是 IAL 属性，正文投影失败不阻断合并但显式留告警
                warnings.push(`轻量单位正文投影未同步：${mergeErrorMessage(err)}`);
                console.warn("[LvContacts] 合并后轻量单位正文投影未完成:", err);
            }
        }
    });

    // 20.7 迁移文档事实要点（custom-lvct-facts）：在主档文档锁内与当前事实合并，避免覆盖并发追加
    await runStep("facts", "事实要点", async () => {
        const secFacts = await loadPersonFactsFromDoc(secondary.docId);
        if (secFacts.length > 0) {
            let addedFacts = 0;
            await updatePersonFacts(plugin, primary.docId, (priFacts) => {
                const seenFactKeys = new Set(priFacts.map((f) => `${f.category}:${f.text.trim().toLowerCase()}`));
                const mergedFacts = [...priFacts];
                addedFacts = 0;
                for (const f of secFacts) {
                    const key = `${f.category}:${f.text.trim().toLowerCase()}`;
                    if (!priFacts.some((pf) => pf.id === f.id) && !seenFactKeys.has(key)) {
                        seenFactKeys.add(key);
                        mergedFacts.push(f);
                        addedFacts += 1;
                    }
                }
                return addedFacts > 0 ? mergedFacts : priFacts;
            });
            migrated.facts += addedFacts;
        }
    });

    // 20.8 迁移人物补充资料（custom-lv-person-fields）
    await runStep("personFields", "补充资料", async () => {
        const [priFields, secFields] = await Promise.all([
            loadPersonFields(primary.docId),
            loadPersonFields(secondary.docId),
        ]);
        if (priFields && secFields && secFields.snapshot.items.length > 0) {
            const priItems = [...priFields.snapshot.items];
            const priGroupIdsByLabel = new Map<string, string>();
            for (const item of priItems) {
                if (item.kind === "group") priGroupIdsByLabel.set(item.label.trim().toLowerCase(), item.id);
            }
            const secGroupLabelById = new Map<string, string>();
            for (const item of secFields.snapshot.items) {
                if (item.kind === "group") secGroupLabelById.set(item.id, item.label.trim());
            }
            let addedFields = 0;
            for (const item of secFields.snapshot.items) {
                if (item.kind === "group") {
                    const key = item.label.trim().toLowerCase();
                    if (!priGroupIdsByLabel.has(key)) {
                        priItems.push({ ...item });
                        priGroupIdsByLabel.set(key, item.id);
                        addedFields += 1;
                    }
                } else {
                    const targetParentId = item.parentId
                        ? (priGroupIdsByLabel.get((secGroupLabelById.get(item.parentId) ?? "").toLowerCase()) ?? item.parentId)
                        : undefined;
                    const exists = priItems.some((p) => p.kind === "entry" && p.label.trim() === item.label.trim() && p.value === item.value);
                    if (!exists) {
                        priItems.push({ ...item, ...(targetParentId ? { parentId: targetParentId } : {}) });
                        addedFields += 1;
                    }
                }
            }
            if (addedFields > 0) {
                await savePersonFields(primary.docId, { ...priFields.snapshot, items: priItems }, priFields);
                migrated.personFields += addedFields;
            }
        }
    });

    // 20.9 迁移人物独立备注（custom-lvct-person-note 标记块）：主人物为空则带入；双方都有则追加保留并校验长度上限
    await runStep("personNote", "人物备注", async () => {
        const secNote = await loadPersonNote(secondary.docId);
        if (!secNote) return;
        const priNote = await loadPersonNote(primary.docId);
        if (priNote === secNote || (priNote && priNote.includes(secNote))) return;
        const combined = priNote ? `${priNote}\n\n${secNote}` : secNote;
        if (combined.length > MAX_PERSON_NOTE_LENGTH) {
            throw new Error(`合并后人物备注超过 ${MAX_PERSON_NOTE_LENGTH} 个字符上限，已保留原备注；请先精简次人物备注后再合并`);
        }
        await savePersonNote(primary.docId, combined, priNote);
        migrated.personNote += 1;
    });

    // 20.10 迁移关系边补充信息（relation-edge-meta.json）：端点/引荐人/方向归属重写、键规范化、主人物现状优先
    await runStep("relationMeta", "关系边补充信息", async () => {
        migrated.relationMeta = await migrateRelationEdgeMetaForMerge(plugin, primary.docId, secondary.docId);
    });

    // 20.11 迁移提醒暂缓（reminder-dismissals.json）：主人物已有同类项优先，其余改绑主人物
    await runStep("reminderDismissals", "提醒暂缓", () => withStoreLock(REMINDER_DISMISSALS_STORAGE_KEY, async () => {
        const store = normalizeDismissalStoreForWrite(await loadJsonStrict(plugin, REMINDER_DISMISSALS_STORAGE_KEY));
        const mergeKey = (entry: (typeof store.dismissals)[number]) => reminderDismissalKey({
            personDocId: primary.docId,
            kind: entry.kind,
            anniversaryId: entry.kind === "anniversary" ? entry.anniversaryId : undefined,
        });
        const primaryExisting = new Map(
            store.dismissals.filter((entry) => entry.personDocId === primary.docId).map((entry) => [mergeKey(entry), entry]),
        );
        const next = store.dismissals.filter((entry) => entry.personDocId !== secondary.docId);
        let moved = 0;
        for (const entry of store.dismissals) {
            if (entry.personDocId !== secondary.docId) continue;
            const key = mergeKey(entry);
            if (primaryExisting.has(key)) continue;
            next.push({ ...entry, personDocId: primary.docId });
            primaryExisting.set(key, entry);
            moved += 1;
        }
        // 次级人物独有条目（如双方都有 birthday 时被主人物优先覆盖的次级条目）也必须从存储移除，
        // 否则合并后会留下仍挂在次人物上的孤儿暂缓项。
        if (moved > 0 || next.length !== store.dismissals.length) {
            await saveJsonVerified(plugin, REMINDER_DISMISSALS_STORAGE_KEY, { schemaVersion: 1, dismissals: next });
            migrated.reminderDismissals = moved;
        }
    }));

    // 20.12 迁移收编时间索引（person-registry.json）：保留更早登记日期并把键改为 primaryDocId
    await runStep("registry", "收编时间索引", () => withStoreLock(REGISTRY_STORAGE_KEY, async () => {
        const store = normalizeRegistryStoreForWrite(await loadJsonStrict(plugin, REGISTRY_STORAGE_KEY));
        const secRegisteredAt = store.registeredAt[secondary.docId];
        if (!secRegisteredAt) return;
        const existing = store.registeredAt[primary.docId];
        if (!existing || secRegisteredAt < existing) {
            store.registeredAt[primary.docId] = secRegisteredAt;
        }
        delete store.registeredAt[secondary.docId];
        await saveJsonVerified(plugin, REGISTRY_STORAGE_KEY, { schemaVersion: 1, registeredAt: store.registeredAt });
        migrated.registry += 1;
    }));

    if (failures.length > 0) {
        const detail = failures.map((failure) => `${failure.label}（${failure.message}）`).join("、");
        throw new ContactMergeIncompleteError(detail, failures, migrated);
    }

    // 21. 将次人物移入回收站缓冲 30 天，并从主库解绑（回收站「恢复并合并」入口跳过此步）
    if (options.trashSecondary) {
        await removeContactToTrash(plugin, settings, secondary);
    }

    // 22. 刷新受影响组织文档与主人物文档投影（组织成员双链 + 主人物档案/归属）
    for (const orgDocId of affectedOrgDocIds) {
        try {
            await syncOrganizationDocSection(plugin, orgDocId);
        } catch (err) {
            warnings.push(`组织文档投影 ${orgDocId} 未同步：${mergeErrorMessage(err)}`);
            console.warn("[LvContacts] 合并后组织文档投影未完成:", err);
        }
    }
    if (migrated.memberships > 0 || affectedOrgDocIds.size > 0) {
        try {
            await syncPersonOrgLinksSection(plugin, primary.docId);
        } catch (err) {
            warnings.push(`主人物组织归属投影未同步：${mergeErrorMessage(err)}`);
            console.warn("[LvContacts] 合并后主人物组织归属投影未完成:", err);
        }
    }
    // 合并后按最新名册重读完整人物，显式带上已迁移的 channels/locations，避免随后全量投影把它们写回旧值。
    invalidateRoster();
    let mergedPerson = primary;
    let mergedProfileReady = false;
    try {
        const roster = await getRoster(settings);
        mergedPerson = roster.find((p) => p.docId === primary.docId) ?? primary;
        [mergedPerson] = await enrichContactProfiles([mergedPerson], plugin);
        mergedProfileReady = Boolean(mergedPerson.profile);
    } catch (err) {
        warnings.push(`合并后重读主人物名册未完成：${mergeErrorMessage(err)}`);
        console.warn("[LvContacts] 合并后重读主人物名册未完成，使用合并前快照:", err);
    }
    try {
        await syncFullPersonDocument(plugin, {
            ...mergedPerson,
            ...draft,
            channels: mergedChannelsForDocSync ?? mergedPerson.channels,
            ...(mergedLocationsForDocSync ? { locations: mergedLocationsForDocSync } : {}),
            ...(mergedLightweightOrgsForDocSync ? { lightweightOrgs: mergedLightweightOrgsForDocSync } : {}),
            relatedItemIds: mergedPerson.relatedItemIds,
        }, {
            skipProfile: !mergedProfileReady,
            approvedProfileSnapshot: primary,
            approvedChannelsHash,
            legacyChannels: legacyChannelsForDocSync ?? undefined,
        });
    } catch (err) {
        warnings.push(`主人物文档投影未完成：${mergeErrorMessage(err)}`);
        console.warn("[LvContacts] 合并后主人物文档投影未完成:", err);
    }

    // 9. 失效名册缓存并广播变更
    emitDataChanged({
        topics: ["people", "memberships"],
        docIds: [primary.docId, secondary.docId, ...affectedOrgDocIds],
    });

    const result: ExecuteMergeResult = {
        primaryDocId: primary.docId,
        secondaryDocId: secondary.docId,
        mergedDraft: draft,
        auditSnapshot,
        snapshotId: snapshot.id,
        undoExpiresAt: snapshot.expiresAt,
        migrated,
        warnings,
    };
    try {
        await markMergeSnapshotCommitted(plugin, snapshot.id, warnings);
    } catch (snapshotError) {
        warnings.push(`合并撤销快照状态回写失败：${mergeErrorMessage(snapshotError)}`);
    }
    return result;
    } catch (error) {
        // 任一阶段失败：自动按合并前快照补偿回滚，原错误不丢失并附带 rollback 报告
        const rollback = await rollbackMergeSnapshot(plugin, settings, snapshot).catch((rollbackError) => ({
            ok: false,
            errors: [`自动回滚执行异常：${mergeErrorMessage(rollbackError)}`],
            restoredStores: 0,
            restoredPrimaryAttrs: false,
            restoredSecondaryAttrs: false,
            reboundSecondary: false,
        }));
        try {
            await finishMergeSnapshotFailure(plugin, snapshot.id, error, rollback);
        } catch (snapshotError) {
            console.warn("[LvContacts] 合并失败快照状态回写失败:", snapshotError);
        }
        attachMergeRollbackReport(error, rollback);
        invalidateRoster();
        emitDataChanged({ topics: ["people", "memberships"], docIds: [primary.docId, secondary.docId] });
        throw error;
    }
}
