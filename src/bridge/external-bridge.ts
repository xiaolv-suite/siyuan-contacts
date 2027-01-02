import type { Plugin } from "siyuan";
import { newNodeId } from "../api/client";
import { documentExists } from "../api/blocks";
import { createContact, ContactCreationError, ContactNameAmbiguityError, filterContacts, listContacts, previewContactCreation } from "../services/contacts";
import type { ContactCreationRequest } from "../services/contacts";
import { createExternalBridgeApi, mountBridgeAliases, unmountBridgeAliases } from "../services/external-bridge.ts";
import type { LvContactsBridgeApi } from "../services/external-bridge.ts";
import { recordInteractionWithResult, INTERACTION_STORAGE_KEY } from "../data/interactions";
import { createExchangeRecord, EXCHANGE_STORAGE_KEY } from "../data/exchanges";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage";
import { updatePersonFacts } from "../services/doc-section.ts";
import { toLocalDateKey } from "../domain/interactions.ts";
import { anniversaryRemindOffsets, nextAnniversary } from "../domain/anniversaries.ts";
import { loadAnniversaryStore } from "../data/anniversaries.ts";
import { normalizeExchangeStoreForWrite } from "../domain/exchanges.ts";
import { defaultBridgeRef } from "../domain/interactions.ts";
import { syncCheckinEventWithReconcile } from "../services/checkin-reconcile";
import { t as runtimeText } from "../shared/i18n-runtime";
import {
    BRIDGE_STORAGE_KEY, BridgeError, BridgePersonAmbiguityError, bridgeEventEvidence, bridgePerson, normalizeBridgeRequestStore,
    resolveBridgePerson,
} from "../domain/external-bridge.ts";
import type { BridgePerson } from "../domain/external-bridge.ts";
import { personDocumentHPath } from "../domain/format.ts";
import { emptyDraft } from "../domain/person.ts";
import { invalidateRoster } from "../services/roster";
import { queryCreatorTrust } from "../services/creator-trust";
import type { ContactsSettings } from "../domain/model.ts";
import { isExternalBridgeProfileEnabled, isExternalBridgeWriteEnabled, PLUGIN_VERSION } from "../domain/model.ts";
import { isEncryptedNotebookError } from "../libs/lv-encrypted-notebook.ts";

function findEncryptedNotebookError(error: unknown): Error | null {
    let current: unknown = error;
    for (let depth = 0; depth < 5 && current; depth++) {
        if (isEncryptedNotebookError(current)) return current;
        current = current instanceof Error ? current.cause : undefined;
    }
    return null;
}

export { defaultBridgeRef };
export { BRIDGE_PROTOCOL, BridgeError, BridgePersonAmbiguityError } from "../domain/external-bridge.ts";
export type { BridgePerson, BridgeInteractionMeta, BridgeEnsureOptions, BridgeInteractionResult, BridgeUpcomingAnniversary } from "../domain/external-bridge.ts";
export {
    LVCONTACTS_BRIDGE_PROTOCOL,
    LVCONTACTS_BRIDGE_VERSION,
    LVCONTACTS_API_NAME,
    LVCONTACTS_API_ALIASES,
} from "../services/external-bridge.ts";
export type {
    LvContactsApiAlias,
    ContactsBridgeOverview,
    LvContactsBridgeApi,
} from "../services/external-bridge.ts";

declare global {
    interface Window {
        LvContacts?: LvContactsBridgeApi;
        lvContacts?: LvContactsBridgeApi;
        xiaolvContacts?: LvContactsBridgeApi;
        siyuanContacts?: LvContactsBridgeApi;
    }
}

let mounted: { api: LvContactsBridgeApi; mountedAliases: string[]; deactivate(): void } | undefined;

