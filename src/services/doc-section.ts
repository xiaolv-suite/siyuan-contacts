/**
 * 人物文档各原子区块同步服务：把人脉基本资料、往来记录、跟进事项、人情往来与纪念日同步为文档内的 Markdown 区块。
 * 契约：各区块拥有独立 custom-lvct-* 属性标记，幂等更新，内容未变不触发写入。
 */
import { deleteBlock, normalizeLuteComparableMarkdown, readMarkedBlocks, upsertMarkedBlock } from "../api/blocks";
import { KernelPermissionError, KernelResponseError } from "../api/client";
import type { ContactSummary } from "../domain/person";
import { sha256Hex } from "../domain/sha256.ts";
import { clearManagedSectionHash, getManagedSectionHash, saveManagedSectionHash } from "../data/section-hashes.ts";
import { lvNotify, withDocLock } from "../libs/lv-notice-kit";
import { loadInteractionStore } from "../data/interactions";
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
import { syncFollowUpTasksToDoc } from "./followup-sync";
import { loadPersonFields } from "./person-fields";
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
    profileSectionMarkdown,
    interactionSectionMarkdown,
    followupsSectionMarkdown,
    exchangesSectionMarkdown,
    anniversariesSectionMarkdown,
    relatedSectionMarkdown,
    buildFactsSectionMarkdown,
    parseFactsSectionMarkdown,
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
    type PersonFactItem,
    type ProfileSectionDetails,
} from "../domain/doc-section.ts";
import type { ContactChannel } from "../domain/person-channels.ts";
import type { PersonSocialPreferenceItem } from "../domain/social-preferences.ts";
import type { PersonPromiseItem } from "../domain/promises.ts";
import type { PersonProjectItem } from "../domain/projects.ts";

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
    profileSectionMarkdown,
    interactionSectionMarkdown,
    followupsSectionMarkdown,
    exchangesSectionMarkdown,
    anniversariesSectionMarkdown,
    relatedSectionMarkdown,
    buildFactsSectionMarkdown,
    parseFactsSectionMarkdown,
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
    type PersonFactItem,
};

export class RelatedProjectionUnknownError extends Error {}

export class ManagedSectionUserEditError extends Error {
    readonly docId: string;
    readonly attrName: string;
    readonly sectionLabel: string;

