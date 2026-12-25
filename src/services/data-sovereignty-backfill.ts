/**
 * 人脉数据主权自愈与全面落盘服务（Data Sovereignty Backfill & Auto-healing）
 *
 * 核心宗旨：
 * 1. 彻底去私有化存储：让联系人多维通讯条目、往来记录、纪念日、人情账目等 100% 在思源原生 Markdown 文档正文中落盘；
 * 2. 存量数据自愈回写：启动与后台空闲检查存量联系人，自动将隐藏属性与存量 JSON 增量回写至正文受控区块；
 * 3. 严格数据安全：受 withDocLock 互斥排队保护，避开用户正在活跃打字的文档，保证无痛升级、零数据丢失。
 */

import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model.ts";
import { getRoster, invalidateRoster } from "./roster.ts";
import { readMarkedBlocks, readMarkedBlocksByRoots, setBlockAttrs } from "../api/blocks.ts";
import {
    syncFullPersonDocument,
    syncChannelsDocSection,
    syncPersonProfileDocSection,
    profileSectionMarkdown,
    computeManagedSectionHash,
    ManagedSectionUserEditError,
    runManagedSectionBlockedBatch,
    MANAGED_SECTION_ATTRS,
    PROFILE_SECTION_ATTR,
    CHANNELS_SECTION_ATTR,
    INTERACTIONS_SECTION_ATTR,
    FOLLOWUPS_SECTION_ATTR,
    EXCHANGES_SECTION_ATTR,
    ANNIVERSARIES_SECTION_ATTR,
    SOCIAL_PREFERENCES_SECTION_ATTR,
    PROMISES_SECTION_ATTR,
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
    LIGHTWEIGHT_ORGS_SECTION_ATTR,
} from "./doc-section.ts";
import { querySql, assertKernelRecord } from "../api/client.ts";
import { normalizeChannels } from "../domain/person-channels.ts";
import { escapeMarkdown } from "../domain/format.ts";
import { LOCATIONS_ATTR, serializeContactLocationsAttr } from "../domain/china-regions.ts";
import { extractLegacyLocationsForMigration } from "../domain/one-doc-migration.ts";
import { loadPersonProjectsStore } from "../data/projects.ts";
import { loadKinshipStore } from "../data/kinship.ts";
import { loadPersonOrigin } from "../data/person-origins.ts";
import { getManagedSectionHash } from "../data/section-hashes.ts";
import { loadInteractionStore } from "../data/interactions.ts";
import { loadFollowUpStore } from "../data/followups.ts";
import { loadExchangeStore } from "../data/exchanges.ts";
import { loadAnniversaryStore } from "../data/anniversaries.ts";
import { loadSocialPreferencesStore } from "../data/social-preferences.ts";
import { loadPromisesStore } from "../data/promises.ts";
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

export interface DataSovereigntyReport {
    totalPeople: number;
    syncedChannelsCount: number;
    pendingChannelsCount: number;
    pendingKinshipNotesCount?: number;
    pendingDocIds: string[];
}

/** 开机空闲体检的决策：默认只读；只有显式 autoWrite=true 才允许写入。 */
export function resolveAutoHealAction(
    pendingCount: number,
    options: { autoWrite?: boolean } = {},
): "idle" | "read-only" | "write" {
    if (!Number.isFinite(pendingCount) || pendingCount <= 0) return "idle";
    return options.autoWrite === true ? "write" : "read-only";
}

/**
 * 检查当前工作区联系人文档的“数据主权/正文落盘”就绪状态
 */
