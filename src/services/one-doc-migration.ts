/**
 * 老用户存量人脉数据「一人一档」幂等迁移与 30 天安全回滚服务
 */
import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model.ts";
import { clearManagedSectionHash, getManagedSectionHash, loadManagedSectionHashes, restoreManagedSectionHashes } from "../data/section-hashes.ts";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage.ts";
import {
    deleteBlock,
    flushBlockIndex,
    readMarkedBlocks,
    readMarkedBlocksByRoots,
    setBlockAttrs,
    markedBlockContent,
} from "../api/blocks.ts";
import { KernelPermissionError, KernelResponseError } from "../api/client.ts";
import { queryBlockIal, sqlCoalescer } from "../api/sql-coalescer.ts";
import { getRoster, invalidateRoster } from "./roster.ts";
import { loadPersonProjectsStore } from "../data/projects.ts";
import { loadTopicsStore } from "../data/topics.ts";
import { loadGiftIdeaStore } from "../data/gift-ideas.ts";
import { loadScratchpadStore } from "../data/person-scratchpad.ts";
import { loadCadenceMap } from "../data/cadences.ts";
import { loadItinerariesStore } from "../data/itineraries.ts";
import { loadLifecycleStore } from "../data/lifecycle-stage.ts";
import { loadPersonAliasStore } from "../data/person-aliases.ts";
import { loadRelationshipLabelStore } from "../data/person-relationship-labels.ts";
import { loadReminderDismissals } from "../data/reminder-dismissals.ts";
import { loadRegistry } from "../data/registry.ts";
import { loadSelfIdentity } from "../data/self-identity.ts";
import { loadExchangeStore } from "../data/exchanges.ts";
import { loadAnniversaryStore } from "../data/anniversaries.ts";
import { loadSocialPreferencesStore } from "../data/social-preferences.ts";
import { PERSON_SOCIAL_PREFERENCES_STORAGE_KEY } from "../data/social-preferences.ts";
import { loadPromisesStore } from "../data/promises.ts";
import { PERSON_PROMISES_STORAGE_KEY } from "../data/promises.ts";
import { normalizeAliasKey } from "../domain/alias-core.ts";
import { PERSON_PROJECTS_STORAGE_KEY } from "../data/projects.ts";
import { TOPICS_STORAGE_KEY } from "../data/topics.ts";
import { GIFT_IDEAS_STORAGE_KEY } from "../data/gift-ideas.ts";
import { PERSON_SCRATCHPAD_STORAGE_KEY } from "../data/person-scratchpad.ts";
import { CADENCE_STORAGE_KEY } from "../data/cadences.ts";
import { ITINERARIES_STORAGE_KEY } from "../data/itineraries.ts";
import { PERSON_LIFECYCLE_STORAGE_KEY } from "../data/lifecycle-stage.ts";
import { PERSON_ALIAS_STORAGE_KEY } from "../data/person-aliases.ts";
import { RELATIONSHIP_LABEL_STORAGE_KEY } from "../data/person-relationship-labels.ts";
import { REMINDER_DISMISSALS_STORAGE_KEY } from "../data/reminder-dismissals.ts";
import { REGISTRY_STORAGE_KEY } from "../data/registry.ts";
import { EXCHANGE_STORAGE_KEY } from "../data/exchanges.ts";
import { ANNIVERSARIES_STORAGE_KEY } from "../data/anniversaries.ts";
import {
    PROFILE_SECTION_ATTR,
    PROJECTS_SECTION_ATTR,
    TOPICS_SECTION_ATTR,
    GIFT_IDEAS_SECTION_ATTR,
    SCRATCHPAD_SECTION_ATTR,
    CADENCE_SECTION_ATTR,
    ITINERARIES_SECTION_ATTR,
    LIFECYCLE_STAGE_SECTION_ATTR,
    ALIASES_SECTION_ATTR,
    RELATIONSHIP_LABELS_SECTION_ATTR,
    REMINDER_DISMISSALS_SECTION_ATTR,
    REGISTRY_SECTION_ATTR,
    EXCHANGES_SECTION_ATTR,
    ANNIVERSARIES_SECTION_ATTR,
    SOCIAL_PREFERENCES_SECTION_ATTR,
    PROMISES_SECTION_ATTR,
    syncPersonProfileDocSection,
    syncProjectsDocSection,
    syncTopicsDocSection,
    syncGiftIdeasDocSection,
    syncScratchpadDocSection,
    syncCadenceDocSection,
    syncItinerariesDocSection,
    syncLifecycleStageDocSection,
    syncAliasesDocSection,
    syncRelationshipLabelsDocSection,
    syncReminderDismissalsDocSection,
    syncRegistryDocSection,
    syncExchangesDocSection,
    syncAnniversariesDocSection,
    syncSocialPreferencesDocSection,
    syncPromisesDocSection,
    computeManagedSectionHash,
} from "./doc-section.ts";
import {
    formatContactLocation,
    LEGACY_LOCATIONS_ATTR,
    LOCATIONS_ATTR,
    serializeContactLocationsAttr,
} from "../domain/china-regions.ts";
import { sha256Hex } from "../domain/sha256.ts";
import {
    buildMigrationBackupEnvelope,
    computePersonMigrationFingerprint,
    DEFAULT_MIGRATION_CHUNK_SIZE,
    deterministicLegacyId,
    extractLegacyLocationsForMigration,
    MIGRATION_BACKUP_KEY,
    MIGRATION_MANIFEST_KEY,
    normalizeMigrationManifest,
    normalizeMigrationManifestForWrite,
    verifyMigrationBackupEnvelope,
    type MigrationReconciliationModuleRow,
    type MigrationReconciliationSummary,
    type OneDocMigrationBackupEnvelope,
    type OneDocMigrationBackupPayload,
    type OneDocMigrationDryRun,
    type OneDocMigrationManifest,
    type OneDocMigrationPlanItem,
    type OneDocMigrationResult,
    type OneDocMigrationRollbackResult,
    type PersonLegacyBackupSnapshot,
} from "../domain/one-doc-migration.ts";

const MIGRATED_SECTION_ATTRS = [
    PROFILE_SECTION_ATTR,
    PROJECTS_SECTION_ATTR,
    TOPICS_SECTION_ATTR,
    GIFT_IDEAS_SECTION_ATTR,
    SCRATCHPAD_SECTION_ATTR,
    CADENCE_SECTION_ATTR,
    ITINERARIES_SECTION_ATTR,
    LIFECYCLE_STAGE_SECTION_ATTR,
    ALIASES_SECTION_ATTR,
    RELATIONSHIP_LABELS_SECTION_ATTR,
    REMINDER_DISMISSALS_SECTION_ATTR,
    REGISTRY_SECTION_ATTR,
    EXCHANGES_SECTION_ATTR,
    ANNIVERSARIES_SECTION_ATTR,
    SOCIAL_PREFERENCES_SECTION_ATTR,
    PROMISES_SECTION_ATTR,
] as const;

const RECONCILE_MODULE_DEFS = [
    { module: "projects", label: "协作项目", sectionAttr: PROJECTS_SECTION_ATTR },
    { module: "topics", label: "会面谈资", sectionAttr: TOPICS_SECTION_ATTR },
    { module: "giftIdeas", label: "礼物偏好", sectionAttr: GIFT_IDEAS_SECTION_ATTR },
    { module: "scratchpads", label: "闪念便签", sectionAttr: SCRATCHPAD_SECTION_ATTR },
    { module: "cadences", label: "联系节奏", sectionAttr: CADENCE_SECTION_ATTR },
    { module: "itineraries", label: "会客行程", sectionAttr: ITINERARIES_SECTION_ATTR },
    { module: "lifecycleStage", label: "生命周期阶段", sectionAttr: LIFECYCLE_STAGE_SECTION_ATTR },
    { module: "aliases", label: "常用称呼别名", sectionAttr: ALIASES_SECTION_ATTR },
    { module: "relationshipLabels", label: "与我的关系称谓", sectionAttr: RELATIONSHIP_LABELS_SECTION_ATTR },
    { module: "reminderDismissals", label: "提醒暂缓", sectionAttr: REMINDER_DISMISSALS_SECTION_ATTR },
    { module: "registry", label: "收编时间索引", sectionAttr: REGISTRY_SECTION_ATTR },
    { module: "exchanges", label: "人情往来", sectionAttr: EXCHANGES_SECTION_ATTR },
    { module: "anniversaries", label: "重要纪念日", sectionAttr: ANNIVERSARIES_SECTION_ATTR },
    { module: "socialPreferences", label: "社交偏好忌口", sectionAttr: SOCIAL_PREFERENCES_SECTION_ATTR },
    { module: "promises", label: "信诺约定", sectionAttr: PROMISES_SECTION_ATTR },
] as const;

