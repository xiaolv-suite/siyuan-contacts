/**
 * 人物文档各原子区块同步服务：把人脉基本资料、往来记录、跟进事项、人情往来与纪念日同步为文档内的 Markdown 区块。
 * 契约：各区块拥有独立 custom-lvct-* 属性标记，幂等更新，内容未变不触发写入。
 */
import { deleteBlock, findDuplicateMarkedAttrs, normalizeLuteComparableMarkdown, readMarkedBlocks, upsertMarkedBlock, DuplicateMarkedBlockError } from "../api/blocks";
import { KernelPermissionError, KernelResponseError } from "../api/client";
import type { ContactSummary } from "../domain/person";
import { sha256Hex } from "../domain/sha256.ts";
import { clearManagedSectionHash, getManagedSectionHash, saveManagedSectionHash } from "../data/section-hashes.ts";
import { claimManagedSectionReminder, managedSectionReviewKey, markManagedSectionReviewOpenRequested, upsertPendingManagedSection, type PendingManagedSection } from "../data/section-review.ts";
import { CONTACTS_PLUGIN_VERSION } from "../domain/app-version.ts";
import { notifyDocSectionCard, withDocSectionLock } from "./doc-section-seam";
import { t as runtimeText, tError } from "../shared/i18n-runtime";
import { loadInteractionStore } from "../data/interactions";
import { loadJsonStrict } from "../data/storage";
import { assertHostWritable } from "./host-write-guard";
import { normalizeSettings, SETTINGS_STORAGE_KEY } from "../domain/model";
import { loadExchangeStore } from "../data/exchanges";
import { loadAnniversaryStore } from "../data/anniversaries";
import { loadPersonOrigin } from "../data/person-origins.ts";
import { loadPersonKinships } from "../data/kinship.ts";
import { loadSocialPreferencesStore } from "../data/social-preferences.ts";
import { loadPromisesStore } from "../data/promises.ts";
import { loadPersonProjectsStore, markPersonProjectsDocSyncPending } from "../data/projects.ts";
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
import { syncFollowUpTasksToDoc } from "./followup-sync";
import { loadPersonFields } from "./person-fields";
import { enrichContactProfiles } from "./people-profiles";
import type { Plugin } from "siyuan";
import {
    RELATED_SECTION_ATTR,
    INTERACTIONS_SECTION_ATTR,
    PROFILE_SECTION_ATTR,
    FOLLOWUPS_SECTION_ATTR,
    EXCHANGES_SECTION_ATTR,
    ANNIVERSARIES_SECTION_ATTR,
    FACTS_SECTION_ATTR,
    CHANNELS_SECTION_ATTR,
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
    profileSectionMarkdown,
    interactionSectionMarkdown,
    interactionSqlEmbedSectionMarkdown,
    followupsSectionMarkdown,
    exchangesSectionMarkdown,
    anniversariesSectionMarkdown,
    relatedSectionMarkdown,
    buildFactsSectionMarkdown,
    parseFactsSectionMarkdown,
    canonicalizePersonFacts,
    dedupePersonFacts,
    findDuplicatePersonFact,
    normalizePersonFactCategory,
    normalizePersonFactSourceRef,
    samePersonFacts,
    channelsSectionMarkdown,
    parseChannelsSectionMarkdown,
    socialPreferencesSectionMarkdown,
    promisesSectionMarkdown,
    parseSocialPreferencesSectionMarkdown,
    parsePromisesSectionMarkdown,
    projectsSectionMarkdown,
    parseProjectsSectionMarkdown,
    topicsSectionMarkdown,
    giftIdeasSectionMarkdown,
    scratchpadSectionMarkdown,
    cadenceSectionMarkdown,
    parseCadenceSectionMarkdown,
    itinerariesSectionMarkdown,
    parseItinerariesSectionMarkdown,
    lifecycleStageSectionMarkdown,
    parseLifecycleStageSectionMarkdown,
    aliasesSectionMarkdown,
    parseAliasesSectionMarkdown,
    relationshipLabelsSectionMarkdown,
    parseRelationshipLabelsSectionMarkdown,
    reminderDismissalsSectionMarkdown,
    parseReminderDismissalsSectionMarkdown,
    registrySectionMarkdown,
    parseRegistrySectionMarkdown,
    lightweightOrgsSectionMarkdown,
    parseLightweightOrgsSectionMarkdown,
    type PersonFactDraft,
    type PersonFactItem,
    type ProfileSectionDetails,
} from "../domain/doc-section.ts";
import { toLocalDateKey } from "../domain/interactions.ts";
import type { LightweightAffiliation } from "../domain/lightweight-org.ts";
import type { ContactChannel } from "../domain/person-channels.ts";
import type { PersonSocialPreferenceItem } from "../domain/social-preferences.ts";
import type { PersonPromiseItem } from "../domain/promises.ts";
import type { PersonProjectItem } from "../domain/projects.ts";
import type { PersonCadence } from "../domain/cadence.ts";
import type { PersonItineraryItem } from "../domain/itineraries.ts";
import type { PersonLifecycleRecord } from "../domain/lifecycle-stage.ts";
import type { PersonAlias } from "../domain/alias-core.ts";
import type { PersonRelationshipLabels } from "../domain/person-relationship-labels.ts";
import type { ReminderDismissal } from "../domain/reminder-dismissals.ts";

export {
    RELATED_SECTION_ATTR,
    INTERACTIONS_SECTION_ATTR,
    PROFILE_SECTION_ATTR,
    FOLLOWUPS_SECTION_ATTR,
    EXCHANGES_SECTION_ATTR,
    ANNIVERSARIES_SECTION_ATTR,
    FACTS_SECTION_ATTR,
    CHANNELS_SECTION_ATTR,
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
    profileSectionMarkdown,
    interactionSectionMarkdown,
    interactionSqlEmbedSectionMarkdown,
    followupsSectionMarkdown,
    exchangesSectionMarkdown,
    anniversariesSectionMarkdown,
    relatedSectionMarkdown,
    buildFactsSectionMarkdown,
    parseFactsSectionMarkdown,
    canonicalizePersonFacts,
    dedupePersonFacts,
    findDuplicatePersonFact,
    normalizePersonFactCategory,
    normalizePersonFactSourceRef,
    samePersonFacts,
    channelsSectionMarkdown,
    parseChannelsSectionMarkdown,
    socialPreferencesSectionMarkdown,
    promisesSectionMarkdown,
    parseSocialPreferencesSectionMarkdown,
    parsePromisesSectionMarkdown,
    projectsSectionMarkdown,
    parseProjectsSectionMarkdown,
    topicsSectionMarkdown,
    giftIdeasSectionMarkdown,
    scratchpadSectionMarkdown,
    cadenceSectionMarkdown,
    parseCadenceSectionMarkdown,
    itinerariesSectionMarkdown,
    parseItinerariesSectionMarkdown,
    lifecycleStageSectionMarkdown,
    parseLifecycleStageSectionMarkdown,
    aliasesSectionMarkdown,
    parseAliasesSectionMarkdown,
    relationshipLabelsSectionMarkdown,
    parseRelationshipLabelsSectionMarkdown,
    reminderDismissalsSectionMarkdown,
    parseReminderDismissalsSectionMarkdown,
    registrySectionMarkdown,
    parseRegistrySectionMarkdown,
    lightweightOrgsSectionMarkdown,
    parseLightweightOrgsSectionMarkdown,
    type PersonFactDraft,
    type PersonFactItem,
};

export class RelatedProjectionUnknownError extends Error {}

/** 全量同步收尾批量核对重复标记时覆盖的受控区块属性。 */
/** 手动“同步到文档”时对该文档开启一次显式的人工确认采用（仅非破坏写入生效）。 */
const forceAdoptDocs = new Set<string>();
/** 批量复核面板单条「采用最新模板」：仅对指定受控属性开启一次 forceAdopt。 */
const forceAdoptAttrDocs = new Map<string, Set<string>>();

export const MANAGED_SECTION_ATTRS: readonly string[] = [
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
];

export class ManagedSectionUserEditError extends Error {
    readonly docId: string;
    readonly attrName: string;
    readonly sectionLabel: string;
    readonly reason: "user-edit" | "unverifiable";