    constructor(docId: string, attrName: string, sectionLabel: string) {
        super(`检测到您已手工修改文档「${sectionLabel}」受控区块，已熔断自动覆写以保护您的编辑`);
        this.name = "ManagedSectionUserEditError";
        this.docId = docId;
        this.attrName = attrName;
        this.sectionLabel = sectionLabel;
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
): Promise<void> {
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
        const recordedHash = await getManagedSectionHash(plugin, docId, attrName).catch(() => null);
        if (recordedHash) {
            const actualHash = computeManagedSectionHash(targetExisting[0].markdown);
            const nextHash = computeManagedSectionHash(markdown);
            if (actualHash !== recordedHash && actualHash !== nextHash) {
                const err = new ManagedSectionUserEditError(docId, attrName, sectionLabel);
                try {
                    lvNotify.card({
                        source: "小驴人脉",
                        title: "受控区块手工编辑保护",
                        message: err.message,
                        level: "warn",
                        duration: 6000,
                    });
                } catch {}
                throw err;
            }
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
    options: { strict?: boolean; plugin?: Plugin; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!person.docId) return;
    const existing = await readMarkedBlocks(person.docId, PROFILE_SECTION_ATTR);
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
    const markdown = profileSectionMarkdown(person, details);
    if (existing.length === 0 && !markdown) return;
    if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) return;
    try {
        await options.onIntent?.(markdown);
        await writeManagedSectionGuarded(options.plugin, person.docId, PROFILE_SECTION_ATTR, "基本资料档案", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 人脉基本档案同步到正文未完成", err);
    }
}

/** 同步某人物文档的正文基本资料档案区块（真实落盘到思源笔记正文，受 withDocLock 保护） */
export async function syncPersonProfileDocSection(
    person: ContactSummary,
    options: { strict?: boolean; plugin?: Plugin; onIntent?: (markdown: string) => void | Promise<void> } = {},
): Promise<void> {
    if (!person.docId) return;
    return withDocLock(person.docId, () => syncPersonProfileDocSectionUnlocked(person, options));
}

export async function syncChannelsDocSectionUnlocked(
    personDocId: string,
    channels: readonly ContactChannel[],
    options: { strict?: boolean; plugin?: Plugin } = {},
): Promise<void> {
    if (!personDocId) return;
    const existing = await readMarkedBlocks(personDocId, CHANNELS_SECTION_ATTR);
    const markdown = channelsSectionMarkdown(channels);
    if (existing.length === 0 && !markdown) return;
    if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) return;
    try {
        await writeManagedSectionGuarded(options.plugin, personDocId, CHANNELS_SECTION_ATTR, "多维通讯方式", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 通讯条目同步到正文未完成", err);
    }
}

/** 同步某人物文档的正文多维通讯条目受控区块（真实落盘到思源笔记正文，受 withDocLock 保护） */
export async function syncChannelsDocSection(
    personDocId: string,
    channels: readonly ContactChannel[],
    options: { strict?: boolean; plugin?: Plugin } = {},
): Promise<void> {
    if (!personDocId) return;
    return withDocLock(personDocId, () => syncChannelsDocSectionUnlocked(personDocId, channels, options));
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

export async function syncInteractionDocSectionUnlocked(plugin: Plugin, personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    const store = await loadInteractionStore(plugin);
    const tombstones = new Set(store.tombstones);
    const events = store.events
        .filter((e) => e.personDocId === personDocId && !tombstones.has(e.id))
        .sort((a, b) => b.occurredAt - a.occurredAt);
    const existing = await readMarkedBlocks(personDocId, INTERACTIONS_SECTION_ATTR);
    const markdown = interactionSectionMarkdown(events);
    if (existing.length === 0 && !markdown) return;
    if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) return;
    try {
        await writeManagedSectionGuarded(plugin, personDocId, INTERACTIONS_SECTION_ATTR, "往来记录", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 互动记录同步到正文未完成", err);
    }
}

/** 同步某人物文档的正文往来记录区块（真实落盘到思源笔记正文，受 withDocLock 互斥排队保护） */
export async function syncInteractionDocSection(plugin: Plugin, personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    return withDocLock(personDocId, () => syncInteractionDocSectionUnlocked(plugin, personDocId, options));
}

export async function syncFollowUpsDocSectionUnlocked(plugin: Plugin, personDocId: string, _personName?: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    try {
        // 先按 followUpId 增量 diff 同步原生任务块，保留原有 blockId 与思源双链引用
        const report = await syncFollowUpTasksToDoc(plugin, personDocId);
        if (options.strict && report.failed.length > 0) {
            throw new Error(report.failed[0].message);
        }
        // 仅在同步成功后清理纯静态历史遗留区块（含 custom-lvct-followup 原生任务项的容器绝不删除）
        const existing = await readMarkedBlocks(personDocId, FOLLOWUPS_SECTION_ATTR);
        for (const b of existing) {
            if (!b.markdown.includes("custom-lvct-followup=")) {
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
    return withDocLock(personDocId, () => syncFollowUpsDocSectionUnlocked(plugin, personDocId, personName, options));
}

export async function syncExchangesDocSectionUnlocked(plugin: Plugin, personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadExchangeStore(plugin);
        const items = store.records.filter((item) => item.personDocId === personDocId);
        const existing = await readMarkedBlocks(personDocId, EXCHANGES_SECTION_ATTR);
        const markdown = exchangesSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) return;
        await writeManagedSectionGuarded(plugin, personDocId, EXCHANGES_SECTION_ATTR, "人情往来", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 人情往来同步到正文未完成", err);
    }
}

export async function syncExchangesDocSection(plugin: Plugin, personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    return withDocLock(personDocId, () => syncExchangesDocSectionUnlocked(plugin, personDocId, options));
}

export async function syncAnniversariesDocSectionUnlocked(plugin: Plugin, personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadAnniversaryStore(plugin);
        const items = store.anniversaries[personDocId] ?? [];
        const existing = await readMarkedBlocks(personDocId, ANNIVERSARIES_SECTION_ATTR);
        const markdown = anniversariesSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) return;
        await writeManagedSectionGuarded(plugin, personDocId, ANNIVERSARIES_SECTION_ATTR, "重要纪念日", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 重要纪念日同步到正文未完成", err);
    }
}

export async function syncAnniversariesDocSection(plugin: Plugin, personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    return withDocLock(personDocId, () => syncAnniversariesDocSectionUnlocked(plugin, personDocId, options));
}

export async function syncSocialPreferencesDocSectionUnlocked(plugin: Plugin, personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadSocialPreferencesStore(plugin);
        const items = store.preferences[personDocId] ?? [];
        const existing = await readMarkedBlocks(personDocId, SOCIAL_PREFERENCES_SECTION_ATTR);
        const markdown = socialPreferencesSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) return;
        await writeManagedSectionGuarded(plugin, personDocId, SOCIAL_PREFERENCES_SECTION_ATTR, "社交偏好与忌口", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 社交偏好同步到正文未完成", err);
    }
}

export async function syncSocialPreferencesDocSection(plugin: Plugin, personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    return withDocLock(personDocId, () => syncSocialPreferencesDocSectionUnlocked(plugin, personDocId, options));
}

export async function syncPromisesDocSectionUnlocked(plugin: Plugin, personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    try {
        const store = await loadPromisesStore(plugin);
        const items = store.promises[personDocId] ?? [];
        const existing = await readMarkedBlocks(personDocId, PROMISES_SECTION_ATTR);
        const markdown = promisesSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) return;
        await writeManagedSectionGuarded(plugin, personDocId, PROMISES_SECTION_ATTR, "信诺约定", markdown, existing);
    } catch (err) {
        if (options.strict) throw err;
        console.warn("[LvContacts] 信诺约定同步到正文未完成", err);
    }
}

export async function syncPromisesDocSection(plugin: Plugin, personDocId: string, options: { strict?: boolean } = {}): Promise<void> {
    if (!personDocId) return;
    return withDocLock(personDocId, () => syncPromisesDocSectionUnlocked(plugin, personDocId, options));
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
        const warning = `协作项目本地记录已更新，但同步思源正文区块失败（已标记待对账）：${detail}`;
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
    return withDocLock(personDocId, () => syncProjectsDocSectionUnlocked(plugin, personDocId, options));
}

/** 从人物文档正文受控区块回读「协作项目与主题」（支持双向读写一致与文档自愈恢复） */
export async function loadProjectsFromDoc(personDocId: string): Promise<PersonProjectItem[]> {
    if (!personDocId) return [];
    const blocks = await readMarkedBlocks(personDocId, PROJECTS_SECTION_ATTR);
    if (blocks.length > 1) throw new Error("存在多个协作项目标记区块，未自动读取；请先核对文档");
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
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) return;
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
    return withDocLock(personDocId, () => syncTopicsDocSectionUnlocked(plugin, personDocId, options));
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
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) return;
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
    return withDocLock(personDocId, () => syncGiftIdeasDocSectionUnlocked(plugin, personDocId, options));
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
        if (existing.length === 1 && isSameSectionContent(existing[0].markdown, markdown)) return;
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
    return withDocLock(personDocId, () => syncScratchpadDocSectionUnlocked(plugin, personDocId, options));
}