export async function checkDataSovereigntyStatus(
    plugin: Plugin,
    settings: ContactsSettings,
): Promise<DataSovereigntyReport> {
    const people = await getRoster(settings);
    if (!people || people.length === 0) {
        return { totalPeople: 0, syncedChannelsCount: 0, pendingChannelsCount: 0, pendingKinshipNotesCount: 0, pendingDocIds: [] };
    }

    const docIds = people.map((p) => p.docId).filter(Boolean);
    if (docIds.length === 0) {
        return { totalPeople: people.length, syncedChannelsCount: 0, pendingChannelsCount: 0, pendingKinshipNotesCount: 0, pendingDocIds: [] };
    }

    // 覆盖全部 20 项受控区块：批量读取每项标记块，确保各 JSON 领域数据在正文的存在性都被核对。
    const markedByAttr: Record<string, Record<string, string>> = {};
    const markedEntries = await Promise.all(
        MANAGED_SECTION_ATTRS.map(async (attr) => {
            const marked = await readMarkedBlocksByRoots(docIds, attr).catch(() => ({} as Record<string, string>));
            return [attr, marked] as const;
        }),
    );
    for (const [attr, marked] of markedEntries) markedByAttr[attr] = marked;

    // 并发加载所有领域 JSON 存储（每项内部已按 fail-safe 归一，损坏时降级为空库而不是伪造“已同步”）。
    const [
        projectsStore,
        kinshipStore,
        interactionStore,
        followUpStore,
        exchangeStore,
        anniversaryStore,
        socialPreferencesStore,
        promisesStore,
        topicsStore,
        giftIdeaStore,
        scratchpadStore,
        cadenceMap,
        itinerariesStore,
        lifecycleStore,
        aliasStore,
        relationshipLabelStore,
        dismissals,
        registryStore,
        selfIdentity,
    ] = await Promise.all([
        loadPersonProjectsStore(plugin).catch(() => ({ schemaVersion: 1 as const, projects: {} as Record<string, unknown[]> })),
        loadKinshipStore(plugin).catch(() => ({ schemaVersion: 1 as const, kinships: {} as Record<string, Array<{ note?: string }>> })),
        loadInteractionStore(plugin).catch(() => ({ schemaVersion: 1 as const, events: [] as any[], tombstones: [] as string[] })),
        loadFollowUpStore(plugin).catch(() => ({ schemaVersion: 1 as const, items: [] as any[] })),
        loadExchangeStore(plugin).catch(() => ({ schemaVersion: 1 as const, records: [] as any[] })),
        loadAnniversaryStore(plugin).catch(() => ({ schemaVersion: 1 as const, anniversaries: {} as Record<string, any[]> })),
        loadSocialPreferencesStore(plugin).catch(() => ({ schemaVersion: 1 as const, preferences: {} as Record<string, any[]> })),
        loadPromisesStore(plugin).catch(() => ({ schemaVersion: 1 as const, promises: {} as Record<string, any[]> })),
        loadTopicsStore(plugin).catch(() => ({ schemaVersion: 1 as const, topics: {} as Record<string, any[]> })),
        loadGiftIdeaStore(plugin).catch(() => ({ schemaVersion: 1 as const, ideas: {} as Record<string, any[]> })),
        loadScratchpadStore(plugin).catch(() => ({ schemaVersion: 1 as const, notes: {} as Record<string, any[]> })),
        loadCadenceMap(plugin).catch(() => ({} as Record<string, any>)),
        loadItinerariesStore(plugin).catch(() => ({ schemaVersion: 1 as const, itineraries: {} as Record<string, any[]> })),
        loadLifecycleStore(plugin).catch(() => ({ schemaVersion: 1 as const, records: {} as Record<string, any> })),
        loadPersonAliasStore(plugin).catch(() => ({ schemaVersion: 1 as const, aliases: [] as any[], tombstones: [] as string[] })),
        loadRelationshipLabelStore(plugin).catch(() => ({ schemaVersion: 1 as const, labels: [] as any[] })),
        loadReminderDismissals(plugin).catch(() => [] as any[]),
        loadRegistry(plugin).catch(() => ({ schemaVersion: 1 as const, registeredAt: {} as Record<string, string> })),
        loadSelfIdentity(plugin).catch(() => null),
    ]);

    const docHasSection = (docId: string, attr: string): boolean => Boolean(markedByAttr[attr]?.[docId]);
    const tombstoneSet = new Set(interactionStore.tombstones ?? []);
    const interactionTarget = settings.interactionWriteTarget ?? "diary";
    const selfDocId = selfIdentity?.selfDocId;
    const syncedChannelsCount = Object.keys(markedByAttr[CHANNELS_SECTION_ATTR] || {}).length;

    const pendingDocIdSet = new Set<string>();
    let pendingKinshipNotesCount = 0;

    for (const person of people) {
        if (!person.docId) continue;
        const docId = person.docId;

        // 对每一项受控区块，按“该人是否有对应领域数据”推导应有区块（与 sync*DocSection 的空数据早退契约一致）。
        const expectedAttrs = new Set<string>();
        const hasProfileData = Boolean(
            person.phone || person.wechat || person.email || person.birthday
            || person.group || (person.tags && person.tags.length > 0)
            || person.locations?.resident || person.locations?.hometown,
        );
        if (hasProfileData) expectedAttrs.add(PROFILE_SECTION_ATTR);
        // 没有额外通讯方式的联系人永远不会生成通讯受控区块；不能因此永久计入 pending。
        const hasChannels = (person.channels?.length ?? 0) > 0;
        if (hasChannels) expectedAttrs.add(CHANNELS_SECTION_ATTR);
        if (interactionTarget !== "off" && interactionStore.events.some((event) => event.personDocId === docId && !tombstoneSet.has(event.id))) {
            expectedAttrs.add(INTERACTIONS_SECTION_ATTR);
        }
        if (followUpStore.items.some((item) => item.personDocId === docId && item.status === "open" && !item.docBlockId && !item.docMissing)) {
            expectedAttrs.add(FOLLOWUPS_SECTION_ATTR);
        }
        if (exchangeStore.records.some((record) => record.personDocId === docId && record.status !== "cancelled")) {
            expectedAttrs.add(EXCHANGES_SECTION_ATTR);
        }
        if ((anniversaryStore.anniversaries[docId]?.length ?? 0) > 0) expectedAttrs.add(ANNIVERSARIES_SECTION_ATTR);
        if ((socialPreferencesStore.preferences[docId]?.length ?? 0) > 0) expectedAttrs.add(SOCIAL_PREFERENCES_SECTION_ATTR);
        if ((promisesStore.promises[docId]?.length ?? 0) > 0) expectedAttrs.add(PROMISES_SECTION_ATTR);
        if ((projectsStore.projects[docId]?.length ?? 0) > 0) expectedAttrs.add(PROJECTS_SECTION_ATTR);
        if ((topicsStore.topics[docId]?.length ?? 0) > 0) expectedAttrs.add(TOPICS_SECTION_ATTR);
        if ((giftIdeaStore.ideas[docId]?.length ?? 0) > 0) expectedAttrs.add(GIFT_IDEAS_SECTION_ATTR);
        if ((scratchpadStore.notes[docId]?.length ?? 0) > 0) expectedAttrs.add(SCRATCHPAD_SECTION_ATTR);
        if (cadenceMap[docId]) expectedAttrs.add(CADENCE_SECTION_ATTR);
        if ((itinerariesStore.itineraries[docId]?.length ?? 0) > 0) expectedAttrs.add(ITINERARIES_SECTION_ATTR);
        if (lifecycleStore.records[docId]) expectedAttrs.add(LIFECYCLE_STAGE_SECTION_ATTR);
        if (aliasStore.aliases.some((alias) => alias.personDocId === docId)) expectedAttrs.add(ALIASES_SECTION_ATTR);
        const hasRelationshipLabel = selfDocId
            ? relationshipLabelStore.labels.some((label) => label.personDocId === docId && label.selfDocId === selfDocId && Array.isArray(label.labels) && label.labels.length > 0)
            : relationshipLabelStore.labels.some((label) => label.personDocId === docId && Array.isArray(label.labels) && label.labels.length > 0);
        if (hasRelationshipLabel) expectedAttrs.add(RELATIONSHIP_LABELS_SECTION_ATTR);
        if (dismissals.some((dismissal) => dismissal.personDocId === docId)) expectedAttrs.add(REMINDER_DISMISSALS_SECTION_ATTR);
        if (registryStore.registeredAt[docId]) expectedAttrs.add(REGISTRY_SECTION_ATTR);
        if ((person.lightweightOrgs?.length ?? 0) > 0) expectedAttrs.add(LIGHTWEIGHT_ORGS_SECTION_ATTR);

        let sectionPending = false;
        for (const attr of MANAGED_SECTION_ATTRS) {
            if (expectedAttrs.has(attr) && !docHasSection(docId, attr)) {
                sectionPending = true;
                break;
            }
        }
        if (sectionPending) pendingDocIdSet.add(docId);

        const kinList = kinshipStore.kinships[docId] ?? [];
        const notes = kinList.map((k) => (typeof k.note === "string" ? k.note.replace(/[\r\n]+/g, " ").trim() : "")).filter(Boolean);
        if (notes.length > 0) {
            if (!docHasSection(docId, PROFILE_SECTION_ATTR)) {
                pendingDocIdSet.add(docId);
                pendingKinshipNotesCount += 1;
            } else {
                const profileBlocks = await readMarkedBlocks(docId, PROFILE_SECTION_ATTR).catch(() => []);
                const md = profileBlocks[0]?.markdown ?? "";
                if (profileBlocks.length === 1 && notes.some((n) => !md.includes(escapeMarkdown(n)))) {
                    pendingDocIdSet.add(docId);
                    pendingKinshipNotesCount += 1;
                }
            }
        }
    }

    const pendingDocIds = [...pendingDocIdSet];
    return {
        totalPeople: people.length,
        syncedChannelsCount,
        pendingChannelsCount: pendingDocIds.length,
        pendingKinshipNotesCount,
        pendingDocIds,
    };
}

