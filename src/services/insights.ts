/**
 * 人物洞察服务：详情页的互动时间线与共同出席统计。
 */
import type { Plugin } from "siyuan";
import { loadInteractionStoreStrict } from "../data/interactions";
import { listContacts } from "./contacts";
import { buildCoAttendance, buildTimeline } from "../domain/interactions";
import type { CoAttendance, TimelineItem } from "../domain/interactions";
import type { ContactsSettings } from "../domain/model";
import { findPersonBacklinks, loadBlockAncestorIndex, type BacklinkMentionItem } from "../api/blocks";
import { loadContactAliasIndex } from "./contact-aliases";
import { collectAncestryLookupBlockIds, dedupeBacklinkDerivedInteractions } from "../domain/interaction-dedupe";

export type { BacklinkMentionItem };

export interface PersonInsights {
    timeline: TimelineItem[];
    coAttendance: Array<CoAttendance & { name: string }>;
    totalEvents: number;
    backlinks: BacklinkMentionItem[];
}

export async function loadPersonInsights(
    plugin: Plugin,
    settings: ContactsSettings,
    docId: string,
): Promise<PersonInsights> {
    const [store, roster, aliasStore] = await Promise.all([
        /* FUNC-01.12：时间线不得把读取失败呈现为空历史，抛错交由详情页错误态重试 */
        loadInteractionStoreStrict(plugin),
        listContacts(settings),
        loadContactAliasIndex(plugin).catch(() => null),
    ]);
    const nameByDoc = new Map(roster.map((person) => [person.docId, person.name]));
    const currentName = nameByDoc.get(docId) || "";
    const pluginAliases = (aliasStore?.aliases ?? [])
        .filter((entry) => entry.personDocId === docId)
        .map((entry) => entry.alias);
    const backlinks = await findPersonBacklinks(docId, currentName, 50, pluginAliases).catch(() => [] as BacklinkMentionItem[]);
    const tombstones = new Set(store.tombstones || []);
    const candidateEvents = store.events.filter((e) => !tombstones.has(e.id));
    // 兼容旧版反链转录：容器块与叶子块同人/同源/同日各生成一条时，按真实祖先关系去掉容器投影。
    const ancestryIds = collectAncestryLookupBlockIds(candidateEvents);
    const ancestorIndex = ancestryIds.length > 0
        ? await loadBlockAncestorIndex(ancestryIds).catch(() => ({} as Record<string, string[]>))
        : {};
    const liveEvents = Object.keys(ancestorIndex).length > 0
        ? dedupeBacklinkDerivedInteractions(candidateEvents, ancestorIndex)
        : candidateEvents;
    const coAttendance = buildCoAttendance(liveEvents, docId)
        .map((item) => ({ ...item, name: nameByDoc.get(item.otherDocId) ?? "" }))
        .filter((item) => item.name.length > 0);
    return {
        timeline: buildTimeline(liveEvents, docId),
        coAttendance,
        totalEvents: liveEvents.filter((event) => event.personDocId === docId).length,
        backlinks,
    };
}