    constructor(docId: string, attrName: string, sectionLabel: string, reason: "user-edit" | "unverifiable" = "user-edit") {
        super(reason === "unverifiable"
            ? tError("docSection.sectionUnverifiable", "受控区块「{section}」缺少可核验的管理哈希，已保留原文；请人工核对后再清理", { section: sectionLabel })
            : tError("docSection.sectionUserEdited", "检测到您已手工修改文档「{section}」受控区块，已熔断自动覆写以保护您的编辑", { section: sectionLabel }));
        this.name = "ManagedSectionUserEditError";
        this.docId = docId;
        this.attrName = attrName;
        this.sectionLabel = sectionLabel;
        this.reason = reason;
    }
}

function contentWithoutIal(markdown: string): string {
    const withoutIal = markdown.replace(/\r\n/g, "\n").trim()
        .replace(/\n\s*\{:[^}]*\}\s*$/g, "").trim();
    const superMatch = withoutIal.match(/^\{\{\{(?:row|col)\n([\s\S]*?)\n*\}\}\}$/);
    return superMatch ? superMatch[1].trim() : withoutIal;
}

export function computeManagedSectionHash(markdown: string): string {
    const body = contentWithoutIal(markdown);
    return sha256Hex(normalizeLuteComparableMarkdown(body));
}

function isSameSectionContent(actualMarkdown: string, expectedMarkdown: string): boolean {
    const actual = contentWithoutIal(actualMarkdown);
    if (actual === expectedMarkdown) return true;
    return normalizeLuteComparableMarkdown(actual) === normalizeLuteComparableMarkdown(expectedMarkdown);
}

/**
 * 内容一致早返回前补记托管基线哈希（记账补写）：
 * 仅在规范化比较确认与插件模板/上次托管内容一致时调用，不触发任何正文写请求。
 */
async function rememberSameManagedSectionHash(
    plugin: Plugin | undefined,
    docId: string,
    attrName: string,
    markdown: string,
): Promise<void> {
    await saveManagedSectionHash(plugin, docId, attrName, computeManagedSectionHash(markdown)).catch(() => {});
}

/** 单次提醒去重：持久化按「每文档每插件版本一次」；无存储插件时退回本模块内存兜底。 */
const fallbackReminderNotified = new Map<string, string>();

async function claimBlockedReminder(plugin: Plugin | undefined, docId: string): Promise<boolean> {
    if (plugin && typeof (plugin as any).loadData === "function" && typeof (plugin as any).saveData === "function") {
        try {
            return await claimManagedSectionReminder(plugin, docId, CONTACTS_PLUGIN_VERSION);
        } catch (err) {
            console.warn("[LvContacts] 受控区块提醒去重状态写入失败，退回会话内去重:", err);
        }
    }
    if (fallbackReminderNotified.get(docId) === CONTACTS_PLUGIN_VERSION) return false;
    fallbackReminderNotified.set(docId, CONTACTS_PLUGIN_VERSION);
    return true;
}

function requestOpenManagedSectionReview(): void {
    markManagedSectionReviewOpenRequested();
    try {
        if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
            window.dispatchEvent(new CustomEvent("lvct:managed-section-review-open"));
        }
    } catch {}
}

interface BlockedBatchState {
    plugin?: Plugin;
    silent: boolean;
    items: Array<{ docId: string; attrName: string; sectionLabel: string; reason: "user-edit" | "unverifiable"; message: string }>;
    freshDocs: Set<string>;
    seenDocs: Set<string>;
}

let activeBlockedBatch: BlockedBatchState | null = null;

function beginBlockedBatch(plugin: Plugin | undefined, silent: boolean): BlockedBatchState {
    return { plugin, silent, items: [], freshDocs: new Set<string>(), seenDocs: new Set<string>() };
}

/**
 * 批量同步（全量回填/批量档案同步）外层聚合作用域：
 * 期间所有受控区块阻塞事件只记录到本次聚合卡，不逐条弹卡；结束后统一弹 1 张
 * 「N 个受控区块待核对」卡并带批量复核入口。
 */
export async function runManagedSectionBlockedBatch<T>(plugin: Plugin | undefined, task: () => Promise<T>): Promise<T> {
    const parent = activeBlockedBatch;
    const ctx = beginBlockedBatch(plugin, false);
    activeBlockedBatch = ctx;
    try {
        const result = await task();
        if (ctx.items.length > 0) {
            try {
                await notifyDocSectionCard({
                    source: runtimeText("appName", "小驴人脉"),
                    title: runtimeText("docSection.batchBlockedTitle", "受控区块待核对"),
                    message: runtimeText("docSection.batchBlockedMessage", "本次批量同步发现 {blocks} 个受控区块待核对（涉及 {docs} 篇人物文档），已保留原文未覆盖。请逐条对照原文与最新模板后选择「保留我的原文为基线」或「采用最新模板」。", { blocks: ctx.items.length, docs: ctx.freshDocs.size }),
                    level: "warn",
                    duration: 12000,
                    actions: [{ label: runtimeText("docSection.openBatchReview", "打开批量复核"), primary: true, onClick: requestOpenManagedSectionReview }],
                });
            } catch {}
        }
        return result;
    } finally {
        activeBlockedBatch = parent;
    }
}

/** 复核操作内部重同步时静默其他受控区块阻塞提示，不再触发新的提醒卡。 */
export async function runWithManagedSectionNotificationsSuppressed<T>(task: () => Promise<T>): Promise<T> {
    const parent = activeBlockedBatch;
    const ctx = beginBlockedBatch(parent?.plugin, true);
    activeBlockedBatch = ctx;
    try {
        return await task();
    } finally {
        activeBlockedBatch = parent;
    }
}

async function recordBlockedManagedSection(
    plugin: Plugin | undefined,
    error: ManagedSectionUserEditError,
    expectedMarkdown: string,
    actualMarkdown: string,
): Promise<void> {
    if (!plugin) return;
    const entry: PendingManagedSection = {
        key: managedSectionReviewKey(error.docId, error.attrName),
        docId: error.docId,
        attrName: error.attrName,
        sectionLabel: error.sectionLabel,
        reason: error.reason,
        expectedMarkdown: String(expectedMarkdown ?? ""),
        actualMarkdown: String(actualMarkdown ?? ""),
        detectedAt: Date.now(),
        version: CONTACTS_PLUGIN_VERSION,
    };
    try {
        await upsertPendingManagedSection(plugin, entry);
    } catch (err) {
        console.warn("[LvContacts] 受控区块待核对状态持久化失败:", err);
    }
}

async function notifyManagedSectionBlocked(
    plugin: Plugin | undefined,
    error: ManagedSectionUserEditError,
    expectedMarkdown: string,
    actualMarkdown: string,
): Promise<ManagedSectionUserEditError> {
    const batch = activeBlockedBatch;
    if (batch && batch.silent) return error;
    await recordBlockedManagedSection(batch?.plugin ?? plugin, error, expectedMarkdown, actualMarkdown);

    if (batch) {
        if (!batch.seenDocs.has(error.docId)) {
            batch.seenDocs.add(error.docId);
            const fresh = await claimBlockedReminder(batch.plugin ?? plugin, error.docId);
            if (fresh) batch.freshDocs.add(error.docId);
        }
        if (batch.freshDocs.has(error.docId)) {
            batch.items.push({
                docId: error.docId,
                attrName: error.attrName,
                sectionLabel: error.sectionLabel,
                reason: error.reason,
                message: error.message,
            });
        }
        return error;
    }

    const fresh = await claimBlockedReminder(plugin, error.docId);
    if (!fresh) return error;
    try {
        await notifyDocSectionCard({
            source: runtimeText("appName", "小驴人脉"),
            title: error.reason === "unverifiable"
                ? runtimeText("docSection.blockedUnverifiableTitle", "受控区块待人工核对")
                : runtimeText("docSection.blockedUserEditTitle", "受控区块手工编辑保护"),
            message: error.message,
            level: "warn",
            duration: 6000,
            actions: [{ label: runtimeText("docSection.openBatchReview", "打开批量复核"), onClick: requestOpenManagedSectionReview }],
        });
    } catch {}
    return error;
}

/**
 * 托管区块安全写入器（R5）：
 * 1. 若因跨窗口并发产生重复受控块（existing.length > 1），清理冗余副本并保留首块为唯一真源；
 * 2. 写入前核对上次记录的规范化内容哈希，若发现用户手工编辑过该托管段，立即熔断并提示，绝不静默覆写；
 * 3. 写入收敛后更新规范化哈希。
 */