/**
 * 老人物文档一键回填 kinship.note（检测旧 PROFILE_SECTION_ATTR 缺 note 时安全补投影，绝不覆写手写区）
 */
export async function backfillKinshipNotes(
    plugin: Plugin,
    settings: ContactsSettings,
    options?: { docIds?: string[]; shouldAbort?: () => boolean },
): Promise<{ total: number; updated: number; skippedProtected: number; skippedAlreadySynced: number; failed: number }> {
    const [people, kinshipStore] = await Promise.all([
        getRoster(settings),
        loadKinshipStore(plugin),
    ]);
    const filterSet = options?.docIds?.length ? new Set(options.docIds) : null;
    const targets = people.filter((p) => {
        if (!p.docId) return false;
        if (filterSet && !filterSet.has(p.docId)) return false;
        const list = kinshipStore.kinships[p.docId] ?? [];
        return list.some((k) => typeof k.note === "string" && k.note.trim().length > 0);
    });

    let updated = 0;
    let skippedProtected = 0;
    let skippedAlreadySynced = 0;
    let failed = 0;

    for (const person of targets) {
        if (options?.shouldAbort?.()) break;
        try {
            const kinships = kinshipStore.kinships[person.docId] ?? [];
            const existing = await readMarkedBlocks(person.docId, PROFILE_SECTION_ATTR);
            if (existing.length > 1) {
                skippedProtected += 1;
                continue;
            }
            const origin = await loadPersonOrigin(plugin, person.docId).catch(() => null);
            const expectedWithNotes = profileSectionMarkdown(person, {
                origin: origin ? { metAt: origin.metAt, introducedByDocId: origin.introducedByDocId } : null,
                kinships,
            });
            let legacyApprovedHash: string | undefined;
            if (existing.length === 1) {
                const actualHash = computeManagedSectionHash(existing[0].markdown);
                const targetHash = computeManagedSectionHash(expectedWithNotes);
                if (actualHash === targetHash) {
                    skippedAlreadySynced += 1;
                    continue;
                }
                const recordedHash = await getManagedSectionHash(plugin, person.docId, PROFILE_SECTION_ATTR).catch(() => null);
                if (recordedHash && recordedHash !== actualHash) {
                    skippedProtected += 1;
                    continue;
                }
                if (!recordedHash) {
                    // 无记录哈希的旧块：仅当与“无 note 旧版档案格式”一致时才安全升级，防止覆写手写正文
                    const legacyWithoutNotes = profileSectionMarkdown(person, {
                        origin: origin ? { metAt: origin.metAt, introducedByDocId: origin.introducedByDocId } : null,
                        kinships: kinships.map((k) => ({ ...k, note: undefined })),
                    });
                    const legacyHash = computeManagedSectionHash(legacyWithoutNotes);
                    if (actualHash !== legacyHash) {
                        skippedProtected += 1;
                        continue;
                    }
                    legacyApprovedHash = legacyHash;
                }
            }
            await syncPersonProfileDocSection(person, { strict: true, plugin, legacyApprovedHash });
            updated += 1;
        } catch (err) {
            if (err instanceof ManagedSectionUserEditError) {
                skippedProtected += 1;
            } else {
                failed += 1;
            }
        }
    }

    if (updated > 0) invalidateRoster();
    return { total: targets.length, updated, skippedProtected, skippedAlreadySynced, failed };
}

