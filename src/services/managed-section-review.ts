/**
 * 受控区块批量复核服务（P-01）：
 * - 列出本地 pending-review 条目（原文 vs 插件最新模板）；
 * - 「保留我的原文为基线」：只读当前受控区块并记录规范化哈希，绝不改写用户 Markdown；
 * - 「采用最新模板」：经既有受控写回路径 forceAdoptHash 重写并更新管理指纹；
 * - 批量复核逐项执行、逐项反馈，单项失败不中断后续条目。
 * 所有内核读写均经 api/、自管状态均经 data/，不绕过数据契约。
 */
import type { Plugin } from "siyuan";
import type { ContactSummary } from "../domain/person";
import { readMarkedBlocks } from "../api/blocks";
import { getManagedSectionHash, saveManagedSectionHash } from "../data/section-hashes";
import { loadManagedSectionReviewStore, removePendingManagedSection, type PendingManagedSection } from "../data/section-review";
import { getRoster } from "./roster";
import { enrichContactProfiles } from "./people-profiles";
import {
    CHANNELS_SECTION_ATTR,
    LIGHTWEIGHT_ORGS_SECTION_ATTR,
    MANAGED_SECTION_ATTRS,
    PROFILE_SECTION_ATTR,
    computeManagedSectionHash,
    runWithManagedSectionNotificationsSuppressed,
    syncChannelsDocSection,
    syncFullPersonDocument,
    syncLightweightOrgsDocSection,
    syncPersonProfileDocSection,
} from "./doc-section";

export type ManagedSectionReviewAction = "keep" | "adopt";

export interface ManagedSectionReviewResult {
    key: string;
    docId: string;
    attrName: string;
    sectionLabel: string;
    action: ManagedSectionReviewAction;
    ok: boolean;
    message: string;
}

function errorMessage(err: unknown): string {
    return err instanceof Error && err.message ? err.message : String(err);
}

export async function listPendingManagedSections(plugin: Plugin | undefined): Promise<PendingManagedSection[]> {
    const store = await loadManagedSectionReviewStore(plugin);
    return Object.values(store.pending).sort((a, b) => b.detectedAt - a.detectedAt || a.key.localeCompare(b.key));
}

/** 保留我的原文为基线：只读当前受控区块内容并记录哈希，不写任何正文块。 */
export async function keepManagedSectionBaseline(plugin: Plugin | undefined, item: PendingManagedSection): Promise<void> {
    const blocks = await readMarkedBlocks(item.docId, item.attrName);
    if (blocks.length === 0) throw new Error("未找到该受控区块，请刷新待核对列表后再试");
    if (blocks.length > 1) throw new Error("存在多个受控区块标记，请先在文档中核对后重试");
    const hash = computeManagedSectionHash(blocks[0].markdown);
    await saveManagedSectionHash(plugin, item.docId, item.attrName, hash);
    const verified = await getManagedSectionHash(plugin, item.docId, item.attrName);
    if (verified !== hash) throw new Error("托管基线写入后回读不一致，请重试");
    await removePendingManagedSection(plugin, item.key);
}

async function resolvePersonForReview(
    plugin: Plugin | undefined,
    item: PendingManagedSection,
    provided?: ContactSummary,
): Promise<ContactSummary> {
    if (provided) return provided;
    const settings = (plugin as { settings?: unknown } | undefined)?.settings as Parameters<typeof getRoster>[0] | undefined;
    if (!settings) throw new Error("人脉工作区尚未初始化，无法生成最新模板");
    const roster = await getRoster(settings);
    const found = roster.find((person) => person.docId === item.docId);
    if (!found) throw new Error("未找到对应联系人，无法采用最新模板");
    try {
        const [enriched] = await enrichContactProfiles([found], plugin as unknown as Parameters<typeof enrichContactProfiles>[1]);
        if (enriched) return enriched;
    } catch { /* 按名册快照继续生成模板 */ }
    return found;
}

/** 采用最新模板：仅对目标受控属性开启一次 forceAdopt 写回，并更新托管指纹。 */
export async function adoptManagedSectionTemplate(
    plugin: Plugin | undefined,
    item: PendingManagedSection,
    options: { person?: ContactSummary } = {},
): Promise<void> {
    if (!MANAGED_SECTION_ATTRS.includes(item.attrName)) throw new Error("不支持的受控区块属性");
    if (!plugin) throw new Error("缺少插件存储能力，无法写回最新模板");
    const person = await resolvePersonForReview(plugin, item, options.person);
    if (item.attrName === CHANNELS_SECTION_ATTR) {
        await syncChannelsDocSection(item.docId, person.channels ?? [], { strict: true, plugin, forceAdoptHash: true });
    } else if (item.attrName === PROFILE_SECTION_ATTR) {
        if (!person.profile) throw new Error("未能读取人物档案，无法生成最新模板");
        await syncPersonProfileDocSection(person, { strict: true, plugin, forceAdoptHash: true });
    } else if (item.attrName === LIGHTWEIGHT_ORGS_SECTION_ATTR) {
        await syncLightweightOrgsDocSection(item.docId, person.lightweightOrgs ?? [], { strict: true, plugin, forceAdoptHash: true });
    } else {
        await runWithManagedSectionNotificationsSuppressed(() =>
            syncFullPersonDocument(plugin, person, {
                skipProfile: !person.profile,
                forceAdoptAttr: item.attrName,
            }),
        );
    }
    const verified = await getManagedSectionHash(plugin, item.docId, item.attrName);
    if (!verified) throw new Error("采用最新模板后未核实到托管指纹，请重试");
    await removePendingManagedSection(plugin, item.key);
}

/** 单条复核（返回结构化结果，不向 UI 抛错）；批量与单条 UI 共用。 */
export async function resolveManagedSectionReviewItem(
    plugin: Plugin | undefined,
    item: PendingManagedSection,
    action: ManagedSectionReviewAction,
    options: { person?: ContactSummary } = {},
): Promise<ManagedSectionReviewResult> {
    const base = {
        key: item.key,
        docId: item.docId,
        attrName: item.attrName,
        sectionLabel: item.sectionLabel,
        action,
    };
    try {
        if (action === "keep") {
            await keepManagedSectionBaseline(plugin, item);
            return { ...base, ok: true, message: "已保留当前原文为基线（未改动正文）" };
        }
        await adoptManagedSectionTemplate(plugin, item, options);
        return { ...base, ok: true, message: "已采用最新模板并更新托管指纹" };
    } catch (err) {
        return { ...base, ok: false, message: errorMessage(err) };
    }
}

/** 批量复核：逐项执行并逐项返回反馈，单项失败不中断后续条目。 */
export async function batchResolveManagedSections(
    plugin: Plugin | undefined,
    items: readonly PendingManagedSection[],
    action: ManagedSectionReviewAction,
    options: { personFor?: (docId: string) => ContactSummary | undefined } = {},
): Promise<ManagedSectionReviewResult[]> {
    const results: ManagedSectionReviewResult[] = [];
    for (const item of items) {
        const person = options.personFor?.(item.docId);
        results.push(await resolveManagedSectionReviewItem(plugin, item, action, person ? { person } : {}));
    }
    return results;
}