async function writeManagedSectionGuarded(
    plugin: Plugin | undefined,
    docId: string,
    attrName: string,
    sectionLabel: string,
    markdown: string,
    existing: Array<{ id: string; markdown: string }>,
    options: { approvedExistingHash?: string; forceAdoptHash?: boolean } = {},
): Promise<void> {
    assertHostWritable();
    const recordedHash = await getManagedSectionHash(plugin, docId, attrName).catch(() => null);
    const forceAdopt = options.forceAdoptHash === true || forceAdoptDocs.has(docId) || forceAdoptAttrDocs.get(docId)?.has(attrName) === true;
    const destructive = markdown === "" || existing.length > 1;
    // 清空或去重前必须逐块核验管理哈希：缺哈希/内容不匹配一律 fail-closed，保留正文并提示人工核对。
    if (destructive && existing.length > 0) {
        for (const block of existing) {
            const blockHash = computeManagedSectionHash(block.markdown);
            const matchesRecorded = Boolean(recordedHash) && blockHash === recordedHash;
            // 调用方以 approvedExistingHash 证明单块原文来自旧版机器模板且未被手改时，允许清理/升级到新基线；
            // 多块重复仍必须已有可核验的管理哈希，不能仅凭模板证明放行。
            const matchesApproved = existing.length === 1 && Boolean(options.approvedExistingHash)
                && blockHash === options.approvedExistingHash;
            if (matchesRecorded || matchesApproved) continue;
            const reason = recordedHash ? "user-edit" : "unverifiable";
            throw await notifyManagedSectionBlocked(plugin, new ManagedSectionUserEditError(docId, attrName, sectionLabel, reason), markdown, block.markdown);
        }
    }

    let targetExisting = existing;
    if (targetExisting.length > 1) {
        const canonical = targetExisting[0];
        for (const dup of targetExisting.slice(1)) {
            await deleteBlock(dup.id).catch(() => {});
        }
        targetExisting = [canonical];
    }

    if (targetExisting.length === 0 && !markdown) return;
    if (targetExisting.length === 1 && isSameSectionContent(targetExisting[0].markdown, markdown)) {
        const curHash = computeManagedSectionHash(markdown);
        await saveManagedSectionHash(plugin, docId, attrName, curHash).catch(() => {});
        return;
    }

    if (targetExisting.length === 1) {
        const actualHash = computeManagedSectionHash(targetExisting[0].markdown);
        const nextHash = computeManagedSectionHash(markdown);
        // 跨端缺失 managed-section-hashes.json 时不能因此放行覆写：实际内容既不是上次托管
        // 指纹、也不是本次预期内容时一律 fail-closed，提示人工核对。
        if (!recordedHash) {
            if (actualHash !== nextHash && actualHash !== options.approvedExistingHash && !forceAdopt) {
                throw await notifyManagedSectionBlocked(plugin, new ManagedSectionUserEditError(docId, attrName, sectionLabel, "unverifiable"), markdown, targetExisting[0].markdown);
            }
        } else if (actualHash !== recordedHash && actualHash !== nextHash && actualHash !== options.approvedExistingHash) {
            throw await notifyManagedSectionBlocked(plugin, new ManagedSectionUserEditError(docId, attrName, sectionLabel), markdown, targetExisting[0].markdown);
        }
    }

    await upsertMarkedBlock(docId, attrName, markdown, targetExisting[0]?.id);
    if (markdown) {
        await saveManagedSectionHash(plugin, docId, attrName, computeManagedSectionHash(markdown)).catch(() => {});
    } else {
        await clearManagedSectionHash(plugin, docId, attrName).catch(() => {});
    }
}

export async function syncPersonProfileDocSectionUnlocked(
    person: ContactSummary,
    options: { strict?: boolean; plugin?: Plugin; onIntent?: (markdown: string) => void | Promise<void>; legacyApprovedHash?: string; approvedSnapshot?: ContactSummary; forceAdoptHash?: boolean } = {},
): Promise<void> {
    if (!person.docId) return;
    const existing = await readMarkedBlocks(person.docId, PROFILE_SECTION_ATTR);
    let personForProfile = person;
    if (options.plugin && person.profile === undefined) {
        try {
            [personForProfile] = await enrichContactProfiles([person], options.plugin);
        } catch (err) {
            console.warn("[LvContacts] 读取人物 profile 未完成，将保留既有组织/称谓行:", err);
        }
    }
    let details: ProfileSectionDetails | undefined;
    if (options.plugin) {
        try {
            const [origin, kinships] = await Promise.all([
                loadPersonOrigin(options.plugin, person.docId).catch(() => null),
                loadPersonKinships(options.plugin, person.docId).catch(() => []),
            ]);
            details = {
                origin: origin ? {
                    metAt: origin.metAt,
                    introducedByDocId: origin.introducedByDocId,
                } : null,
                kinships,
            };
        } catch {}
    }
    const markdown = profileSectionMarkdown(personForProfile, details);
    const approvedProfileSnapshot = options.approvedSnapshot
        ? { ...options.approvedSnapshot, profile: options.approvedSnapshot.profile ?? personForProfile.profile }
        : undefined;
    const approvedExistingHash = approvedProfileSnapshot
        ? computeManagedSectionHash(profileSectionMarkdown(approvedProfileSnapshot, details))
        : options.legacyApprovedHash;
    // profile 读取失败时不得用缺省投影抹掉既有组织/称谓行；保留原文，等待下一次成功读取。
    if (personForProfile.profile === undefined && existing.length === 1
        && /(\*\*工作单位\*\*|\*\*学校\*\*|\*\*家庭\*\*|\*\*我的关系\*\*)/.test(existing[0].markdown)) {
        return;
    }
    if (existing.length === 0 && !markdown) return;
    if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
        await rememberSameManagedSectionHash(options.plugin, person.docId, PROFILE_SECTION_ATTR, markdown);
        return;
    }
    try {
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(options.plugin, person.docId, PROFILE_SECTION_ATTR, "基本资料档案", markdown, existing, {
            approvedExistingHash,
            forceAdoptHash: options.forceAdoptHash,
        });
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 人脉基本档案同步到正文未完成", err);
    }
}

/** 同步某人物文档的正文基本资料档案区块（真实落盘到思源笔记正文，受 withDocLock 保护） */
export async function syncPersonProfileDocSection(
    person: ContactSummary,
    options: { strict?: boolean; plugin?: Plugin; onIntent?: (markdown: string) => void | Promise<void>; legacyApprovedHash?: string; approvedSnapshot?: ContactSummary; forceAdoptHash?: boolean } = {},
): Promise<void> {
    if (!person.docId) return;
    return withDocSectionLock(person.docId, () => syncPersonProfileDocSectionUnlocked(person, options));
}

function sameChannelSet(left: readonly ContactChannel[], right: readonly ContactChannel[]): boolean {
    if (left.length !== right.length) return false;
    const key = (channel: ContactChannel) => [
        channel.id, channel.type, channel.label.trim(), channel.value.trim(), channel.isPrimary ? "1" : "0",
    ].join("\u0001");
    return left.map(key).sort().join("\u0000") === right.map(key).sort().join("\u0000");
}

export async function syncChannelsDocSectionUnlocked(
    personDocId: string,
    channels: readonly ContactChannel[],
    options: { strict?: boolean; plugin?: Plugin; approvedExistingHash?: string; legacyChannels?: readonly ContactChannel[]; forceAdoptHash?: boolean } = {},
): Promise<void> {
    if (!personDocId) return;
    const existing = await readMarkedBlocks(personDocId, CHANNELS_SECTION_ATTR);
    const markdown = channelsSectionMarkdown(channels);
    if (existing.length === 0 && !markdown) return;
    // 旧版本曾把条目 ID 写成 HTML 注释；Lute 在正文渲染时会转义注释，导致
    // 用户看到 `<!-- id:... -->`。即使规范化比较认为正文等价，也必须借同步机会清理旧标记。
    const hasLegacyVisibleIdComments = existing.some((block) => /<!--\s*id:[a-zA-Z0-9_-]+\s*-->/i.test(block.markdown));
    if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown) && !hasLegacyVisibleIdComments) {
        await rememberSameManagedSectionHash(options.plugin, personDocId, CHANNELS_SECTION_ATTR, markdown);
        return;
    }
    // 旧模板指纹：能从旧区块无损解析并重渲染为同一正文，说明是机器生成而非手改，可安全升级。
    let approvedExistingHash = options.approvedExistingHash;
    if (existing.length === 1) {
        const parsed = parseChannelsSectionMarkdown(contentWithoutIal(existing[0].markdown));
        if (parsed.length > 0) {
            // 旧 IAL 值语义相等且能无损失重渲染，才认定是未手改的机器区块；任一不满足都保持 fail-closed。
            if (options.legacyChannels
                && sameChannelSet(parsed, options.legacyChannels)
                && isSameSectionContent(existing[0].markdown, channelsSectionMarkdown(parsed))) {
                approvedExistingHash = computeManagedSectionHash(existing[0].markdown);
            } else if (!approvedExistingHash && isSameSectionContent(existing[0].markdown, channelsSectionMarkdown(parsed))) {
                approvedExistingHash = computeManagedSectionHash(existing[0].markdown);
            }
        }
    }
    try {
        await writeManagedSectionGuarded(options.plugin, personDocId, CHANNELS_SECTION_ATTR, "多维通讯方式", markdown, existing, {
            approvedExistingHash,
            forceAdoptHash: options.forceAdoptHash,
        });
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 通讯条目同步到正文未完成", err);
    }
}