/**
 * 全量联系人文档数据主权回写与自愈同步（支持进度反馈与分批排队）
 */
export async function backfillAllPersonDocuments(
    plugin: Plugin,
    settings: ContactsSettings,
    options?: {
        onProgress?: (current: number, total: number, docId: string) => void;
        docIds?: string[];
        shouldAbort?: () => boolean;
    },
): Promise<{ total: number; success: number; failed: number }> {
    // P-01：整批回填的受控区块阻塞事件在同一会话级聚合为一张卡，避免 N 人 × M 区块逐条刷屏。
    return runManagedSectionBlockedBatch(plugin, () => backfillAllPersonDocumentsInBatch(plugin, settings, options));
}

async function backfillAllPersonDocumentsInBatch(
    plugin: Plugin,
    settings: ContactsSettings,
    options?: {
        onProgress?: (current: number, total: number, docId: string) => void;
        docIds?: string[];
        shouldAbort?: () => boolean;
    },
): Promise<{ total: number; success: number; failed: number }> {
    if (options?.shouldAbort?.()) return { total: 0, success: 0, failed: 0 };
    const people = await getRoster(settings);
    if (options?.shouldAbort?.()) return { total: 0, success: 0, failed: 0 };
    const targetPeople = options?.docIds && options.docIds.length > 0
        ? people.filter((p) => options.docIds!.includes(p.docId))
        : people;

    let success = 0;
    let failed = 0;
    const total = targetPeople.length;

    for (let i = 0; i < total; i++) {
        if (options?.shouldAbort?.()) break;
        const person = targetPeople[i];
        if (!person.docId) continue;
        options?.onProgress?.(i + 1, total, person.docId);

        try {
            // 确保多维通讯条目就位
            let channels = person.channels;
            if (!channels || channels.length === 0) {
                try {
                    const rows = await querySql<unknown>(`SELECT ial FROM blocks WHERE id = '${person.docId}' AND type = 'd' LIMIT 1`);
                    if (rows.length) {
                        const row = assertKernelRecord("/api/query/sql", rows[0]);
                        const ialStr = typeof row.ial === "string" ? row.ial : "";
                        const m = ialStr.match(/custom-lvct-channels="([^"]*)"/);
                        if (m && m[1]) {
                            try {
                                channels = normalizeChannels(JSON.parse(decodeURIComponent(m[1])));
                            } catch {
                                try {
                                    channels = normalizeChannels(JSON.parse(m[1]));
                                } catch {}
                            }
                        }
                    }
                } catch {}
            }
            if (options?.shouldAbort?.()) break;

            const locations = person.locations ?? extractLegacyLocationsForMigration({ ...person, channels: channels || [] });
            const serializedLocs = serializeContactLocationsAttr(locations);
            if (serializedLocs && (!person.locations?.resident && !person.locations?.hometown)) {
                await setBlockAttrs(person.docId, { [LOCATIONS_ATTR]: serializedLocs }).catch(() => {});
            }

            const personToSync = { ...person, channels: channels || [], locations };
            await syncFullPersonDocument(plugin, personToSync);
            if (options?.shouldAbort?.()) break;
            if (channels && channels.length > 0) {
                await syncChannelsDocSection(person.docId, channels, { plugin });
            }
            success++;
        } catch (err) {
            console.warn(`[LvContacts] 数据主权自愈同步文档失败 (${person.docId}):`, err);
            failed++;
        }

        if (options?.shouldAbort?.()) break;
        // 短暂休眠 25ms 避免连续高频磁盘 I/O 阻塞主线程
        if (i < total - 1) {
            await new Promise((r) => setTimeout(r, 25));
        }
    }

    if (!options?.shouldAbort?.()) {
        await backfillKinshipNotes(plugin, settings, {
            docIds: options?.docIds,
            shouldAbort: options?.shouldAbort,
        }).catch(() => undefined);
    }

    if (success > 0) {
        invalidateRoster();
    }
    return { total, success, failed };
}