/**
 * 30 天回滚的 JSON 安全网：迁移本身不改写 JSON，但早期版本/跨端操作可能清空旧库。
 * 只补当前缺失的人物记录，绝不覆盖当前已有事实（现状优先），重复执行零新增。
 */
type MigrationJsonStoreSpec =
    | {
        key: string;
        payloadKey: keyof OneDocMigrationBackupPayload;
        kind: "map-array";
        field: string;
        deletedAllField?: string;
    }
    | { key: string; payloadKey: keyof OneDocMigrationBackupPayload; kind: "map-object"; field: string; directSource?: boolean }
    | {
        key: string;
        payloadKey: keyof OneDocMigrationBackupPayload;
        kind: "global-array";
        field: string;
        directSource?: boolean;
        /** 业务唯一键：现状已有同键记录时跳过旧快照，绝不追加第二份。 */
        businessKey?: (record: Record<string, unknown>) => string;
    };

const MIGRATION_JSON_STORE_SPECS: readonly MigrationJsonStoreSpec[] = [
    { key: PERSON_PROJECTS_STORAGE_KEY, payloadKey: "projectsStore", kind: "map-array", field: "projects", deletedAllField: "deletedAll" },
    { key: TOPICS_STORAGE_KEY, payloadKey: "topicsStore", kind: "map-array", field: "topics" },
    { key: GIFT_IDEAS_STORAGE_KEY, payloadKey: "giftIdeasStore", kind: "map-array", field: "ideas" },
    { key: PERSON_SCRATCHPAD_STORAGE_KEY, payloadKey: "scratchpadStore", kind: "map-array", field: "notes" },
    { key: CADENCE_STORAGE_KEY, payloadKey: "cadencesStore", kind: "map-object", field: "cadences", directSource: true },
    { key: ITINERARIES_STORAGE_KEY, payloadKey: "itinerariesStore", kind: "map-array", field: "itineraries" },
    { key: PERSON_LIFECYCLE_STORAGE_KEY, payloadKey: "lifecycleStore", kind: "map-object", field: "records" },
    { key: PERSON_ALIAS_STORAGE_KEY, payloadKey: "aliasesStore", kind: "global-array", field: "aliases", businessKey: (record) => normalizeAliasKey(String(record.alias ?? "")) },
    { key: RELATIONSHIP_LABEL_STORAGE_KEY, payloadKey: "relationshipLabelsStore", kind: "global-array", field: "labels", businessKey: (record) => `${String(record.selfDocId ?? "")}:${String(record.personDocId ?? "")}` },
    { key: REMINDER_DISMISSALS_STORAGE_KEY, payloadKey: "dismissalsStore", kind: "global-array", field: "dismissals", directSource: true, businessKey: (record) => `${String(record.personDocId ?? "")}:${String(record.kind ?? "")}` },
    { key: REGISTRY_STORAGE_KEY, payloadKey: "registryStore", kind: "map-object", field: "registeredAt" },
    { key: EXCHANGE_STORAGE_KEY, payloadKey: "exchangesStore", kind: "global-array", field: "records" },
    { key: ANNIVERSARIES_STORAGE_KEY, payloadKey: "anniversariesStore", kind: "map-array", field: "anniversaries" },
    { key: PERSON_SOCIAL_PREFERENCES_STORAGE_KEY, payloadKey: "socialPreferencesStore", kind: "map-array", field: "preferences" },
    { key: PERSON_PROMISES_STORAGE_KEY, payloadKey: "promisesStore", kind: "map-array", field: "promises" },
];

async function restoreMigrationJsonStores(
    plugin: Plugin,
    payload: OneDocMigrationBackupPayload,
    docIds: ReadonlySet<string>,
): Promise<number> {
    let restored = 0;
    for (const spec of MIGRATION_JSON_STORE_SPECS) {
        const incoming = payload[spec.payloadKey] as Record<string, unknown> | undefined;
        if (!incoming || typeof incoming !== "object") continue;
        let raw: unknown;
        try {
            raw = await loadJsonStrict(plugin, spec.key);
        } catch {
            // 现状库损坏时保留原文件，不用备份覆盖可能仍可人工恢复的数据。
            continue;
        }
        const base: Record<string, unknown> = raw && typeof raw === "object" && !Array.isArray(raw)
            ? raw as Record<string, unknown>
            : {
                schemaVersion: 1,
                [spec.field]: spec.kind === "global-array" ? [] : {},
                ...(spec.kind === "global-array" && Array.isArray(incoming.tombstones) ? { tombstones: [...incoming.tombstones] } : {}),
            };
        if (base.schemaVersion !== 1) continue;
        let current: Record<string, unknown> | unknown[] = base[spec.field] as Record<string, unknown> | unknown[];
        if (spec.kind === "global-array") {
            if (!Array.isArray(current)) current = [];
            // 关键：字段缺失/非数组时也必须挂回 base，否则 push 写入孤立数组，落盘成功却丢字段。
            base[spec.field] = current;
        } else if (!current || typeof current !== "object" || Array.isArray(current)) {
            current = {};
            base[spec.field] = current;
        }
        let added = 0;
        if (spec.kind === "map-array") {
            const target = current as Record<string, unknown>;
            const source = incoming[spec.field] as Record<string, unknown> | undefined;
            const deletedAll = spec.deletedAllField ? base[spec.deletedAllField] as Record<string, unknown> | undefined : undefined;
            for (const docId of docIds) {
                const items = source?.[docId];
                if (!Array.isArray(items) || items.length === 0) continue;
                const existing = target[docId];
                if (Array.isArray(existing) && existing.length > 0) continue;
                if (deletedAll?.[docId] === true) continue;
                target[docId] = items;
                added += items.length;
            }
        } else if (spec.kind === "map-object") {
            const target = current as Record<string, unknown>;
            const source = (spec.directSource ? incoming : incoming[spec.field]) as Record<string, unknown> | undefined;
            for (const docId of docIds) {
                const value = source?.[docId];
                if (value === undefined || value === null) continue;
                if (target[docId] !== undefined && target[docId] !== null) continue;
                target[docId] = value;
                added += 1;
            }
        } else {
            const target = current as Array<Record<string, unknown>>;
            const source = spec.directSource ? incoming : incoming[spec.field];
            const tombstones = new Set((Array.isArray(base.tombstones) ? base.tombstones : []).map(String));
            const ids = new Set(target.map((item) => String(item?.id ?? "")).filter(Boolean));
            const businessKeys = new Set<string>();
            if (spec.businessKey) {
                for (const item of target) businessKeys.add(spec.businessKey(item));
            }
            for (const item of Array.isArray(source) ? source : []) {
                if (!item || typeof item !== "object") continue;
                const record = item as Record<string, unknown>;
                const docId = String(record.personDocId ?? "");
                const id = String(record.id ?? "");
                const businessKey = spec.businessKey?.(record);
                if (!docIds.has(docId) || !id && !businessKey || (id && ids.has(id)) || (businessKey && businessKeys.has(businessKey)) || (id && tombstones.has(id))) continue;
                target.push(record);
                if (id) ids.add(id);
                if (businessKey) businessKeys.add(businessKey);
                added += 1;
            }
        }
        if (added > 0) {
            await saveJsonVerified(plugin, spec.key, base);
            restored += added;
        }
    }
    return restored;
}