/** 同步某人物文档的正文多维通讯条目受控区块（真实落盘到思源笔记正文，受 withDocLock 保护） */
export async function syncChannelsDocSection(
    personDocId: string,
    channels: readonly ContactChannel[],
    options: { strict?: boolean; plugin?: Plugin; approvedExistingHash?: string; legacyChannels?: readonly ContactChannel[]; forceAdoptHash?: boolean } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncChannelsDocSectionUnlocked(personDocId, channels, options));
}

/** 从人物文档正文受控区块回读通讯条目（自愈回退机制） */
export async function loadChannelsFromDoc(personDocId: string): Promise<ContactChannel[]> {
    if (!personDocId) return [];
    try {
        const blocks = await readMarkedBlocks(personDocId, CHANNELS_SECTION_ATTR);
        if (blocks.length === 0) return [];
        return parseChannelsSectionMarkdown(contentWithoutIal(blocks[0].markdown));
    } catch {
        return [];
    }
}

/** 从人物文档正文受控区块回读社交偏好与忌口（自愈回退机制） */
export async function loadSocialPreferencesFromDoc(personDocId: string): Promise<PersonSocialPreferenceItem[]> {
    if (!personDocId) return [];
    try {
        const blocks = await readMarkedBlocks(personDocId, SOCIAL_PREFERENCES_SECTION_ATTR);
        if (blocks.length === 0) return [];
        return parseSocialPreferencesSectionMarkdown(contentWithoutIal(blocks[0].markdown), personDocId);
    } catch {
        return [];
    }
}

/** 从人物文档正文受控区块回读信诺约定（自愈回退机制） */
export async function loadPromisesFromDoc(personDocId: string): Promise<PersonPromiseItem[]> {
    if (!personDocId) return [];
    try {
        const blocks = await readMarkedBlocks(personDocId, PROMISES_SECTION_ATTR);
        if (blocks.length === 0) return [];
        return parsePromisesSectionMarkdown(contentWithoutIal(blocks[0].markdown), personDocId);
    } catch {
        return [];
    }
}

async function resolveConfiguredInteractionMode(plugin: Plugin): Promise<"sql" | "static" | "off"> {
    try {
        const settings = normalizeSettings(await loadJsonStrict(plugin, SETTINGS_STORAGE_KEY));
        const target = settings?.interactionWriteTarget ?? "diary";
        return target === "profile" ? "static" : target === "off" ? "off" : "sql";
    } catch {
        return "sql";
    }
}

export async function syncInteractionDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; ensureEmbed?: boolean; mode?: "sql" | "static" } = {},
): Promise<void> {
    if (!personDocId) return;
    const configuredMode = options.mode ?? await resolveConfiguredInteractionMode(plugin);
    // off 态：任何自动/整档同步都不触碰人物文档，避免把旧日记汇总再写回。
    if (configuredMode === "off") return;
    const existing = await readMarkedBlocks(personDocId, INTERACTIONS_SECTION_ATTR);
    if (configuredMode === "static") {
        // profile 态：人物文档内渲染受控静态区，数据源仍为插件 store；不写日记、不做 SQL 双写。
        const store = await loadInteractionStore(plugin).catch(() => null);
        if (!store) return;
        const tombstones = new Set(store.tombstones);
        const events = store.events
            .filter((event) => event.personDocId === personDocId && !tombstones.has(event.id))
            .sort((first, second) => second.occurredAt - first.occurredAt);
        const markdown = interactionSectionMarkdown(events);
        // store 为空时：仅当文档还没有受控区块才早退；已有旧 SQL/静态块必须继续走空内容删除，
        // 避免 profile 下删除最后一条互动后仍残留陈旧正文。
        if (!markdown && existing.length === 0) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, INTERACTIONS_SECTION_ATTR, markdown);
            return;
        }
        try {
            await writeManagedSectionGuarded(plugin, personDocId, INTERACTIONS_SECTION_ATTR, "往来记录", markdown, existing);
        } catch (err) {
            if (options.strict) throw err;
            console.warn("[LvContacts] 往来记录静态区同步未完成", err);
        }
        return;
    }
    let hasEvents = Boolean(options.ensureEmbed);
    if (!hasEvents && existing.length === 0) {
        try {
            const store = await loadInteractionStore(plugin);
            const tombstones = new Set(store.tombstones);
            hasEvents = store.events.some((e) => e.personDocId === personDocId && !tombstones.has(e.id));
        } catch {
            hasEvents = false;
        }
    }
    // SSOT 零双写：人物文档受控区仅挂 {{SELECT ... ORDER BY created DESC}} SQL 嵌入块，不再抄写静态正文
    const markdown = (hasEvents || existing.length > 0)
        ? interactionSqlEmbedSectionMarkdown(personDocId)
        : "";
    if (existing.length === 0 && !markdown) return;
    if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
        await rememberSameManagedSectionHash(plugin, personDocId, INTERACTIONS_SECTION_ATTR, markdown);
        return;
    }
    try {
        await writeManagedSectionGuarded(plugin, personDocId, INTERACTIONS_SECTION_ATTR, "往来记录", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 互动记录同步到正文未完成", err);
    }
}

/** 同步某人物文档的正文往来记录 SQL 嵌入区块（真实落盘到思源笔记正文，受 withDocLock 互斥排队保护） */
export async function syncInteractionDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; ensureEmbed?: boolean; mode?: "sql" | "static" } = {},
): Promise<void> {
    return withDocSectionLock(personDocId, () => syncInteractionDocSectionUnlocked(plugin, personDocId, options));
}

export async function syncFollowUpsDocSectionUnlocked(plugin: Plugin, personDocId: string, _personName?: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    try {
        // 先按 followUpId 增量 diff 同步原生任务块，保留原有 blockId 与思源双链引用
        const report = await syncFollowUpTasksToDoc(plugin, personDocId);
        if (options.strict && report.failed.length > 0) {
            throw new Error(report.failed[0].message);
        }
        // 仅在同步成功后清理纯静态历史遗留区块（含 custom-lvct-followup 原生任务项的容器绝不删除）；
        // 缺管理哈希或内容不匹配说明可能被手改，保留原文并提示人工核对，绝不无条件删除用户正文。
        const existing = await readMarkedBlocks(personDocId, FOLLOWUPS_SECTION_ATTR);
        for (const b of existing) {
            if (!b.markdown.includes("custom-lvct-followup=")) {
                const recorded = await getManagedSectionHash(plugin, personDocId, FOLLOWUPS_SECTION_ATTR).catch(() => null);
                const actual = computeManagedSectionHash(b.markdown);
                if (!recorded || actual !== recorded) {
                    await notifyManagedSectionBlocked(plugin, new ManagedSectionUserEditError(personDocId, FOLLOWUPS_SECTION_ATTR, "原生跟进任务（旧静态区块）", "unverifiable"), "", b.markdown);
                    continue;
                }
                await deleteBlock(b.id).catch((delErr) => console.warn("[LvContacts] 清理历史静态待办区块失败:", delErr));
            }
        }
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 原生跟进任务同步到正文未完成", err);
    }
}

export async function syncFollowUpsDocSection(plugin: Plugin, personDocId: string, personName?: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncFollowUpsDocSectionUnlocked(plugin, personDocId, personName, options));
}

