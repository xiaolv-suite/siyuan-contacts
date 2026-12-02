/**
 * 会前速查与雷区排查服务：聚合全库联系人的偏好忌口、待兑现承诺与会面谈资。
 * 纯本地实现，零网络请求。
 */

import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model.ts";
import { getRoster } from "./roster.ts";
import { readMarkedBlocksByRoots } from "../api/blocks.ts";
import { loadSocialPreferencesStore } from "../data/social-preferences.ts";
import { loadPromisesStore } from "../data/promises.ts";
import { loadTopicsStore } from "../data/topics.ts";
import { loadInteractionStore } from "../data/interactions.ts";
import { loadExchangeStore } from "../data/exchanges.ts";
import { FACTS_SECTION_ATTR, parseFactsSectionMarkdown } from "../domain/doc-section.ts";
import { toLocalDateKey, emptyStore } from "../domain/interactions.ts";
import { emptyExchangeStore } from "../domain/exchanges.ts";
import {
    buildContactPreMeetingDossier,
    type ContactPreMeetingDossier,
} from "../domain/pre-meeting-hub.ts";

export async function loadAllPreMeetingDossiers(
    plugin: Plugin,
    settings: ContactsSettings,
): Promise<ContactPreMeetingDossier[]> {
    const [roster, prefsStore, promisesStore, topicsStore, interactionStore, exchangeStore] = await Promise.all([
        getRoster(settings),
        loadSocialPreferencesStore(plugin).catch((): import("../domain/social-preferences.ts").PersonSocialPreferencesStore => ({ schemaVersion: 1, preferences: {} })),
        loadPromisesStore(plugin).catch((): import("../domain/promises.ts").PersonPromisesStore => ({ schemaVersion: 1, promises: {} })),
        loadTopicsStore(plugin).catch((): import("../domain/topics.ts").PersonTopicStore => ({ schemaVersion: 1, topics: {} })),
        loadInteractionStore(plugin).catch(() => emptyStore()),
        loadExchangeStore(plugin).catch(() => emptyExchangeStore()),
    ]);

    const tombstones = new Set(interactionStore.tombstones ?? []);
    const latestInteractionByDoc = new Map<string, { localDate: string; note?: string; occurredAt: number }>();
    for (const ev of interactionStore.events ?? []) {
        if (tombstones.has(ev.id)) continue;
        const prev = latestInteractionByDoc.get(ev.personDocId);
        if (!prev || ev.occurredAt > prev.occurredAt) {
            latestInteractionByDoc.set(ev.personDocId, { localDate: ev.localDate, note: ev.note, occurredAt: ev.occurredAt });
        }
    }
    const openExchangesByDoc = new Map<string, import("../domain/exchanges.ts").ExchangeRecord[]>();
    for (const ex of exchangeStore.records ?? []) {
        if (ex.status !== "open") continue;
        const list = openExchangesByDoc.get(ex.personDocId) ?? [];
        list.push(ex);
        openExchangesByDoc.set(ex.personDocId, list);
    }

    const nonSelfRoster = roster.filter((person) => !person.isSelf);
    const factBlocksByDoc = nonSelfRoster.length > 0
        ? await readMarkedBlocksByRoots(nonSelfRoster.map((p) => p.docId), FACTS_SECTION_ATTR).catch(() => ({} as Record<string, string>))
        : ({} as Record<string, string>);
    const todayStr = toLocalDateKey(new Date());
    const dossiers: ContactPreMeetingDossier[] = [];

    for (const person of nonSelfRoster) {
        const legacyPrefs = prefsStore.preferences[person.docId] ?? [];
        const promises = promisesStore.promises[person.docId] ?? [];
        const legacyTopics = topicsStore.topics[person.docId] ?? [];
        const docFacts = factBlocksByDoc[person.docId] ? parseFactsSectionMarkdown(factBlocksByDoc[person.docId]) : [];

        const seenPref = new Set(legacyPrefs.map((item) => item.content.trim()));
        const docPrefs: import("../domain/social-preferences.ts").PersonSocialPreferenceItem[] = [];
        const seenTopic = new Set(legacyTopics.map((item) => item.text.trim()));
        const docTopics: import("../domain/topics.ts").PersonTopicItem[] = [];

        for (const fact of docFacts) {
            const text = fact.text.trim();
            if (!text) continue;
            if (fact.category === "preference") {
                if (!seenPref.has(text)) {
                    seenPref.add(text);
                    docPrefs.push({
                        id: fact.id,
                        personDocId: person.docId,
                        category: fact.isTaboo ? "taboos" : "dietary",
                        content: text,
                        isTaboo: Boolean(fact.isTaboo),
                        createdAt: 0,
                        updatedAt: 0,
                    });
                }
            } else if (!seenTopic.has(text)) {
                seenTopic.add(text);
                docTopics.push({
                    id: fact.id,
                    text,
                    createdAt: Date.parse(fact.date) || 0,
                });
            }
        }

        const latest = latestInteractionByDoc.get(person.docId);
        const lastMetSummary = latest
            ? `${latest.localDate}${latest.note?.trim() ? ` · ${latest.note.trim()}` : " · 已记录互动"}`
            : undefined;
        const openExchanges = openExchangesByDoc.get(person.docId) ?? [];

        const dossier = buildContactPreMeetingDossier(
            person,
            [...docPrefs, ...legacyPrefs],
            promises,
            [...docTopics, ...legacyTopics],
            todayStr,
            { openExchanges, lastMetSummary },
        );
        dossiers.push(dossier);
    }

    return dossiers;
}
