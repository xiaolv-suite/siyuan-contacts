/**
 * 联系人全量业务门面方法集合 (contactFacadeMethods)
 *
 * 封装 LvContactsPlugin 的所有业务与数据方法，
 * 采用 prototype 扩展机制，使 src/index.ts 收敛为薄壳微内核。
 */

import { withStoreLock } from "../data/storage";
import { assertHostWritable, isHostWriteBlocked } from "./host-write-guard";
import { amendInteraction, deleteInteraction, recordInteractionWithResult, loadInteractionStoreStrict } from "../data/interactions";
import { saveInteractionWriteTarget } from "./interaction-write-target";
import { saveExternalBridgeGate, saveMcpWriteGate } from "./external-bridge-settings";
import { resolveInteractionWritePlan } from "../domain/interaction-write-target";
import { toLocalDateKey, type InteractionAmendment, type InteractionDirection, type InteractionSource, type InteractionType } from "../domain/interactions";
import { recordCheckinSyncResult, recordHomeSyncResult } from "../data/sync-reminder-log";
import { captureFromDoc, previewCapture } from "./capture";
import { extractFromDoc, prepareAiExtraction } from "./ai-extract";
import { AiExtractionError } from "../domain/ai-preflight";
import type { AiExtractionConfirmation } from "../domain/ai-extract-types";
import type { AiPreflightOptions } from "../domain/ai-preflight";
import { loadPersonInsights } from "./insights";
import { mapBoundDocIds } from "../api/av";
import {
    syncInteractionDocSection,
    syncFullPersonDocument,
    syncPersonProfileDocSection,
    loadPersonFactsFromDoc,
    savePersonFactsToDoc,
    appendPersonFact as appendPersonFactToDoc,
    updatePersonFacts as updatePersonFactsInDoc,
    syncChannelsDocSection,
    channelsSectionMarkdown,
    computeManagedSectionHash,
    loadChannelsFromDoc,
    syncSocialPreferencesDocSection,
    loadSocialPreferencesFromDoc,
    syncProjectsDocSection,
    loadProjectsFromDoc,
    syncCadenceDocSection,
    loadPersonCadenceDualRead,
    syncItinerariesDocSection,
    loadPersonItinerariesDualRead,
    syncLifecycleStageDocSection,
    loadPersonLifecycleStageDualRead,
    syncAliasesDocSection,
    syncRelationshipLabelsDocSection,
    syncReminderDismissalsDocSection,
    syncPromisesDocSection,
    syncScratchpadDocSection,
} from "./doc-section";
import { detachLegacyPersonNote, inspectLegacyPersonNote, loadPersonNote, savePersonNote } from "./person-note";
import type { LegacyPersonNoteSnapshot } from "../domain/person-note";
import { loadPersonFields, savePersonFields } from "./person-fields";
import type { PersonFieldsSnapshot, PersonFieldsState } from "../domain/person-fields";
import {
    checkSettingsHealth,
    previewMissingFields,
    previewRebindSettings,
    rebuildMissingFields,
    rebindSettings,
    repairFieldMap,
    type FieldRebuildPreview,
    type SettingsRebindPreview,
} from "./settings-health";
import {
    auditWorkspaceData,
    auditWorkspaceDataReport,
    retryFailedHealthAuditModules,
} from "./health-audit";
import { reconcileFollowUpTasksFromDoc } from "./followup-sync";
import { updateContactFields, applyContactCandidateFields } from "./contacts";
import { emptyDraft } from "../domain/person";
import type { WritableContactField } from "../domain/contact-write";
import { addRelation, removeRelation, discoverConnections } from "./relations";
import { ensureSelfIdentity, designateSelfIdentity, previewSelfIdentityChange, applySelfIdentityChange } from "./self-identity";
import { loadSelfIdentity } from "../data/self-identity";
import {
    callBridgeOutcome,
    type HomeBridgeApi,
} from "../libs/ecosystem-bridge-kit";
import { getContactsBridgeCallerProof } from "./bridge-caller-proof";
import {
    removePendingCheckinReconcile,
    syncCheckinEventWithReconcile,
} from "./checkin-reconcile";
import { t as runtimeText, tError } from "../shared/i18n-runtime";
import { loadMigrationChunkServices } from "./migration-chunk-client";
import {
    getContactsVaultStatus,
    openContactsVaultRestoreWizard,
    syncContactsVaultNow,
} from "./snapshot-vault";
import {
    executeRebuildInteractionsFromDocs,
    previewRebuildInteractionsFromDocs,
} from "./interaction-doc-rebuild";
import type { RebuiltInteractionCandidate } from "../domain/interaction-doc-rebuild";
import { exportInteractionJson } from "./interaction-export";
import {
    appendInteractionToDailyNote,
    DailyNoteAppendError,
    DailyNoteCreateUnknownError,
    removeDailyNoteInteractionByEventId,
    updateDailyNoteInteractionByEventId,
} from "./diary";
import { loadExportSummary } from "./export-center";
import { exportVcfText } from "./vcard";
import {
    createFollowUp,
    exportFollowUpsJson,
    importFollowUpsJson,
    listPersonFollowUps,
    newFollowUpRequestId,
    previewFollowUpsImport,
    setFollowUpStatus,
    snoozeFollowUp,
} from "./followups";
import type { SnoozeOption } from "../domain/followups";
import { loadFollowUpStoreStrict } from "../data/followups";
import { savePersonCadence, loadCadenceMapStrict } from "../data/cadences";
import { dismissReminder, resumeReminder, loadReminderDismissalsStrict } from "../data/reminder-dismissals";
import type { ReminderDismissalKind } from "../data/reminder-dismissals";
import type { PersonCadence } from "../domain/cadence";
import { listTemplates, saveTemplates } from "./templates";
import type { NoteTemplate } from "../domain/interaction-templates";
import { loadPersonTopics, addPersonTopic, removePersonTopic } from "../data/topics";
import {
    listPersonExchanges,
    createPersonExchange,
    updatePersonExchange,
    changePersonExchangeStatus,
    loadExchangesSummary,
    createExchangesLedgerDoc,
    type CreatePersonExchangeInput,
    type ExchangePatch,
} from "./exchanges";
import { listPersonAliases, addPersonAlias, removePersonAlias, resolveAlias } from "./person-aliases";
import { listTrash, restoreContactFromTrash, removeContactToTrash, removeContactsToTrash, emptyTrash, findTrashRestoreDuplicates, type RestoreTrashOptions, type RemoveContactOptions } from "./trash";
import { executeContactMerge } from "./duplicate-merge";
import { listMergeUndoEntries, undoContactMerge as undoContactMergeSnapshot } from "./merge-snapshot";
import { loadPersonGiftIdeas, addPersonGiftIdea, updatePersonGiftIdea, removePersonGiftIdea } from "../data/gift-ideas";
import { listOccasions, createOccasion, deleteOccasion } from "./occasions";
import { seedDemoContacts as seedDemoContactsService, clearDemoContacts as clearDemoContactsService, hasDemoContacts as hasDemoContactsService, isSandboxActive as isSandboxActiveService, enterSandbox as enterSandboxService, clearSandbox as clearSandboxService } from "./demo-people";
import {
    loadPersonAnniversaries,
    addPersonAnniversary,
    updatePersonAnniversary,
    removePersonAnniversary,
    listUpcomingAnniversaries,
    loadAnniversaryStoreStrict,
} from "../data/anniversaries.ts";
import { upcomingAnniversaries } from "../domain/anniversaries.ts";
import { projectKinshipBirthdayProjections } from "../domain/kinship-birthdays.ts";
import { loadKinshipStore } from "../data/kinship.ts";
import { exportPersonAnniversariesIcs, exportAllAnniversariesIcs } from "./ical.ts";
import {
    loadPersonProjectsState,
    addPersonProject,
    updatePersonProject,
    removePersonProject,
    findCollaboratorsByProject,
} from "../data/projects.ts";
import {
    savePersonItinerary,
    removePersonItinerary,
    togglePersonItineraryChecklist,
} from "../data/itineraries.ts";
import {
    loadPersonPromises,
    addPersonPromise,
    updatePersonPromise,
    removePersonPromise,
} from "../data/promises.ts";
import {
    updatePersonLifecycleStage,
    loadAllLifecycleStages,
    batchUpdatePersonLifecycleStages,
} from "../data/lifecycle-stage.ts";
import {
    loadPersonScratchpads,
    savePersonScratchpad,
    updatePersonScratchpad,
    removePersonScratchpad,
} from "../data/person-scratchpad.ts";
import { normalizeChannels, parseChannelsAttribute, PersonChannelsCorruptError, type ContactChannel } from "../domain/person-channels.ts";
import {
    loadPersonSocialPreferences,
    addPersonSocialPreference,
    updatePersonSocialPreference,
    removePersonSocialPreference,
    importPersonSocialPreferences,
} from "../data/social-preferences.ts";
import { loadPersonOrigin, savePersonOrigin, loadAllPersonOrigins } from "../data/person-origins.ts";
import type { PersonOrigin } from "../domain/person-origin.ts";
import { buildReview, exportReviewReportToDoc } from "./review-report";
import { createWeeklyDigestDoc } from "./weekly-digest";
import { createPersonFlashcardsDoc, createBatchFlashcardsDoc } from "./flashcards";
import { createBriefingDoc } from "./briefing-doc.ts";
import { createMilestonesDoc } from "./milestones-doc.ts";
import { loadAllPreMeetingDossiers } from "./pre-meeting.ts";
import { loadCoolingRadarSummary } from "./cooling-radar.ts";
import {
    queryCreatorTrust,
} from "./creator-trust.ts";
import { importInteractionJson, previewInteractionImport, previewInteractionImportDiff } from "./interaction-import";
import {
    initializeWorkspace,
    inspectWorkspace,
    scanAnchorCandidates,
    type AnchorScanOptions,
    type InitProgressStep,
    type WorkspaceSnapshot,
} from "./init";
import { loadDashboard, DEFAULT_DASHBOARD_OPTIONS } from "./dashboard";
import { getRoster, invalidateRoster } from "./roster";
import { loadPersonRelationshipLabels, savePersonRelationshipLabels, enrichContactProfiles } from "./people-profiles";
import { schedulePersonDocMirror } from "./doc-mirror";
import { setBlockAttrs, flushBlockIndex } from "../api/blocks";
import { queryBlockIal, sqlCoalescer } from "../api/sql-coalescer";
import { querySql, assertKernelRecord } from "../api/client";
import { organizationIalAttributes } from "../domain/organization-operations";
import type { ContactSummary, ContactDraft } from "../domain/person";
import { backfillAllPersonDocuments } from "./data-sovereignty-backfill";
import {
    listPendingManagedSections,
    resolveManagedSectionReviewItem,
    batchResolveManagedSections,
    type ManagedSectionReviewAction,
    type ManagedSectionReviewResult,
} from "./managed-section-review";
import type { PendingManagedSection } from "../data/section-review";
import {
    LOCATIONS_ATTR,
    LEGACY_LOCATIONS_ATTR,
    normalizeContactLocations,
    parseContactLocationsAttr,
    serializeContactLocationsAttr,
    type ContactLocations,
} from "../domain/china-regions";
import { loadPersonLightweightOrgs, savePersonLightweightOrgs, upgradeLightweightOrgToFormal } from "./lightweight-org";
import type { LightweightAffiliation } from "../domain/lightweight-org";
import { loadPersonOccupations, savePersonOccupations } from "./occupations";
import type { PersonOccupation } from "../domain/occupations";
import { lvActivity, lvEcosystem, lvNotify } from "../libs/lv-notice-kit";
import { emitDataChanged, emitWorkspaceState, requestPersonNavigation } from "../libs/data-events";
import { pushOccasionsToCheckin, revokeCheckinEventForInteraction } from "../bridge/checkin";
import { detectChangedCities } from "../domain/city-topic";
import { autoRebaseCityTopics } from "./city-topic";
import { assertBlocksWritable } from "./encrypted-notebook.ts";
import { readMediaAttributesFromIal } from "../domain/media-reference";
import {
    planAvatarMediaReference,
    planBusinessCardMediaReference,
    rollbackMediaReference,
    verifyMediaReference,
} from "./media-resources";
import type { ContactsSettings, ExternalBridgeGatePatch } from "../domain/model";