export async function syncExchangesDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadExchangeStore(plugin);
        const items = store.records.filter((item) => item.personDocId === personDocId);
        const existing = await readMarkedBlocks(personDocId, EXCHANGES_SECTION_ATTR);
        const markdown = exchangesSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, EXCHANGES_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, EXCHANGES_SECTION_ATTR, "人情往来", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 人情往来同步到正文未完成", err);
    }
}

export async function syncExchangesDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncExchangesDocSectionUnlocked(plugin, personDocId, options));
}

export async function syncAnniversariesDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadAnniversaryStore(plugin);
        const items = store.anniversaries[personDocId] ?? [];
        const existing = await readMarkedBlocks(personDocId, ANNIVERSARIES_SECTION_ATTR);
        const markdown = anniversariesSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, ANNIVERSARIES_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, ANNIVERSARIES_SECTION_ATTR, "重要纪念日", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 重要纪念日同步到正文未完成", err);
    }
}

export async function syncAnniversariesDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncAnniversariesDocSectionUnlocked(plugin, personDocId, options));
}

export async function syncSocialPreferencesDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadSocialPreferencesStore(plugin);
        const items = store.preferences[personDocId] ?? [];
        const existing = await readMarkedBlocks(personDocId, SOCIAL_PREFERENCES_SECTION_ATTR);
        const markdown = socialPreferencesSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, SOCIAL_PREFERENCES_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, SOCIAL_PREFERENCES_SECTION_ATTR, "社交偏好与忌口", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 社交偏好同步到正文未完成", err);
    }
}

export async function syncSocialPreferencesDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncSocialPreferencesDocSectionUnlocked(plugin, personDocId, options));
}

export async function syncPromisesDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadPromisesStore(plugin);
        const items = store.promises[personDocId] ?? [];
        const existing = await readMarkedBlocks(personDocId, PROMISES_SECTION_ATTR);
        const markdown = promisesSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, PROMISES_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, PROMISES_SECTION_ATTR, "信诺约定", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 信诺约定同步到正文未完成", err);
    }
}

export async function syncPromisesDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncPromisesDocSectionUnlocked(plugin, personDocId, options));
}

export interface SyncProjectsDocResult {
    synced: boolean;
    docSyncPending: boolean;
    warning?: string;
}

export async function syncProjectsDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; items?: readonly PersonProjectItem[]; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<SyncProjectsDocResult> {
    if (!personDocId) return { synced: true, docSyncPending: false };
    try {
        const store = await loadPersonProjectsStore(plugin);
        const items = options.items ?? (store.projects[personDocId] ?? []);
        const existing = await readMarkedBlocks(personDocId, PROJECTS_SECTION_ATTR);
        const markdown = projectsSectionMarkdown(items);
        if (existing.length === 0 && !markdown) {
            if (store.docSyncPending?.[personDocId]) {
                await markPersonProjectsDocSyncPending(plugin, personDocId, false).catch(() => {});
            }
            return { synced: true, docSyncPending: false };
        }
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, PROJECTS_SECTION_ATTR, markdown);
            if (store.docSyncPending?.[personDocId]) {
                await markPersonProjectsDocSyncPending(plugin, personDocId, false).catch(() => {});
            }
            return { synced: true, docSyncPending: false };
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, PROJECTS_SECTION_ATTR, "协作项目与主题", markdown, existing);
        if (store.docSyncPending?.[personDocId]) {
            await markPersonProjectsDocSyncPending(plugin, personDocId, false).catch(() => {});
        }
        return { synced: true, docSyncPending: false };
    } catch (err) {
        await markPersonProjectsDocSyncPending(plugin, personDocId, true).catch(() => {});
        if (options.strict) throw err;
        const detail = err instanceof Error ? err.message : String(err);
        const warning = runtimeText("docSection.projectsSyncPendingWarning", "协作项目本地记录已更新，但同步思源正文区块失败（已标记待对账）：{detail}", { detail });
        console.warn("[LvContacts]", warning, err);
        return { synced: false, docSyncPending: true, warning };
    }
}

/** 同步某人物文档的「协作项目与主题」受控区块（custom-lv-projects-section，受 withDocLock 保护） */
export async function syncProjectsDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; items?: readonly PersonProjectItem[]; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<SyncProjectsDocResult> {
    if (!personDocId) return { synced: true, docSyncPending: false };
    return withDocSectionLock(personDocId, () => syncProjectsDocSectionUnlocked(plugin, personDocId, options));
}

/** 从人物文档正文受控区块回读「协作项目与主题」（支持双向读写一致与文档自愈恢复） */
export async function loadProjectsFromDoc(personDocId: string): Promise<PersonProjectItem[]> {
    if (!personDocId) return [];
    const blocks = await readMarkedBlocks(personDocId, PROJECTS_SECTION_ATTR);
    if (blocks.length > 1) throw new Error(tError("docSection.multipleProjectBlocks", "存在多个协作项目标记区块，未自动读取；请先核对文档"));
    if (blocks.length === 0) return [];
    return parseProjectsSectionMarkdown(contentWithoutIal(blocks[0].markdown), personDocId);
}

export async function syncTopicsDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadTopicsStore(plugin);
        const items = store.topics[personDocId] ?? [];
        const existing = await readMarkedBlocks(personDocId, TOPICS_SECTION_ATTR);
        const markdown = topicsSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, TOPICS_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, TOPICS_SECTION_ATTR, "会面谈资与备忘", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 会面谈资同步到正文未完成", err);
    }
}

/** 同步会面谈资与备忘到人物正文受控区块 */
export async function syncTopicsDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncTopicsDocSectionUnlocked(plugin, personDocId, options));
}

export async function syncGiftIdeasDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadGiftIdeaStore(plugin);
        const items = store.ideas[personDocId] ?? [];
        const existing = await readMarkedBlocks(personDocId, GIFT_IDEAS_SECTION_ATTR);
        const markdown = giftIdeasSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, GIFT_IDEAS_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, GIFT_IDEAS_SECTION_ATTR, "礼物点子与偏好", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 礼物点子同步到正文未完成", err);
    }
}

/** 同步礼物点子与偏好到人物正文受控区块 */
export async function syncGiftIdeasDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncGiftIdeasDocSectionUnlocked(plugin, personDocId, options));
}

export async function syncScratchpadDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadScratchpadStore(plugin);
        const items = store.notes[personDocId] ?? [];
        const existing = await readMarkedBlocks(personDocId, SCRATCHPAD_SECTION_ATTR);
        const markdown = scratchpadSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, SCRATCHPAD_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, SCRATCHPAD_SECTION_ATTR, "闪念速记便签", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 闪念便签同步到正文未完成", err);
    }
}

/** 同步闪念速记便签到人物正文受控区块 */
export async function syncScratchpadDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncScratchpadDocSectionUnlocked(plugin, personDocId, options));
}

// ── 7 项纯 JSON 业务模块迁入人物 .sy 受控区块 + 双读兼容 ──

export async function syncCadenceDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const map = await loadCadenceMap(plugin);
        const cadence = map[personDocId];
        const existing = await readMarkedBlocks(personDocId, CADENCE_SECTION_ATTR);
        const markdown = cadenceSectionMarkdown(cadence);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, CADENCE_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, CADENCE_SECTION_ATTR, "联系节奏设置", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 联系节奏同步到正文未完成", err);
    }
}

export async function syncCadenceDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncCadenceDocSectionUnlocked(plugin, personDocId, options));
}

export async function loadCadenceFromDoc(personDocId: string): Promise<PersonCadence | null> {
    if (!personDocId) return null;
    try {
        const blocks = await readMarkedBlocks(personDocId, CADENCE_SECTION_ATTR);
        if (blocks.length === 0) return null;
        return parseCadenceSectionMarkdown(contentWithoutIal(blocks[0].markdown));
    } catch {
        return null;
    }
}

export async function loadPersonCadenceDualRead(plugin: Plugin, personDocId: string): Promise<PersonCadence | null> {
    const map = await loadCadenceMap(plugin).catch(() => ({} as Record<string, PersonCadence>));
    if (map[personDocId]) return map[personDocId];
    return loadCadenceFromDoc(personDocId);
}

export async function syncItinerariesDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadItinerariesStore(plugin);
        const items = store.itineraries[personDocId] ?? [];
        const existing = await readMarkedBlocks(personDocId, ITINERARIES_SECTION_ATTR);
        const markdown = itinerariesSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, ITINERARIES_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, ITINERARIES_SECTION_ATTR, "会客拜访行程", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 会客行程同步到正文未完成", err);
    }
}