let inFlightAutoHeal: Promise<void> | null = null;
let autoHealTimer: ReturnType<typeof setTimeout> | number = 0;
let autoHealGeneration = 0;

/**
 * 取消当前排队等待的后台自愈扫描，并立即中止已在执行中的异步写入
 */
export function cancelIdleDataSovereigntyAutoHeal(): void {
    autoHealGeneration += 1;
    if (autoHealTimer) {
        clearTimeout(autoHealTimer);
        autoHealTimer = 0;
    }
    inFlightAutoHeal = null;
}

/**
 * 启动时后台只读体检（S0 默认冻结）
 * 轨道 A：默认推迟 3 分钟（180,000ms），只读检查、绝不静默改写 .sy 正文；
 * 仅当调用方显式传入 `{ autoWrite: true }` 时才执行原增量回填（保留显式开启入口）。
 */
export function scheduleIdleDataSovereigntyAutoHeal(
    plugin: Plugin,
    settings: ContactsSettings,
    delayMs = 180_000,
    options: { autoWrite?: boolean } = {},
): () => void {
    cancelIdleDataSovereigntyAutoHeal();
    if (typeof window === "undefined") return () => {};
    const autoWrite = options.autoWrite === true;

    const scheduledGen = autoHealGeneration;
    autoHealTimer = setTimeout(async () => {
        autoHealTimer = 0;
        if (autoHealGeneration !== scheduledGen) return;
        if (inFlightAutoHeal) return;
        const currentGen = autoHealGeneration;
        const cleanup = () => {
            if (autoHealGeneration === currentGen) {
                inFlightAutoHeal = null;
            }
        };
        const task = (async () => {
            try {
                if (autoHealGeneration !== currentGen) return;
                const report = await checkDataSovereigntyStatus(plugin, settings);
                if (autoHealGeneration !== currentGen) return;
                const action = resolveAutoHealAction(report.pendingChannelsCount, { autoWrite });
                if (action === "read-only") {
                    console.info(`[LvContacts] 只读体检：${report.pendingChannelsCount} 篇联系人文档尚未补齐正文，默认不自动改写；可在设置页手动触发同步`);
                    return;
                }
                if (action === "write") {
                    console.info(`[LvContacts] 检测到 ${report.pendingChannelsCount} 篇联系人文档通讯资料尚未落盘正文，启动后台自愈...`);
                    // 每次空闲最多静默增量自愈 30 篇，杜绝开机卡顿
                    const batchDocIds = report.pendingDocIds.slice(0, 30);
                    if (autoHealGeneration !== currentGen) return;
                    await backfillAllPersonDocuments(plugin, settings, {
                        docIds: batchDocIds,
                        shouldAbort: () => autoHealGeneration !== currentGen,
                    });
                    if (autoHealGeneration !== currentGen) return;
                    console.info(`[LvContacts] 增量通讯资料正文落盘完成 (本批 ${batchDocIds.length} 篇)`);
                }
            } catch (e) {
                console.debug("[LvContacts] 空闲自愈检测旁路忽略:", e);
            } finally {
                cleanup();
            }
        })();
        inFlightAutoHeal = task;
        await task;
    }, delayMs);

    return cancelIdleDataSovereigntyAutoHeal;
}