async function loadMigrationModuleStores(plugin: Plugin) {
    const [
        projectsStore,
        topicsStore,
        giftIdeasStore,
        scratchpadStore,
        cadencesMap,
        itinerariesStore,
        lifecycleStore,
        aliasesStore,
        relationshipLabelStore,
        dismissalsList,
        registryStore,
        selfIdentity,
        exchangesStore,
        anniversariesStore,
        socialPreferencesStore,
        promisesStore,
    ] = await Promise.all([
        loadPersonProjectsStore(plugin),
        loadTopicsStore(plugin),
        loadGiftIdeaStore(plugin),
        loadScratchpadStore(plugin),
        loadCadenceMap(plugin).catch(() => ({} as Record<string, { days: number; paused: boolean }>)),
        loadItinerariesStore(plugin).catch(() => ({ schemaVersion: 1 as const, itineraries: {} as Record<string, any[]> })),
        loadLifecycleStore(plugin).catch(() => ({ schemaVersion: 1 as const, records: {} as Record<string, any> })),
        loadPersonAliasStore(plugin).catch(() => ({ schemaVersion: 1 as const, aliases: [] as any[], tombstones: [] as string[] })),
        loadRelationshipLabelStore(plugin).catch(() => ({ schemaVersion: 1 as const, labels: [] as any[] })),
        loadReminderDismissals(plugin).catch(() => [] as any[]),
        loadRegistry(plugin).catch(() => ({ schemaVersion: 1 as const, registeredAt: {} as Record<string, string> })),
        loadSelfIdentity(plugin).catch(() => null),
        loadExchangeStore(plugin).catch(() => ({ schemaVersion: 1 as const, records: [] as any[] })),
        loadAnniversaryStore(plugin).catch(() => ({ schemaVersion: 1 as const, anniversaries: {} as Record<string, any[]> })),
        loadSocialPreferencesStore(plugin).catch(() => ({ schemaVersion: 1 as const, preferences: {} as Record<string, any[]> })),
        loadPromisesStore(plugin).catch(() => ({ schemaVersion: 1 as const, promises: {} as Record<string, any[]> })),
    ]);

    return {
        projectsStore,
        topicsStore,
        giftIdeasStore,
        scratchpadStore,
        cadencesMap,
        itinerariesStore,
        lifecycleStore,
        aliasesStore,
        relationshipLabelStore,
        dismissalsList,
        registryStore,
        selfIdentity,
        exchangesStore,
        anniversariesStore,
        socialPreferencesStore,
        promisesStore,
    };
}

function getPersonModuleCounts(
    docId: string,
    stores: Awaited<ReturnType<typeof loadMigrationModuleStores>>,
) {
    const projects = stores.projectsStore.projects[docId] ?? [];
    const topics = stores.topicsStore.topics[docId] ?? [];
    const giftIdeas = stores.giftIdeasStore.ideas[docId] ?? [];
    const scratchpads = stores.scratchpadStore.notes[docId] ?? [];
    const cadence = stores.cadencesMap[docId] ?? null;
    const itineraries = stores.itinerariesStore.itineraries[docId] ?? [];
    const lifecycle = stores.lifecycleStore.records[docId] ?? null;
    const aliases = stores.aliasesStore.aliases.filter((a: any) => a.personDocId === docId);
    const selfDocId = stores.selfIdentity?.selfDocId;
    const relLabel = selfDocId
        ? stores.relationshipLabelStore.labels.find((l: any) => l.personDocId === docId && l.selfDocId === selfDocId && Array.isArray(l.labels) && l.labels.length > 0)
        : stores.relationshipLabelStore.labels.find((l: any) => l.personDocId === docId && Array.isArray(l.labels) && l.labels.length > 0);
    const dismissals = stores.dismissalsList.filter((d: any) => d.personDocId === docId);
    const registeredAt = stores.registryStore.registeredAt[docId] ?? null;
    const exchanges = stores.exchangesStore.records.filter((r: any) => r.personDocId === docId && r.status !== "cancelled");
    const anniversaries = stores.anniversariesStore.anniversaries[docId] ?? [];
    const socialPreferences = stores.socialPreferencesStore.preferences[docId] ?? [];
    const promises = stores.promisesStore.promises[docId] ?? [];

    return {
        projects,
        topics,
        giftIdeas,
        scratchpads,
        cadence,
        itineraries,
        lifecycle,
        aliases,
        relLabel: relLabel ?? null,
        dismissals,
        registeredAt,
        exchanges,
        anniversaries,
        socialPreferences,
        promises,
    };
}

function extractLocationAttrFromIal(ial: string | null | undefined, attrName: string = LOCATIONS_ATTR): string {
    if (!ial) return "";
    const m = ial.match(new RegExp(`${attrName}="([^"]*)"`));
    return m?.[1] ?? "";
}

async function inspectExistingSectionAttrs(docIds: readonly string[]): Promise<Record<string, Set<string>>> {
    const map: Record<string, Set<string>> = {};
    for (const id of docIds) map[id] = new Set();
    if (docIds.length === 0) return map;
    for (const attr of MIGRATED_SECTION_ATTRS) {
        const hits = await readMarkedBlocksByRoots(docIds, attr).catch(() => ({} as Record<string, string>));
        for (const docId of Object.keys(hits)) {
            if (!map[docId]) map[docId] = new Set();
            map[docId].add(attr);
        }
    }
    return map;
}

function buildModuleCountsMap(
    people: readonly { docId: string }[],
    stores: Awaited<ReturnType<typeof loadMigrationModuleStores>>,
    existingAttrsByDoc: Record<string, Set<string>>,
    migratedNowByModule?: Record<string, number>,
    failedNowByModule?: Record<string, number>,
): MigrationReconciliationSummary {
    const stats = new Map<string, MigrationReconciliationModuleRow>();
    for (const def of RECONCILE_MODULE_DEFS) {
        stats.set(def.module, {
            module: def.module,
            label: def.label,
            sectionAttr: def.sectionAttr,
            jsonRecordCount: 0,
            personCountWithJson: 0,
            alreadyInDocCount: 0,
            pendingToDocCount: 0,
            ...(migratedNowByModule ? { migratedNowCount: migratedNowByModule[def.module] ?? 0 } : {}),
            ...(failedNowByModule ? { failedNowCount: failedNowByModule[def.module] ?? 0 } : {}),
        });
    }

    for (const person of people) {
        if (!person.docId) continue;
        const m = getPersonModuleCounts(person.docId, stores);
        const existing = existingAttrsByDoc[person.docId] ?? new Set<string>();
        const countsByMod: Record<string, number> = {
            projects: m.projects.length,
            topics: m.topics.length,
            giftIdeas: m.giftIdeas.length,
            scratchpads: m.scratchpads.length,
            cadences: m.cadence ? 1 : 0,
            itineraries: m.itineraries.length,
            lifecycleStage: m.lifecycle ? 1 : 0,
            aliases: m.aliases.length,
            relationshipLabels: m.relLabel ? 1 : 0,
            reminderDismissals: m.dismissals.length,
            registry: m.registeredAt ? 1 : 0,
            exchanges: m.exchanges.length,
            anniversaries: m.anniversaries.length,
            socialPreferences: m.socialPreferences.length,
            promises: m.promises.length,
        };
        for (const def of RECONCILE_MODULE_DEFS) {
            const cnt = countsByMod[def.module] ?? 0;
            if (cnt <= 0) continue;
            const row = stats.get(def.module)!;
            row.jsonRecordCount += cnt;
            row.personCountWithJson += 1;
            if (existing.has(def.sectionAttr)) row.alreadyInDocCount += 1;
            else row.pendingToDocCount += 1;
        }
    }

    const modules = Array.from(stats.values()).filter((r) => r.jsonRecordCount > 0 || (r.migratedNowCount ?? 0) > 0);
    return {
        totalPeople: people.filter((p) => Boolean(p.docId)).length,
        totalJsonRecords: modules.reduce((s, r) => s + r.jsonRecordCount, 0),
        totalAlreadyInDoc: modules.reduce((s, r) => s + r.alreadyInDocCount, 0),
        totalPendingToDoc: modules.reduce((s, r) => s + r.pendingToDocCount, 0),
        totalMigratedNow: modules.reduce((s, r) => s + (r.migratedNowCount ?? 0), 0),
        totalSkippedNow: 0,
        totalFailedNow: modules.reduce((s, r) => s + (r.failedNowCount ?? 0), 0),
        modules,
    };
}