/** 读取人物文档中的谈资与关键事实（读取异常或存在多个受控块时显式抛错，禁止静默返回空数组导致后续写入覆盖） */
export async function loadPersonFactsFromDoc(personDocId: string): Promise<PersonFactItem[]> {
    if (!personDocId) return [];
    const blocks = await readMarkedBlocks(personDocId, FACTS_SECTION_ATTR);
    if (blocks.length > 1) throw new Error("存在多个事实画像标记区块，未自动读取；请先核对文档");
    if (blocks.length === 0) return [];
    return parseFactsSectionMarkdown(blocks[0].markdown);
}

/** 保存/更新人物文档中的谈资与关键事实区块（受 withDocLock 互斥排队保护） */
export async function savePersonFactsToDoc(personDocId: string, items: readonly PersonFactItem[]): Promise<void> {
    if (!personDocId) return;
    return withDocLock(personDocId, async () => {
        const existing = await readMarkedBlocks(personDocId, FACTS_SECTION_ATTR);
        if (existing.length > 1) throw new Error("存在多个事实画像标记区块，未自动覆盖；请先核对文档");
        const markdown = buildFactsSectionMarkdown(items);
        if (existing.length === 0 && !markdown) return;
        if (existing.length === 1 && contentWithoutIal(existing[0].markdown) === markdown) return;
        await upsertMarkedBlock(personDocId, FACTS_SECTION_ATTR, markdown, existing[0]?.id);
    });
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

/** 完整同步人脉档案、往来记录、原生跟进计划、补充资料、人情账目与纪念日到思源独立文档正文（外层单锁 + *Unlocked 顺序防重入死锁） */
export async function syncFullPersonDocument(plugin: Plugin, person: ContactSummary): Promise<void> {
    if (!person.docId) return;

    await withDocLock(person.docId, async () => {
        // 清理历史遗留的静态双轨待办块（若存在），彻底消除与原生跟进任务块的重复
        try {
            const legacyStaticFollowups = await readMarkedBlocks(person.docId, FOLLOWUPS_SECTION_ATTR);
            if (legacyStaticFollowups.length > 0) {
                for (const b of legacyStaticFollowups) {
                    await deleteBlock(b.id).catch((delErr) => console.warn("[LvContacts] 清理历史静态待办区块失败:", delErr));
                }
            }
        } catch (err) {
            console.warn("[LvContacts] 检查历史静态待办区块未完成:", err);
        }

        const safeRun = async (task: () => Promise<unknown>) => {
            try {
                await task();
            } catch (err) {
                if (err instanceof ManagedSectionUserEditError) {
                    return;
                }
                throw err;
            }
        };

        await Promise.all([
            safeRun(() => syncPersonProfileDocSectionUnlocked(person, { strict: true, plugin })),
            safeRun(() => syncChannelsDocSectionUnlocked(person.docId, person.channels || [], { strict: true, plugin })),
            safeRun(() => syncInteractionDocSectionUnlocked(plugin, person.docId, { strict: true })),
            safeRun(() => syncFollowUpsDocSectionUnlocked(plugin, person.docId).catch((e) => console.warn("[LvContacts] 原生跟进同步未完成:", e))),
            safeRun(() => syncPersonFieldsDocSection(person.docId, { strict: true })),
            safeRun(() => syncExchangesDocSectionUnlocked(plugin, person.docId, { strict: true })),
            safeRun(() => syncAnniversariesDocSectionUnlocked(plugin, person.docId, { strict: true })),
            safeRun(() => syncSocialPreferencesDocSectionUnlocked(plugin, person.docId, { strict: true })),
            safeRun(() => syncPromisesDocSectionUnlocked(plugin, person.docId, { strict: true })),
            safeRun(() => syncProjectsDocSectionUnlocked(plugin, person.docId, { strict: true })),
            safeRun(() => syncTopicsDocSectionUnlocked(plugin, person.docId, { strict: true })),
            safeRun(() => syncGiftIdeasDocSectionUnlocked(plugin, person.docId, { strict: true })),
            safeRun(() => syncScratchpadDocSectionUnlocked(plugin, person.docId, { strict: true })),
        ]);
    });
}

/** 同步某人物文档的相关人物区块（related 为解析好姓名的对方联系人，受 withDocLock 保护） */
export async function syncRelatedSection(person: ContactSummary, related: readonly ContactSummary[]): Promise<void> {
    if (!person.docId) return;
    return withDocLock(person.docId, async () => {
        const existing = await readMarkedBlocks(person.docId, RELATED_SECTION_ATTR);
        if (existing.length > 1) throw new RelatedProjectionUnknownError("存在多个关系标记区块，未自动覆盖；请先核对文档");
        const markdown = related.length > 0 ? relatedSectionMarkdown(related) : "";
        if (existing.length === 0 && !markdown
            || existing.length === 1 && contentWithoutIal(existing[0].markdown) === markdown) return;
        try {
            await upsertMarkedBlock(person.docId, RELATED_SECTION_ATTR, markdown, existing[0]?.id);
        } catch (cause) {
            const writeRejected = (cause instanceof KernelPermissionError || cause instanceof KernelResponseError)
                && ["/api/block/insertBlock", "/api/block/updateBlock", "/api/block/deleteBlock"].includes(cause.route);
            if (writeRejected) throw cause;
            throw new RelatedProjectionUnknownError("关系投影请求已发出，但写入或回读结果尚未核实", { cause });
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
            throw new RelatedProjectionUnknownError("关系投影请求已发出，但回读失败，结果未知", { cause });
        }
        if (!markdown ? verified.length !== 0
            : verified.length !== 1 || contentWithoutIal(verified[0].markdown) !== markdown) {
            throw new RelatedProjectionUnknownError("关系投影请求已接受，但回读尚未核实预期内容");
        }
    });
}

/** 从名册解析某人的相关人（itemID → 对方 ContactSummary，丢弃已删条目） */
export function resolveRelated(person: ContactSummary, roster: readonly ContactSummary[]): ContactSummary[] {
    return roster.filter((other) => other.itemId !== person.itemId
        && (person.relatedItemIds.includes(other.itemId) || other.relatedItemIds.includes(person.itemId)));
}
