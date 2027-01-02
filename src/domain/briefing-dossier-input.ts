import type { BriefingExportInput } from "./briefing-export.ts";
import type { ContactPreMeetingDossier } from "./pre-meeting-hub.ts";
/** T-P2-07：由完整会前档案组装会面简报输入 */
export function buildBriefingInputFromDossier(
    d: ContactPreMeetingDossier,
    generatedAt: string,
    limit = 3,
): BriefingExportInput {
    return {
        person: d.person,
        timeline: d.lastMetSummary ? [{ localDate: "", note: d.lastMetSummary, source: "manual", groupSize: 1 }] : [],
        followUps: d.pendingPromises.map((promise) => ({ title: promise.title, dueDate: promise.dueOn ?? "" })),
        relatedNames: [],
        coAttendance: [],
        limit,
        generatedAt,
        topics: d.topics.map((topic) => topic.text),
        promises: d.pendingPromises.map((promise) => ({
            direction: promise.direction,
            title: promise.title,
            detail: promise.detail,
            promisedOn: promise.promisedOn,
            dueOn: promise.dueOn,
            status: promise.status,
            fulfilledOn: promise.fulfilledOn,
        })),
        exchanges: (d.openExchanges ?? []).map((exchange) => ({
            kind: exchange.kind,
            direction: exchange.direction,
            description: exchange.description,
            amount: exchange.amount,
            currency: exchange.currency,
            occurredOn: exchange.occurredOn,
            status: exchange.status,
        })),
        socialPreferences: [...d.taboos, ...d.normalPreferences].map((pref) => ({
            category: pref.category ?? (pref.isTaboo ? "taboos" : "preferences"),
            content: pref.content,
            isTaboo: Boolean(pref.isTaboo),
        })),
    };
}