/**
 * Dry-Run 只读预检：扫描存量联系人与旧数据，计算待迁入清单（严格零写入）
 */
export async function previewOneDocMigration(
    plugin: Plugin,
    settings: ContactsSettings,
): Promise<OneDocMigrationDryRun> {
    const [rawManifest, rawBackup, people, stores] = await Promise.all([
        loadJsonStrict(plugin, MIGRATION_MANIFEST_KEY).catch(() => null),
        loadJsonStrict(plugin, MIGRATION_BACKUP_KEY).catch(() => null),
        getRoster(settings),
        loadMigrationModuleStores(plugin),
    ]);

    const manifest = normalizeMigrationManifest(rawManifest);
    let hasValidBackup = false;
    let backupExpiresAt: number | undefined;
    if (rawBackup) {
        try {
            const verified = verifyMigrationBackupEnvelope(rawBackup);
            hasValidBackup = true;
            backupExpiresAt = verified.expiresAt;
        } catch {
            hasValidBackup = false;
        }
    }

    const docIds = people.map((p) => p.docId).filter(Boolean);
    const existingAttrsByDoc = await inspectExistingSectionAttrs(docIds);

    const items: OneDocMigrationPlanItem[] = [];
    let pendingCount = 0;
    let alreadySyncedCount = 0;

    for (const person of people) {
        if (!person.docId) continue;
        const locations = extractLegacyLocationsForMigration(person);
        const m = getPersonModuleCounts(person.docId, stores);

        const fingerprint = computePersonMigrationFingerprint({
            person,
            locations,
            projects: m.projects,
            topics: m.topics,
            giftIdeas: m.giftIdeas,
            scratchpads: m.scratchpads,
            cadence: m.cadence,
            itinerariesCount: m.itineraries.length,
            lifecycleStage: m.lifecycle?.currentStage ?? null,
            aliasesCount: m.aliases.length,
            relationshipLabelsCount: m.relLabel ? m.relLabel.labels.length : 0,
            dismissalsCount: m.dismissals.length,
            registeredAt: m.registeredAt,
            exchangesCount: m.exchanges.length,
            anniversariesCount: m.anniversaries.length,
            socialPreferencesCount: m.socialPreferences.length,
            promisesCount: m.promises.length,
        });

        const existingAttrs = existingAttrsByDoc[person.docId] ?? new Set<string>();
        const needsLocationMigration = Boolean(
            (locations.resident || locations.hometown)
            && (!person.locations?.resident && !person.locations?.hometown),
        );
        const hasProfileData = Boolean(
            person.phone || person.wechat || person.email || person.birthday
            || person.group || (person.tags && person.tags.length > 0)
            || locations.resident || locations.hometown,
        );
        const missingProfileBlock = hasProfileData && !existingAttrs.has(PROFILE_SECTION_ATTR);
        const missingProjectsBlock = m.projects.length > 0 && !existingAttrs.has(PROJECTS_SECTION_ATTR);
        const missingTopicsBlock = m.topics.length > 0 && !existingAttrs.has(TOPICS_SECTION_ATTR);
        const missingGiftsBlock = m.giftIdeas.length > 0 && !existingAttrs.has(GIFT_IDEAS_SECTION_ATTR);
        const missingScratchpadBlock = m.scratchpads.length > 0 && !existingAttrs.has(SCRATCHPAD_SECTION_ATTR);
        const missingCadenceBlock = Boolean(m.cadence) && !existingAttrs.has(CADENCE_SECTION_ATTR);
        const missingItinerariesBlock = m.itineraries.length > 0 && !existingAttrs.has(ITINERARIES_SECTION_ATTR);
        const missingLifecycleBlock = Boolean(m.lifecycle) && !existingAttrs.has(LIFECYCLE_STAGE_SECTION_ATTR);
        const missingAliasesBlock = m.aliases.length > 0 && !existingAttrs.has(ALIASES_SECTION_ATTR);
        const missingRelLabelsBlock = Boolean(m.relLabel) && !existingAttrs.has(RELATIONSHIP_LABELS_SECTION_ATTR);
        const missingDismissalsBlock = m.dismissals.length > 0 && !existingAttrs.has(REMINDER_DISMISSALS_SECTION_ATTR);
        const missingRegistryBlock = Boolean(m.registeredAt) && !existingAttrs.has(REGISTRY_SECTION_ATTR);
        const missingExchangesBlock = m.exchanges.length > 0 && !existingAttrs.has(EXCHANGES_SECTION_ATTR);
        const missingAnniversariesBlock = m.anniversaries.length > 0 && !existingAttrs.has(ANNIVERSARIES_SECTION_ATTR);
        const missingSocialPrefsBlock = m.socialPreferences.length > 0 && !existingAttrs.has(SOCIAL_PREFERENCES_SECTION_ATTR);
        const missingPromisesBlock = m.promises.length > 0 && !existingAttrs.has(PROMISES_SECTION_ATTR);

        const prevRecord = manifest.completedDocIds[person.docId];
        const alreadySynced = Boolean(
            prevRecord
            && prevRecord.fingerprint === fingerprint
            && !needsLocationMigration
            && !missingProfileBlock
            && !missingProjectsBlock
            && !missingTopicsBlock
            && !missingGiftsBlock
            && !missingScratchpadBlock
            && !missingCadenceBlock
            && !missingItinerariesBlock
            && !missingLifecycleBlock
            && !missingAliasesBlock
            && !missingRelLabelsBlock
            && !missingDismissalsBlock
            && !missingRegistryBlock
            && !missingExchangesBlock
            && !missingAnniversariesBlock
            && !missingSocialPrefsBlock
            && !missingPromisesBlock,
        );

        if (alreadySynced) alreadySyncedCount += 1;
        else pendingCount += 1;

        const extendedModulesCount =
            (m.cadence ? 1 : 0) + m.itineraries.length + (m.lifecycle ? 1 : 0)
            + m.aliases.length + (m.relLabel ? 1 : 0) + m.dismissals.length + (m.registeredAt ? 1 : 0);

        items.push({
            docId: person.docId,
            name: person.name,
            legacyId: deterministicLegacyId(person.docId, "one-doc", fingerprint),
            needsLocationMigration,
            ...(locations.resident ? { residentPreview: formatContactLocation(locations.resident) } : {}),
            ...(locations.hometown ? { hometownPreview: formatContactLocation(locations.hometown) } : {}),
            projectsCount: m.projects.length,
            topicsCount: m.topics.length,
            giftIdeasCount: m.giftIdeas.length,
            scratchpadsCount: m.scratchpads.length,
            ...(extendedModulesCount > 0 ? { extendedModulesCount } : {}),
            alreadySynced,
        });
    }

    const reconciliationSummary = buildModuleCountsMap(people, stores, existingAttrsByDoc);

    return {
        state: manifest.state,
        totalPeople: items.length,
        pendingCount,
        alreadySyncedCount,
        hasValidBackup,
        ...(backupExpiresAt !== undefined ? { backupExpiresAt } : {}),
        items,
        reconciliationSummary,
    };
}

/**
 * 幂等分批迁入「一人一档」思源文档流水线（支持断点续做、写失败保留 JSON、30 天备份）
 */
