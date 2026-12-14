/**
 * RM4：社交偏好与忌口的双端合并编排。
 * 数据层负责墓碑与合并语义，本层在合并后逐个刷新受影响人物的详情区块，
 * 让「存储（名册/档案）」与「正文详情」在同一轮同步中保持一致。
 */
import type { Plugin } from "siyuan";
import { mergeSocialPreferencesStore } from "../data/social-preferences";
import type { PersonSocialPreferencesStore } from "../domain/social-preferences";
import { syncSocialPreferencesDocSection } from "./doc-section";

export interface SocialPreferencesMergeReport {
    merged: number;
    skipped: number;
    removed: number;
    /** 受影响的人物文档 ID（逐个刷新正文「社交偏好与忌口」受控区块）。 */
    docIds: string[];
}

export async function mergeSocialPreferencesWithDocRefresh(
    plugin: Plugin,
    incoming: PersonSocialPreferencesStore,
): Promise<SocialPreferencesMergeReport> {
    const result = await mergeSocialPreferencesStore(plugin, incoming);
    const docIds = [...new Set(result.personDocIds)];
    for (const personDocId of docIds) {
        // 单篇刷新失败不影响其它文档；区块同步本身为非严格模式，保留原正文。
        await syncSocialPreferencesDocSection(plugin, personDocId);
    }
    return { merged: result.merged, skipped: result.skipped, removed: result.removed, docIds };
}