const interactionCheckinRefs = new WeakMap<object, Map<string, { itemId: string; externalRef: string }>>();
const interactionCheckinWrites = new WeakMap<object, Map<string, Promise<boolean>>>();
/** 管家纪念日备忘：稳定去重键 → 上次成功同步的 title/dueDate（同会话幂等，避免重复 addMemo） */
const homeAnniversarySyncKeys = new WeakMap<object, Map<string, string>>();
/** 日记写入句柄：互动落日记的 promise 绑定到 eventId，撤销/修订前先等它落盘，避免半写竞态。 */
const interactionDiaryWrites = new WeakMap<object, Map<string, Promise<unknown>>>();

function warnDocSectionSyncFailure(personDocId: string, operation: string, error: unknown): void {
    console.warn(
        `[LvContacts] 人物文档区块同步失败（${operation}，docId=${personDocId || "?"}）：`,
        error,
    );
}

function rememberInteractionDiaryWrite(owner: object, eventId: string, write: Promise<unknown>): void {
    let map = interactionDiaryWrites.get(owner);
    if (!map) {
        map = new Map();
        interactionDiaryWrites.set(owner, map);
    }
    map.set(eventId, write);
}

async function awaitInteractionDiaryWrite(owner: object, eventId: string): Promise<void> {
    const map = interactionDiaryWrites.get(owner);
    const write = map?.get(eventId);
    map?.delete(eventId);
    if (write) await write.catch(() => undefined);
}

function rememberInteractionCheckinRef(owner: object, eventId: string, itemId: string, externalRef: string): void {
    let map = interactionCheckinRefs.get(owner);
    if (!map) {
        map = new Map();
        interactionCheckinRefs.set(owner, map);
    }
    map.set(eventId, { itemId, externalRef });
    if (map.size > 500) {
        const first = map.keys().next().value;
        if (first) map.delete(first);
    }
}

/** 记录互动时持有打卡写入句柄；撤销必须先等它落盘，避免删除早于写入。 */
function rememberInteractionCheckinWrite(owner: object, eventId: string, write: Promise<boolean>): void {
    let map = interactionCheckinWrites.get(owner);
    if (!map) {
        map = new Map();
        interactionCheckinWrites.set(owner, map);
    }
    map.set(eventId, write);
    const cleanup = () => {
        const current = interactionCheckinWrites.get(owner);
        if (current?.get(eventId) === write) current.delete(eventId);
    };
    void write.then(cleanup, cleanup);
}

async function awaitInteractionCheckinWrite(owner: object, eventId: string): Promise<void> {
    const map = interactionCheckinWrites.get(owner);
    const write = map?.get(eventId);
    map?.delete(eventId);
    if (write) await write.catch(() => false);
}

/** 日记未写入的统一可见提示：区分未配置/创建失败/写入失败/未知结果，绝不静默成功。 */
function notifyDiaryNotWritten(error?: unknown): void {
    const message = error === undefined
        ? runtimeText("toast.diaryNotConfigured", "互动已保存，但未写入日记：未配置可用的日记本（请先在思源中选择非生态日记本）")
        : error instanceof DailyNoteCreateUnknownError
            ? runtimeText("toast.diaryCreateUnknown", "互动已保存，但日记写入结果未知；请先核查目标日记，勿重复记录")
            : error instanceof DailyNoteAppendError
                ? runtimeText("toast.diaryAppendRejected", "互动已保存，{message}", { message: error.message })
                : runtimeText("toast.diaryWriteFailed", "互动已保存，但日记写入失败：{err}", { err: error instanceof Error ? error.message : String(error) });
    lvNotify.card({
        source: runtimeText("appName", "小驴人脉"),
        title: runtimeText("toast.diaryNotWrittenTitle", "日记未写入"),
        message,
        level: error === undefined || error instanceof DailyNoteCreateUnknownError ? "warn" : "error",
        duration: 8000,
    });
}