export async function syncItinerariesDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncItinerariesDocSectionUnlocked(plugin, personDocId, options));
}

export async function loadItinerariesFromDoc(personDocId: string): Promise<PersonItineraryItem[]> {
    if (!personDocId) return [];
    try {
        const blocks = await readMarkedBlocks(personDocId, ITINERARIES_SECTION_ATTR);
        if (blocks.length === 0) return [];
        return parseItinerariesSectionMarkdown(contentWithoutIal(blocks[0].markdown), personDocId);
    } catch {
        return [];
    }
}

export async function loadPersonItinerariesDualRead(plugin: Plugin, personDocId: string): Promise<PersonItineraryItem[]> {
    const store = await loadItinerariesStore(plugin).catch(() => ({ schemaVersion: 1 as const, itineraries: {} as Record<string, PersonItineraryItem[]> }));
    const jsonItems = store.itineraries[personDocId] ?? [];
    const docItems = await loadItinerariesFromDoc(personDocId);
    if (docItems.length === 0) return jsonItems;
    const seen = new Set(jsonItems.map((i) => i.id));
    return [...jsonItems, ...docItems.filter((i) => !seen.has(i.id))];
}

export async function syncLifecycleStageDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadLifecycleStore(plugin);
        const rec = store.records[personDocId];
        const existing = await readMarkedBlocks(personDocId, LIFECYCLE_STAGE_SECTION_ATTR);
        const markdown = lifecycleStageSectionMarkdown(rec);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, LIFECYCLE_STAGE_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, LIFECYCLE_STAGE_SECTION_ATTR, "交往生命周期阶段", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 生命周期阶段同步到正文未完成", err);
    }
}

export async function syncLifecycleStageDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncLifecycleStageDocSectionUnlocked(plugin, personDocId, options));
}

export async function loadLifecycleStageFromDoc(personDocId: string): Promise<PersonLifecycleRecord | null> {
    if (!personDocId) return null;
    try {
        const blocks = await readMarkedBlocks(personDocId, LIFECYCLE_STAGE_SECTION_ATTR);
        if (blocks.length === 0) return null;
        return parseLifecycleStageSectionMarkdown(contentWithoutIal(blocks[0].markdown), personDocId);
    } catch {
        return null;
    }
}

export async function loadPersonLifecycleStageDualRead(plugin: Plugin, personDocId: string): Promise<PersonLifecycleRecord | null> {
    const store = await loadLifecycleStore(plugin).catch(() => ({ schemaVersion: 1 as const, records: {} as Record<string, PersonLifecycleRecord> }));
    if (store.records[personDocId]) return store.records[personDocId];
    return loadLifecycleStageFromDoc(personDocId);
}

export async function syncAliasesDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadPersonAliasStore(plugin);
        const items = store.aliases.filter((a) => a.personDocId === personDocId);
        const existing = await readMarkedBlocks(personDocId, ALIASES_SECTION_ATTR);
        const markdown = aliasesSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, ALIASES_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, ALIASES_SECTION_ATTR, "常用称呼与别名", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 常用称呼别名同步到正文未完成", err);
    }
}

export async function syncAliasesDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncAliasesDocSectionUnlocked(plugin, personDocId, options));
}

export async function loadAliasesFromDoc(personDocId: string): Promise<PersonAlias[]> {
    if (!personDocId) return [];
    try {
        const blocks = await readMarkedBlocks(personDocId, ALIASES_SECTION_ATTR);
        if (blocks.length === 0) return [];
        return parseAliasesSectionMarkdown(contentWithoutIal(blocks[0].markdown), personDocId);
    } catch {
        return [];
    }
}

export async function loadPersonAliasesDualRead(plugin: Plugin, personDocId: string): Promise<PersonAlias[]> {
    const store = await loadPersonAliasStore(plugin).catch(() => ({ schemaVersion: 1 as const, aliases: [] as PersonAlias[], tombstones: [] as string[] }));
    const jsonItems = store.aliases.filter((a) => a.personDocId === personDocId);
    const docItems = await loadAliasesFromDoc(personDocId);
    if (docItems.length === 0) return jsonItems;
    const seen = new Set(jsonItems.map((a) => a.alias.trim().toLowerCase()));
    return [...jsonItems, ...docItems.filter((a) => !seen.has(a.alias.trim().toLowerCase()))];
}

export async function syncRelationshipLabelsDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; selfDocId?: string; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const [store, self] = await Promise.all([
            loadRelationshipLabelStore(plugin),
            options.selfDocId ? Promise.resolve({ selfDocId: options.selfDocId }) : loadSelfIdentity(plugin).catch(() => null),
        ]);
        const selfDocId = self?.selfDocId;
        const rec = selfDocId
            ? store.labels.find((l) => l.personDocId === personDocId && l.selfDocId === selfDocId)
            : store.labels.find((l) => l.personDocId === personDocId);
        const existing = await readMarkedBlocks(personDocId, RELATIONSHIP_LABELS_SECTION_ATTR);
        const markdown = relationshipLabelsSectionMarkdown(rec);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, RELATIONSHIP_LABELS_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, RELATIONSHIP_LABELS_SECTION_ATTR, "与我的关系称谓", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 关系称谓同步到正文未完成", err);
    }
}

export async function syncRelationshipLabelsDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; selfDocId?: string; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncRelationshipLabelsDocSectionUnlocked(plugin, personDocId, options));
}

export async function loadRelationshipLabelsFromDoc(personDocId: string): Promise<PersonRelationshipLabels | null> {
    if (!personDocId) return null;
    try {
        const blocks = await readMarkedBlocks(personDocId, RELATIONSHIP_LABELS_SECTION_ATTR);
        if (blocks.length === 0) return null;
        return parseRelationshipLabelsSectionMarkdown(contentWithoutIal(blocks[0].markdown), personDocId);
    } catch {
        return null;
    }
}

export async function loadPersonRelationshipLabelsDualRead(
    plugin: Plugin,
    personDocId: string,
    selfDocId?: string,
): Promise<PersonRelationshipLabels | null> {
    const store = await loadRelationshipLabelStore(plugin).catch(() => ({ schemaVersion: 1 as const, labels: [] as PersonRelationshipLabels[] }));
    const hit = selfDocId
        ? store.labels.find((l) => l.personDocId === personDocId && l.selfDocId === selfDocId)
        : store.labels.find((l) => l.personDocId === personDocId);
    if (hit) return hit;
    const fromDoc = await loadRelationshipLabelsFromDoc(personDocId);
    if (fromDoc && selfDocId && fromDoc.selfDocId !== selfDocId) return null;
    return fromDoc;
}

export async function syncReminderDismissalsDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const all = await loadReminderDismissals(plugin);
        const items = all.filter((d) => d.personDocId === personDocId);
        const existing = await readMarkedBlocks(personDocId, REMINDER_DISMISSALS_SECTION_ATTR);
        const markdown = reminderDismissalsSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, REMINDER_DISMISSALS_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, REMINDER_DISMISSALS_SECTION_ATTR, "提醒暂缓设置", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 提醒暂缓同步到正文未完成", err);
    }
}

export async function syncReminderDismissalsDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncReminderDismissalsDocSectionUnlocked(plugin, personDocId, options));
}

export async function loadReminderDismissalsFromDoc(personDocId: string): Promise<ReminderDismissal[]> {
    if (!personDocId) return [];
    try {
        const blocks = await readMarkedBlocks(personDocId, REMINDER_DISMISSALS_SECTION_ATTR);
        if (blocks.length === 0) return [];
        return parseReminderDismissalsSectionMarkdown(contentWithoutIal(blocks[0].markdown), personDocId);
    } catch {
        return [];
    }
}

export async function loadPersonReminderDismissalsDualRead(plugin: Plugin, personDocId: string): Promise<ReminderDismissal[]> {
    const all = await loadReminderDismissals(plugin).catch(() => [] as ReminderDismissal[]);
    const jsonItems = all.filter((d) => d.personDocId === personDocId);
    const docItems = await loadReminderDismissalsFromDoc(personDocId);
    if (docItems.length === 0) return jsonItems;
    const seen = new Set(jsonItems.map((d) => d.kind));
    return [...jsonItems, ...docItems.filter((d) => !seen.has(d.kind))];
}