export async function executeOneDocMigration(
    plugin: Plugin,
    settings: ContactsSettings,
    options?: {
        chunkSize?: number;
        onProgress?: (current: number, total: number, docId: string) => void;
        shouldAbort?: () => boolean;
    },
): Promise<OneDocMigrationResult> {
    const chunkSize = Math.max(1, Math.min(200, options?.chunkSize ?? DEFAULT_MIGRATION_CHUNK_SIZE));

    return withStoreLock(MIGRATION_MANIFEST_KEY, async () => {
        // 1. PREFLIGHT_LOCK_CHECK：穿透读取 manifest（loadJsonStrict 已自动清 plugin.data[key]）
        const rawManifest = await loadJsonStrict(plugin, MIGRATION_MANIFEST_KEY);
        const manifest: OneDocMigrationManifest = normalizeMigrationManifestForWrite(rawManifest);
        const previousState = manifest.state;
        manifest.state = "PREFLIGHT_LOCK_CHECK";
        manifest.updatedAt = Date.now();

        const [people, stores] = await Promise.all([
            getRoster(settings),
            loadMigrationModuleStores(plugin),
        ]);
        const {
            projectsStore,
            topicsStore,
            giftIdeasStore,
            scratchpadStore,
            cadencesMap,
            itinerariesStore,
            lifecycleStore,
            aliasesStore,
            relationshipLabelStore,
            dismissalsList,
            registryStore,
            exchangesStore,
            anniversariesStore,
            socialPreferencesStore,
            promisesStore,
        } = stores;

        const docIds = people.map((p) => p.docId).filter(Boolean);
        const existingAttrsByDoc = await inspectExistingSectionAttrs(docIds);

        // 2. BACKUP_CREATED：只要尚未回滚（排除 IDLE / ROLLBACK_RESTORED），均复用已有 SHA-256 冷备，防止重跑覆写迁前快照
        const keepExistingBackup =
            previousState !== "IDLE" && previousState !== "ROLLBACK_RESTORED";
        let backupEnvelope: OneDocMigrationBackupEnvelope | null = null;
        if (keepExistingBackup && manifest.lastBackupKey === MIGRATION_BACKUP_KEY) {
            try {
                const existingBak = await loadJsonStrict(plugin, MIGRATION_BACKUP_KEY);
                if (existingBak) {
                    backupEnvelope = verifyMigrationBackupEnvelope(existingBak);
                }
            } catch {
                backupEnvelope = null;
            }
        }

        if (!backupEnvelope) {
            const peopleBackups: Record<string, PersonLegacyBackupSnapshot> = {};
            const managedHashes = await loadManagedSectionHashes(plugin).catch(() => ({ schemaVersion: 1 as const, hashes: {} as Record<string, string> }));
            for (const person of people) {
                if (!person.docId) continue;
                const ial = await queryBlockIal(person.docId).catch(() => null);
                const existingSectionHashes: Record<string, string> = {};
                const prefix = `${person.docId}::`;
                for (const [hashKey, hash] of Object.entries(managedHashes.hashes)) {
                    if (!hashKey.startsWith(prefix) || !/^[0-9a-f]{64}$/i.test(hash)) continue;
                    existingSectionHashes[hashKey.slice(prefix.length)] = hash;
                }
                peopleBackups[person.docId] = {
                    docId: person.docId,
                    name: person.name,
                    previousLocationsAttr: extractLocationAttrFromIal(ial),
                    previousLegacyLocationsAttr: extractLocationAttrFromIal(ial, LEGACY_LOCATIONS_ATTR),
                    existingSectionAttrs: [...(existingAttrsByDoc[person.docId] ?? [])],
                    ...(Object.keys(existingSectionHashes).length > 0 ? { existingSectionHashes } : {}),
                };
            }
            backupEnvelope = buildMigrationBackupEnvelope({
                people: peopleBackups,
                projectsStore,
                topicsStore,
                giftIdeasStore,
                scratchpadStore,
                cadencesStore: cadencesMap,
                itinerariesStore,
                lifecycleStore,
                aliasesStore,
                relationshipLabelsStore: relationshipLabelStore,
                dismissalsStore: dismissalsList,
                registryStore,
                exchangesStore,
                anniversariesStore,
                socialPreferencesStore,
                promisesStore,
            });
            await saveJsonVerified(plugin, MIGRATION_BACKUP_KEY, backupEnvelope);
        }

        manifest.state = "BACKUP_CREATED";
        manifest.lastBackupKey = MIGRATION_BACKUP_KEY;
        manifest.lastBackupSha256 = backupEnvelope.sha256;
        manifest.lastBackupExpiresAt = backupEnvelope.expiresAt;
        manifest.updatedAt = Date.now();
        await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest);

        // 3. MIGRATING_CHUNK：按 chunkSize 分批幂等迁移
        manifest.state = "MIGRATING_CHUNK";
        let migrated = 0;
        let skipped = 0;
        const failedDetails: Array<{ docId: string; name: string; error: string }> = [];
        const migratedNowByModule: Record<string, number> = {};
        const failedNowByModule: Record<string, number> = {};
        const total = people.length;

        for (let start = 0; start < total; start += chunkSize) {
            if (options?.shouldAbort?.()) break;
            const chunk = people.slice(start, start + chunkSize);

            for (let idx = 0; idx < chunk.length; idx++) {
                if (options?.shouldAbort?.()) break;
                const person = chunk[idx];
                if (!person.docId) continue;
                const globalIndex = start + idx;
                options?.onProgress?.(globalIndex + 1, total, person.docId);

                const locations = extractLegacyLocationsForMigration(person);
                const m = getPersonModuleCounts(person.docId, stores);

                const fingerprint = computePersonMigrationFingerprint({
                    person,
                    locations,
                    projects: m.projects,
                    topics: m.topics,
                    giftIdeas: m.giftIdeas,
                    scratchpads: m.scratchpads,
                    cadence: m.cadence,
                    itinerariesCount: m.itineraries.length,
                    lifecycleStage: m.lifecycle?.currentStage ?? null,
                    aliasesCount: m.aliases.length,
                    relationshipLabelsCount: m.relLabel ? m.relLabel.labels.length : 0,
                    dismissalsCount: m.dismissals.length,
                    registeredAt: m.registeredAt,
                    exchangesCount: m.exchanges.length,
                    anniversariesCount: m.anniversaries.length,
                    socialPreferencesCount: m.socialPreferences.length,
                    promisesCount: m.promises.length,
                });

                const existingAttrs = existingAttrsByDoc[person.docId] ?? new Set<string>();
                const prevRecord = manifest.completedDocIds[person.docId];
                const prevPartial = manifest.partialDocIds?.[person.docId];
                const needsLocationWrite = Boolean(
                    (locations.resident || locations.hometown)
                    && (!person.locations?.resident && !person.locations?.hometown),
                );
                const hasProfileData = Boolean(
                    person.phone || person.wechat || person.email || person.birthday
                    || person.group || (person.tags && person.tags.length > 0)
                    || locations.resident || locations.hometown,
                );
                const missingProfileBlock = hasProfileData && !existingAttrs.has(PROFILE_SECTION_ATTR);
                const missingProjectsBlock = m.projects.length > 0 && !existingAttrs.has(PROJECTS_SECTION_ATTR);
                const missingTopicsBlock = m.topics.length > 0 && !existingAttrs.has(TOPICS_SECTION_ATTR);
                const missingGiftsBlock = m.giftIdeas.length > 0 && !existingAttrs.has(GIFT_IDEAS_SECTION_ATTR);
                const missingScratchpadBlock = m.scratchpads.length > 0 && !existingAttrs.has(SCRATCHPAD_SECTION_ATTR);
                const missingCadenceBlock = Boolean(m.cadence) && !existingAttrs.has(CADENCE_SECTION_ATTR);
                const missingItinerariesBlock = m.itineraries.length > 0 && !existingAttrs.has(ITINERARIES_SECTION_ATTR);
                const missingLifecycleBlock = Boolean(m.lifecycle) && !existingAttrs.has(LIFECYCLE_STAGE_SECTION_ATTR);
                const missingAliasesBlock = m.aliases.length > 0 && !existingAttrs.has(ALIASES_SECTION_ATTR);
                const missingRelLabelsBlock = Boolean(m.relLabel) && !existingAttrs.has(RELATIONSHIP_LABELS_SECTION_ATTR);
                const missingDismissalsBlock = m.dismissals.length > 0 && !existingAttrs.has(REMINDER_DISMISSALS_SECTION_ATTR);
                const missingRegistryBlock = Boolean(m.registeredAt) && !existingAttrs.has(REGISTRY_SECTION_ATTR);
                const missingExchangesBlock = m.exchanges.length > 0 && !existingAttrs.has(EXCHANGES_SECTION_ATTR);
                const missingAnniversariesBlock = m.anniversaries.length > 0 && !existingAttrs.has(ANNIVERSARIES_SECTION_ATTR);
                const missingSocialPrefsBlock = m.socialPreferences.length > 0 && !existingAttrs.has(SOCIAL_PREFERENCES_SECTION_ATTR);
                const missingPromisesBlock = m.promises.length > 0 && !existingAttrs.has(PROMISES_SECTION_ATTR);
                const missingDocSections =
                    missingProfileBlock
                    || missingProjectsBlock
                    || missingTopicsBlock
                    || missingGiftsBlock
                    || missingScratchpadBlock
                    || missingCadenceBlock
                    || missingItinerariesBlock
                    || missingLifecycleBlock
                    || missingAliasesBlock
                    || missingRelLabelsBlock
                    || missingDismissalsBlock
                    || missingRegistryBlock
                    || missingExchangesBlock
                    || missingAnniversariesBlock
                    || missingSocialPrefsBlock
                    || missingPromisesBlock;

                if (prevRecord && prevRecord.fingerprint === fingerprint && !needsLocationWrite && !missingDocSections) {
                    skipped += 1;
                    continue;
                }

                const partialRecord: NonNullable<OneDocMigrationManifest["partialDocIds"]>[string] = {
                    docId: person.docId,
                    name: person.name,
                    fingerprint,
                    migratedLocationsAttr: prevPartial?.migratedLocationsAttr ?? backupEnvelope.payload.people[person.docId]?.previousLocationsAttr ?? "",
                    ...(prevPartial?.intendedLocationsAttr !== undefined ? { intendedLocationsAttr: prevPartial.intendedLocationsAttr } : {}),
                    locationsWriteState: prevPartial?.locationsWriteState ?? "none",
                    intendedSectionAttrs: [...(prevPartial?.intendedSectionAttrs ?? [])],
                    expectedBlockHashes: { ...(prevPartial?.expectedBlockHashes ?? {}) },
                    writtenSectionAttrs: [...(prevPartial?.writtenSectionAttrs ?? [])],
                    unknownSectionAttrs: [...(prevPartial?.unknownSectionAttrs ?? [])],
                    blockHashes: { ...(prevPartial?.blockHashes ?? {}) },
                    migratedAt: Date.now(),
                    legacyId: deterministicLegacyId(person.docId, "one-doc", fingerprint),
                };

                try {
                    const persistPartialIntent = async () => {
                        if (!manifest.partialDocIds) manifest.partialDocIds = {};
                        manifest.partialDocIds[person.docId] = {
                            ...partialRecord,
                            migratedAt: Date.now(),
                        };
                        manifest.updatedAt = Date.now();
                        await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest);
                    };

                    const serializedLocs = serializeContactLocationsAttr(locations);
                    if (serializedLocs && needsLocationWrite) {
                        // 写前先持久化根属性拟写意图与 pending 状态，避免落盘后响应失败时回滚误判或遗漏
                        partialRecord.intendedLocationsAttr = serializedLocs;
                        partialRecord.locationsWriteState = "pending";
                        await persistPartialIntent();

                        await setBlockAttrs(person.docId, { [LOCATIONS_ATTR]: serializedLocs });
                        sqlCoalescer.clearCache(person.docId);
                        partialRecord.migratedLocationsAttr = serializedLocs;
                        partialRecord.locationsWriteState = "verified";
                    } else if (!partialRecord.migratedLocationsAttr) {
                        sqlCoalescer.clearCache(person.docId);
                        const liveIal = await queryBlockIal(person.docId).catch(() => null);
                        partialRecord.migratedLocationsAttr = extractLocationAttrFromIal(liveIal);
                        if (partialRecord.locationsWriteState === "pending" && partialRecord.intendedLocationsAttr === partialRecord.migratedLocationsAttr) {
                            partialRecord.locationsWriteState = "verified";
                        }
                    }

                    const enrichedPerson = {
                        ...person,
                        locations,
                    };

                    const verifySectionLanded = async (attr: string) => {
                        const blocks = await readMarkedBlocks(person.docId, attr);
                        if (blocks.length !== 1) {
                            throw new Error(`写后回读未核实唯一区块 (${attr})`);
                        }
                        // 与 R5 托管哈希同一规范化口径；同时兼容旧清单里的原始 markedBlockContent 哈希。
                        const actualHash = computeManagedSectionHash(blocks[0].markdown);
                        const legacyHash = sha256Hex(markedBlockContent(blocks[0].markdown, attr));
                        const expectedHash = partialRecord.expectedBlockHashes?.[attr];
                        if (expectedHash && actualHash !== expectedHash && legacyHash !== expectedHash) {
                            throw new Error(`写后回读内容与预期哈希不符 (${attr})`);
                        }
                        partialRecord.blockHashes[attr] = actualHash;
                        if (!partialRecord.writtenSectionAttrs!.includes(attr)) {
                            partialRecord.writtenSectionAttrs!.push(attr);
                        }
                        partialRecord.unknownSectionAttrs = (partialRecord.unknownSectionAttrs ?? []).filter((a) => a !== attr);
                    };

                    // 续做场景：若上次某区块写后回读失败留在 unknownSectionAttrs 且现已出现在文档中，先核实其内容指纹
                    for (const unknownAttr of [...(partialRecord.unknownSectionAttrs ?? [])]) {
                        if (existingAttrs.has(unknownAttr)) {
                            await verifySectionLanded(unknownAttr);
                        }
                    }

                    const writeMissingSection = async (
                        attr: string,
                        writer: (onIntent: (markdown: string) => Promise<void>) => Promise<void>,
                    ) => {
                        let intendedMarkdown = "";
                        const onIntent = async (markdown: string) => {
                            intendedMarkdown = markdown;
                            const expectedHash = computeManagedSectionHash(markdown);
                            if (!partialRecord.intendedSectionAttrs!.includes(attr)) {
                                partialRecord.intendedSectionAttrs!.push(attr);
                            }
                            partialRecord.expectedBlockHashes![attr] = expectedHash;
                            if (!partialRecord.unknownSectionAttrs!.includes(attr)) {
                                partialRecord.unknownSectionAttrs!.push(attr);
                            }
                            await persistPartialIntent();
                        };

                        try {
                            await writer(onIntent);
                            if (intendedMarkdown) {
                                await verifySectionLanded(attr);
                            } else {
                                partialRecord.unknownSectionAttrs = (partialRecord.unknownSectionAttrs ?? []).filter((a) => a !== attr);
                            }
                        } catch (writeErr) {
                            if (writeErr instanceof KernelResponseError || writeErr instanceof KernelPermissionError) {
                                // 明确被内核拒绝未落盘时，仅移除 unknown 标记但仍保留 intended 供对账
                                partialRecord.unknownSectionAttrs = (partialRecord.unknownSectionAttrs ?? []).filter((a) => a !== attr);
                            }
                            throw writeErr;
                        }
                    };

                    // 严格仅迁入缺失的目标区块，写前记录拟写意图与预期哈希，写后核实（不覆盖既有正文，也不触碰清单外旧块）
                    const trackMod = async (modKey: string, attr: string, fn: (onIntent: (md: string) => Promise<void>) => Promise<void>) => {
                        try {
                            await writeMissingSection(attr, fn);
                            migratedNowByModule[modKey] = (migratedNowByModule[modKey] ?? 0) + 1;
                            existingAttrs.add(attr);
                        } catch (e) {
                            failedNowByModule[modKey] = (failedNowByModule[modKey] ?? 0) + 1;
                            throw e;
                        }
                    };
                    if (missingProfileBlock) {
                        await writeMissingSection(PROFILE_SECTION_ATTR, (onIntent) =>
                            syncPersonProfileDocSection(enrichedPerson, { strict: true, plugin, onIntent }),
                        );
                        existingAttrs.add(PROFILE_SECTION_ATTR);
                    }
                    if (missingProjectsBlock) {
                        await trackMod("projects", PROJECTS_SECTION_ATTR, async (onIntent) => {
                            await syncProjectsDocSection(plugin, person.docId, { strict: true, items: m.projects, onIntent });
                        });
                    }
                    if (missingTopicsBlock) {
                        await trackMod("topics", TOPICS_SECTION_ATTR, (onIntent) =>
                            syncTopicsDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingGiftsBlock) {
                        await trackMod("giftIdeas", GIFT_IDEAS_SECTION_ATTR, (onIntent) =>
                            syncGiftIdeasDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingScratchpadBlock) {
                        await trackMod("scratchpads", SCRATCHPAD_SECTION_ATTR, (onIntent) =>
                            syncScratchpadDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingCadenceBlock) {
                        await trackMod("cadences", CADENCE_SECTION_ATTR, (onIntent) =>
                            syncCadenceDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingItinerariesBlock) {
                        await trackMod("itineraries", ITINERARIES_SECTION_ATTR, (onIntent) =>
                            syncItinerariesDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingLifecycleBlock) {
                        await trackMod("lifecycleStage", LIFECYCLE_STAGE_SECTION_ATTR, (onIntent) =>
                            syncLifecycleStageDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingAliasesBlock) {
                        await trackMod("aliases", ALIASES_SECTION_ATTR, (onIntent) =>
                            syncAliasesDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingRelLabelsBlock) {
                        await trackMod("relationshipLabels", RELATIONSHIP_LABELS_SECTION_ATTR, (onIntent) =>
                            syncRelationshipLabelsDocSection(plugin, person.docId, { strict: true, selfDocId: stores.selfIdentity?.selfDocId, onIntent }),
                        );
                    }
                    if (missingDismissalsBlock) {
                        await trackMod("reminderDismissals", REMINDER_DISMISSALS_SECTION_ATTR, (onIntent) =>
                            syncReminderDismissalsDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingRegistryBlock) {
                        await trackMod("registry", REGISTRY_SECTION_ATTR, (onIntent) =>
                            syncRegistryDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingExchangesBlock) {
                        await trackMod("exchanges", EXCHANGES_SECTION_ATTR, (onIntent) =>
                            syncExchangesDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingAnniversariesBlock) {
                        await trackMod("anniversaries", ANNIVERSARIES_SECTION_ATTR, (onIntent) =>
                            syncAnniversariesDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingSocialPrefsBlock) {
                        await trackMod("socialPreferences", SOCIAL_PREFERENCES_SECTION_ATTR, (onIntent) =>
                            syncSocialPreferencesDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }
                    if (missingPromisesBlock) {
                        await trackMod("promises", PROMISES_SECTION_ATTR, (onIntent) =>
                            syncPromisesDocSection(plugin, person.docId, { strict: true, onIntent }),
                        );
                    }

                    if ((partialRecord.unknownSectionAttrs?.length ?? 0) > 0) {
                        throw new Error(`存在结果未知区块未完成核实: ${partialRecord.unknownSectionAttrs!.join("、")}`);
                    }

                    manifest.completedDocIds[person.docId] = {
                        ...partialRecord,
                        migratedAt: Date.now(),
                    };
                    if (manifest.partialDocIds) {
                        delete manifest.partialDocIds[person.docId];
                    }
                    delete manifest.pendingCursor.failedDocIds[person.docId];
                    if (!manifest.pendingCursor.processedDocIds.includes(person.docId)) {
                        manifest.pendingCursor.processedDocIds.push(person.docId);
                    }
                    migrated += 1;
                } catch (err) {
                    if (!manifest.partialDocIds) manifest.partialDocIds = {};
                    manifest.partialDocIds[person.docId] = {
                        ...partialRecord,
                        migratedAt: Date.now(),
                    };
                    const message = err instanceof Error ? err.message : String(err);
                    manifest.pendingCursor.failedDocIds[person.docId] = message;
                    failedDetails.push({ docId: person.docId, name: person.name, error: message });
                }
            }

            manifest.pendingCursor.chunkIndex = Math.floor(start / chunkSize) + 1;
            manifest.updatedAt = Date.now();
            await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest);
        }

        if (failedDetails.length === 0 && !options?.shouldAbort?.()) {
            manifest.state = "COMMITTED_SCHEMA_V2";
        } else {
            manifest.state = "VERIFIED";
        }
        manifest.updatedAt = Date.now();
        await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest);
        await flushBlockIndex().catch(() => {});
        invalidateRoster();

        const reconciliationSummary = buildModuleCountsMap(
            people,
            stores,
            existingAttrsByDoc,
            migratedNowByModule,
            failedNowByModule,
        );
        reconciliationSummary.totalSkippedNow = skipped;

        return {
            state: manifest.state,
            total,
            migrated,
            skipped,
            failed: failedDetails.length,
            failedDetails,
            backupKey: MIGRATION_BACKUP_KEY,
            backupSha256: backupEnvelope.sha256,
            backupExpiresAt: backupEnvelope.expiresAt,
            reconciliationSummary,
        };
    });
}

/**
 * 30 天内安全回滚（Fail-Closed）：
 * 1. 校验 SHA-256 备份包（篡改/损坏/过期立即拒绝）；
 * 2. 常住地/籍贯属性仅在“未被用户于迁移后手工修改”时才恢复原值；若用户已修改则保留用户新值并列入冲突清单；
 * 3. 文档区块检查指纹，未被修改则删除，已被用户手工修改则保留正文仅剥离迁移标记并列冲突清单；
 * 4. 任何内核读/写/删失败均 Fail-Closed：保留未完成清单与错误原因，绝不吞错提交 ROLLBACK_RESTORED。
 */
export async function rollbackOneDocMigration(
    plugin: Plugin,
    _settings?: ContactsSettings,
): Promise<OneDocMigrationRollbackResult> {
    return withStoreLock(MIGRATION_MANIFEST_KEY, async () => {
        const manifest = normalizeMigrationManifestForWrite(await loadJsonStrict(plugin, MIGRATION_MANIFEST_KEY));
        // 幂等：已成功回滚后再次执行必须零新增、零写入、零删除。
        if (manifest.state === "ROLLBACK_RESTORED") {
            return {
                state: "ROLLBACK_RESTORED" as const,
                restoredCount: 0,
                removedBlocksCount: 0,
                userModifiedPreserved: [],
                restoredJsonRecords: 0,
                restoredSectionHashes: 0,
            };
        }

        const rawBackup = await loadJsonStrict(plugin, MIGRATION_BACKUP_KEY);
        const envelope = verifyMigrationBackupEnvelope(rawBackup);

        let restoredCount = 0;
        let removedBlocksCount = 0;
        let restoredSectionHashes = 0;
        const userModifiedPreserved: Array<{ docId: string; name: string; attr: string; reason: string }> = [];
        const rollbackErrors: string[] = [];

        // 先补 JSON 安全网：迁移不改写 JSON，但早期版本/跨端可能已清空旧库；只补缺失、不覆盖现状。
        const rollbackDocIds = new Set(Object.keys(envelope.payload.people).filter((docId) =>
            Boolean(manifest.completedDocIds[docId] ?? manifest.partialDocIds?.[docId]),
        ));
        let restoredJsonRecords = 0;
        if (rollbackDocIds.size > 0) {
            try {
                restoredJsonRecords = await restoreMigrationJsonStores(plugin, envelope.payload, rollbackDocIds);
            } catch (err) {
                manifest.state = "VERIFIED";
                manifest.updatedAt = Date.now();
                await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest).catch(() => {});
                const msg = err instanceof Error ? err.message : String(err);
                throw new Error(`回滚未完成（Fail-Closed，旧 JSON 未能安全补回）：${msg}`);
            }
        }

        for (const snapshot of Object.values(envelope.payload.people)) {
            const migratedRec = manifest.completedDocIds[snapshot.docId] ?? manifest.partialDocIds?.[snapshot.docId];
            const existedSet = new Set(snapshot.existingSectionAttrs);

            try {
                // 1. 先穿透缓存核验当前文档的 custom-lv-locations 是否在迁移后被用户修改过，绝不无条件覆盖用户新值
                await flushBlockIndex();
                sqlCoalescer.clearCache(snapshot.docId);
                const docRecord = await sqlCoalescer.queryBlockRecord(snapshot.docId);
                if (!docRecord) {
                    throw new Error(`目标人物文档 ${snapshot.docId} 不可达，无法核实地区属性`);
                }
                const currentLocAttr = extractLocationAttrFromIal(docRecord.ial);
                const expectedMigratedAttr = migratedRec?.migratedLocationsAttr;
                const intendedLocAttr = migratedRec?.intendedLocationsAttr;
                const matchesVerifiedMigrated = Boolean(
                    migratedRec && expectedMigratedAttr !== undefined && currentLocAttr === expectedMigratedAttr,
                );
                const matchesPendingIntended = Boolean(
                    migratedRec
                    && migratedRec.locationsWriteState === "pending"
                    && intendedLocAttr !== undefined
                    && currentLocAttr === intendedLocAttr,
                );

                if (currentLocAttr !== snapshot.previousLocationsAttr) {
                    if (matchesVerifiedMigrated || matchesPendingIntended) {
                        await setBlockAttrs(snapshot.docId, {
                            [LOCATIONS_ATTR]: snapshot.previousLocationsAttr || "",
                        });
                        sqlCoalescer.clearCache(snapshot.docId);
                    } else if (migratedRec?.locationsWriteState === "verified" || (migratedRec && expectedMigratedAttr !== undefined && migratedRec.locationsWriteState !== "pending")) {
                        userModifiedPreserved.push({
                            docId: snapshot.docId,
                            name: snapshot.name,
                            attr: LOCATIONS_ATTR,
                            reason: "迁移后常住地/籍贯已被用户修改，已保留用户新值未覆盖",
                        });
                    } else {
                        // 未核实地区写入成功且当前值既不等于旧值也不等于拟写值：严禁覆盖或误报完成
                        throw new Error(`发现未知归属且与旧值/拟写值均不符的地区属性 (${LOCATIONS_ATTR})，已保留当前值并拒绝宣称 ROLLBACK_RESTORED`);
                    }
                }
                // G3 老库：旧版 custom-lvct-locations 只核对不覆盖；迁移从不写该属性，变更一律视为用户后改。
                if (snapshot.previousLegacyLocationsAttr !== undefined) {
                    const currentLegacyAttr = extractLocationAttrFromIal(docRecord.ial, LEGACY_LOCATIONS_ATTR);
                    if (currentLegacyAttr !== snapshot.previousLegacyLocationsAttr) {
                        userModifiedPreserved.push({
                            docId: snapshot.docId,
                            name: snapshot.name,
                            attr: LEGACY_LOCATIONS_ATTR,
                            reason: "迁移后旧版地区属性已被用户修改，已保留当前值未覆盖",
                        });
                    }
                }

                // 2. 严格按已核实写入 + 写前拟写意图 + 未知结果并集逐区块核实内容指纹并回滚（严禁靠扩扫删除无归属正文）
                if (migratedRec) {
                    const combinedAttrs = Array.from(new Set([
                        ...(migratedRec.writtenSectionAttrs ?? []),
                        ...(migratedRec.intendedSectionAttrs ?? []),
                        ...(migratedRec.unknownSectionAttrs ?? []),
                    ]));
                    const targetAttrs = combinedAttrs.length > 0
                        ? combinedAttrs
                        : MIGRATED_SECTION_ATTRS.filter((a) => !existedSet.has(a));
                    for (const attr of targetAttrs) {
                        if (existedSet.has(attr)) continue;
                        const blocks = await readMarkedBlocks(snapshot.docId, attr);
                        const verifiedHash = migratedRec.blockHashes[attr];
                        const expectedHash = migratedRec.expectedBlockHashes?.[attr];
                        if (blocks.length === 0) {
                            // 写入中断/上次已删块但未清指纹：仅清理本插件确证拥有的孤儿指纹。
                            if (verifiedHash || expectedHash) {
                                const recorded = await getManagedSectionHash(plugin, snapshot.docId, attr);
                                if (recorded && (recorded === verifiedHash || recorded === expectedHash)) {
                                    await clearManagedSectionHash(plugin, snapshot.docId, attr);
                                }
                            }
                            continue;
                        }
                        if (blocks.length > 1) {
                            throw new Error(`存在多个迁移标记块 (${attr})，未自动删除`);
                        }
                        const currentHash = computeManagedSectionHash(blocks[0].markdown);
                        const legacyHash = sha256Hex(markedBlockContent(blocks[0].markdown, attr));
                        const owned = Boolean(
                            (verifiedHash && (currentHash === verifiedHash || legacyHash === verifiedHash))
                            || (expectedHash && (currentHash === expectedHash || legacyHash === expectedHash)),
                        );
                        if (owned) {
                            await deleteBlock(blocks[0].id);
                            await clearManagedSectionHash(plugin, snapshot.docId, attr);
                            removedBlocksCount += 1;
                        } else if (migratedRec.writtenSectionAttrs?.includes(attr)) {
                            // 已核实属本插件写入，后被用户手工编辑：保留正文，仅剥离迁移属性标记并列入冲突清单
                            await setBlockAttrs(blocks[0].id, { [attr]: null });
                            await clearManagedSectionHash(plugin, snapshot.docId, attr);
                            userModifiedPreserved.push({
                                docId: snapshot.docId,
                                name: snapshot.name,
                                attr,
                                reason: "迁移后正文已被用户手工编辑，已保留正文并剥离迁移标记",
                            });
                        } else {
                            // 未曾核实写入归属且当前正文与预期哈希不符：严禁删除或剥离无归属正文，Fail-Closed 保留记录并拒报完成
                            throw new Error(`发现未知归属且内容与预期不符的标记块 (${attr})，已保留正文并拒绝宣称 ROLLBACK_RESTORED`);
                        }
                    }
                    delete manifest.completedDocIds[snapshot.docId];
                    if (manifest.partialDocIds) delete manifest.partialDocIds[snapshot.docId];
                }

                // 3. 还原迁移前的 R5 指纹：仅当对应受控区块仍在且内容与快照一致时补缺失键。
                const restoreCandidates: Record<string, string> = {};
                for (const [attr, hash] of Object.entries(snapshot.existingSectionHashes ?? {})) {
                    if (!/^custom-[a-z0-9-]+$/.test(attr) || !/^[0-9a-f]{64}$/i.test(hash)) continue;
                    if (await getManagedSectionHash(plugin, snapshot.docId, attr)) continue;
                    const blocks = await readMarkedBlocks(snapshot.docId, attr).catch(() => []);
                    if (blocks.length === 1 && computeManagedSectionHash(blocks[0].markdown) === hash) {
                        restoreCandidates[attr] = hash;
                    }
                }
                if (Object.keys(restoreCandidates).length > 0) {
                    restoredSectionHashes += await restoreManagedSectionHashes(plugin, snapshot.docId, restoreCandidates);
                }

                delete manifest.pendingCursor.failedDocIds[snapshot.docId];
                restoredCount += 1;
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                manifest.pendingCursor.failedDocIds[snapshot.docId] = msg;
                rollbackErrors.push(`${snapshot.name || snapshot.docId}：${msg}`);
            }
        }

        if (rollbackErrors.length > 0) {
            manifest.state = "VERIFIED";
            manifest.updatedAt = Date.now();
            await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest).catch(() => {});
            throw new Error(`回滚未完成（Fail-Closed，未提交 ROLLBACK_RESTORED）：${rollbackErrors.join("；")}`);
        }

        manifest.state = "ROLLBACK_RESTORED";
        manifest.pendingCursor = { processedDocIds: [], failedDocIds: {}, chunkIndex: 0 };
        manifest.updatedAt = Date.now();
        await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest);
        await flushBlockIndex();
        invalidateRoster();

        return {
            state: manifest.state,
            restoredCount,
            removedBlocksCount,
            userModifiedPreserved,
            restoredJsonRecords,
            restoredSectionHashes,
        };
    });
}