export const contactFacadeMethods = {
    async initialize(
        this: any,
        notebookName: string,
        onProgress: (step: InitProgressStep) => void,
        options?: { createSelf?: boolean },
    ): Promise<ContactsSettings> {
        const lifecycleToken = this.lifecycleToken;
        const settings = await initializeWorkspace(this, { notebookName, createSelf: options?.createSelf }, (step) => {
            if (this.isLifecycleActive(lifecycleToken)) onProgress(step);
        });
        if (this.isLifecycleActive(lifecycleToken)) {
            this.recoverySettings = null;
            this.settings = settings;
        }
        if (this.isLifecycleActive(lifecycleToken)) {
            this.workspaceState = { kind: "ready" };
            emitWorkspaceState(this.workspaceState);
            this.onWorkspaceReadyRefreshed();
            const wb = typeof document !== "undefined" ? document.querySelector(".lvct-workbench") : null;
            if (!this.isMobile && wb && wb.getBoundingClientRect().width === 0) {
                this.openWorkbench();
            }
        }
        return settings;
    },

    async previewInitialize(this: any, notebookName: string): Promise<WorkspaceSnapshot> {
        return inspectWorkspace(notebookName);
    },

    async scanAnchorCandidates(this: any, options?: AnchorScanOptions) {
        return scanAnchorCandidates(options);
    },

    async loadDashboard(this: any, options?: Partial<typeof DEFAULT_DASHBOARD_OPTIONS>) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return loadDashboard(this, this.settings, { ...DEFAULT_DASHBOARD_OPTIONS, ...options });
    },

    async recordInteraction(
        this: any,
        personDocId: string,
        note?: string,
        type?: InteractionType,
        options?: { occurredAt?: number; source?: InteractionSource; externalRef?: string; direction?: InteractionDirection; skipDocSync?: boolean; skipDailyNoteSync?: boolean },
    ): Promise<{ recorded: boolean; eventId?: string }> {
        const recordResult = await recordInteractionWithResult(this, { personDocId, note, type, ...options });
        if (!recordResult.recorded) {
            return { recorded: false };
        }
        const eventId = recordResult.event?.id;
        // 三种落点：diary 写当日日记；profile 只写联系人档案受控静态区；off 只留插件 store。
        const writeTarget = this.settings?.interactionWriteTarget ?? "diary";
        const writePlan = resolveInteractionWritePlan(writeTarget, options);
        if (writePlan.daily && this.settings?.notebookId) {
            const notebookId = this.settings.notebookId;
            const date = toLocalDateKey(options?.occurredAt ? new Date(options.occurredAt) : new Date());
            const diaryWrite = this.listContacts().then((roster: ContactSummary[]) => {
                const person = roster.find((p) => p.docId === personDocId);
                return appendInteractionToDailyNote(notebookId, {
                    eventId,
                    personDocId,
                    personName: person?.name || runtimeText("ui.contactFallback", "联系人"),
                    localDate: date,
                    type,
                    direction: options?.direction,
                    note,
                    occurredAt: options?.occurredAt,
                });
            }).then((diaryRes: unknown) => {
                if (!diaryRes) notifyDiaryNotWritten();
                return diaryRes;
            }).catch((err: unknown) => {
                console.warn("[LvContacts] 互动记录写入日记未完成:", err);
                notifyDiaryNotWritten(err);
                return null;
            });
            if (eventId) rememberInteractionDiaryWrite(this, eventId, diaryWrite);
            await diaryWrite;
        }
        if (writePlan.doc) {
            const docMode = writePlan.doc;
            await syncInteractionDocSection(this, personDocId, { ensureEmbed: docMode === "sql", mode: docMode }).catch((err) => {
                console.warn("[LvContacts] 互动记录同步到人物文档未完成:", err);
                lvNotify.capsule({
                    source: runtimeText("appName", "小驴人脉"),
                    message: docMode === "static"
                        ? runtimeText("toast.interactionProfileSyncIncomplete", "互动已保存，但档案往来记录静态区同步未完成")
                        : runtimeText("toast.interactionDocSyncIncomplete", "互动已保存，但人物文档 SQL 嵌入块同步未完成"),
                    level: "warn",
                });
            });
        }
        if (this.settings?.checkinItemId) {
            const date = toLocalDateKey(options?.occurredAt ? new Date(options.occurredAt) : new Date());
            const externalRef = eventId
                ? `contacts:${personDocId}:ev:${eventId}`
                : `contacts:${personDocId}:${date}:${options?.occurredAt ?? Date.now()}`;
            if (eventId) {
                rememberInteractionCheckinRef(this, eventId, this.settings.checkinItemId, externalRef);
            }
            // 统一「互动→打卡」对账服务：成功直写，false/异常留底到持久化队列待重试（CT-03）。
            const checkinWrite = syncCheckinEventWithReconcile(this, {
                itemId: this.settings.checkinItemId,
                value: 1,
                externalRef,
                note: note
                    ? runtimeText("facade.checkinNoteWithDetail", "与联系人互动：{note}", { note })
                    : runtimeText("facade.checkinNoteDefault", "与联系人互动跟进"),
                occurredAt: options?.occurredAt,
                personDocId,
                ...(eventId ? { eventId } : {}),
            });
            if (eventId) rememberInteractionCheckinWrite(this, eventId, checkinWrite);
        }
        void this.listContacts().then((roster: ContactSummary[]) => {
            const person = roster.find((p) => p.docId === personDocId);
            const name = person?.name || runtimeText("ui.contactFallback", "联系人");
            const actionLabel = type === "call" ? runtimeText("facade.action.call", "电话沟通")
                : type === "message" ? runtimeText("facade.action.message", "线上交流")
                : type === "email" ? runtimeText("facade.action.email", "邮件联络")
                : type === "meal" ? (options?.direction === "inbound" ? runtimeText("facade.action.mealInbound", "赴宴") : runtimeText("facade.action.mealOutbound", "请客"))
                : type === "gift" ? (options?.direction === "inbound" ? runtimeText("facade.action.giftInbound", "收到礼物") : runtimeText("facade.action.giftOutbound", "送出礼物"))
                : type === "meeting" && options?.direction === "inbound" ? runtimeText("facade.action.meetingInbound", "会见")
                : type === "meeting" && options?.direction === "outbound" ? runtimeText("facade.action.meetingOutbound", "拜访")
                : runtimeText("facade.action.meetingDefault", "线下会面");
            lvActivity.record({
                source: runtimeText("appNameShort", "人脉"),
                category: "contact",
                title: runtimeText("facade.activityTitle", "与 {name} {action}", { name, action: actionLabel }),
                detail: note || undefined,
                linkBlockId: personDocId,
            });
            if (eventId) {
                lvNotify.card({
                    source: runtimeText("appName", "小驴人脉"),
                    message: runtimeText("facade.recordedInteraction", "已记录与「{name}」的互动", { name }),
                    level: "success",
                    duration: 5000,
                    actions: [
                        {
                            label: runtimeText("facade.undo", "撤销"),
                            primary: true,
                            onClick: async () => {
                                try {
                                    await this.deleteInteraction(personDocId, eventId);
                                    lvNotify.capsule({ source: runtimeText("appName", "小驴人脉"), message: runtimeText("facade.undoneInteraction", "已撤销与「{name}」的互动记录", { name }), level: "info" });
                                } catch (err) {
                                    lvNotify.card({
                                        source: runtimeText("appName", "小驴人脉"),
                                        title: runtimeText("facade.undoFailedTitle", "撤销失败"),
                                        message: runtimeText("facade.undoInteractionFailed", "未能撤销互动记录：{err}", { err: err instanceof Error ? err.message : String(err) }),
                                        level: "error",
                                    });
                                }
                            },
                        },
                    ],
                });
            } else {
                lvNotify.capsule({ source: runtimeText("appName", "小驴人脉"), message: runtimeText("facade.recordedInteraction", "已记录与「{name}」的互动", { name }), level: "success" });
            }
        }).catch((err: unknown) => {
            console.warn("[LvContacts] 互动记录后续通知与活动流更新未完成:", err);
        });
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, this.lifecycleToken);
        return { recorded: true, ...(eventId ? { eventId } : {}) };
    },

    async setInteractionWriteTarget(this: any, target: "diary" | "profile" | "off"): Promise<ContactsSettings> {
        const token = this.lifecycleToken;
        const updated = await saveInteractionWriteTarget(this, target);
        if (this.isLifecycleActive(token)) this.settings = updated;
        emitDataChanged({ topics: ["all"] }, token);
        return updated;
    },

    /** 显式开启/关闭外部服务桥的扩展资料读取与写入授权（默认均关闭）。 */
    async setExternalBridgeGate(this: any, patch: ExternalBridgeGatePatch): Promise<ContactsSettings> {
        const token = this.lifecycleToken;
        const updated = await saveExternalBridgeGate(this, patch);
        if (this.isLifecycleActive(token)) this.settings = updated;
        emitDataChanged({ topics: ["all"] }, token);
        return updated;
    },

    /** 显式开启/关闭受控写入 MCP（lv_contacts_write）开关（默认关闭，独立于服务桥开关）。 */
    async setMcpWriteGate(this: any, enabled: boolean): Promise<ContactsSettings> {
        const token = this.lifecycleToken;
        const updated = await saveMcpWriteGate(this, enabled === true);
        if (this.isLifecycleActive(token)) this.settings = updated;
        emitDataChanged({ topics: ["all"] }, token);
        return updated;
    },

    async deleteInteraction(this: any, personDocId: string, eventId: string): Promise<void> {
        await deleteInteraction(this, eventId, personDocId);
        const writeTarget = this.settings?.interactionWriteTarget ?? "diary";
        if (writeTarget !== "off") {
            await syncInteractionDocSection(this, personDocId, writeTarget === "profile" ? { mode: "static" } : {}).catch((err) => {
                console.warn("[LvContacts] 撤销互动后同步人物文档未完成:", err);
            });
        }
        await awaitInteractionDiaryWrite(this, eventId);
        await removeDailyNoteInteractionByEventId(eventId).catch((err) => {
            console.warn("[LvContacts] 撤销互动后清理日记记录未完成:", err);
        });
        const mappedRef = interactionCheckinRefs.get(this)?.get(eventId);
        if (mappedRef) interactionCheckinRefs.get(this)?.delete(eventId);
        await awaitInteractionCheckinWrite(this, eventId);
        const revokeExternalRef = mappedRef?.externalRef ?? `contacts:${personDocId}:ev:${eventId}`;
        // 先清掉该互动的待对账留底，避免已撤销的互动被后续补写重新记入打卡。
        await removePendingCheckinReconcile(this, revokeExternalRef).catch((err) => {
            console.warn("[LvContacts] 撤销互动后清理打卡对账队列未完成:", err);
        });
        await revokeCheckinEventForInteraction({
            itemId: mappedRef?.itemId ?? this.settings?.checkinItemId,
            externalRef: revokeExternalRef,
            eventId,
            personDocId,
        });
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, this.lifecycleToken);
    },

    async amendInteraction(this: any, personDocId: string, eventId: string, amendment: InteractionAmendment): Promise<void> {
        const res = await amendInteraction(this, eventId, personDocId, amendment);
        const writePlan = resolveInteractionWritePlan(this.settings?.interactionWriteTarget ?? "diary");
        if (writePlan.doc) {
            await syncInteractionDocSection(this, personDocId, { ensureEmbed: writePlan.doc === "sql", mode: writePlan.doc }).catch((err) => {
                console.warn("[LvContacts] 修订互动后同步人物文档未完成:", err);
            });
        }
        if (writePlan.daily) await this.listContacts().then(async (roster: ContactSummary[]) => {
            await awaitInteractionDiaryWrite(this, eventId);
            const person = roster.find((p) => p.docId === personDocId);
            const personName = person?.name || runtimeText("ui.contactFallback", "联系人");
            const crossDay = Boolean(res.previousLocalDate && res.event.localDate !== res.previousLocalDate);
            if (crossDay) {
                await removeDailyNoteInteractionByEventId(eventId).catch(() => {});
                if (this.settings?.notebookId) {
                    try {
                        const diaryRes = await appendInteractionToDailyNote(this.settings.notebookId, {
                            eventId: res.event.id,
                            personDocId,
                            personName,
                            localDate: res.event.localDate,
                            type: res.event.type,
                            direction: res.event.direction,
                            note: res.event.note,
                            occurredAt: res.event.occurredAt,
                        });
                        if (!diaryRes) notifyDiaryNotWritten();
                    } catch (err) {
                        notifyDiaryNotWritten(err);
                    }
                }
            } else {
                await updateDailyNoteInteractionByEventId({
                    oldEventId: eventId,
                    newEventId: res.event.id,
                    personDocId,
                    personName,
                    type: res.event.type,
                    direction: res.event.direction,
                    note: res.event.note,
                    occurredAt: res.event.occurredAt,
                });
            }
        }).catch((err: unknown) => {
            console.warn("[LvContacts] 修订互动后更新日记记录未完成:", err);
        });
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, this.lifecycleToken);
    },

    async syncPersonDocument(this: any, person: ContactSummary, options?: { forceAdoptHash?: boolean }): Promise<void> {
        // 前台立即同步也补齐 profile，避免组织/称谓行被缺省投影抹掉。
        let enriched = person;
        try {
            [enriched] = await enrichContactProfiles([person], this);
        } catch (err) {
            console.warn("[LvContacts] 读取人物 profile 未完成，跳过基本档案区块:", err);
        }
        await syncFullPersonDocument(this, enriched, {
            skipProfile: !enriched.profile,
            forceAdoptHash: options?.forceAdoptHash === true,
            surfaceUnverifiable: options?.forceAdoptHash !== true,
        });
    },

    /** 前台保存与后台镜像共用同一单飞调度器，避免同一文档双发全量同步。 */
    schedulePersonDocumentSync(this: any, personDocId: string, delayMs = 800): void {
        if (!this?.settings) return;
        schedulePersonDocMirror(this, personDocId, delayMs);
    },

    async listPersonExchanges(this: any, personDocId: string) {
        return listPersonExchanges(this, personDocId);
    },

    async createPersonExchange(this: any, input: CreatePersonExchangeInput) {
        const token = this.lifecycleToken;
        const result = await createPersonExchange(this, input);
        emitDataChanged({ topics: ["people"], docIds: [input.personDocId] }, token);
        return result;
    },

    async updatePersonExchange(this: any, id: string, patch: ExchangePatch, expected?: Pick<any, "updatedAt">) {
        const token = this.lifecycleToken;
        const result = await updatePersonExchange(this, id, patch, expected);
        emitDataChanged({ topics: ["people"], docIds: [result.personDocId] }, token);
        return result;
    },

    async changePersonExchangeStatus(this: any, id: string, status: any, settledOn?: string, expected?: Pick<any, "updatedAt">) {
        const token = this.lifecycleToken;
        const result = await changePersonExchangeStatus(this, id, status, settledOn, expected);
        emitDataChanged({ topics: ["people"], docIds: [result.personDocId] }, token);
        return result;
    },

    async listPersonAliases(this: any, personDocId: string) {
        return listPersonAliases(this, personDocId);
    },

    async addPersonAlias(this: any, personDocId: string, alias: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const result = await addPersonAlias(this, personDocId, alias, this.settings);
        void syncAliasesDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "常用称呼别名", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return result;
    },

    async removePersonAlias(this: any, id: string) {
        const token = this.lifecycleToken;
        const personDocId = await removePersonAlias(this, id);
        emitDataChanged({ topics: ["people"], ...(personDocId ? { docIds: [personDocId] } : {}) }, token);
    },

    async resolvePersonAlias(this: any, alias: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return resolveAlias(this, alias, this.settings);
    },

    async previewCapture(this: any, docId: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return previewCapture(this.settings, docId);
    },

    async updatePersonFields(this: any, personItemId: string, draft: ContactDraft) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const report = await updateContactFields(this.settings, personItemId, draft);
        if (report?.complete && draft?.birthday) {
            void this.syncOccasionsToCheckin?.().catch((err: unknown) => {
                console.warn("[LvContacts] 更新生日后推送小驴打卡未完成:", err);
            });
        }
        return report;
    },

    async savePersonAvatar(this: any, personDocId: string, avatar: string): Promise<string> {
        await assertBlocksWritable([personDocId], runtimeText("err.admission.action.writeAvatar", "写入联系人头像"));
        // RM6：内嵌 Base64 先写资源文件并回读成功，才切换引用；失败保留原头像。
        const plan = await planAvatarMediaReference(personDocId, avatar);
        try {
            await setBlockAttrs(personDocId, plan.attrs);
        } catch (error) {
            try {
                await rollbackMediaReference(personDocId, plan);
            } catch (rollbackError) {
                const writeMessage = error instanceof Error ? error.message : String(error);
                const rollbackMessage = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
                throw new Error(tError("facade.avatarRollbackFailed", "头像写入失败且回滚未完成，请刷新后核对：{write}；回滚错误：{rollback}", { write: writeMessage, rollback: rollbackMessage }), { cause: error });
            }
            throw error;
        }
        await verifyMediaReference(personDocId, plan);
        await flushBlockIndex();
        invalidateRoster();
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, this.lifecycleToken);
        return plan.reference;
    },

    async loadPersonAvatar(this: any, personDocId: string): Promise<string> {
        await flushBlockIndex();
        const ial = await queryBlockIal(personDocId);
        if (!ial) return "";
        const attrs = readMediaAttributesFromIal(ial);
        return attrs["custom-lvct-avatar"] || attrs["icon"] || "";
    },

    async savePersonChannels(this: any, personDocId: string, channels: ContactChannel[]): Promise<void> {
        // 落盘前统一归一：地址改手机等类型变更会自动丢弃 lng/lat，非法坐标也不会写库。
        const normalized = normalizeChannels(channels);
        // 老用户升级：优先按旧 IAL 通讯值计算托管指纹，未手改的旧受控区块可顺畅升级并补指纹。
        let oldChannels: ContactChannel[] = [];
        try {
            const oldIal = await queryBlockIal(personDocId);
            const attrs = oldIal ? organizationIalAttributes(oldIal) : {};
            const raw = attrs["custom-lvct-channels"];
            if (raw) {
                try { oldChannels = normalizeChannels(JSON.parse(decodeURIComponent(raw))); }
                catch { try { oldChannels = normalizeChannels(JSON.parse(raw)); } catch { /* ignore */ } }
            }
            if (oldChannels.length === 0) oldChannels = await loadChannelsFromDoc(personDocId);
        } catch { /* ignore */ }
        const approvedExistingHash = oldChannels.length > 0
            ? computeManagedSectionHash(channelsSectionMarkdown(oldChannels))
            : undefined;
        const encoded = encodeURIComponent(JSON.stringify(normalized));
        await setBlockAttrs(personDocId, {
            "custom-lvct-channels": encoded,
        });

        try {
            await syncChannelsDocSection(personDocId, normalized, { plugin: this, approvedExistingHash, legacyChannels: oldChannels });
        } catch (docErr) {
            console.warn("[LvContacts] 通讯条目落盘至正文未完成:", docErr);
        }

        let avSyncError: unknown;
        try {
            if (this.settings?.avId) {
                const primaryPhone = normalized.find((c) => c.type === "phone" && c.isPrimary)?.value
                    || normalized.find((c) => c.type === "phone")?.value;
                const primaryWechat = normalized.find((c) => c.type === "wechat" && c.isPrimary)?.value
                    || normalized.find((c) => c.type === "wechat")?.value;
                const primaryEmail = normalized.find((c) => c.type === "email" && c.isPrimary)?.value
                    || normalized.find((c) => c.type === "email")?.value;

                const mapping: Record<string, string> = await mapBoundDocIds(this.settings.avId, [personDocId]);
                const itemId = mapping[personDocId];
                if (itemId) {
                    const fieldsToWrite: WritableContactField[] = [];
                    const partialDraft = emptyDraft();
                    if (primaryPhone !== undefined) {
                        partialDraft.phone = primaryPhone;
                        fieldsToWrite.push("phone");
                    }
                    if (primaryWechat !== undefined) {
                        partialDraft.wechat = primaryWechat;
                        fieldsToWrite.push("wechat");
                    }
                    if (primaryEmail !== undefined) {
                        partialDraft.email = primaryEmail;
                        fieldsToWrite.push("email");
                    }
                    if (fieldsToWrite.length > 0) {
                        const report = await updateContactFields(this.settings, itemId, partialDraft, { onlyFields: fieldsToWrite });
                        if (!report.complete) {
                            const detail = report.unresolved.map((u) => `${u.label}（${u.message}）`).join(runtimeText("ui.listSeparator", "、")) || runtimeText("facade.fieldWriteIncomplete", "字段写入未完成");
                            throw new Error(tError("facade.avContactSyncFailed", "同步回写主联系方式到总表失败：{detail}", { detail }));
                        }
                    }
                }
            }
        } catch (avErr) {
            avSyncError = avErr;
        }

        await flushBlockIndex();
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, this.lifecycleToken);
        if (avSyncError) {
            throw avSyncError instanceof Error ? avSyncError : new Error(String(avSyncError));
        }
    },

    async loadPersonChannels(this: any, personDocId: string): Promise<ContactChannel[]> {
        await flushBlockIndex();
        const ial = await queryBlockIal(personDocId);
        let fromAttrs: ContactChannel[] = [];
        if (ial) {
            let attrs: Record<string, string> = {};
            try {
                attrs = organizationIalAttributes(ial);
            } catch {
                const m = ial.match(/custom-lvct-channels="([^"]*)"/);
                if (m) attrs["custom-lvct-channels"] = m[1];
            }
            const raw = attrs["custom-lvct-channels"];
            if (raw && raw.trim()) {
                // 损坏 JSON 必须显式报恢复提示并保留原属性，禁止静默降级成 [] 让用户误以为没有渠道
                fromAttrs = parseChannelsAttribute(raw, `人物 ${personDocId} 的 custom-lvct-channels`);
            }
        }
        if (fromAttrs.length > 0) return fromAttrs;

        try {
            const fromDoc = await loadChannelsFromDoc(personDocId);
            if (fromDoc.length > 0) {
                const encoded = encodeURIComponent(JSON.stringify(fromDoc));
                void setBlockAttrs(personDocId, { "custom-lvct-channels": encoded }).catch(() => {});
                return fromDoc;
            }
        } catch (err) {
            throw new PersonChannelsCorruptError(
                `读取人物 ${personDocId} 的「通讯与联系」受控区块失败（${err instanceof Error ? err.message : String(err)}）`,
            );
        }

        return [];
    },

    async backfillDataSovereignty(this: any, options?: { onProgress?: (current: number, total: number, docId: string) => void }): Promise<{ total: number; success: number; failed: number }> {
        if (!this.settings) return { total: 0, success: 0, failed: 0 };
        return backfillAllPersonDocuments(this, this.settings, options);
    },

    async listManagedSectionReview(this: any): Promise<PendingManagedSection[]> {
        return listPendingManagedSections(this);
    },

    async resolveManagedSectionReview(
        this: any,
        item: PendingManagedSection,
        action: ManagedSectionReviewAction,
    ): Promise<ManagedSectionReviewResult> {
        return resolveManagedSectionReviewItem(this, item, action);
    },

    async batchResolveManagedSections(
        this: any,
        items: readonly PendingManagedSection[],
        action: ManagedSectionReviewAction,
    ): Promise<ManagedSectionReviewResult[]> {
        return batchResolveManagedSections(this, items, action);
    },

    async savePersonLocations(this: any, personDocId: string, locations: ContactLocations): Promise<void> {
        const normalized = normalizeContactLocations(locations);
        // 与设置页住址自查写回共用同一把人物文档锁，避免并发改写互相覆盖
        await withStoreLock(`person-locations:${personDocId}`, async () => {
        // 写 IAL 前先留旧值快照：缺管理哈希的老用户档案可据此平滑升级并补指纹。
        const oldLocations = await this.loadPersonLocations(personDocId).catch(() => ({} as ContactLocations));
        let approvedProfileSnapshot: ContactSummary | undefined;
        try {
            if (this.settings) {
                const oldRoster = await getRoster(this.settings);
                const oldPerson = oldRoster.find((p: ContactSummary) => p.docId === personDocId);
                if (oldPerson) approvedProfileSnapshot = { ...oldPerson, locations: oldLocations };
            }
        } catch { /* ignore */ }
        const serialized = serializeContactLocationsAttr(normalized);
        await setBlockAttrs(personDocId, {
            [LOCATIONS_ATTR]: serialized,
        });
        sqlCoalescer.clearCache(personDocId);
        await flushBlockIndex();
        invalidateRoster();
        try {
            if (this.settings) {
                const roster = await getRoster(this.settings);
                const person = roster.find((p) => p.docId === personDocId);
                if (person) {
                    await syncPersonProfileDocSection({ ...person, locations: normalized }, { plugin: this, approvedSnapshot: approvedProfileSnapshot });
                }
            }
        } catch (err) {
            console.warn("[LvContacts] 常住地/籍贯同步正文基本档案未完成:", err);
        }
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, this.lifecycleToken);
        });
    },

    async loadPersonLocations(this: any, personDocId: string): Promise<ContactLocations> {
        await flushBlockIndex();
        const ial = await queryBlockIal(personDocId);
        if (!ial) return {};
        let attrs: Record<string, string> = {};
        try {
            attrs = organizationIalAttributes(ial);
        } catch {
            const m = ial.match(/(?:custom-lv-locations|custom-lvct-locations)="([^"]*)"/);
            if (m) attrs[LOCATIONS_ATTR] = m[1];
        }
        const raw = attrs[LOCATIONS_ATTR] || attrs[LEGACY_LOCATIONS_ATTR];
        return parseContactLocationsAttr(raw);
    },

    async savePersonBusinessCard(this: any, personDocId: string, card: string): Promise<string> {
        await assertBlocksWritable([personDocId], runtimeText("err.admission.action.writeCard", "写入联系人名片"));
        // RM6：名片图片先写资源文件并回读成功，才切换引用；失败保留原名片。
        const plan = await planBusinessCardMediaReference(personDocId, card);
        try {
            await setBlockAttrs(personDocId, plan.attrs);
        } catch (error) {
            try {
                await rollbackMediaReference(personDocId, plan);
            } catch (rollbackError) {
                const writeMessage = error instanceof Error ? error.message : String(error);
                const rollbackMessage = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
                throw new Error(tError("facade.cardRollbackFailed", "名片写入失败且回滚未完成，请刷新后核对：{write}；回滚错误：{rollback}", { write: writeMessage, rollback: rollbackMessage }), { cause: error });
            }
            throw error;
        }
        await verifyMediaReference(personDocId, plan);
        await flushBlockIndex();
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, this.lifecycleToken);
        return plan.reference;
    },

    async loadPersonBusinessCard(this: any, personDocId: string): Promise<string> {
        await flushBlockIndex();
        const safeDocId = personDocId.replace(/'/g, "''");
        const rows = await querySql<unknown>(`SELECT ial FROM blocks WHERE id = '${safeDocId}' AND type = 'd' LIMIT 1`);
        if (!rows.length) return "";
        const row = assertKernelRecord("/api/query/sql", rows[0]);
        /* 读路径与写路径共用宽容读取：转义引号/换行的合法 IAL 不再让名片读取抛错。 */
        const attrs = readMediaAttributesFromIal(typeof row.ial === "string" ? row.ial : "");
        return attrs["custom-lvct-business-card"] || "";
    },

    async loadPersonLightweightOrgs(this: any, personDocId: string): Promise<LightweightAffiliation[]> {
        return loadPersonLightweightOrgs(personDocId);
    },

    async savePersonLightweightOrgs(this: any, personDocId: string, items: readonly LightweightAffiliation[]): Promise<LightweightAffiliation[]> {
        const token = this.lifecycleToken;
        const saved = await savePersonLightweightOrgs(this, this.settings, personDocId, items);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return saved;
    },

    async loadPersonOccupations(this: any, personDocId: string): Promise<PersonOccupation[]> {
        return loadPersonOccupations(personDocId);
    },

    async savePersonOccupations(this: any, personDocId: string, items: readonly PersonOccupation[]): Promise<PersonOccupation[]> {
        const token = this.lifecycleToken;
        const saved = await savePersonOccupations(personDocId, items);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return saved;
    },

    async upgradeLightweightOrgToFormal(this: any, personDocId: string, lightweightOrgId: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const res = await upgradeLightweightOrgToFormal(this, this.settings, personDocId, lightweightOrgId);
        emitDataChanged({ topics: ["people"], docIds: res.orgDocId ? [personDocId, res.orgDocId] : [personDocId] }, token);
        return res;
    },

    async loadSelfIdentity(this: any) {
        return loadSelfIdentity(this);
    },

    async createSelfProfile(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const res = await ensureSelfIdentity(this, this.settings);
        emitDataChanged({ topics: ["people"] }, token);
        return res;
    },

    async designateSelfIdentity(this: any, personItemId: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const res = await designateSelfIdentity(this, this.settings, personItemId);
        emitDataChanged({ topics: ["people"] }, token);
        return res;
    },

    async previewSelfIdentityChange(this: any, targetItemId: string | null) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return previewSelfIdentityChange(this, this.settings, targetItemId);
    },

    async applySelfIdentityChange(this: any, preview: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const res = await applySelfIdentityChange(this, this.settings, preview);
        emitDataChanged({ topics: ["people"] }, token);
        return res;
    },

    async listContacts(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return getRoster(this.settings);
    },

    async loadPersonRelationshipLabels(this: any, personDocId: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return loadPersonRelationshipLabels(this, this.settings, personDocId);
    },

    async savePersonRelationshipLabels(this: any, personDocId: string, selfDocId: string, labels: string[], expected: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const result = await savePersonRelationshipLabels(this, this.settings, personDocId, selfDocId, labels, expected);
        void syncRelationshipLabelsDocSection(this, personDocId, { selfDocId }).catch((err) => warnDocSectionSyncFailure(personDocId, "关系称谓", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return result;
    },

    async updatePersonCandidateFields(this: any, personItemId: string, patches: readonly any[]) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return applyContactCandidateFields(this.settings, personItemId, patches);
    },

    async captureDoc(this: any, docId: string, options: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return captureFromDoc(this, this.settings, docId, options);
    },

    async prepareAiExtraction(this: any, docId: string, options?: AiPreflightOptions) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        if (!this.viewPreferences.aiEnabled) throw new AiExtractionError("disabled");
        return prepareAiExtraction(this.settings, docId, options);
    },

    async aiExtractFromDoc(this: any, docId: string, confirmation?: AiExtractionConfirmation) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        if (!this.viewPreferences.aiEnabled) throw new AiExtractionError("disabled");
        const outcome = await extractFromDoc(this.settings, docId, confirmation);
        if (!this.viewPreferences.aiEnabled) throw new AiExtractionError("disabled");
        return outcome;
    },

    async loadPersonInsights(this: any, docId: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return loadPersonInsights(this, this.settings, docId);
    },

    async loadRecentInteractions(this: any) {
        const store = await loadInteractionStoreStrict(this);
        const latest: Record<string, { occurredAt: number; localDate: string; count?: number }> = {};
        for (const event of store.events) {
            const current = latest[event.personDocId];
            if (!current) {
                latest[event.personDocId] = { occurredAt: event.occurredAt, localDate: event.localDate, count: 1 };
            } else {
                current.count = (current.count || 0) + 1;
                if (event.occurredAt > current.occurredAt) {
                    current.occurredAt = event.occurredAt;
                    current.localDate = event.localDate;
                }
            }
        }
        return latest;
    },

    async loadInteractionEvents(this: any) {
        const store = await loadInteractionStoreStrict(this);
        return store.events;
    },

    async checkSettingsHealth(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return checkSettingsHealth(this.settings);
    },

    async runHealthAudit(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return auditWorkspaceData(this, this.settings);
    },

    async runHealthAuditReport(this: any, previous?: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return auditWorkspaceDataReport(this, this.settings, { previous });
    },

    async retryFailedHealthAuditModules(this: any, previous: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return retryFailedHealthAuditModules(this, this.settings, previous);
    },

    async previewMissingFields(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return previewMissingFields(this, this.settings);
    },

    async rebuildMissingFields(this: any, preview: FieldRebuildPreview) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const settings = await rebuildMissingFields(this, this.settings, preview, () => this.isLifecycleActive(token));
        if (this.isLifecycleActive(token)) this.settings = settings;
        return settings;
    },

    async previewRebindSettings(this: any, patch: any) {
        const settings = this.recoverySettings ?? this.settings;
        if (!settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return previewRebindSettings(this, settings, patch);
    },

    async rebindSettings(this: any, patch: any, preview: SettingsRebindPreview) {
        const source = this.recoverySettings ?? this.settings;
        if (!source) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const settings = await rebindSettings(this, source, patch, preview, () => this.isLifecycleActive(token));
        if (this.isLifecycleActive(token)) {
            this.recoverySettings = null;
            this.settings = settings;
        }
        return settings;
    },

    async exportInteractionJson(this: any) {
        return exportInteractionJson(this);
    },

    async exportMigrationBundle(this: any) {
        return (await loadMigrationChunkServices()).exportMigrationBundle(this);
    },

    async previewMigrationImport(this: any, text: string) {
        return (await loadMigrationChunkServices()).previewMigrationImport(text);
    },

    async importMigrationBundle(this: any, text: string) {
        assertHostWritable();
        return (await loadMigrationChunkServices()).importMigrationBundle(this, text);
    },

    async getVaultStatus(this: any) {
        return getContactsVaultStatus(this);
    },

    async syncVaultNow(this: any, opts?: { force?: boolean }) {
        return syncContactsVaultNow(opts);
    },

    async openVaultRestoreWizard(this: any) {
        return openContactsVaultRestoreWizard();
    },

    async previewRebuildInteractionsFromDocs(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return previewRebuildInteractionsFromDocs(this, this.settings);
    },

    async executeRebuildInteractionsFromDocs(this: any, scannedCandidates?: readonly RebuiltInteractionCandidate[]) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return executeRebuildInteractionsFromDocs(this, this.settings, scannedCandidates);
    },

    async dumpData(this: any): Promise<Record<string, unknown>> {
        const bundle = await this.exportMigrationBundle();
        const parsed = typeof bundle === "string" ? JSON.parse(bundle) : bundle;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error(tError("facade.exportBundleInvalid", "导出灾备数据包格式无效：预期为 JSON 对象"));
        }
        return parsed as Record<string, unknown>;
    },

    async restoreData(this: any, data: Record<string, unknown> | string): Promise<boolean> {
        if (!data) return false;
        let text: string;
        if (typeof data === "string") {
            if (!data.trim()) return false;
            text = data;
        } else if (typeof data === "object" && !Array.isArray(data)) {
            text = JSON.stringify(data);
        } else {
            return false;
        }
        try {
            const result = await this.importMigrationBundle(text);
            if (!result || !Array.isArray(result.failed)) {
                console.error("[LvContacts] lvBackup 灾备恢复返回结构异常:", result);
                return false;
            }
            if (result.failed.length > 0) {
                console.error("[LvContacts] lvBackup 灾备恢复存在失败模块:", result.failed);
                return false;
            }
            return true;
        } catch (e) {
            console.error("[LvContacts] lvBackup 灾备恢复失败:", e);
            return false;
        }
    },

    async listPersonFollowUps(this: any, personDocId: string) {
        await reconcileFollowUpTasksFromDoc(this, personDocId);
        return listPersonFollowUps(this, personDocId);
    },

    async loadPersonNote(this: any, personDocId: string) {
        return loadPersonNote(personDocId);
    },

    async inspectLegacyPersonNote(this: any, personDocId: string) {
        return inspectLegacyPersonNote(personDocId);
    },

    async detachLegacyPersonNote(this: any, personDocId: string, expected: LegacyPersonNoteSnapshot) {
        const token = this.lifecycleToken;
        await detachLegacyPersonNote(personDocId, expected);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
    },

    async loadPersonFields(this: any, personDocId: string) {
        return loadPersonFields(personDocId);
    },

    async savePersonFields(this: any, personDocId: string, snapshot: PersonFieldsSnapshot, expected: PersonFieldsState) {
        assertHostWritable();
        const token = this.lifecycleToken;
        const saved = await savePersonFields(personDocId, snapshot, expected);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return saved;
    },

    async savePersonNote(this: any, personDocId: string, note: string, expected?: string) {
        assertHostWritable();
        const saved = await savePersonNote(personDocId, note, expected);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] });
        return saved;
    },

    async createFollowUp(this: any, personDocId: string, title: string, dueDate: string, requestId = newFollowUpRequestId()) {
        assertHostWritable();
        const token = this.lifecycleToken;
        const item = await createFollowUp(this, { requestId, personDocId, title, dueDate });
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return item;
    },

    async retryCreateFollowUp(this: any, requestId: string, personDocId: string, title: string, dueDate: string) {
        assertHostWritable();
        if (!this.isLifecycleActive()) throw new Error(tError("facade.lifecycleEndedRetryFollowUp", "插件生命周期已结束，未重试跟进创建"));
        const item = await createFollowUp(this, { requestId, personDocId, title, dueDate });
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, this.lifecycleToken);
        return item;
    },

    async setFollowUpStatus(this: any, id: string, status: "open" | "done" | "cancelled") {
        const token = this.lifecycleToken;
        let previousStatus: string | undefined;
        try {
            previousStatus = (await loadFollowUpStoreStrict(this)).items.find((entry) => entry.id === id)?.status;
        } catch {
            /* 读回旧状态仅用于撤回判断；读取失败不阻断状态保存，按目标状态决定是否撤回 */
        }
        const item = await setFollowUpStatus(this, id, status);
        emitDataChanged({ topics: ["people"], docIds: [item.personDocId] }, token);
        const itemId = this.settings?.checkinItemId;
        if (!itemId) return;
        // 稳定 externalRef：同一跟进事项固定映射同一打卡事件（不拼当前时间戳），完成/取消可幂等撤回
        const externalRef = `contacts:${item.personDocId}:fu:${item.id}`;
        if (status === "done") {
            if (previousStatus === "done") return;
            await syncCheckinEventWithReconcile(this, {
                itemId,
                value: 1,
                externalRef,
                note: item.title
                    ? runtimeText("facade.checkinFollowUpNote", "完成人脉跟进：{title}", { title: item.title })
                    : runtimeText("facade.checkinFollowUpNoteDefault", "完成人脉跟进任务"),
                occurredAt: item.closedAt ?? item.updatedAt,
                personDocId: item.personDocId,
                eventId: item.id,
            });
            return;
        }
        if (status === "cancelled" || previousStatus === "done") {
            await removePendingCheckinReconcile(this, externalRef).catch(() => {});
            await revokeCheckinEventForInteraction({
                itemId,
                externalRef,
                eventId: item.id,
                personDocId: item.personDocId,
            }).catch(() => undefined);
        }
    },

    async snoozeFollowUp(this: any, id: string, option: SnoozeOption, customDate?: string) {
        const token = this.lifecycleToken;
        const item = await snoozeFollowUp(this, id, option, customDate);
        emitDataChanged({ topics: ["people"], docIds: [item.personDocId] }, token);
    },

    async exportFollowUpsJson(this: any) {
        return exportFollowUpsJson(this);
    },

    async previewFollowUpsImport(this: any, text: string) {
        return previewFollowUpsImport(this, text);
    },

    async importFollowUpsJson(this: any, text: string) {
        return importFollowUpsJson(this, text);
    },

    async getPersonCadence(this: any, personDocId: string) {
        return loadPersonCadenceDualRead(this, personDocId);
    },

    async savePersonCadence(this: any, personDocId: string, cadence: PersonCadence | null) {
        const token = this.lifecycleToken;
        await savePersonCadence(this, personDocId, cadence);
        void syncCadenceDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "联系节奏", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
    },

    async dismissReminder(this: any, personDocId: string, kind: ReminderDismissalKind, until: string, anniversaryId?: string, anniversaryTitle?: string, anniversaryDate?: string) {
        const token = this.lifecycleToken;
        await dismissReminder(this, personDocId, kind, until, anniversaryId, anniversaryTitle, anniversaryDate);
        void syncReminderDismissalsDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "提醒暂缓", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
    },

    async resumeReminder(this: any, personDocId: string, kind: ReminderDismissalKind, anniversaryId?: string) {
        const token = this.lifecycleToken;
        await resumeReminder(this, personDocId, kind, anniversaryId);
        void syncReminderDismissalsDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "提醒暂缓", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
    },

    /** 独立纪念日提醒：仅按纪念日 id 暂缓/恢复，绝不触碰 birthday 提醒 */
    async dismissAnniversaryReminder(this: any, personDocId: string, anniversaryId: string, until: string, anniversaryTitle?: string, anniversaryDate?: string) {
        const token = this.lifecycleToken;
        await dismissReminder(this, personDocId, "anniversary", until, anniversaryId, anniversaryTitle, anniversaryDate);
        void syncReminderDismissalsDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "提醒暂缓", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
    },

    async resumeAnniversaryReminder(this: any, personDocId: string, anniversaryId: string) {
        const token = this.lifecycleToken;
        await resumeReminder(this, personDocId, "anniversary", anniversaryId);
        void syncReminderDismissalsDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "提醒暂缓", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
    },

    async loadReminderDismissals(this: any) {
        /* 兼容既有设置页类型：仅返回生日/久未联系条目；纪念日独立提醒走 loadAllReminderDismissals */
        const all = await loadReminderDismissalsStrict(this);
        return all.filter((entry) => entry.kind !== "anniversary");
    },

    async loadAllReminderDismissals(this: any) {
        return loadReminderDismissalsStrict(this);
    },

    async listTemplates(this: any) {
        return listTemplates(this);
    },

    async saveTemplates(this: any, templates: readonly NoteTemplate[], expected: readonly NoteTemplate[]) {
        return saveTemplates(this, templates, expected);
    },

    async loadPersonTopics(this: any, personDocId: string) {
        return loadPersonTopics(this, personDocId);
    },

    async addPersonTopic(this: any, personDocId: string, text: string) {
        const token = this.lifecycleToken;
        const res = await addPersonTopic(this, personDocId, text);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async removePersonTopic(this: any, personDocId: string, topicId: string) {
        const token = this.lifecycleToken;
        const res = await removePersonTopic(this, personDocId, topicId);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async removeContactToTrash(this: any, person: ContactSummary, options?: RemoveContactOptions) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        await removeContactToTrash(this, this.settings, person, options);
        emitDataChanged({ topics: ["people"], docIds: [person.docId] }, token);
    },

    async removeContactsToTrash(this: any, people: readonly ContactSummary[], options?: RemoveContactOptions) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const count = await removeContactsToTrash(this, this.settings, people, options);
        emitDataChanged({ topics: ["people"], docIds: people.map((p) => p.docId).filter(Boolean) }, token);
        return count;
    },

    async listTrash(this: any) {
        return listTrash(this);
    },

    async findTrashRestoreDuplicates(this: any, entry: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return findTrashRestoreDuplicates(this.settings, entry);
    },

    async restoreContactFromTrash(this: any, entryId: string, options?: RestoreTrashOptions) {
        assertHostWritable();
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const result = await restoreContactFromTrash(this, this.settings, entryId, options);
        if (!result.cancelled) {
            emitDataChanged({ topics: ["people"], docIds: [result.docId] }, token);
        }
        return result;
    },

    async emptyTrash(this: any) {
        const token = this.lifecycleToken;
        await emptyTrash(this);
        emitDataChanged({ topics: ["people"] }, token);
    },

    async executeContactMerge(this: any, plan: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return executeContactMerge(this, this.settings, plan);
    },

    async listContactMergeUndos(this: any) {
        return listMergeUndoEntries(this);
    },

    async undoContactMerge(this: any, snapshotId: string) {
        assertHostWritable();
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const result = await undoContactMergeSnapshot(this, this.settings, snapshotId);
        emitDataChanged({ topics: ["people", "memberships"], docIds: [result.primaryDocId, result.secondaryDocId] }, token);
        return result;
    },

    async loadPersonGiftIdeas(this: any, personDocId: string) {
        return loadPersonGiftIdeas(this, personDocId);
    },

    async addPersonGiftIdea(this: any, item: any) {
        const token = this.lifecycleToken;
        const res = await addPersonGiftIdea(this, item);
        emitDataChanged({ topics: ["people"], docIds: [item.personDocId] }, token);
        return res;
    },

    async updatePersonGiftIdea(this: any, personDocId: string, ideaId: string, patch: any) {
        const token = this.lifecycleToken;
        const res = await updatePersonGiftIdea(this, personDocId, ideaId, patch);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async removePersonGiftIdea(this: any, personDocId: string, ideaId: string) {
        const token = this.lifecycleToken;
        const res = await removePersonGiftIdea(this, personDocId, ideaId);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async listOccasions(this: any) {
        return listOccasions(this);
    },

    async createOccasion(this: any, input: any) {
        const token = this.lifecycleToken;
        const res = await createOccasion(this, input);
        emitDataChanged({ topics: ["people"] }, token);
        return res;
    },

    async deleteOccasion(this: any, occasionId: string) {
        const token = this.lifecycleToken;
        await deleteOccasion(this, occasionId);
        emitDataChanged({ topics: ["people"] }, token);
    },

    async loadPersonAnniversaries(this: any, personDocId: string) {
        return loadPersonAnniversaries(this, personDocId);
    },

    async addPersonAnniversary(this: any, item: any) {
        const token = this.lifecycleToken;
        const res = await addPersonAnniversary(this, item);
        emitDataChanged({ topics: ["people"], docIds: [item.personDocId] }, token);
        void this.syncOccasionsToCheckin?.({ docIds: [item.personDocId] }).catch((err: unknown) => {
            console.warn("[LvContacts] 新增纪念日后推送小驴打卡未完成:", err);
        });
        return res;
    },

    async updatePersonAnniversary(this: any, personDocId: string, annivId: string, patch: any) {
        const token = this.lifecycleToken;
        const res = await updatePersonAnniversary(this, personDocId, annivId, patch);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        void this.syncOccasionsToCheckin?.({ docIds: [personDocId] }).catch((err: unknown) => {
            console.warn("[LvContacts] 更新纪念日后推送小驴打卡未完成:", err);
        });
        return res;
    },

    async removePersonAnniversary(this: any, personDocId: string, annivId: string) {
        const token = this.lifecycleToken;
        const res = await removePersonAnniversary(this, personDocId, annivId);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async listUpcomingAnniversaries(this: any, windowDays?: number) {
        const window = windowDays ?? 30;
        const base = await listUpcomingAnniversaries(this, window);
        try {
            /* Wave D1：亲属生日只读投影（合成 id，不写入 anniversaries 表，不修改原文）。 */
            const [kinshipStore, people] = await Promise.all([
                loadKinshipStore(this),
                typeof this.listContacts === "function" ? this.listContacts() : Promise.resolve([]),
            ]);
            const projected = projectKinshipBirthdayProjections(kinshipStore.kinships, people, window);
            if (projected.length === 0) return base;
            return [...base, ...projected].sort((left, right) => left.daysUntil - right.daysUntil);
        } catch {
            return base;
        }
    },

    exportPersonAnniversariesIcs(this: any, person: ContactSummary, anniversaries?: readonly any[], options?: any) {
        return exportPersonAnniversariesIcs(person, anniversaries, options);
    },

    async exportAllAnniversariesIcs(this: any, options?: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return exportAllAnniversariesIcs(this, this.settings, options);
    },

    async loadPersonProjects(this: any, personDocId: string) {
        const state = await loadPersonProjectsState(this, personDocId);
        if (state.items.length > 0) return state.items;
        // 显式清空过协作项目（deletedAll 墓碑）与「从未初始化」严格区分，绝不从旧文档投影复活已删项目
        if (state.deletedAll || state.initialized) return [];
        // 仅当从未初始化时，尝试从思源文档「协作项目与主题」受控区块双向恢复
        try {
            const fromDoc = await loadProjectsFromDoc(personDocId);
            if (fromDoc.length > 0) {
                for (const item of fromDoc) {
                    await addPersonProject(this, item).catch(() => {});
                }
                return fromDoc;
            }
        } catch {}
        return [];
    },

    async addPersonProject(this: any, item: any) {
        const token = this.lifecycleToken;
        const res = await addPersonProject(this, item);
        const syncResult = await syncProjectsDocSection(this, item.personDocId, { items: res });
        if (!syncResult.synced) {
            lvNotify.card({
                source: runtimeText("appName", "小驴人脉"),
                title: runtimeText("toast.projectSyncPendingTitle", "协作项目正文同步待对账"),
                message: syncResult.warning ?? runtimeText("toast.projectSavedSyncPending", "协作项目已保存至本地索引，但同步思源正文区块失败，已标记待对账。"),
                level: "warn",
                duration: 6000,
            });
        }
        emitDataChanged({ topics: ["people"], docIds: [item.personDocId] }, token);
        return res;
    },

    async updatePersonProject(this: any, personDocId: string, projectId: string, patch: any) {
        const token = this.lifecycleToken;
        const res = await updatePersonProject(this, personDocId, projectId, patch);
        const syncResult = await syncProjectsDocSection(this, personDocId, { items: res });
        if (!syncResult.synced) {
            lvNotify.card({
                source: runtimeText("appName", "小驴人脉"),
                title: runtimeText("toast.projectSyncPendingTitle", "协作项目正文同步待对账"),
                message: syncResult.warning ?? runtimeText("toast.projectUpdatedSyncPending", "协作项目已更新至本地索引，但同步思源正文区块失败，已标记待对账。"),
                level: "warn",
                duration: 6000,
            });
        }
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async removePersonProject(this: any, personDocId: string, projectId: string) {
        const token = this.lifecycleToken;
        const res = await removePersonProject(this, personDocId, projectId);
        const syncResult = await syncProjectsDocSection(this, personDocId, { items: res });
        if (!syncResult.synced) {
            lvNotify.card({
                source: runtimeText("appName", "小驴人脉"),
                title: runtimeText("toast.projectDeleteSyncPendingTitle", "协作项目删块同步待对账"),
                message: syncResult.warning ?? runtimeText("toast.projectDeletedSyncPending", "协作项目已从本地索引删除，但清理思源正文区块失败，已标记待对账，再次打开不会复活已删项目。"),
                level: "warn",
                duration: 6000,
            });
        }
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async findCollaboratorsByProject(this: any, matcher: { title?: string; docId?: string }) {
        return findCollaboratorsByProject(this, matcher);
    },

    async loadPersonItineraries(this: any, personDocId: string) {
        return loadPersonItinerariesDualRead(this, personDocId);
    },

    async savePersonItinerary(this: any, item: any) {
        const token = this.lifecycleToken;
        const res = await savePersonItinerary(this, item);
        void syncItinerariesDocSection(this, item.personDocId).catch((err) => warnDocSectionSyncFailure(item.personDocId, "会客行程", err));
        emitDataChanged({ topics: ["people"], docIds: [item.personDocId] }, token);
        return res;
    },

    async removePersonItinerary(this: any, personDocId: string, itineraryId: string) {
        const token = this.lifecycleToken;
        const res = await removePersonItinerary(this, personDocId, itineraryId);
        void syncItinerariesDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "会客行程", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async togglePersonItineraryChecklist(this: any, personDocId: string, itineraryId: string, checklistId: string) {
        const token = this.lifecycleToken;
        const res = await togglePersonItineraryChecklist(this, personDocId, itineraryId, checklistId);
        void syncItinerariesDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "会客行程", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async loadPersonPromises(this: any, personDocId: string) {
        return loadPersonPromises(this, personDocId);
    },

    async addPersonPromise(this: any, item: any) {
        const token = this.lifecycleToken;
        const res = await addPersonPromise(this, item);
        void syncPromisesDocSection(this, item.personDocId).catch((err) => warnDocSectionSyncFailure(item.personDocId, "信诺约定", err));
        emitDataChanged({ topics: ["people"], docIds: [item.personDocId] }, token);
        return res;
    },

    async updatePersonPromise(this: any, personDocId: string, promiseId: string, patch: any) {
        const token = this.lifecycleToken;
        const res = await updatePersonPromise(this, personDocId, promiseId, patch);
        void syncPromisesDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "信诺约定", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async removePersonPromise(this: any, personDocId: string, promiseId: string) {
        const token = this.lifecycleToken;
        const res = await removePersonPromise(this, personDocId, promiseId);
        void syncPromisesDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "信诺约定", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async loadPersonLifecycleStage(this: any, personDocId: string) {
        return loadPersonLifecycleStageDualRead(this, personDocId);
    },

    async updatePersonLifecycleStage(this: any, personDocId: string, stage: any, dateStr?: string, note?: string) {
        const token = this.lifecycleToken;
        const res = await updatePersonLifecycleStage(this, personDocId, stage, dateStr, note);
        void syncLifecycleStageDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "生命周期阶段", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async loadAllLifecycleStages(this: any) {
        return loadAllLifecycleStages(this);
    },

    async batchUpdatePersonLifecycleStages(
        this: any,
        personDocIds: readonly string[],
        stage: any,
        dateStr?: string,
        note?: string,
    ) {
        const token = this.lifecycleToken;
        const res = await batchUpdatePersonLifecycleStages(this, personDocIds, stage, dateStr, note);
        for (const docId of personDocIds) {
            void syncLifecycleStageDocSection(this, docId).catch((err) => warnDocSectionSyncFailure(docId, "生命周期阶段", err));
        }
        emitDataChanged({ topics: ["people"], docIds: [...personDocIds] }, token);
        return res;
    },

    async loadAllCadences(this: any) {
        return loadCadenceMapStrict(this);
    },

    async loadPersonScratchpads(this: any, personDocId: string) {
        return loadPersonScratchpads(this, personDocId);
    },

    async savePersonScratchpad(this: any, item: any) {
        const token = this.lifecycleToken;
        const res = await savePersonScratchpad(this, item);
        void syncScratchpadDocSection(this, item.personDocId).catch((err) => warnDocSectionSyncFailure(item.personDocId, "闪念便签", err));
        emitDataChanged({ topics: ["people"], docIds: [item.personDocId] }, token);
        return res;
    },

    async updatePersonScratchpad(this: any, personDocId: string, noteId: string, patch: any) {
        const token = this.lifecycleToken;
        const res = await updatePersonScratchpad(this, personDocId, noteId, patch);
        void syncScratchpadDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "闪念便签", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async removePersonScratchpad(this: any, personDocId: string, noteId: string) {
        const token = this.lifecycleToken;
        const res = await removePersonScratchpad(this, personDocId, noteId);
        void syncScratchpadDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "闪念便签", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async loadPersonSocialPreferences(this: any, personDocId: string) {
        const list = await loadPersonSocialPreferences(this, personDocId);
        if (list && list.length > 0) return list;
        try {
            const fromDoc = await loadSocialPreferencesFromDoc(personDocId);
            if (fromDoc.length > 0) {
                /* RM4：只回填仍未被墓碑删除的项；已删除项即使正文残留也不复活。 */
                return await importPersonSocialPreferences(this, personDocId, fromDoc);
            }
        } catch {}
        return [];
    },

    async addPersonSocialPreference(this: any, item: any) {
        const token = this.lifecycleToken;
        const res = await addPersonSocialPreference(this, item);
        await syncSocialPreferencesDocSection(this, item.personDocId).catch((err) => warnDocSectionSyncFailure(item.personDocId, "社交偏好", err));
        emitDataChanged({ topics: ["people"], docIds: [item.personDocId] }, token);
        return res;
    },

    async updatePersonSocialPreference(this: any, personDocId: string, prefId: string, patch: any) {
        const token = this.lifecycleToken;
        const res = await updatePersonSocialPreference(this, personDocId, prefId, patch);
        await syncSocialPreferencesDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "社交偏好", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async removePersonSocialPreference(this: any, personDocId: string, prefId: string) {
        const token = this.lifecycleToken;
        const res = await removePersonSocialPreference(this, personDocId, prefId);
        await syncSocialPreferencesDocSection(this, personDocId).catch((err) => warnDocSectionSyncFailure(personDocId, "社交偏好", err));
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return res;
    },

    async loadPersonOrigin(this: any, personDocId: string) {
        return loadPersonOrigin(this, personDocId);
    },

    async savePersonOrigin(this: any, origin: PersonOrigin) {
        const token = this.lifecycleToken;
        const res = await savePersonOrigin(this, origin);
        emitDataChanged({ topics: ["people"], docIds: [origin.personDocId] }, token);
        return res;
    },

    async loadAllPersonOrigins(this: any) {
        return loadAllPersonOrigins(this);
    },

    async syncOccasionsToCheckin(this: any, options?: { force?: boolean; docIds?: string[] }) {
        if (isHostWriteBlocked()) {
            return { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, skipped: "host_read_only" };
        }
        const enabled = options?.force === true || this.viewPreferences?.syncOccasionsToCheckin === true;
        if (!enabled) {
            return { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, skipped: "disabled" };
        }
        if (!this.settings) {
            return { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, skipped: "uninitialized" };
        }
        let contacts: ContactSummary[];
        let annivStore: { anniversaries?: Record<string, any[]> };
        try {
            [contacts, annivStore] = await Promise.all([
                this.listContacts(),
                loadAnniversaryStoreStrict(this),
            ]);
        } catch (err) {
            console.warn("[LvContacts] 读取联系人或纪念日失败，本次未推送小驴打卡:", err);
            const readFail = { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, failed: 0, skipped: "read_failed" };
            recordCheckinSyncResult(readFail);
            return readFail;
        }
        const filterSet = options?.docIds?.length ? new Set(options.docIds) : null;
        const allAnnivs = Object.entries(annivStore?.anniversaries ?? {})
            .filter(([docId]) => !filterSet || filterSet.has(docId))
            .flatMap(([, list]) => (Array.isArray(list) ? list : []));
        const result = await pushOccasionsToCheckin({
            enabled,
            contacts: filterSet ? contacts.filter((c: ContactSummary) => filterSet.has(c.docId)) : contacts,
            anniversaries: allAnnivs,
        });
        recordCheckinSyncResult(result);
        return result;
    },

    async sendGreetingReminderToHome(this: any, personName: string, daysOverdue: number): Promise<boolean> {
        if (isHostWriteBlocked()) return false;
        const today = toLocalDateKey(new Date());
        const outcome = await callBridgeOutcome<HomeBridgeApi, boolean>(
            "home",
            "memo",
            async (home) => {
                await home.addMemo(runtimeText("facade.homeGreetingMemo", "问候联系人：{name}（已逾期 {days} 天未联络）", { name: personName, days: daysOverdue }), today);
                return true;
            },
            { timeoutMs: 2500, accessMode: "write", callerProof: getContactsBridgeCallerProof() },
        );
        return outcome.state === "applied" && outcome.data === true;
    },

    async syncAnniversariesToHome(this: any, title: string, dueDate: string, dedupeKey?: string): Promise<boolean> {
        if (isHostWriteBlocked()) return false;
        const cleanKey = typeof dedupeKey === "string" ? dedupeKey.trim() : "";
        const signature = `${title}\u0000${dueDate}`;
        if (cleanKey) {
            const cached = homeAnniversarySyncKeys.get(this)?.get(cleanKey);
            if (cached === signature) return true;
        }
        const outcome = await callBridgeOutcome<HomeBridgeApi, boolean>(
            "home",
            "memo",
            async (home) => {
                await home.addMemo(runtimeText("facade.homeAnniversaryMemo", "[人脉纪念日] {title}", { title }), dueDate);
                return true;
            },
            { timeoutMs: 2500, accessMode: "write", callerProof: getContactsBridgeCallerProof() },
        );
        const ok = outcome.state === "applied" && outcome.data === true;
        if (ok && cleanKey) {
            let cache = homeAnniversarySyncKeys.get(this);
            if (!cache) {
                cache = new Map();
                homeAnniversarySyncKeys.set(this, cache);
            }
            cache.set(cleanKey, signature);
            if (cache.size > 500) {
                const first = cache.keys().next().value;
                if (first) cache.delete(first);
            }
        }
        return ok;
    },

    async syncUpcomingAnniversariesToHome(this: any, windowDays = 90): Promise<{ synced: number; failed: number; skipped?: string }> {
        if (isHostWriteBlocked()) return { synced: 0, failed: 0, skipped: "host_read_only" };
        let store: { anniversaries?: Record<string, any[]> };
        try {
            store = await loadAnniversaryStoreStrict(this);
        } catch (err) {
            console.warn("[LvContacts] 读取纪念日失败，未同步到小驴管家:", err);
            const readFail = { synced: 0, failed: 0, skipped: "read_failed" };
            recordHomeSyncResult(readFail);
            return readFail;
        }
        const items = Object.values(store.anniversaries ?? {}).flat().filter(Boolean);
        const projections = upcomingAnniversaries(items, Math.max(0, Math.min(365, Math.floor(windowDays))));
        // 稳定去重键：同联系人同纪念日同发生日期只推一次（不依赖时间戳/标题，避免重名纪念日串键或重复推送）
        const uniqueProjections = new Map<string, typeof projections[number]>();
        for (const projection of projections) {
            const nextDateKey = toLocalDateKey(projection.nextDate);
            const dedupeKey = `contacts:anniversary:${projection.item.personDocId}:${projection.item.id}:${nextDateKey}`;
            if (!uniqueProjections.has(dedupeKey)) uniqueProjections.set(dedupeKey, projection);
        }
        let synced = 0;
        let failed = 0;
        for (const projection of uniqueProjections.values()) {
            const nextDateKey = toLocalDateKey(projection.nextDate);
            const dedupeKey = `contacts:anniversary:${projection.item.personDocId}:${projection.item.id}:${nextDateKey}`;
            const ok = await this.syncAnniversariesToHome(
                projection.item.title,
                toLocalDateKey(projection.nextDate),
                dedupeKey,
            );
            if (ok) synced += 1;
            else failed += 1;
        }
        const result = { synced, failed };
        recordHomeSyncResult(result);
        return result;
    },

    async loadPersonFacts(this: any, personDocId: string) {
        return loadPersonFactsFromDoc(personDocId);
    },

    async savePersonFacts(this: any, personDocId: string, items: readonly any[]) {
        assertHostWritable();
        const token = this.lifecycleToken;
        await savePersonFactsToDoc(personDocId, items);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
    },

    async appendPersonFact(this: any, personDocId: string, fact: import("../domain/doc-section").PersonFactDraft) {
        assertHostWritable();
        const token = this.lifecycleToken;
        const result = await appendPersonFactToDoc(this, personDocId, fact);
        if (result.appended) emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return result;
    },

    async updatePersonFacts(
        this: any,
        personDocId: string,
        mutator: (current: readonly import("../domain/doc-section").PersonFactItem[]) => readonly import("../domain/doc-section").PersonFactItem[] | Promise<readonly import("../domain/doc-section").PersonFactItem[]>,
    ) {
        assertHostWritable();
        const token = this.lifecycleToken;
        const items = await updatePersonFactsInDoc(this, personDocId, mutator);
        emitDataChanged({ topics: ["people"], docIds: [personDocId] }, token);
        return items;
    },

    async discoverPotentialConnections(this: any, options?: any) {
        if (!this.settings) return [];
        return discoverConnections(this, this.settings, options);
    },

    async establishPotentialConnection(this: any, firstPersonDocId: string, secondPersonDocId: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const people = await this.listContacts();
        const p1 = people.find((p: any) => p.docId === firstPersonDocId);
        const p2 = people.find((p: any) => p.docId === secondPersonDocId);
        if (!p1 || !p2) throw new Error(tError("facade.relatedPeopleNotFound", "未找到关联人物"));
        const report = await addRelation(this.settings, p1, p2);
        emitDataChanged({ topics: ["people"], docIds: [firstPersonDocId, secondPersonDocId] }, token);
        lvNotify.card({
            source: runtimeText("appName", "小驴人脉"),
            message: runtimeText("facade.relationEstablished", "已建立「{first}」与「{second}」的关联关系", { first: p1.name, second: p2.name }),
            level: "success",
            duration: 5000,
            actions: [
                {
                    label: runtimeText("facade.undo", "撤销"),
                    primary: true,
                    onClick: async () => {
                        try {
                            if (!this.settings) return;
                            await removeRelation(this.settings, p1, p2, this as unknown as import("siyuan").Plugin);
                            emitDataChanged({ topics: ["people"], docIds: [firstPersonDocId, secondPersonDocId] }, this.lifecycleToken);
                            lvNotify.capsule({
                                source: runtimeText("appName", "小驴人脉"),
                                message: runtimeText("facade.relationUndone", "已撤销「{first}」与「{second}」的关联", { first: p1.name, second: p2.name }),
                                level: "info",
                            });
                        } catch (err) {
                            lvNotify.card({
                                source: runtimeText("appName", "小驴人脉"),
                                title: runtimeText("facade.undoFailedTitle", "撤销失败"),
                                message: runtimeText("facade.undoRelationFailed", "未能撤销关联关系：{err}", { err: err instanceof Error ? err.message : String(err) }),
                                level: "error",
                            });
                        }
                    },
                },
            ],
        });
        return report;
    },

    async buildReviewReport(this: any, from: string, to: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return buildReview(this, this.settings, { from, to });
    },

    async createReviewReportDoc(this: any, range: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return exportReviewReportToDoc(this, this.settings, range);
    },

    async createWeeklyDigestDoc(this: any, options?: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return createWeeklyDigestDoc(this, this.settings, options);
    },

    async createPersonFlashcardsDoc(
        this: any,
        person: ContactSummary,
        facts?: readonly any[],
        topics?: readonly any[],
        options?: any,
    ) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return createPersonFlashcardsDoc(this, this.settings, person, facts, topics, options);
    },

    async createBatchFlashcardsDoc(
        this: any,
        people: readonly ContactSummary[],
        options?: any,
    ) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return createBatchFlashcardsDoc(this, this.settings, people, options);
    },

    async createBriefingDoc(this: any, input: any, dateStr?: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return createBriefingDoc(this, this.settings, input, dateStr);
    },

    async createMilestonesDoc(this: any, person: ContactSummary, milestones: readonly any[]) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return createMilestonesDoc(this, this.settings, person, milestones);
    },

    async loadExchangesSummary(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return loadExchangesSummary(this, this.settings);
    },

    async createExchangesLedgerDoc(this: any, options?: { title?: string }) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return createExchangesLedgerDoc(this, this.settings, options);
    },

    async loadAllPreMeetingDossiers(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return loadAllPreMeetingDossiers(this, this.settings);
    },

    async loadCoolingRadarSummary(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return loadCoolingRadarSummary(this, this.settings);
    },

    /** T-P1-08：信任博主（独立信息源视口）只读查询 */
    async lookupCreatorTrust(this: any, query: unknown) {
        return queryCreatorTrust(this, query);
    },

    async loadExportSummary(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return loadExportSummary(this, this.settings);
    },

    async exportRosterVcf(this: any) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return exportVcfText(this.settings);
    },

    async previewInteractionImport(this: any, text: string) {
        return previewInteractionImport(this, text);
    },

    async previewInteractionImportDiff(this: any, text: string) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        return previewInteractionImportDiff(this, this.settings, text);
    },

    async importInteractionJson(this: any, text: string) {
        return importInteractionJson(this, text);
    },

    async repairFieldMap(this: any, patch: Parameters<typeof repairFieldMap>[2]) {
        if (!this.settings) throw new Error(tError("workspaceNotReady", "人脉工作空间尚未初始化"));
        const token = this.lifecycleToken;
        const settings = await repairFieldMap(this, this.settings, patch, () => this.isLifecycleActive(token));
        if (this.isLifecycleActive(token)) this.settings = settings;
        return settings;
    },

    async checkFollowUpReminders(this: any, force = false): Promise<{ delivered: boolean; count: number; cardId?: string }> {
        if (!this.settings) return { delivered: false, count: 0 };
        if (!force && lvNotify.isMutedToday("contacts-followup")) {
            return { delivered: false, count: 0 };
        }
        try {
            const data = await this.loadDashboard({ birthdayWindowDays: 7 });
            const dueFollowUps = (data.followUps ?? []).filter(
                (f: any) => f.item.status === "open" && (f.bucket === "today" || f.bucket === "overdue")
            );
            const overdueCadences = (data.actions ?? []).filter(
                (a: any) => a.bucket === "overdue" && a.reasons.some((r: any) => r.kind === "stale")
            );

            const totalCount = dueFollowUps.length + overdueCadences.length;
            this.followupDueCount = totalCount;
            this.registerLaunchpad();
            if (totalCount === 0) return { delivered: false, count: 0 };

            const firstPerson = dueFollowUps[0]?.person?.name || overdueCadences[0]?.person?.name || runtimeText("ui.contactFallback", "联系人");
            const firstTitle = dueFollowUps[0]?.item?.title || runtimeText("facade.defaultCadenceTitle", "定期联络");
            const firstDocId = dueFollowUps[0]?.item?.personDocId || overdueCadences[0]?.person?.docId;

            const message = totalCount === 1
                ? runtimeText("facade.followUpDueSingle", "联系人「{name}」已到跟进时间：{title}", { name: firstPerson, title: firstTitle })
                : runtimeText("facade.followUpDueMultiple", "共有 {count} 位联系人到期需跟进（含「{name}」等）", { count: totalCount, name: firstPerson });

            const cardId = lvNotify.card({
                source: runtimeText("appName", "小驴人脉"),
                category: "contacts-followup",
                title: runtimeText("facade.followUpDueTitle", "人脉跟进到期提醒"),
                message,
                level: "warn",
                duration: 10000,
                allowMute: true,
                actions: [
                    {
                        label: runtimeText("facade.goRecord", "去记录"),
                        primary: true,
                        onClick: () => {
                            /* FUNC-14：直达目标联系人的跟进区域并柔和高亮 3 秒；
                               工作台已挂载时由页面导航事件直接定位，避免二次切换视图把详情关掉。 */
                            if (firstDocId) {
                                requestPersonNavigation(this, {
                                    docId: firstDocId,
                                    source: "document",
                                    target: "followup",
                                    highlightMs: 3000,
                                }, this.lifecycleToken);
                            }
                            const workbenchMounted = this.isMobile
                                ? Boolean(this.workbenchDialog)
                                : [...(this.tabMounts?.values?.() ?? [])].some((token: any) => token?.isAlive?.());
                            if (!workbenchMounted) this.openWorkbench("people");
                        },
                    },
                ],
            } as Parameters<typeof lvNotify.card>[0] & { allowMute?: boolean });

            return { delivered: true, count: totalCount, cardId };
        } catch {
            return { delivered: false, count: 0 };
        }
    },

    async checkFollowups(this: any, force = false): Promise<{ delivered: boolean; count: number; cardId?: string }> {
        return this.checkFollowUpReminders(force);
    },

    getEcosystemStatusBadgeText(this: any): string {
        return lvEcosystem.getStatusBadgeText();
    },

    getFollowupDueCount(this: any): number {
        return this.followupDueCount;
    },

    async listOrganizations(this: any, options?: any) {
        return this.orgService.listOrganizations(options);
    },
    async listOrganizationsPage(this: any, options?: any) {
        return this.orgService.listOrganizationsPage(options);
    },
    async createOrganization(this: any, name: string, profile?: any) {
        return this.orgService.createOrganization(name, profile);
    },
    async loadOrganizationProfile(this: any, orgDocId: string) {
        return this.orgService.loadOrganizationProfile(orgDocId);
    },
    async saveOrganizationProfile(this: any, orgDocId: string, profile: any, expected?: any) {
        return this.orgService.saveOrganizationProfile(orgDocId, profile, expected);
    },
    async listOrganizationMembers(this: any, orgDocId: string) {
        return this.orgService.listOrganizationMembers(orgDocId);
    },
    async listOrganizationMembersPage(this: any, orgDocId: string, options?: any) {
        return this.orgService.listOrganizationMembersPage(orgDocId, options);
    },
    async addOrganizationMember(this: any, orgDocId: string, personDocId: string, extra?: any) {
        return this.orgService.addOrganizationMember(orgDocId, personDocId, extra);
    },
    async removeOrganizationMember(this: any, id: string, expected?: any) {
        return this.orgService.removeOrganizationMember(id, expected);
    },
    async updateOrganizationMember(this: any, id: string, patch: any, expected?: any) {
        return this.orgService.updateOrganizationMember(id, patch, expected);
    },
    async moveOrganizationMember(this: any, id: string, targetOrgDocId: string, expected?: any) {
        return this.orgService.moveOrganizationMember(id, targetOrgDocId, expected);
    },
    async replaceOrganizationMember(this: any, formerMembershipId: string, successorPersonDocId: string, extra: any, expected?: any) {
        return this.orgService.replaceOrganizationMember(formerMembershipId, successorPersonDocId, extra, expected);
    },
    async archiveOrganization(this: any, orgDocId: string) {
        return this.orgService.archiveOrganization(orgDocId);
    },
    async restoreOrganization(this: any, orgDocId: string) {
        return this.orgService.restoreOrganization(orgDocId);
    },
    async removeOrganization(this: any, orgDocId: string) {
        return this.orgService.removeOrganization(orgDocId);
    },
    async renameOrganization(this: any, orgDocId: string, name: string) {
        return this.orgService.renameOrganization(orgDocId, name);
    },
    async listPendingOrganizationOperations(this: any) {
        return this.orgService.listPendingOrganizationOperations();
    },
    async inspectOrganizationOperation(this: any, requestId: string) {
        return this.orgService.inspectOrganizationOperation(requestId);
    },
    async resumeOrganizationOperation(this: any, requestId: string) {
        return this.orgService.resumeOrganizationOperation(requestId);
    },
    async removeOrgLinkBlocks(this: any, blockIds: readonly string[]) {
        return this.orgService.removeOrgLinkBlocks(blockIds);
    },
    async listPersonOrgMemberships(this: any, personDocId: string) {
        return this.orgService.listPersonOrgMemberships(personDocId);
    },
    async previewOrganizationProjections(this: any, docIds?: readonly string[]) {
        return this.orgService.previewOrganizationProjections(docIds);
    },
    async repairOrganizationProjection(this: any, preview: any, retryKey: string) {
        return this.orgService.repairOrganizationProjection(preview, retryKey);
    },
    async listCommonOrgBackground(this: any, personDocId: string) {
        return this.orgService.listCommonOrgBackground(personDocId);
    },

    async triggerCityTopicsAutoRebase(this: any) {
        if (!this.settings?.notebookId) return;
        const notebookId = this.settings.notebookId;
        try {
            const current = await this.listContacts();
            if (this.lastRosterForCitySync && this.lastRosterForCitySync.length > 0) {
                const changed = detectChangedCities(this.lastRosterForCitySync, current);
                if (changed.size > 0) {
                    await autoRebaseCityTopics(notebookId, changed, current);
                }
            }
            this.lastRosterForCitySync = current;
        } catch {
            // 增量后台同步静默守护，不阻断主链路
        }
    },

    async loadPersonKinships(this: any, personDocId: string) {
        return this.kinshipService.loadPersonKinships(personDocId);
    },
    async addPersonKinship(this: any, item: any) {
        const res = await this.kinshipService.addPersonKinship(item);
        if (this.settings && item?.personDocId) {
            await this.listContacts().then((roster: ContactSummary[]) => {
                const p = roster.find((x) => x.docId === item.personDocId);
                if (p) return syncPersonProfileDocSection(p, { plugin: this });
            }).catch((err: unknown) => warnDocSectionSyncFailure(item.personDocId, "基本档案（新增亲属）", err));
        }
        return res;
    },
    async removePersonKinship(this: any, personDocId: string, memberId: string) {
        const res = await this.kinshipService.removePersonKinship(personDocId, memberId);
        if (this.settings && personDocId) {
            await this.listContacts().then((roster: ContactSummary[]) => {
                const p = roster.find((x) => x.docId === personDocId);
                if (p) return syncPersonProfileDocSection(p, { plugin: this });
            }).catch((err: unknown) => warnDocSectionSyncFailure(personDocId, "基本档案（移除亲属）", err));
        }
        return res;
    },

    async hasDemoContacts(this: any): Promise<boolean> {
        return hasDemoContactsService(this);
    },

    async seedDemoContacts(this: any) {
        if (!this.settings) throw new Error("工作空间尚未初始化，无法创建虚拟人脉");
        const res = await seedDemoContactsService(this, this.settings);
        emitDataChanged({ topics: ["people"] }, this.lifecycleToken);
        void this.syncSandboxTopbar?.();
        return res;
    },

    async clearDemoContacts(this: any) {
        if (!this.settings) return { removedRows: 0, removedDocs: 0, warnings: [] };
        const res = await clearDemoContactsService(this, this.settings);
        emitDataChanged({ topics: ["people"] }, this.lifecycleToken);
        void this.syncSandboxTopbar?.();
        return res;
    },

    async isSandboxActive(this: any): Promise<boolean> {
        return isSandboxActiveService(this);
    },

    async enterSandbox(this: any) {
        if (!this.settings) throw new Error("工作空间尚未初始化，无法进入体验沙盒");
        const res = await enterSandboxService(this, this.settings);
        emitDataChanged({ topics: ["people"] }, this.lifecycleToken);
        void this.syncSandboxTopbar?.();
        return res;
    },

    async clearSandbox(this: any) {
        if (!this.settings) return { removedRows: 0, removedDocs: 0, warnings: [] };
        const res = await clearSandboxService(this, this.settings);
        emitDataChanged({ topics: ["people"] }, this.lifecycleToken);
        void this.syncSandboxTopbar?.();
        return res;
    },
};