export async function syncRegistryDocSectionUnlocked(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadRegistry(plugin);
        const registeredAt = store.registeredAt[personDocId];
        const existing = await readMarkedBlocks(personDocId, REGISTRY_SECTION_ATTR);
        const markdown = registrySectionMarkdown(registeredAt);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(plugin, personDocId, REGISTRY_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(plugin, personDocId, REGISTRY_SECTION_ATTR, "档案收编信息", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 收编时间同步到正文未完成", err);
    }
}

export async function syncRegistryDocSection(
    plugin: Plugin,
    personDocId: string,
    options: { strict?: boolean; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncRegistryDocSectionUnlocked(plugin, personDocId, options));
}

export async function loadRegistryFromDoc(personDocId: string): Promise<string | null> {
    if (!personDocId) return null;
    try {
        const blocks = await readMarkedBlocks(personDocId, REGISTRY_SECTION_ATTR);
        if (blocks.length === 0) return null;
        return parseRegistrySectionMarkdown(contentWithoutIal(blocks[0].markdown));
    } catch {
        return null;
    }
}

export async function loadPersonRegistryDualRead(plugin: Plugin, personDocId: string): Promise<string | null> {
    const store = await loadRegistry(plugin).catch(() => ({ schemaVersion: 1 as const, registeredAt: {} as Record<string, string> }));
    if (store.registeredAt[personDocId]) return store.registeredAt[personDocId];
    return loadRegistryFromDoc(personDocId);
}

export async function syncLightweightOrgsDocSectionUnlocked(
    personDocId: string,
    items: readonly LightweightAffiliation[],
    options: { strict?: boolean; plugin?: Plugin; onIntent?: (markdown: string) => void | Promise<void>; approvedExistingHash?: string; forceAdoptHash?: boolean } = {},
): Promise<void> {
    if (!personDocId) return;
    try {
        const existing = await readMarkedBlocks(personDocId, LIGHTWEIGHT_ORGS_SECTION_ATTR);
        const markdown = lightweightOrgsSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) {
            await rememberSameManagedSectionHash(options.plugin, personDocId, LIGHTWEIGHT_ORGS_SECTION_ATTR, markdown);
            return;
        }
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(options.plugin, personDocId, LIGHTWEIGHT_ORGS_SECTION_ATTR, "轻量单位与职务", markdown, existing, {
            approvedExistingHash: options.approvedExistingHash,
            forceAdoptHash: options.forceAdoptHash,
        });
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 轻量单位与职务同步到正文未完成", err);
    }
}

export async function syncLightweightOrgsDocSection(
    personDocId: string,
    items: readonly LightweightAffiliation[],
    options: { strict?: boolean; plugin?: Plugin; onIntent?: (markdown: string) => void | Promise<void>; approvedExistingHash?: string; forceAdoptHash?: boolean } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => syncLightweightOrgsDocSectionUnlocked(personDocId, items, options));
}

export async function loadLightweightOrgsFromDoc(personDocId: string): Promise<LightweightAffiliation[]> {
    if (!personDocId) return [];
    try {
        const blocks = await readMarkedBlocks(personDocId, LIGHTWEIGHT_ORGS_SECTION_ATTR);
        if (blocks.length === 0) return [];
        return parseLightweightOrgsSectionMarkdown(contentWithoutIal(blocks[0].markdown));
    } catch {
        return [];
    }
}

/** 读取人物文档中的谈资与关键事实（读取异常或存在多个受控块时显式抛错，禁止静默返回空数组导致后续写入覆盖） */
export async function loadPersonFactsFromDoc(personDocId: string): Promise<PersonFactItem[]> {
    if (!personDocId) return [];
    const blocks = await readMarkedBlocks(personDocId, FACTS_SECTION_ATTR);
    if (blocks.length > 1) throw new Error(tError("docSection.multipleFactBlocksRead", "存在多个事实画像标记区块，未自动读取；请先核对文档"));
    if (blocks.length === 0) return [];
    return parseFactsSectionMarkdown(blocks[0].markdown);
}

/** 调用方已持有 withDocLock 时使用：读改写事务内不得再次申请同一人物文档锁。 */
async function savePersonFactsToDocUnlocked(personDocId: string, items: readonly PersonFactItem[]): Promise<void> {
    const existing = await readMarkedBlocks(personDocId, FACTS_SECTION_ATTR);
    if (existing.length > 1) throw new Error(tError("docSection.multipleFactBlocksWrite", "存在多个事实画像标记区块，未自动覆盖；请先核对文档"));
    const markdown = buildFactsSectionMarkdown(items);
    if (existing.length === 0 && !markdown) return;
    if (existing.length === 1 && contentWithoutIal(existing[0].markdown) === markdown) return;
    await upsertMarkedBlock(personDocId, FACTS_SECTION_ATTR, markdown, existing[0]?.id);
}

/** 保存/更新人物文档中的谈资与关键事实区块（受 withDocLock 互斥排队保护；旧整段覆盖入口，保留兼容） */
export async function savePersonFactsToDoc(personDocId: string, items: readonly PersonFactItem[]): Promise<void> {
    assertHostWritable();
    if (!personDocId) return;
    return withDocSectionLock(personDocId, () => savePersonFactsToDocUnlocked(personDocId, items));
}

/**
 * M-12 事实画像单写服务：在 withDocLock 内完成读→变更→按 id/sourceRef 去重→写→回读。
 * 所有 UI / 服务桥 / 合并迁移的事实写入统一走此入口，避免锁外读旧数组整段写回丢更新。
 */
export async function updatePersonFacts(
    _plugin: unknown,
    personDocId: string,
    mutator: (current: readonly PersonFactItem[]) => readonly PersonFactItem[] | Promise<readonly PersonFactItem[]>,
): Promise<PersonFactItem[]> {
    assertHostWritable();
    if (!personDocId) throw new Error(tError("docSection.personDocIdMissingUpdate", "人物文档 ID 为空，事实未更新"));
    if (typeof mutator !== "function") throw new Error(tError("docSection.factMutatorMissing", "缺少事实更新函数"));
    return withDocSectionLock(personDocId, async () => {
        const current = await loadPersonFactsFromDoc(personDocId);
        const proposed = await mutator(current.map((item) => ({ ...item })));
        if (!Array.isArray(proposed)) throw new Error(tError("docSection.factUpdateInvalid", "事实更新结果无效"));
        const deduped = dedupePersonFacts(proposed);
        const expected = canonicalizePersonFacts(deduped);
        if (samePersonFacts(canonicalizePersonFacts(current), expected)) return current;
        await savePersonFactsToDocUnlocked(personDocId, deduped);
        const verified = await loadPersonFactsFromDoc(personDocId);
        if (!samePersonFacts(expected, verified)) {
            throw new Error(tError("docSection.factReadbackMismatch", "事实写入后回读与预期不一致，请先核对人物文档事实区块"));
        }
        return verified;
    });
}

export interface AppendPersonFactResult {
    item: PersonFactItem;
    appended: boolean;
    items: PersonFactItem[];
}

/**
 * M-12 幂等追加事实：同一 id 或同一非空 sourceRef 视为同一次写入，重试/并发只保留一条并返回原事实。
 * 读改写与写后回读均在 updatePersonFacts 的文档锁事务内完成。
 */