export function initExternalBridge(plugin: Plugin, getSettings: () => ContactsSettings | null): void {
    disposeExternalBridge();
    let active = true;
    const requireSettings = (): ContactsSettings => {
        if (!active) throw new BridgeError("disposed", "getPerson");
        const settings = getSettings();
        if (!settings) throw new BridgeError("not_initialized", "getPerson");
        return { ...settings, fieldMap: { ...settings.fieldMap } };
    };
    const guard = (original?: ContactsSettings): void => {
        const current = requireSettings();
        if (original && (original.notebookId !== current.notebookId || original.avId !== current.avId
            || original.dbBlockId !== current.dbBlockId || original.hostDocId !== current.hostDocId
            || original.notebookName !== current.notebookName || JSON.stringify(original.fieldMap) !== JSON.stringify(current.fieldMap)
            || isExternalBridgeProfileEnabled(original) !== isExternalBridgeProfileEnabled(current)
            || isExternalBridgeWriteEnabled(original) !== isExternalBridgeWriteEnabled(current))) {
            throw new BridgeError("configuration_changed", "getPerson");
        }
    };
    const people = async (settings: ContactsSettings) => {
        invalidateRoster();
        return listContacts(settings);
    };
    const api = createExternalBridgeApi({
        settings: requireSettings,
        guard,
        lock: (task) => withStoreLock(BRIDGE_STORAGE_KEY, task),
        readRequests: async () => normalizeBridgeRequestStore(await loadJsonStrict(plugin, BRIDGE_STORAGE_KEY)),
        saveRequests: async (store) => saveJsonVerified(plugin, BRIDGE_STORAGE_KEY, normalizeBridgeRequestStore(store)),
        people,
        reachable: documentExists,
        search: async (settings, keyword) => {
            const roster = await people(settings);
            for (const person of roster) resolveBridgePerson(roster, person.docId, "searchPeople");
            return filterContacts(roster, keyword);
        },
        newRequest: (settings, name) => ({
            checkpoint: { requestId: newNodeId(), notebookId: settings.notebookId, avId: settings.avId, dbBlockId: settings.dbBlockId,
                name, path: personDocumentHPath(settings, name), draftKey: "[]", state: "new" },
            bindingState: "new",
        }),
        create: async (settings, name, previous) => {
            const request: ContactCreationRequest = { draft: { ...emptyDraft(), name }, checkpoint: previous.checkpoint,
                source: "created", bindingState: previous.bindingState };
            try {
                if (request.checkpoint.state === "new") {
                    const preview = await previewContactCreation(settings, name);
                    guard(settings);
                    if (preview.existing.length || preview.unbound.length) throw new BridgePersonAmbiguityError(preview.existing.map((person) => bridgePerson(person)),
                        preview.unbound.map((candidate) => ({ docId: candidate.docId, name: candidate.name })));
                }
                const person = await createContact(settings, request.draft, { request });
                guard(settings);
                return bridgePerson(person);
            } catch (error) {
                if (error instanceof BridgePersonAmbiguityError) throw error;
                if (error instanceof ContactNameAmbiguityError) throw new BridgePersonAmbiguityError(error.preview.existing.map((person) => bridgePerson(person)),
                    error.preview.unbound.map((candidate) => ({ docId: candidate.docId, name: candidate.name })));
                const encrypted = findEncryptedNotebookError(error);
                if (encrypted) throw encrypted;
                const rejected = request.checkpoint.state === "rejected" || request.bindingState === "rejected";
                if (error instanceof ContactCreationError) {
                    throw new BridgeError(rejected ? "write_failed" : "write_unknown", "ensurePerson", rejected ? "rejected" : "unknown");
                }
                throw new BridgeError("write_unknown", "ensurePerson", "unknown");
            } finally {
                previous.checkpoint = request.checkpoint;
                previous.bindingState = request.bindingState;
            }
        },
        event: async (docId, ref) => {
            return bridgeEventEvidence(await loadJsonStrict(plugin, INTERACTION_STORAGE_KEY), docId, ref);
        },
        record: async (personDocId, externalRef, occurredAt, note) => {
            const res = await recordInteractionWithResult(plugin, {
                personDocId, source: "api", externalRef, occurredAt, ...(note ? { note } : {}),
            });
            const settings = getSettings();
            if (settings?.checkinItemId && res.recorded) {
                // 外部桥路径同样走统一「互动→打卡」同步/对账：false/异常入持久化队列可重试（CT-03）。
                // 稳定 externalRef：优先互动事件 ID；无事件 ID 时退回调用方传入的 externalRef/发生时间，不再拼当前时间戳。
                const eventId = res.event?.id;
                const suppliedRef = typeof externalRef === "string" ? externalRef.trim() : "";
                const stableRef = eventId
                    ? `contacts:${personDocId}:ev:${eventId}`
                    : suppliedRef
                        ? `contacts:${personDocId}:ext:${suppliedRef}`
                        : `contacts:${personDocId}:${occurredAt}`;
                void syncCheckinEventWithReconcile(plugin, {
                    itemId: settings.checkinItemId,
                    value: 1,
                    externalRef: stableRef,
                    note: note
                        ? runtimeText("facade.checkinNoteWithDetail", "与联系人互动：{note}", { note })
                        : runtimeText("facade.checkinNoteDefault", "与联系人互动跟进"),
                    occurredAt,
                    personDocId,
                    ...(eventId ? { eventId } : {}),
                });
            }
            return res;
        },
        loadFacts: async (docId) => {
            return (plugin as unknown as { loadPersonFacts?: (id: string) => Promise<import("../domain/doc-section").PersonFactItem[]> }).loadPersonFacts?.(docId) ?? [];
        },
        mutateFacts: async (docId, mutator) => {
            return await updatePersonFacts(plugin, docId, mutator);
        },
        upcomingAnniversaries: async (windowDays = 90) => {
            const [roster, store] = await Promise.all([
                listContacts(requireSettings()).catch(() => []),
                loadAnniversaryStore(plugin).catch(() => ({ anniversaries: {} as Record<string, any[]> })),
            ]);
            const nameByDoc = new Map(roster.map((person) => [person.docId, person.name]));
            const items = Object.values(store.anniversaries ?? {}).flat().filter(Boolean);
            const now = new Date();
            return items
                .map((item) => ({ item, projection: nextAnniversary(item, now) }))
                .filter((entry) => Boolean(entry.projection) && entry.projection!.daysUntil >= 0 && entry.projection!.daysUntil <= windowDays)
                .sort((a, b) => a.projection!.daysUntil - b.projection!.daysUntil)
                .map(({ item, projection }) => ({
                    id: item.id,
                    personDocId: item.personDocId,
                    personName: nameByDoc.get(item.personDocId) || runtimeText("ui.contactFallback", "联系人"),
                    title: item.title,
                    category: item.category,
                    nextDateKey: toLocalDateKey(projection!.nextDate),
                    daysUntil: projection!.daysUntil,
                    isLunar: item.isLunar,
                    ...(item.lunarLeap ? { lunarLeap: true } : {}),
                    remindOffsets: anniversaryRemindOffsets(item),
                    muted: Boolean(item.remindDisabled),
                }));
        },
        recordExchange: async (input) => {
            const existingStore = normalizeExchangeStoreForWrite(await loadJsonStrict(plugin, EXCHANGE_STORAGE_KEY));
            const existing = existingStore.records.find((r) => r.externalRef === input.externalRef);
            if (existing) return { recorded: false, record: existing };
            const kind = input.kind ?? (typeof input.amount === "number" && input.amount > 0 ? "money" : "favor");
            const direction = input.direction ?? "payable";
            const occurredOn = input.occurredOn ?? toLocalDateKey(new Date());
            const status = input.status ?? "open";
            const settledOn = status === "settled" ? (input.settledOn ?? occurredOn) : "";
            const created = await createExchangeRecord(plugin, {
                requestId: newNodeId(),
                personDocId: input.personDocId,
                kind,
                direction,
                description: input.description,
                ...(kind === "money" && typeof input.amount === "number" ? { amount: input.amount } : {}),
                currency: input.currency ?? "CNY",
                occurredOn,
                dueOn: input.dueOn ?? "",
                status,
                settledOn,
                note: input.note ?? "",
                externalRef: input.externalRef,
                ...(input.anniversaryId?.trim() ? { anniversaryId: input.anniversaryId.trim() } : {}),
            });
            return { recorded: true, record: created };
        },
        pickContact: async (_settings, options) => {
            const opener = (plugin as unknown as {
                openContactPicker?: (opts?: { title?: string; selectedDocId?: string }) => Promise<BridgePerson | null>;
            }).openContactPicker;
            if (typeof opener === "function") {
                return await opener.call(plugin, options);
            }
            return null;
        },
        lookupCreatorTrust: async (query) => queryCreatorTrust(plugin, query),
        // 桥版本单一事实源：以运行时 manifest 为准，SiYuan Plugin 基类无 manifest 时回退到 PLUGIN_VERSION
        version: () => {
            const manifestVersion = (plugin as { manifest?: { version?: string } }).manifest?.version;
            return typeof manifestVersion === "string" && manifestVersion.trim() ? manifestVersion.trim() : PLUGIN_VERSION;
        },
    });
    const mountedAliases = typeof window !== "undefined"
        ? mountBridgeAliases(window as unknown as Record<string, unknown>, api)
        : [];
    mounted = { api, mountedAliases, deactivate: () => { active = false; } };
}

export function disposeExternalBridge(): void {
    if (!mounted) return;
    mounted.deactivate();
    if (typeof window !== "undefined") {
        unmountBridgeAliases(window as unknown as Record<string, unknown>, mounted.api, mounted.mountedAliases);
    }
    mounted = undefined;
}