export async function appendPersonFact(
    plugin: unknown,
    personDocId: string,
    input: PersonFactDraft,
): Promise<AppendPersonFactResult> {
    assertHostWritable();
    if (!personDocId) throw new Error(tError("docSection.personDocIdMissingAppend", "人物文档 ID 为空，事实未追加"));
    const text = input && typeof input.text === "string" ? input.text.trim() : "";
    if (!text) throw new Error(tError("docSection.factTextEmpty", "事实内容不能为空"));
    const sourceRef = normalizePersonFactSourceRef(input.sourceRef);
    const rawDate = typeof input.date === "string" ? input.date.trim() : "";
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : toLocalDateKey(new Date());
    const category = normalizePersonFactCategory(input.category ?? "quote");
    const rawId = typeof input.id === "string" ? input.id.trim() : "";
    const id = /^[a-zA-Z0-9_-]+$/.test(rawId) ? rawId : `fact-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const candidate: PersonFactItem = {
        id,
        text,
        category,
        date,
        ...(sourceRef ? { sourceRef } : {}),
        ...(category === "preference" && input.isTaboo ? { isTaboo: true } : {}),
    };
    let existing: PersonFactItem | null = null;
    let appended = false;
    const items = await updatePersonFacts(plugin, personDocId, (current) => {
        const duplicate = findDuplicatePersonFact(current, candidate);
        if (duplicate) {
            existing = duplicate;
            return current;
        }
        appended = true;
        return [candidate, ...current];
    });
    if (!appended) {
        return {
            item: existing ?? items.find((entry) => entry.id === candidate.id) ?? items[0] ?? candidate,
            appended: false,
            items,
        };
    }
    return {
        item: items.find((entry) => entry.id === candidate.id) ?? items[0] ?? candidate,
        appended: true,
        items,
    };
}

/** 同步人物文档的补充资料受控区块（由 savePersonFields 直接维护于文档内，此处仅核实可达与无损读取） */
export async function syncPersonFieldsDocSection(personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    try {
        await loadPersonFields(personDocId);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 补充资料同步到正文未完成", err);
    }
}

/** 完整同步人脉档案、往来记录、原生跟进计划、补充资料、人情账目与纪念日到思源独立文档正文（外层单锁 + *Unlocked 严格顺序防重入死锁） */
export async function syncFullPersonDocument(
    plugin: Plugin,
    person: ContactSummary,
    options: {
        skipProfile?: boolean;
        approvedProfileSnapshot?: ContactSummary;
        approvedChannelsHash?: string;
        legacyChannels?: readonly ContactChannel[];
        approvedLightweightOrgsHash?: string;
        forceAdoptHash?: boolean;
        /** 仅对指定受控属性开启一次人工采用（批量复核单条「采用最新模板」），不连带采用同文档其他区块。 */
        forceAdoptAttr?: string;
        /** 手动同步时把不可核验区块暴露给调用方；后台镜像/恢复默认继续静默跳过。 */
        surfaceUnverifiable?: boolean;
    } = {},
): Promise<void> {
    if (!person.docId) return;

    await withDocSectionLock(person.docId, async () => {
        if (options.forceAdoptHash) forceAdoptDocs.add(person.docId);
        if (options.forceAdoptAttr) {
            const attrs = forceAdoptAttrDocs.get(person.docId) ?? new Set<string>();
            attrs.add(options.forceAdoptAttr);
            forceAdoptAttrDocs.set(person.docId, attrs);
        }
        try {
        const unverifiableErrors: ManagedSectionUserEditError[] = [];
        const safeRun = async (task: () => Promise<unknown>) => {
            try {
                await task();
            } catch (err) {
                if (err instanceof ManagedSectionUserEditError) {
                    if (options.surfaceUnverifiable && err.reason === "unverifiable") {
                        unverifiableErrors.push(err);
                    }
                    return;
                }
                throw err;
            }
        };

        // 21 个区块原先 Promise.all 并发写，任何一路 flush 都可能抢在其它事务入队前，
        // 造成回读假失败并放大内核/渲染进程压力。改为严格顺序单飞，逐段收敛。
        const tasks: Array<() => Promise<unknown>> = [];
        // 调用方未提供 profile 时，不得用缺省投影抹掉「工作单位/学校/家庭/我的关系」等行。
        const skipProfile = options.skipProfile ?? !person.profile;
        if (!skipProfile) {
            tasks.push(() => syncPersonProfileDocSectionUnlocked(person, {
                strict: true,
                plugin,
                approvedSnapshot: options.approvedProfileSnapshot,
                forceAdoptHash: options.forceAdoptHash,
            }));
        }
        tasks.push(
            () => syncChannelsDocSectionUnlocked(person.docId, person.channels || [], {
                strict: true,
                plugin,
                approvedExistingHash: options.approvedChannelsHash,
                legacyChannels: options.legacyChannels,
                forceAdoptHash: options.forceAdoptHash,
            }),
            () => syncInteractionDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncFollowUpsDocSectionUnlocked(plugin, person.docId).catch((e) => console.warn("[LvContacts] 原生跟进同步未完成:", e)),
            () => syncPersonFieldsDocSection(person.docId, { strict: true }),
            () => syncExchangesDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncAnniversariesDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncSocialPreferencesDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncPromisesDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncProjectsDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncTopicsDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncGiftIdeasDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncScratchpadDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncCadenceDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncItinerariesDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncLifecycleStageDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncAliasesDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncRelationshipLabelsDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncReminderDismissalsDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncRegistryDocSectionUnlocked(plugin, person.docId, { strict: true }),
            () => syncLightweightOrgsDocSectionUnlocked(person.docId, person.lightweightOrgs || [], {
                strict: true,
                plugin,
                approvedExistingHash: options.approvedLightweightOrgsHash,
                forceAdoptHash: options.forceAdoptHash,
            }),
        );
        for (const task of tasks) {
            await safeRun(task);
        }

        // 收尾统一 flush + 单次批量回读：把未走到写后校验的区块也核对一遍重复标记。
        const duplicates = await findDuplicateMarkedAttrs(person.docId, MANAGED_SECTION_ATTRS);
        if (duplicates.length > 0) {
            const first = duplicates[0];
            throw new DuplicateMarkedBlockError(person.docId, first.attrName, first.blockIds);
        }
        if (options.surfaceUnverifiable && unverifiableErrors.length > 0) {
            throw unverifiableErrors[0];
        }
        } finally {
            forceAdoptDocs.delete(person.docId);
            if (options.forceAdoptAttr) {
                const attrs = forceAdoptAttrDocs.get(person.docId);
                attrs?.delete(options.forceAdoptAttr);
                if (attrs && attrs.size === 0) forceAdoptAttrDocs.delete(person.docId);
            }
        }
    });
}

/** 同步某人物文档的相关人物区块（related 为解析好姓名的对方联系人，受 withDocLock 保护） */
export async function syncRelatedSection(person: ContactSummary, related: readonly ContactSummary[]): Promise<void> {
    assertHostWritable();
    if (!person.docId) return;
    return withDocSectionLock(person.docId, async () => {
        const existing = await readMarkedBlocks(person.docId, RELATED_SECTION_ATTR);
        if (existing.length > 1) throw new RelatedProjectionUnknownError(tError("docSection.relatedMultipleBlocks", "存在多个关系标记区块，未自动覆盖；请先核对文档"));
        const markdown = related.length > 0 ? relatedSectionMarkdown(related) : "";
        if (existing.length === 0 && !markdown
            || existing.length === 1 && contentWithoutIal(existing[0].markdown) === markdown) return;
        try {
            await upsertMarkedBlock(person.docId, RELATED_SECTION_ATTR, markdown, existing[0]?.id);
        } catch (cause) {
            const writeRejected = (cause instanceof KernelPermissionError || cause instanceof KernelResponseError)
                && ["/api/block/insertBlock", "/api/block/updateBlock", "/api/block/deleteBlock"].includes(cause.route);
            if (writeRejected) throw cause;
            throw new RelatedProjectionUnknownError(tError("docSection.relatedProjectionUnverifiedWrite", "关系投影请求已发出，但写入或回读结果尚未核实"), { cause });
        }
        let verified: Array<{ id: string; markdown: string }>;
        try {
            verified = await readMarkedBlocks(person.docId, RELATED_SECTION_ATTR);
            const matchesExpected = () => !markdown
                ? verified.length === 0
                : (verified.length === 1 && contentWithoutIal(verified[0].markdown) === markdown);
            if (!matchesExpected() && Boolean((globalThis as any).window?.siyuan?.ws)) {
                for (let retry = 0; retry < 4 && !matchesExpected(); retry++) {
                    await new Promise((r) => setTimeout(r, 250));
                    verified = await readMarkedBlocks(person.docId, RELATED_SECTION_ATTR);
                }
            }
        } catch (cause) {
            throw new RelatedProjectionUnknownError(tError("docSection.relatedProjectionReadFailed", "关系投影请求已发出，但回读失败，结果未知"), { cause });
        }
        if (!markdown ? verified.length !== 0
            : verified.length !== 1 || contentWithoutIal(verified[0].markdown) !== markdown) {
            throw new RelatedProjectionUnknownError(tError("docSection.relatedProjectionReadbackMismatch", "关系投影请求已接受，但回读尚未核实预期内容"));
        }
    });
}

/** 从名册解析某人的相关人（itemID → 对方 ContactSummary，丢弃已删条目） */
export function resolveRelated(person: ContactSummary, roster: readonly ContactSummary[]): ContactSummary[] {
    return roster.filter((other) => other.itemId !== person.itemId
        && (person.relatedItemIds.includes(other.itemId) || other.relatedItemIds.includes(person.itemId)));
}
