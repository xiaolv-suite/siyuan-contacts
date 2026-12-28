<script lang="ts">
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { isImeComposingEvent } from "../../libs/ime";
    /** 人物详情窗口：档案字段、互动与关系列表（增删，内核自动维护双向回链） */
    import { onDestroy, tick, untrack } from "svelte";
    import {
        CalendarDays,
        Copy,
        ExternalLink,
        ChevronDown,
        ChevronRight,
        Network,
        Check,
        Link,
        Link2,
        Zap,
        Bell,
        Calendar,
        FileText,
        Star,
        RefreshCw,
        Phone,
        Pin,
        MapPin,
        Plus,
        X,
        Sparkles,
        Eye,
        EyeOff,
        ContactRound,
        Layers,
        Flag,
        Clock,
        Image,
        Pencil,
        Camera,
        CreditCard,
        Trash2,
        Edit3,
        MoreHorizontal,
        MessageCircle,
        Mail,
        Globe,
        ArrowRight,
        TrendingUp,
        Users,
        Utensils,
        Gift,
        AtSign,
        AlertTriangle,
        Compass,
        Building2,
        ArrowUpRight,
        ArrowUpDown,
    } from "@lucide/svelte";
    import { processAvatarFile, processBusinessCardFile, resolveAvatarUrl } from "../../shared/avatar-processor.ts";
    import { openNativeAssetPicker } from "../../libs/lv-notice-kit.ts";
    import {
        CHANNEL_TYPES,
        CHANNEL_TYPE_MAP,
        newChannelId,
        alignChannelsWithContact,
        getChannelActionHref,
        type ChannelType,
        type ContactChannel,
    } from "../../domain/person-channels.ts";
    import { exportSinglePersonVcf } from "../../domain/vcard.ts";
    import { normalizePersonNote } from "../../domain/person-note.ts";
    import {
        maskPhone,
        maskEmail,
        maskWechat,
        PRIVACY_SHIELD_LONG_PRESS_MS,
        PRIVACY_SHIELD_UNDO_MS,
        privacyShieldAfterClick,
        privacyShieldAfterLongPress,
        privacyShieldAfterTick,
        privacyShieldAfterUndo,
        type PrivacyShieldSnapshot,
    } from "../../domain/privacy-mask.ts";
    import { inferPersonaTags, adoptSuggestedTags } from "../../domain/tag-inference.ts";
    import { extractFactsFromText } from "../../domain/fact-extraction.ts";
    import { profileText } from "../../domain/people-profiles.ts";
    import {
        formatLightweightAffiliation,
        newLightweightAffiliationId,
        type LightweightAffiliation,
    } from "../../domain/lightweight-org.ts";
    import {
        collectOccupationUsage,
        occupationKindLabel,
        occupationLevelLabel,
        type PersonOccupation,
    } from "../../domain/occupations.ts";
    import { orderRecordGroups, type RecordGroupKey, type RecordGroupMeta } from "../../domain/detail-sections.ts";
    import { buildOverviewAddressRows, capOverviewItems } from "../../domain/person-overview.ts";
    import PersonNoteCard from "./PersonNoteCard.svelte";
    import NoteFactExtractor from "./NoteFactExtractor.svelte";
    import { mergeFactsWithoutDuplicates } from "../../domain/note-fact-extract";
    import OrgComboBox from "../org/OrgComboBox.svelte";
    import LightweightOrgMetaFields from "../org/LightweightOrgMetaFields.svelte";
    import { isPersonStarred, togglePersonStarred, type ViewPreferences } from "../../domain/preferences";
    import {
        extractNormalizedRegion,
        extractLocationsFromPerson,
        getHometownCityMatchKey,
        isSameHometownCity,
        isSameResidentCity,
    } from "../../domain/region.ts";
    import { formatContactLocation, normalizePreciseCoords, parseChinaRegionFromText, type ContactLocation, type ContactLocations } from "../../domain/china-regions.ts";
    import { normalizeAmapAddressKeyword } from "../../domain/amap-uri.ts";
    import { launchAmapAddress } from "../../libs/amap-launch.ts";
    import { applyAmapTipToLocation, channelPreciseCoords, findPreciseCoordsForAddress, shouldClearResidentCoordsOnAddressMutation, shouldSyncResidentFromAddressChannel, withoutPreciseCoords, type AmapTipHit } from "../../domain/amap-search.ts";
    import AmapAddressAssist from "./AmapAddressAssist.svelte";
    import RegionPicker from "./RegionPicker.svelte";
    import { pushFlashcardSafely } from "../../libs/ecosystem-bridge-kit";
    import { getContactsBridgeCallerProof } from "../../services/bridge-caller-proof";
    import { lvNotify } from "../../libs/lv-notice-kit";
    import { FACT_CATEGORY_META, type FactCategory, type PersonFactItem } from "../../domain/doc-section";
    import type { DetailCollapsedSections } from "../../domain/preferences";
    import { listContacts, removeContact, updateContactFields } from "../../services/contacts";
    import { addRelation, removeRelation, refreshPerson, retryRelationProjections } from "../../services/relations";
    import { resolveRelated } from "../../services/doc-section";
    import type { RelationMutationReport, RelationProjectionResult } from "../../domain/relations";
import LvctDialog from "../LvctDialog.svelte";
import LazyContactsLowFreq from "../LazyContactsLowFreq.svelte";
import ViewState from "../ViewState.svelte";
import StatusNotice from "../StatusNotice.svelte";
import { emitDataChanged } from "../../libs/data-events";
    import type { ContactSummary } from "../../domain/person";
    import type { ContactsSettings } from "../../domain/model";
    import { formatBirthdayDisplay, nextBirthday } from "../../domain/occasions";
    import { createCloseScope, useCloseGuard } from "../close-guard";
    import { translateText } from "../../domain/translation";
import PersonBusinessCardSection from "./detail/PersonBusinessCardSection.svelte";
import PersonOrgCommonSection from "./detail/PersonOrgCommonSection.svelte";
import PersonRelationsTab from "./detail/PersonRelationsTab.svelte";
import PersonPicker from "./PersonPicker.svelte";
import type { PickerItem } from "./PersonPicker.svelte";
import QuickRecordComposer, { type QuickRecordPayload, type QuickRecordSaveResult } from "./QuickRecordComposer.svelte";
import { searchDocuments, type DocumentSearchHit } from "../../api/blocks";
import { buildContactSearchKeywords } from "../../domain/contact-search";
import { attachPopover } from "../../libs/popover";
import { discoverPersonTies, type PersonTieRecommendation } from "../../domain/connections-discovery.ts";
    import { dueLabel, hasFollowUpDraft } from "../../domain/followups";
    import type { FollowUpItem, SnoozeOption } from "../../domain/followups";
    import { newFollowUpRequestId } from "../../services/followups";
    import { isEncryptedNotebookError } from "../../services/encrypted-notebook";
    import { computeRelationshipHealth, CADENCE_TIERS } from "../../domain/cadence";
    import type { PersonCadence, RelationshipHealth } from "../../domain/cadence";
    import type { PersonOrigin } from "../../domain/person-origin";
    import { buildPreMeetingBrief, formatPreMeetingBriefText, formatPreMeetingBriefCallout, type PreMeetingBrief } from "../../domain/pre-meeting-brief";
    import PreMeetingIcebreakerCard from "./PreMeetingIcebreakerCard.svelte";
    import { computeMonthlyInteractionTrend } from "../../domain/interactions";
    import { renderTemplate, resolveTemplateType, resolveTemplateDirection } from "../../domain/interaction-templates";
    import type { NoteTemplate } from "../../domain/interaction-templates";
    import ExchangeLedger from "./ExchangeLedger.svelte";
    import PersonAliases from "./PersonAliases.svelte";
    import FamilyKinshipTree from "./FamilyKinshipTree.svelte";
    import type { KinshipMemberItem } from "../../domain/kinship.ts";
    import PersonPromisesLedger from "./PersonPromisesLedger.svelte";
    import type { PersonPromiseItem } from "../../domain/promises.ts";
    import { getStageMeta, type PersonLifecycleRecord } from "../../domain/lifecycle-stage.ts";
    import PersonScratchpad from "./PersonScratchpad.svelte";
    import type { PersonScratchpadItem } from "../../domain/person-scratchpad.ts";
    import PersonMilestonesTimeline from "./PersonMilestonesTimeline.svelte";
    import { extractMilestoneEvents } from "../../domain/timeline-milestones.ts";
    import PersonSocialPreferences from "./PersonSocialPreferences.svelte";
    import { type PersonSocialPreferenceItem } from "../../domain/social-preferences.ts";
    import PersonItinerary from "./PersonItinerary.svelte";
    import type { PersonItineraryItem } from "../../domain/itineraries.ts";
    import RelationshipLabels from "./RelationshipLabels.svelte";
    import type { PersonFieldsSnapshot, PersonFieldsState } from "../../domain/person-fields";
    import type { LegacyPersonNoteSnapshot } from "../../domain/person-note";
    import { buildBriefingMarkdown, buildBriefingFilename } from "../../domain/briefing-export";
    import { addReviewDays, groupByMonth, inDateRange, onThisDay } from "../../domain/date-review";
    import { toLocalDateKey, occurredAtFromDateKey, INTERACTION_TYPES, INTERACTION_TYPE_LABELS, INTERACTION_DIRECTION_LABELS, supportsInteractionDirection, interactionTypeLabel, type InteractionType, type InteractionDirection } from "../../domain/interactions";
    import OrgMembershipResult from "../org/OrgMembershipResult.svelte";
    import type { OrgMembershipWriteReport } from "../../services/org-member-writes";
    import { orgMembershipStatusLabel } from "../../domain/org-membership";
    import type { OrgAffiliationKind, OrgMembership, OrgMembershipPatch, OrgMembershipStatus } from "../../domain/org-membership";
    import { confirmDialog } from "../../libs/confirm-dialog";
    import { copyPlainText } from "../../shared/clipboard";
    import { convertGiftIdeaToExchange, newGiftIdeaId, type GiftIdeaItem, type GiftIdeaStatus, type GiftIdeaType } from "../../domain/gift-ideas";
    import {
        ANNIVERSARY_CATEGORIES,
        ANNIVERSARY_CATEGORY_LABELS,
        anniversaryRemindOffsets,
        DEFAULT_ANNIVERSARY_REMIND_OFFSETS,
        newAnniversaryId,
        nextAnniversary,
        type AnniversaryCategory,
        type AnniversaryItem,
    } from "../../domain/anniversaries";
    import type { IcsExportResult } from "../../services/ical.ts";
    import AnniversaryMilestoneBanner from "./AnniversaryMilestoneBanner.svelte";
    import { extractUpcomingMilestones } from "../../domain/anniversary-milestones.ts";
    import {
        newProjectId,
        type PersonProjectItem,
        getNextProjectStatus,
        getProjectStatusMeta,
    } from "../../domain/projects";
    import {
        parseBacklinkOccurredTime,
        inferInteractionType,
        cleanInteractionNote,
    } from "../../domain/backlink-converter";
    import { isBacklinkOverflow, toggleBacklinkExpanded } from "../../domain/backlink-clamp";
    import { newExchangeRequestId } from "../../services/exchanges";

    let {
        settings,
        i18n,
        preferences,
        onPreferencesChange,
        person,
        initialTab = "overview",
        availableGroups = [],
        /** FUNC-01.7-a：数据变化代际（Workbench 广播）；变化时原地重载洞察与跟进（写入/编辑中跳过） */
        revision = 0,
        onLoadOrgMemberships,
        onOpenOrgManager,
        onCreateOrganization,
        onOpenOrganization,
        onLoadOrgCandidates,
        onAddOrgMembership,
        onRemoveOrgMembership,
        onUpdateOrgMembership,
        onLoadCommonOrgs,
        onLoadLightweightOrgs,
        onSaveLightweightOrgs,
        onLoadOccupations,
        onSaveOccupations,
        onUpgradeLightweightOrg,
        onRecord,
        onDeleteInteraction,
        onAmendInteraction,
        onLoadInsights,
        onLoadPersonNote,
        onSavePersonNote,
        onInspectLegacyPersonNote,
        onDetachLegacyPersonNote,
        onSyncDocProfile,
        onScheduleDocSync,
	        onSaveAvatar,
	        onLoadAvatar,
	        onSaveChannels,
	        onLoadChannels,
	        onSaveLocations,
	        onLoadLocations,
	        onSaveBusinessCard,
	        onLoadBusinessCard,
	        onLoadPersonFields,
        onSavePersonFields,
        onLoadPersonFacts,
        onSavePersonFacts,
        onUpdatePersonFacts,
        onOpenPersonDoc,
        onOpenGraphPerson,
        onOpenPeople,
        onNavigate,
        onNavigateDocId,
        closeLabel: _closeLabel,
        navigationOrder,
        onChanged,
        onDeleted,
        onClose,
        onListFollowUps,
        onCreateFollowUp,
        onSetFollowUpStatus,
        onSnoozeFollowUp,
        onGetCadence,
        onSaveCadence,
        onListTemplates,
        onSaveTemplates,
        onLoadExchanges,
        onCreateExchange,
        onChangeExchangeStatus,
        onLoadAliases,
        onAddAlias,
        onRemoveAlias,
        onLoadRelationshipLabels,
        onSaveRelationshipLabels,
        onLoadTopics,
        onAddTopic,
        onRemoveTopic,
        onRemoveContactToTrash,
        onLoadGiftIdeas,
        onAddGiftIdea,
        onUpdateGiftIdea,
        onRemoveGiftIdea,
        onLoadAnniversaries,
        onAddAnniversary,
        onUpdateAnniversary,
        onRemoveAnniversary,
        onExportAnniversariesIcs,
        onLoadProjects,
        onAddProject,
        onUpdateProject,
        onRemoveProject,
        onCreateFlashcardsDoc,
        onCreateBriefingDoc,
        onCreateMilestonesDoc,
        onLoadKinships,
        onAddKinship,
        onRemoveKinship,
        onLoadPromises,
        onAddPromise,
        onUpdatePromise,
        onRemovePromise,
        onLoadLifecycleStage,
        onLoadScratchpads,
        onSaveScratchpad,
        onUpdateScratchpad,
        onRemoveScratchpad,
        onLoadSocialPreferences,
        onAddSocialPreference,
        onUpdateSocialPreference,
        onRemoveSocialPreference,
        onLoadItineraries,
        onSaveItinerary,
        onRemoveItinerary,
        onToggleItineraryChecklist,
        onLoadOrigin,
        onSaveOrigin,
        onSendGreetingReminder,
        collapsedSections,
        onToggleSection,
    }: {
        settings: ContactsSettings;
        i18n?: Readonly<Record<string, string>>;
        preferences?: ViewPreferences;
        onPreferencesChange?: (preferences: ViewPreferences) => Promise<ViewPreferences>;
        person: ContactSummary;
        initialTab?: "overview" | "activity" | "records" | "relations";
        /** 当前名册中已使用的分组，供详情编辑复用已有选项。 */
        availableGroups?: readonly string[];
        revision?: number;
        /** 记一笔互动（facade.recordInteraction） */
        onRecord: (
            personDocId: string,
            note?: string,
            type?: import("../../domain/interactions").InteractionType,
            options?: { occurredAt?: number; direction?: InteractionDirection; source?: import("../../domain/interactions").InteractionSource; externalRef?: string; skipDocSync?: boolean; skipDailyNoteSync?: boolean },
        ) => Promise<void>;
        onDeleteInteraction?: (personDocId: string, eventId: string) => Promise<void>;
        onAmendInteraction?: (personDocId: string, eventId: string, amendment: import("../../domain/interactions").InteractionAmendment) => Promise<void>;
        /** 人物洞察（时间线+共同出席） */
        onLoadInsights: (docId: string) => Promise<import("../../services/insights").PersonInsights>;
        onLoadPersonNote?: (docId: string) => Promise<string>;
        onSavePersonNote?: (docId: string, note: string, expected?: string) => Promise<string>;
        onInspectLegacyPersonNote?: (docId: string) => Promise<LegacyPersonNoteSnapshot>;
        onDetachLegacyPersonNote?: (docId: string, expected: LegacyPersonNoteSnapshot) => Promise<void>;
        onSyncDocProfile?: (person: ContactSummary, options?: { forceAdoptHash?: boolean }) => Promise<void>;
        onScheduleDocSync?: (personDocId: string, delayMs?: number) => void;
	        onSaveAvatar?: (personDocId: string, avatar: string) => Promise<string>;
	        onLoadAvatar?: (personDocId: string) => Promise<string>;
	        onSaveChannels?: (personDocId: string, channels: import("../../domain/person-channels").ContactChannel[]) => Promise<void>;
	        onLoadChannels?: (personDocId: string) => Promise<import("../../domain/person-channels").ContactChannel[]>;
	        onSaveLocations?: (personDocId: string, locations: ContactLocations) => Promise<void>;
	        onLoadLocations?: (personDocId: string) => Promise<ContactLocations>;
	        onSaveBusinessCard?: (personDocId: string, card: string) => Promise<string>;
	        onLoadBusinessCard?: (personDocId: string) => Promise<string>;
	        onLoadPersonFields?: (docId: string) => Promise<PersonFieldsState>;
        onSavePersonFields?: (docId: string, snapshot: PersonFieldsSnapshot, expected: PersonFieldsState) => Promise<PersonFieldsState>;
        onLoadPersonFacts?: (docId: string) => Promise<import("../../domain/doc-section").PersonFactItem[]>;
        onSavePersonFacts?: (docId: string, items: readonly import("../../domain/doc-section").PersonFactItem[]) => Promise<void>;
        onUpdatePersonFacts?: (
            docId: string,
            mutator: (current: readonly import("../../domain/doc-section").PersonFactItem[]) => readonly import("../../domain/doc-section").PersonFactItem[],
        ) => Promise<import("../../domain/doc-section").PersonFactItem[]>;
        /** B12：组织归属投影（可选：未接线时隐藏该区） */
        onLoadOrgMemberships?: (docId: string) => Promise<import("../../services/org").PersonOrgMembershipView[]>;
        /** B13.5 双向编辑（可选）：打开组织管理弹窗维护归属；未接线时隐藏按钮 */
        onOpenOrgManager?: () => void;
        /** 在原联系人草稿上打开新建组织页，成功后返回已核实的新组织。 */
        onCreateOrganization?: (initialName?: string) => void | { docId: string; name: string } | Promise<void | { docId: string; name: string }>;
        onOpenOrganization?: (docId: string) => void;
        /** B13.5 双向编辑完整版（可选）：归属候选（活跃组织）；未接线时隐藏添加表单 */
        onLoadOrgCandidates?: () => Promise<ReadonlyArray<{ docId: string; name: string; archived?: boolean }>>;
        /** B13.5：为当前人物添加组织归属（orgDocId 单独传递，避免与 personDocId 混淆） */
        onAddOrgMembership?: (personDocId: string, orgDocId: string, extra?: { department?: string; title?: string; joinedOn?: string; leftOn?: string; status?: OrgMembershipStatus; statusLabel?: string; affiliationKind?: OrgAffiliationKind; note?: string }) => Promise<OrgMembershipWriteReport | void>;
        /** B13.5：移除一条组织归属（membership id） */
        onRemoveOrgMembership?: (membershipId: string, expected?: OrgMembership) => Promise<OrgMembershipWriteReport | void>;
        onUpdateOrgMembership?: (membershipId: string, patch: OrgMembershipPatch, expected?: OrgMembership) => Promise<OrgMembershipWriteReport | void>;
        /** B13.6：共同背景投影（同组织联系人；未接线时隐藏该区） */
        onLoadCommonOrgs?: (docId: string) => Promise<import("../../domain/org-membership").CommonOrgBackground[]>;
        onLoadLightweightOrgs?: (personDocId: string) => Promise<LightweightAffiliation[]>;
        onSaveLightweightOrgs?: (personDocId: string, items: readonly LightweightAffiliation[]) => Promise<LightweightAffiliation[]>;
        onLoadOccupations?: (personDocId: string) => Promise<PersonOccupation[]>;
        onSaveOccupations?: (personDocId: string, items: readonly PersonOccupation[]) => Promise<PersonOccupation[]>;
        onUpgradeLightweightOrg?: (personDocId: string, lightweightOrgId: string) => Promise<import("../../services/lightweight-org").UpgradeLightweightOrgResult>;
        onOpenPersonDoc: (docId: string) => void;
        onOpenGraphPerson?: (docId: string) => void;
        onOpenPeople?: (focus?: { itemIds: readonly string[]; label: string; sort?: import("../../domain/preferences").PeopleSortMode }) => void;
        onNavigate: (person: ContactSummary) => void;
        onNavigateDocId?: (docId: string) => Promise<void>;
        closeLabel?: string;
        navigationOrder?: readonly ContactSummary[];
        onChanged: () => void;
        onDeleted: () => void;
        onClose: () => void;
        /** 跟进计划（F05，可选：未接线时隐藏该区） */
        onListFollowUps?: (personDocId: string) => Promise<FollowUpItem[]>;
        onCreateFollowUp?: (personDocId: string, title: string, dueDate: string, requestId?: string) => Promise<FollowUpItem>;
        onSetFollowUpStatus?: (id: string, status: "open" | "done" | "cancelled") => Promise<void>;
        onSnoozeFollowUp?: (id: string, option: SnoozeOption, customDate?: string) => Promise<void>;
        /** 联系节奏（F06，可选：未接线时隐藏该区） */
        onGetCadence?: (personDocId: string) => Promise<PersonCadence | null>;
        onSaveCadence?: (personDocId: string, cadence: PersonCadence | null) => Promise<void>;
        /** 互动备注模板（F09，可选：未接线时隐藏选用入口） */
        onListTemplates?: () => Promise<NoteTemplate[]>;
        onSaveTemplates?: (templates: NoteTemplate[], expected: readonly NoteTemplate[]) => Promise<NoteTemplate[]>;
        onLoadExchanges?: (personDocId: string) => Promise<import("../../domain/exchanges").ExchangeRecord[]>;
        onCreateExchange?: (input: import("../../services/exchanges").CreatePersonExchangeInput) => Promise<import("../../domain/exchanges").ExchangeRecord>;
        onChangeExchangeStatus?: (id: string, status: import("../../domain/exchanges").ExchangeStatus, settledOn?: string, expected?: { updatedAt: number }) => Promise<import("../../domain/exchanges").ExchangeRecord>;
        onLoadAliases?: (personDocId: string) => Promise<import("../../domain/person-aliases").PersonAlias[]>;
        onAddAlias?: (personDocId: string, alias: string) => Promise<import("../../domain/person-aliases").PersonAlias>;
        onRemoveAlias?: (id: string) => Promise<void>;
        onLoadRelationshipLabels?: (personDocId: string) => Promise<import("../../services/people-profiles").RelationshipLabelEditorState>;
        onSaveRelationshipLabels?: (personDocId: string, selfDocId: string, labels: string[], expected: import("../../domain/person-relationship-labels").PersonRelationshipLabels | null) => Promise<import("../../domain/person-relationship-labels").PersonRelationshipLabels>;
        /** E-32 会面谈资与备忘（可选） */
        onLoadTopics?: (personDocId: string) => Promise<import("../../domain/topics").PersonTopicItem[]>;
        onAddTopic?: (personDocId: string, text: string) => Promise<import("../../domain/topics").PersonTopicItem[]>;
        onRemoveTopic?: (personDocId: string, topicId: string) => Promise<import("../../domain/topics").PersonTopicItem[]>;
        /** E-33 联系人回收站软删除（可选） */
        onRemoveContactToTrash?: (person: import("../../domain/person").ContactSummary, options?: { mode?: "roster-only" | "archive-document" }) => Promise<void>;
        /** E-26 礼物点子与偏好清单（可选） */
        onLoadGiftIdeas?: (personDocId: string) => Promise<import("../../domain/gift-ideas").GiftIdeaItem[]>;
        onAddGiftIdea?: (item: import("../../domain/gift-ideas").GiftIdeaItem) => Promise<import("../../domain/gift-ideas").GiftIdeaItem[]>;
        onUpdateGiftIdea?: (personDocId: string, ideaId: string, patch: Partial<import("../../domain/gift-ideas").GiftIdeaItem>) => Promise<import("../../domain/gift-ideas").GiftIdeaItem[]>;
        onRemoveGiftIdea?: (personDocId: string, ideaId: string) => Promise<import("../../domain/gift-ideas").GiftIdeaItem[]>;
        /** E-36 重要日期与周年纪念日（可选） */
        onLoadAnniversaries?: (personDocId: string) => Promise<import("../../domain/anniversaries").AnniversaryItem[]>;
        onAddAnniversary?: (item: import("../../domain/anniversaries").AnniversaryItem) => Promise<import("../../domain/anniversaries").AnniversaryItem[]>;
        onUpdateAnniversary?: (personDocId: string, annivId: string, patch: Partial<import("../../domain/anniversaries").AnniversaryItem>) => Promise<import("../../domain/anniversaries").AnniversaryItem[]>;
        onRemoveAnniversary?: (personDocId: string, annivId: string) => Promise<import("../../domain/anniversaries").AnniversaryItem[]>;
        /** E-43 导出重要日期为 iCalendar (.ics) 日历文件（可选） */
        onExportAnniversariesIcs?: (person: ContactSummary, anniversaries: readonly import("../../domain/anniversaries").AnniversaryItem[]) => IcsExportResult;
        /** E-37 协作项目与主题关联（可选） */
        onLoadProjects?: (personDocId: string) => Promise<import("../../domain/projects").PersonProjectItem[]>;
        onAddProject?: (item: import("../../domain/projects").PersonProjectItem) => Promise<import("../../domain/projects").PersonProjectItem[]>;
        onUpdateProject?: (personDocId: string, projectId: string, patch: Partial<import("../../domain/projects").PersonProjectItem>) => Promise<import("../../domain/projects").PersonProjectItem[]>;
        onRemoveProject?: (personDocId: string, projectId: string) => Promise<import("../../domain/projects").PersonProjectItem[]>;
        onFindCollaborators?: (matcher: { title?: string; docId?: string }) => Promise<Array<{ personDocId: string; role?: string; status: import("../../domain/projects").ProjectStatus; title: string }>>;
        /** 制作思源记忆复习闪卡（Riff Cards）实体文档（可选） */
        onCreateFlashcardsDoc?: (person: ContactSummary, facts: readonly PersonFactItem[], topics: readonly import("../../domain/topics").PersonTopicItem[]) => Promise<{ docId: string; hpath: string; count: number } | null>;
        /** 制作会面准备简报实体文档（可选） */
        onCreateBriefingDoc?: (input: import("../../domain/briefing-export").BriefingExportInput, dateStr?: string) => Promise<{ docId: string; hpath: string } | null>;
        /** E-46 制作人脉交往编年史里程碑实体文档（可选） */
        onCreateMilestonesDoc?: (person: ContactSummary, milestones: readonly import("../../domain/timeline-milestones").MilestoneEvent[]) => Promise<{ docId: string; hpath: string } | null>;
        /** E-38 家庭与亲属关系（可选） */
        onLoadKinships?: (personDocId: string) => Promise<import("../../domain/kinship").KinshipMemberItem[]>;
        onAddKinship?: (item: import("../../domain/kinship").KinshipMemberItem) => Promise<import("../../domain/kinship").KinshipMemberItem[]>;
        onRemoveKinship?: (personDocId: string, memberId: string) => Promise<import("../../domain/kinship").KinshipMemberItem[]>;
        /** E-39 双向承诺与信诺履约（可选） */
        onLoadPromises?: (personDocId: string) => Promise<import("../../domain/promises").PersonPromiseItem[]>;
        onAddPromise?: (item: import("../../domain/promises").PersonPromiseItem) => Promise<import("../../domain/promises").PersonPromiseItem[]>;
        onUpdatePromise?: (personDocId: string, promiseId: string, patch: Partial<import("../../domain/promises").PersonPromiseItem>) => Promise<import("../../domain/promises").PersonPromiseItem[]>;
        onRemovePromise?: (personDocId: string, promiseId: string) => Promise<import("../../domain/promises").PersonPromiseItem[]>;
        /** E-40 交往生命周期阶段（可选） */
        onLoadLifecycleStage?: (personDocId: string) => Promise<import("../../domain/lifecycle-stage").PersonLifecycleRecord>;
        onUpdateLifecycleStage?: (personDocId: string, stage: import("../../domain/lifecycle-stage").RelationshipStageKey, dateStr?: string, note?: string) => Promise<import("../../domain/lifecycle-stage").PersonLifecycleRecord>;
        /** E-42 闪念速记便签板（可选） */
        onLoadScratchpads?: (personDocId: string) => Promise<import("../../domain/person-scratchpad").PersonScratchpadItem[]>;
        onSaveScratchpad?: (item: import("../../domain/person-scratchpad").PersonScratchpadItem) => Promise<import("../../domain/person-scratchpad").PersonScratchpadItem[]>;
        onUpdateScratchpad?: (personDocId: string, noteId: string, patch: Partial<import("../../domain/person-scratchpad").PersonScratchpadItem>) => Promise<import("../../domain/person-scratchpad").PersonScratchpadItem[]>;
        onRemoveScratchpad?: (personDocId: string, noteId: string) => Promise<import("../../domain/person-scratchpad").PersonScratchpadItem[]>;
        /** E-49 社交偏好与交往忌口档案（可选） */
        onLoadSocialPreferences?: (personDocId: string) => Promise<import("../../domain/social-preferences").PersonSocialPreferenceItem[]>;
        onAddSocialPreference?: (item: import("../../domain/social-preferences").PersonSocialPreferenceItem) => Promise<import("../../domain/social-preferences").PersonSocialPreferenceItem[]>;
        onUpdateSocialPreference?: (personDocId: string, prefId: string, patch: Partial<import("../../domain/social-preferences").PersonSocialPreferenceItem>) => Promise<import("../../domain/social-preferences").PersonSocialPreferenceItem[]>;
        onRemoveSocialPreference?: (personDocId: string, prefId: string) => Promise<import("../../domain/social-preferences").PersonSocialPreferenceItem[]>;
        /** E-54 会客拜访行程备忘与准备清单（可选） */
        onLoadItineraries?: (personDocId: string) => Promise<PersonItineraryItem[]>;
        onSaveItinerary?: (item: PersonItineraryItem) => Promise<PersonItineraryItem[]>;
        onRemoveItinerary?: (personDocId: string, itineraryId: string) => Promise<PersonItineraryItem[]>;
        onToggleItineraryChecklist?: (personDocId: string, itineraryId: string, checklistId: string) => Promise<PersonItineraryItem[]>;
        /** Monica 对标：初识溯源与引荐人（可选） */
        onLoadOrigin?: (personDocId: string) => Promise<PersonOrigin | null>;
        onSaveOrigin?: (origin: PersonOrigin) => Promise<PersonOrigin>;
        /** Simple-PRM / Monica 对标：向小驴管家输出问候提醒 */
        onSendGreetingReminder?: (personName: string, daysOverdue: number) => Promise<boolean>;
        /** E-14 人物详情区块折叠展开偏好与更新回调 */
        collapsedSections?: import("../../domain/preferences").DetailCollapsedSections;
        onToggleSection?: (sectionKey: import("../../domain/preferences").DetailSectionKey, collapsed: boolean) => void;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    // 有意取打开弹窗时的快照；后续更新走 refreshPerson 回查
    // svelte-ignore state_referenced_locally
    let current: ContactSummary = $state(person);
    let others: ContactSummary[] = $state([]);
    let detailAlive = true;
    let othersRequest = 0;
    let relationProjections: RelationProjectionResult[] = $state([]);
    const pendingRelationProjections = $derived(relationProjections.filter((item) => item.status !== "applied"));
    let pendingRelationMutation = $state<{ operation: "add" | "remove"; other: ContactSummary } | null>(null);
    onDestroy(() => {
        detailAlive = false;
        othersRequest += 1;
        insightsRequest += 1;
        personNoteRequest += 1;
        personNoteLegacyRequest += 1;
        followUpRequest += 1;
    });
    /* B03 可搜索选人器：候选（排除本人与已关联）→ 选中即建关系，写入语义不变 */
    const relationCandidates = $derived.by((): PickerItem[] => candidates.map((person) => ({
        id: person.itemId,
        label: person.name,
        docId: person.docId,
        itemId: person.itemId,
        hint: [person.group, person.phone || person.email, ...person.tags].filter(Boolean).join(" · "),
        person,
    })));
    let busy: boolean = $state(false);
    let errorText: string = $state("");
    let noteText: string = $state("");
    let personNote: string = $state("");
    let personNoteDraft: string = $state("");
    let personNoteLoading = $state(false);
    let personNoteSaving = $state(false);
    let personNoteError = $state("");
    let personNoteErrorKind: "load" | "save" | "" = $state("");
    let personNoteSaved = $state(false);
    let personNoteReloadConfirm = $state(false);
    let personNoteReloadTarget = "";
    let personNoteLatestVisible = $state(false);
    let personNoteLegacySnapshot: LegacyPersonNoteSnapshot | null = $state(null);
    let personNoteLegacyBusy = $state(false);
    let personNoteLegacyError = $state("");
    let personNoteLegacyDetached = $state(false);
    let personNoteLegacyRequest = 0;
    let personNoteLegacyTarget = "";
    let noteExtractBusy = $state(false);
    const noteFactExtractSupported = $derived(
        typeof onUpdatePersonFacts === "function" || (typeof onSavePersonFacts === "function" && typeof onLoadPersonFacts === "function"),
    );
    // 联系节奏草稿与已保存基线必须在关闭守卫注册前建立，避免守卫首次读取时引用未初始化状态。
    let cadenceMode: "global" | "custom" | "paused" = $state("global");
    let cadenceDays = $state(14);
    let cadenceSavedMode: "global" | "custom" | "paused" = $state("global");
    let cadenceSavedDays = $state(14);
    let cadenceSaving = $state(false);
    let cadenceMessage = $state("");
    let cadenceError = $state("");
    let cadenceLoadError = $state("");
    let cadenceRequest = 0;
    const cadenceDirty = $derived(cadenceMode !== cadenceSavedMode
        || (String(cadenceMode) === "custom" && cadenceDays !== cadenceSavedDays));
    // 备注读取可能跨越 revision 刷新、人物切换或用户开始编辑；只允许
    // 仍属于当前人物且没有被新草稿淘汰的请求提交结果。
    let personNoteRequest = 0;
    let personNoteDraftRevision = 0;
    const personNoteDirty = $derived(normalizePersonNote(personNoteDraft) !== normalizePersonNote(personNote));
    const canLeave = createCloseScope(() => (detailRootEl?.closest(".lvct-dialog-panel") as HTMLElement | null) ?? undefined);
    const editCloseChannel: { request?: (close: () => void) => void; check?: () => Promise<boolean> } = {};
    let templateManagerLazyRef: { requestClose?: () => Promise<boolean> } | undefined = $state();
    async function persistNote(): Promise<void> {
        if (!current) throw new Error("当前没有人物");
        const targetDocId = current.docId;
        const note = noteText.trim();
        if (!recorded) {
            const targetDate = recordDate || toLocalDateKey(new Date());
            const occurredAt = occurredAtFromDateKey(targetDate);
            if (occurredAt === undefined) throw new Error("互动日期无效，未记录");
            const direction = supportsInteractionDirection(recordType) ? recordDirection : undefined;
            await onRecord(targetDocId, note || undefined, recordType, { occurredAt, ...(direction ? { direction } : {}) });
            recorded = true;
        }
        if (detailSaveAsFact && note && (typeof onUpdatePersonFacts === "function" || onSavePersonFacts)) {
            const newItem: PersonFactItem = {
                id: `fact-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                text: note,
                category: detailFactCategory,
                ...(detailFactCategory === "preference" && detailFactIsTaboo ? { isTaboo: true } : {}),
                date: toLocalDateKey(new Date()),
            };
            try {
                let next: PersonFactItem[];
                if (typeof onUpdatePersonFacts === "function") {
                    next = await onUpdatePersonFacts(targetDocId, (current) => [newItem, ...current]);
                } else if (typeof onSavePersonFacts === "function") {
                    const baseline = factsReadVerified ? facts : (onLoadPersonFacts ? await onLoadPersonFacts(targetDocId) : []);
                    next = [newItem, ...baseline];
                    await onSavePersonFacts(targetDocId, next);
                } else {
                    throw new Error("事实保存接口未接入");
                }
                if (detailAlive && current.docId === targetDocId) {
                    facts = next;
                    factsReadVerified = true;
                    factsError = "";
                    factsSaveError = "";
                    /* Wave D1：忌口标记只属于本次要点草稿，成功落盘后复位，避免下一次普通偏好被误标忌口。 */
                    detailFactIsTaboo = false;
                }
            } catch (err) {
                if (detailAlive && current.docId === targetDocId) {
                    factsSaveError = `沉淀事实失败：${requestErrorMessage(err)}`;
                }
                // Interaction is already persisted; keep the draft and let the next submit
                // retry only fact persistence instead of creating a duplicate interaction.
                throw err;
            }
        }
        if (pendingConvertedTopicId && onRemoveTopic) {
            const topicIdToRemove = pendingConvertedTopicId;
            pendingConvertedTopicId = "";
            try {
                const list = await onRemoveTopic(targetDocId, topicIdToRemove);
                if (detailAlive && current.docId === targetDocId) {
                    topics = list;
                    onChanged();
                }
            } catch (err) {
                console.warn("[LvContacts] 互动记录后移除已转换谈资失败", err);
            }
        }
        noteText = "";
        await loadInsights();
    }

    function requestPersonNoteReload(): void {
        if (!onLoadPersonNote || personNoteLoading || personNoteSaving || personNoteLegacyBusy || noteExtractBusy) return;
        personNoteLegacySnapshot = null;
        personNoteLegacyError = "";
        personNoteReloadTarget = `${current.docId}/${current.itemId}`;
        if (personNoteDirty) personNoteReloadConfirm = true;
        else void reloadPersonNote(false);
    }

    /** 仅处理个人备注；读取失败前不放弃草稿，也不处理其他区域的未保存修改。 */
    async function reloadPersonNote(keepDraft: boolean): Promise<void> {
        if (!onLoadPersonNote || personNoteLoading || personNoteSaving || personNoteLegacyBusy || noteExtractBusy
            || personNoteReloadTarget !== `${current.docId}/${current.itemId}`) return;
        const request = ++personNoteRequest;
        const targetDocId = current.docId;
        const targetItemId = current.itemId;
        const draftRevision = personNoteDraftRevision;
        personNoteReloadConfirm = false;
        personNoteLoading = true;
        personNoteError = "";
        personNoteErrorKind = "";
        personNoteSaved = false;
        try {
            const loaded = String((await onLoadPersonNote(targetDocId)) ?? "").replace(/\r\n?/g, "\n").trim();
            if (!detailAlive || request !== personNoteRequest || current.docId !== targetDocId
                || current.itemId !== targetItemId || personNoteDraftRevision !== draftRevision) return;
            personNote = loaded;
            if (!keepDraft) personNoteDraft = loaded;
            personNoteLatestVisible = keepDraft;
        } catch (error) {
            if (detailAlive && request === personNoteRequest && current.docId === targetDocId
                && current.itemId === targetItemId && personNoteDraftRevision === draftRevision) {
                personNoteError = requestErrorMessage(error);
                personNoteErrorKind = "load";
            }
        } finally {
            if (detailAlive && request === personNoteRequest) personNoteLoading = false;
        }
    }

    /** 只读核对带旧标记的单一末段；不推测相邻正文属于备注。 */
    async function inspectPersonNoteLegacy(): Promise<void> {
        if (!onInspectLegacyPersonNote || !onDetachLegacyPersonNote || personNoteLoading || personNoteSaving || personNoteLegacyBusy) return;
        const request = ++personNoteLegacyRequest;
        const targetDocId = current.docId;
        const targetItemId = current.itemId;
        personNoteLegacyTarget = `${targetDocId}/${targetItemId}`;
        personNoteLegacyBusy = true;
        personNoteLegacyError = "";
        personNoteLegacySnapshot = null;
        try {
            const snapshot = await onInspectLegacyPersonNote(targetDocId);
            if (!detailAlive || request !== personNoteLegacyRequest || current.docId !== targetDocId || current.itemId !== targetItemId) return;
            personNoteLegacySnapshot = snapshot;
        } catch (error) {
            if (detailAlive && request === personNoteLegacyRequest && current.docId === targetDocId && current.itemId === targetItemId) {
                personNoteLegacyError = `未能确认可恢复的旧备注，原文未操作：${requestErrorMessage(error)}`;
            }
        } finally {
            if (detailAlive && request === personNoteLegacyRequest) personNoteLegacyBusy = false;
        }
    }

    /** 只解除已核对旧块的关联；成功后保留当前草稿并重新读取基线。 */
    async function detachPersonNoteLegacy(): Promise<void> {
        if (!onDetachLegacyPersonNote || !onLoadPersonNote || !personNoteLegacySnapshot || personNoteLoading || personNoteSaving || personNoteLegacyBusy
            || personNoteLegacyTarget !== `${current.docId}/${current.itemId}`) return;
        const request = ++personNoteLegacyRequest;
        const targetDocId = current.docId;
        const targetItemId = current.itemId;
        const expected = personNoteLegacySnapshot;
        personNoteLegacyBusy = true;
        personNoteLegacyError = "";
        try {
            await onDetachLegacyPersonNote(targetDocId, expected);
            if (!detailAlive || request !== personNoteLegacyRequest || current.docId !== targetDocId || current.itemId !== targetItemId) return;
            personNoteLegacyDetached = true;
            personNoteLegacySnapshot = null;
            try {
                const loaded = String((await onLoadPersonNote(targetDocId)) ?? "").replace(/\r\n?/g, "\n").trim();
                if (!detailAlive || request !== personNoteLegacyRequest || current.docId !== targetDocId || current.itemId !== targetItemId) return;
                personNote = loaded;
                personNoteError = "";
                personNoteErrorKind = "";
                personNoteSaved = false;
                personNoteLatestVisible = String(personNoteDraft ?? "").replace(/\r\n?/g, "\n").trim() !== loaded;
            } catch (error) {
                if (detailAlive && request === personNoteLegacyRequest && current.docId === targetDocId && current.itemId === targetItemId) {
                    personNoteError = requestErrorMessage(error);
                    personNoteErrorKind = "load";
                }
            }
        } catch (error) {
            if (detailAlive && request === personNoteLegacyRequest && current.docId === targetDocId && current.itemId === targetItemId) {
                personNoteLegacyError = `旧备注关联尚未确认解除，当前草稿已保留。可重试核实或重新读取：${requestErrorMessage(error)}`;
            }
        } finally {
            if (detailAlive && request === personNoteLegacyRequest) personNoteLegacyBusy = false;
        }
    }

    async function loadPersonNoteState(preserveSaved = false): Promise<void> {
        if (!onLoadPersonNote) return;
        const request = ++personNoteRequest;
        const targetDocId = current.docId;
        const targetItemId = current.itemId;
        const draftRevision = personNoteDraftRevision;
        if (!preserveSaved || Boolean(personNoteError)) {
            personNoteLoading = true;
        }
        personNoteError = "";
        personNoteErrorKind = "";
        try {
            const loaded = String((await onLoadPersonNote(targetDocId)) ?? "").replace(/\r\n?/g, "\n").trim();
            if (!detailAlive || request !== personNoteRequest || current.docId !== targetDocId || current.itemId !== targetItemId || personNoteDraftRevision !== draftRevision) return;
            personNote = loaded;
            personNoteDraft = loaded;
            if (!preserveSaved) personNoteSaved = false;
        } catch (error) {
            if (detailAlive && request === personNoteRequest && current.docId === targetDocId && current.itemId === targetItemId && personNoteDraftRevision === draftRevision) {
                personNoteError = requestErrorMessage(error);
                personNoteErrorKind = "load";
            }
        } finally {
            if (detailAlive && request === personNoteRequest) personNoteLoading = false;
        }
    }

    async function savePersonNoteState(rethrowOnFailure = false): Promise<void> {
        if (!onSavePersonNote || personNoteSaving || noteExtractBusy) return;
        const targetDocId = current.docId;
        const targetItemId = current.itemId;
        const draftRevision = personNoteDraftRevision;
        const draft = personNoteDraft;
        const expected = personNote;
        personNoteSaving = true;
        personNoteError = "";
        personNoteErrorKind = "";
        personNoteSaved = false;
        try {
            const saved = String((await onSavePersonNote(targetDocId, draft, expected)) ?? "").replace(/\r\n?/g, "\n").trim();
            if (!detailAlive || current.docId !== targetDocId || current.itemId !== targetItemId || personNoteDraftRevision !== draftRevision) return;
            personNote = saved;
            personNoteDraft = saved;
            personNoteSaved = true;
            onChanged();
        } catch (error) {
            if (detailAlive && current.docId === targetDocId && current.itemId === targetItemId && personNoteDraftRevision === draftRevision) {
                personNoteError = requestErrorMessage(error);
                personNoteErrorKind = "save";
            }
            if (rethrowOnFailure) throw error;
        } finally {
            personNoteSaving = false;
        }
    }
    useCloseGuard({
        busy: () => busy || deleting || personNoteSaving || personNoteLegacyBusy || noteExtractBusy || followUpBusy || cadenceSaving,
        dirty: () => personNoteDirty || cadenceDirty,
        changes: () => [
            ...(personNoteDirty ? ["人物独立备注尚未保存"] : []),
            ...(cadenceDirty ? [text("guardCadenceDraft", "")] : []),
        ],
        save: async () => {
            if (personNoteDirty) await savePersonNoteState(true);
            if (cadenceDirty) await saveCadence(true);
        },
    });
    let personNoteEditing = $state(false);
    let lastPersonNoteResetDocId = untrack(() => current.docId);
    $effect(() => {
        const docId = current.docId;
        if (docId === lastPersonNoteResetDocId) return;
        untrack(() => {
            lastPersonNoteResetDocId = docId;
            personNoteEditing = false;
        });
    });
    $effect(() => {
        if (personNoteSaved) {
            personNoteEditing = false;
        }
    });
    function handlePersonNoteDraftChange(next: string): void {
        personNoteDraft = next;
        personNoteDraftRevision += 1;
        personNoteSaved = false;
        personNoteError = "";
        personNoteErrorKind = "";
    }
    function handlePersonNoteCancelEdit(): void {
        if (noteExtractBusy) return;
        personNoteDraft = personNote;
        personNoteDraftRevision += 1;
        personNoteEditing = false;
        personNoteError = "";
        personNoteErrorKind = "";
    }
    async function handlePersonNoteSave(): Promise<void> {
        await savePersonNoteState();
        if (detailAlive && !personNoteError && !personNoteDirty) {
            personNoteEditing = false;
        }
    }

    async function navigate(person: ContactSummary | null) {
        if (person && await canLeave.requestClose()) onNavigate(person);
    }
    async function handleOpenPersonDoc(docId: string) {
        if (!docId) return;
        if (await canLeave.requestClose()) {
            onOpenPersonDoc(docId);
        }
    }
    let recorded: boolean = $state(false);
    let insights: import("../../services/insights").PersonInsights | null = $state(null);
    let insightsLoading = $state(true);
    let insightsError = $state("");
    let othersLoading = $state(true);
    let othersError = $state("");
    let insightsRequest = 0;
    let editing = $state(false);
    let deleting = $state(false);
    let activeTab: "overview" | "activity" | "records" = $state("overview");
    $effect(() => {
        if (initialTab) {
            untrack(() => {
                activeTab = initialTab === "relations" ? "records" : initialTab;
            });
        }
    });
    const tabIds = ["overview", "activity", "records"] as const;
    function switchTabInternal(next: typeof activeTab): void {
        activeTab = next;
    }
    /** 概览改为纯浏览页后，所有“转入速记”统一落到活动页 Composer。 */
    async function focusOverviewQuickNote(): Promise<void> {
        await focusActivityQuickNote();
    }
    async function focusActivityQuickNote(): Promise<void> {
        switchTabInternal("activity");
        await tick();
        activityComposerRef?.focusInput?.();
    }
    async function selectTab(next: typeof activeTab): Promise<boolean> {
        if (next === activeTab) return true;
        if (!(await canLeave.requestClose())) return false;
        switchTabInternal(next);
        return true;
    }
    async function handleTabKeydown(event: KeyboardEvent) {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") return;
        event.preventDefault();
        const index = tabIds.indexOf(activeTab);
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabIds.length - 1 : (index + (event.key === "ArrowRight" ? 1 : tabIds.length - 1)) % tabIds.length;
        const tablist = event.currentTarget as HTMLElement;
        if (await selectTab(tabIds[next])) tablist.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    }
    let activitySearch = $state("");
    let activitySource = $state("");
    let activityType = $state<InteractionType | "all">("all");
    let recordType = $state<InteractionType>("meeting");
    let recordDirection = $state<InteractionDirection | undefined>(undefined);
    function setRecordType(next: InteractionType) {
        recordType = next;
        if (!supportsInteractionDirection(next)) recordDirection = undefined;
    }
    // 行内速记日期入口：默认今天，可回填昨天/前天或手选；提交时转成 occurredAt。
    let recordDate = $state(toLocalDateKey(new Date()));
    let activityLimit = $state(20);
    // 日期回顾（F10）
    let activityFrom = $state("");
    let activityTo = $state("");
    const sourceLabels = { manual: "手动记录", diary: "笔记捕获", api: "外部联动" };
    const filteredTimeline = $derived.by(() => {
        const query = activitySearch.trim().toLowerCase();
        return (insights?.timeline ?? [])
            .filter((item) => inDateRange(item.localDate, activityFrom, activityTo))
            .filter((item) => (!activitySource || item.source === activitySource) &&
                (!query || `${item.localDate} ${item.note ?? ""}`.toLowerCase().includes(query)) &&
                (activityType === "all" || item.type === activityType));
    });
    const pagedTimeline = $derived(filteredTimeline.slice(0, activityLimit));
    const monthGroups = $derived(groupByMonth(pagedTimeline));
    const historyToday = $derived.by(() => {
        const timeline = insights?.timeline ?? [];
        return onThisDay(timeline, toLocalDateKey(new Date()));
    });

    let activitySubTab: "log" | "milestones" = $state("log");

    const contactMilestones = $derived.by(() => {
        return extractMilestoneEvents({
            timeline: insights?.timeline ?? [],
            lifecycleHistory: lifecycleRecord?.history ?? [],
            anniversaries,
            promises,
        });
    });

    function setQuickRange(days: number) {
        const today = toLocalDateKey(new Date());
        activityFrom = addReviewDays(today, -(days - 1));
        activityTo = today;
        activityLimit = 20;
    }

    function clearDateRange() {
        activityFrom = "";
        activityTo = "";
        activityType = "all";
        activityLimit = 20;
    }

    async function deleteTimelineItem(eventId: string) {
        if (busy || !onDeleteInteraction) return;
        const confirmed = await confirmDialog({
            title: "删除互动记录",
            message: `删除「${current.name}」的这条互动吗？只删除本人的记录，其他参与者与人物文档会保留。`,
            confirmLabel: "删除",
            cancelLabel: "取消",
            danger: true,
        });
        if (!confirmed) return;
        busy = true;
        errorText = "";
        try {
            await onDeleteInteraction(current.docId, eventId);
            recorded = false;
            onChanged();
            await loadInsights();
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally { busy = false; }
    }

    let editingTimeline = $state<{ eventId: string; date: string; type: InteractionType; direction: InteractionDirection | ""; note: string; initial: string; initialDirection?: InteractionDirection } | null>(null);
    let timelineEditError = $state("");
    const timelineEditDirty = $derived(editingTimeline !== null
        && JSON.stringify([editingTimeline.date, editingTimeline.type, editingTimeline.direction, editingTimeline.note.trim()]) !== editingTimeline.initial);
    $effect(() => {
        void current.docId;
        untrack(() => {
            editingTimeline = null;
            timelineEditError = "";
        });
    });
    useCloseGuard({
        busy: () => false,
        dirty: () => timelineEditDirty,
        changes: () => (timelineEditDirty ? ["互动修改尚未保存"] : []),
        save: async () => {
            await commitEditTimelineItem();
            if (editingTimeline) throw new Error(timelineEditError || "互动修改尚未保存");
        },
    });

    function startEditTimelineItem(item: { eventId: string; localDate: string; type: InteractionType; direction?: InteractionDirection; note?: string }) {
        timelineEditError = "";
        const note = item.note ?? "";
        editingTimeline = {
            eventId: item.eventId,
            date: item.localDate,
            type: item.type,
            direction: item.direction ?? "",
            note,
            initial: JSON.stringify([item.localDate, item.type, item.direction ?? "", note.trim()]),
            initialDirection: item.direction,
        };
    }

    async function commitEditTimelineItem() {
        const draft = editingTimeline;
        if (busy || !draft || !onAmendInteraction) return;
        if (!timelineEditDirty) {
            editingTimeline = null;
            return;
        }
        if (!draft.date) {
            timelineEditError = "请选择互动日期";
            return;
        }
        busy = true;
        timelineEditError = "";
        try {
            const direction = supportsInteractionDirection(draft.type) ? (draft.direction || undefined) : undefined;
            const directionChanged = (direction ?? null) !== (draft.initialDirection ?? null);
            await onAmendInteraction(current.docId, draft.eventId, {
                localDate: draft.date,
                type: draft.type,
                note: draft.note,
                ...(directionChanged ? { direction: direction ?? null } : {}),
            });
            editingTimeline = null;
            onChanged();
            await loadInsights();
        } catch (error) {
            timelineEditError = requestErrorMessage(error);
        } finally { busy = false; }
    }

    async function loadInsights() {
        const request = ++insightsRequest;
        insightsLoading = true;
        insightsError = "";
        try {
            const result = await onLoadInsights(current.docId);
            if (request === insightsRequest) insights = result;
        } catch (error) {
            if (request === insightsRequest) insightsError = requestErrorMessage(error);
        } finally {
            if (request === insightsRequest) insightsLoading = false;
        }
    }

    // 首屏加载统一在脚本末尾（全部 $state 声明与函数之后）触发：
    // Svelte 5 编译后的 $state 初始化按源码顺序执行，若在此处提前调用读取后续状态的加载器，
    // 会触发运行期 TDZ ReferenceError: Cannot access '...' before initialization（F3）。

    // ---- 多通讯条目与多维度信息条目（支持多手机号、多微信号、多邮箱、地址、自定义等） ----
    let channels = $state<ContactChannel[]>([]);
    let channelsSaving = $state(false);
    let channelsError = $state("");
    /** 读取失败时禁止增删改，避免用降级列表整表覆盖已有条目。 */
    let channelsReadFailed = $state(false);
    let addingChannel = $state(false);
    let editingChannelId = $state<string | null>(null);
    // Phase 2A：高德外链必须经过确认
    let amapConfirmOpen = $state(false);
    let amapConfirmAddress = $state("");
    let amapConfirmLabel = $state("");
    let amapConfirmCoords = $state<{ lng: number; lat: number } | null>(null);

    // 新增条目表单
    let draftType = $state<ChannelType>("phone");
    let draftLabel = $state("工作手机");
    let draftValue = $state("");
    let draftIsPrimary = $state(false);
    let draftPickedLocation = $state<ContactLocation | undefined>(undefined);
    let draftPickedAddress = $state("");

    // 编辑条目表单
    let editType = $state<ChannelType>("phone");
    let editLabel = $state("");
    let editValue = $state("");
    let editIsPrimary = $state(false);
    let editPickedLocation = $state<ContactLocation | undefined>(undefined);
    let editPickedAddress = $state("");

    async function loadChannels() {
        if (!onLoadChannels || !current?.docId) {
            channels = alignChannelsWithContact(current, []);
            channelsReadFailed = false;
            return;
        }
        const targetDocId = current.docId;
        channelsError = "";
        try {
            const raw = await onLoadChannels(targetDocId);
            if (detailAlive && current.docId === targetDocId) {
                channels = alignChannelsWithContact(current, raw);
                channelsReadFailed = false;
            }
        } catch (err) {
            if (detailAlive && current.docId === targetDocId) {
                channelsReadFailed = true;
                channelsError = `通讯条目读取失败，已禁止修改以避免覆盖已有条目；请重试。${requestErrorMessage(err)}`;
            }
        }
    }

    function openAddChannel(type: ChannelType = "phone") {
        if (channelsReadFailed) {
            channelsError = "通讯条目尚未读取成功，请先重试读取再修改。";
            return;
        }
        draftType = type;
        const meta = CHANNEL_TYPE_MAP[type];
        draftLabel = meta.presetLabels[0] || meta.label;
        draftValue = "";
        draftIsPrimary = false;
        draftPickedLocation = undefined;
        draftPickedAddress = "";
        channelsError = "";
        editingChannelId = null;
        addingChannel = true;
    }

    function changeDraftType(nextType: ChannelType) {
        draftType = nextType;
        const meta = CHANNEL_TYPE_MAP[nextType];
        draftLabel = meta.presetLabels[0] || meta.label;
        if (nextType !== "address") {
            draftPickedLocation = undefined;
            draftPickedAddress = "";
        }
    }

    async function handleSaveNewChannel() {
        if (channelsReadFailed) {
            channelsError = "通讯条目尚未读取成功，请先重试读取再修改。";
            return;
        }
        const val = draftType === "address" ? draftValue.trim().slice(0, 200) : draftValue.trim();
        if (!val) {
            channelsError = "请输入条目内容";
            return;
        }
        if (!onSaveChannels || channelsSaving) return;
        channelsSaving = true;
        channelsError = "";
        try {
            const coords = draftType === "address" ? channelPreciseCoords(draftPickedLocation, val) : null;
            const newEntry: ContactChannel = {
                id: newChannelId(),
                type: draftType,
                label: draftLabel.trim() || CHANNEL_TYPE_MAP[draftType].label,
                value: val,
                isPrimary: draftIsPrimary,
                ...(coords ? { lng: coords.lng, lat: coords.lat } : {}),
                createdAt: Date.now(),
            };
            const nextList = draftIsPrimary
                ? [newEntry, ...channels.map((c) => (c.type === draftType ? { ...c, isPrimary: false } : c))]
                : [...channels, newEntry];
            await onSaveChannels(current.docId, nextList);
            channels = nextList;
            addingChannel = false;
            draftValue = "";

            if (draftType === "address" && coords && draftPickedLocation
                && shouldSyncResidentFromAddressChannel(draftIsPrimary, Boolean(locationsState.resident))) {
                await syncResidentFromPick(draftPickedLocation);
            }
            if (draftType === "address" && !coords && draftIsPrimary) {
                await clearResidentCoordsForAddressMutation(val, true);
            }
            draftPickedLocation = undefined;
            draftPickedAddress = "";

            if (draftIsPrimary) {
                await syncPrimaryChannelToDatabase(draftType, val);
            }
            onChanged();
        } catch (err) {
            channelsError = `保存条目失败：${requestErrorMessage(err)}`;
        } finally {
            channelsSaving = false;
        }
    }

    function startEditChannel(channel: ContactChannel) {
        if (channelsReadFailed) {
            channelsError = "通讯条目尚未读取成功，请先重试读取再修改。";
            return;
        }
        addingChannel = false;
        editingChannelId = channel.id;
        editType = channel.type;
        editLabel = channel.label;
        editValue = channel.value;
        editIsPrimary = channel.isPrimary ?? false;
        editPickedLocation = undefined;
        editPickedAddress = "";
        channelsError = "";
    }

    async function handleSaveEditedChannel(id: string) {
        if (channelsReadFailed) {
            channelsError = "通讯条目尚未读取成功，请先重试读取再修改。";
            return;
        }
        const val = editType === "address" ? editValue.trim().slice(0, 200) : editValue.trim();
        if (!val) {
            channelsError = "条目内容不能为空";
            return;
        }
        if (!onSaveChannels || channelsSaving) return;
        channelsSaving = true;
        channelsError = "";
        try {
            const previous = channels.find((c) => c.id === id);
            const coords = editType === "address" ? channelPreciseCoords(editPickedLocation, val) : null;
            const nextList = channels.map((c) => {
                if (c.id === id) {
                    const next: ContactChannel = {
                        ...c,
                        type: editType,
                        label: editLabel.trim() || CHANNEL_TYPE_MAP[editType].label,
                        value: val,
                        isPrimary: editIsPrimary,
                    };
                    if (coords) {
                        next.lng = coords.lng;
                        next.lat = coords.lat;
                    } else if (c.type === "address" && (editType !== "address" || c.value !== val)) {
                        delete next.lng;
                        delete next.lat;
                    }
                    return next;
                }
                if (editIsPrimary && c.type === editType) {
                    return { ...c, isPrimary: false };
                }
                return c;
            });
            await onSaveChannels(current.docId, nextList);
            channels = nextList;
            editingChannelId = null;

            const wasPrimary = Boolean(previous?.isPrimary);
            const promotedToPrimary = editType === "address" && editIsPrimary && Boolean(previous) && !wasPrimary;
            const textUnchanged = previous?.value.trim() === val.trim();
            const carriedCoords = coords ?? (textUnchanged ? normalizePreciseCoords(previous?.lng, previous?.lat) : null);

            if (promotedToPrimary) {
                if (carriedCoords) {
                    const parsed = parseChinaRegionFromText(val, "resident");
                    await syncResidentFromPick({
                        ...(parsed ?? {}),
                        kind: "resident",
                        rawText: val,
                        lng: carriedCoords.lng,
                        lat: carriedCoords.lat,
                    });
                } else if (previous) {
                    await clearResidentCoordsForAddressMutation(previous.value, true);
                }
            } else if (editType === "address" && coords && editPickedLocation
                && shouldSyncResidentFromAddressChannel(editIsPrimary || wasPrimary, Boolean(locationsState.resident))) {
                await syncResidentFromPick(editPickedLocation);
            } else if (editType === "address" && !coords && previous?.type === "address" && previous.value !== val) {
                await clearResidentCoordsForAddressMutation(previous.value, editIsPrimary || wasPrimary);
            }

            // 地址渠道改型（address → phone 等）：渠道坐标已丢弃，同步清 resident 旧坐标。
            if (previous?.type === "address" && editType !== "address") {
                await clearResidentCoordsForAddressMutation(previous.value, editIsPrimary || wasPrimary);
            }
            editPickedLocation = undefined;
            editPickedAddress = "";

            if (editIsPrimary) {
                await syncPrimaryChannelToDatabase(editType, val);
            }
            onChanged();
        } catch (err) {
            channelsError = `修改条目失败：${requestErrorMessage(err)}`;
        } finally {
            channelsSaving = false;
        }
    }

    async function handleRemoveChannel(id: string) {
        if (channelsReadFailed) {
            channelsError = "通讯条目尚未读取成功，请先重试读取再修改。";
            return;
        }
        if (!onSaveChannels || channelsSaving) return;
        const removed = channels.find((c) => c.id === id);
        const confirmed = await confirmDialog({
            title: text("personDeleteChannelTitle", "删除通讯条目"),
            message: text("personDeleteChannelMsg", "确定删除「{label}」吗？删除后无法自动恢复。", { label: removed?.label || text("c3_personDetailItemFallback", "条目") }),
            confirmLabel: text("common.delete", "删除"),
            cancelLabel: text("common.cancel", "取消"),
            danger: true,
        });
        if (!confirmed) return;
        channelsSaving = true;
        channelsError = "";
        try {
            const nextList = channels.filter((c) => c.id !== id);
            await onSaveChannels(current.docId, nextList);
            channels = nextList;
            if (editingChannelId === id) editingChannelId = null;
            if (removed?.type === "address") {
                await clearResidentCoordsForAddressMutation(removed.value, Boolean(removed.isPrimary));
            }
            onChanged();
        } catch (err) {
            channelsError = `删除条目失败：${requestErrorMessage(err)}`;
        } finally {
            channelsSaving = false;
        }
    }

    async function editAddressChannel(channel: ContactChannel) {
        startEditChannel(channel);
        activateModule("channels");
        await selectTab("records");
    }

    function openAmapAddressConfirm(channel: ContactChannel) {
        const keyword = normalizeAmapAddressKeyword(channel.value);
        if (!keyword) {
            channelsError = "这条地址为空或格式异常，无法生成高德链接。";
            return;
        }
        channelsError = "";
        // 预览与实际发送保持完全一致（含 200 字上限）。
        amapConfirmAddress = keyword;
        amapConfirmLabel = channel.label || "地址";
        // 只取本条地址渠道自身绑定的坐标；无则仅在严格整段文本匹配 resident 主地址时兜底。
        amapConfirmCoords = normalizePreciseCoords(channel.lng, channel.lat)
            ?? findPreciseCoordsForAddress(locationsState, channel.value);
        amapConfirmOpen = true;
    }

    function closeAmapAddressConfirm() {
        amapConfirmOpen = false;
        amapConfirmAddress = "";
        amapConfirmLabel = "";
        amapConfirmCoords = null;
    }

    function confirmAmapAddressOpen() {
        const address = amapConfirmAddress;
        const coords = amapConfirmCoords;
        closeAmapAddressConfirm();
        if (typeof window === "undefined") return;
        // 仅此处、仅本次、仅该地址关键词外发；手机优先唤起高德 App，未接管则回退 web。
        launchAmapAddress(address, coords);
    }


    /** 让确认弹窗默认焦点落在「取消」，避免误触外发。 */
    function focusCancelOnMount(node: HTMLElement) {
        const timer = setTimeout(() => node.focus({ preventScroll: true }), 0);
        return {
            destroy() {
                clearTimeout(timer);
            },
        };
    }

    /**
     * Phase 2B 选点：只写入当前表单草稿，绝不立即落盘；取消时零副作用。
     */
    function applyDetailAmapPick(hit: AmapTipHit, target: "draft" | "edit") {
        const merged = applyAmapTipToLocation(locationsState.resident, hit, "resident");
        if (target === "draft") {
            draftValue = merged.rawText ?? "";
            draftPickedAddress = draftValue;
            draftPickedLocation = merged;
        } else {
            editValue = merged.rawText ?? "";
            editPickedAddress = editValue;
            editPickedLocation = merged;
        }
    }

    /** 手改/清空地址文本后立即丢弃当前表单的选点坐标。 */
    function handleAddressTextInput(target: "draft" | "edit", value: string) {
        if (target === "draft") {
            draftValue = value;
            if (draftPickedAddress && value.trim() !== draftPickedAddress.trim()) {
                draftPickedLocation = undefined;
                draftPickedAddress = "";
            }
        } else {
            editValue = value;
            if (editPickedAddress && value.trim() !== editPickedAddress.trim()) {
                editPickedLocation = undefined;
                editPickedAddress = "";
            }
        }
    }

    /** 仅主地址（或尚无常住地）随渠道保存同步 resident；第二条地址绝不串位。 */
    async function syncResidentFromPick(location: ContactLocation) {
        if (!onSaveLocations) return;
        const nextLocations: ContactLocations = { ...locationsState, resident: location };
        await onSaveLocations(current.docId, nextLocations);
        if (!detailAlive) return;
        locationsState = nextLocations;
        current = { ...current, locations: nextLocations };
        onChanged();
    }

    /** 手改/删除/替换主地址且无新选点时，清掉 resident 旧坐标，避免地图 pin 停在旧点。 */
    async function clearResidentCoordsForAddressMutation(previousValue: string, isPrimary: boolean) {
        if (!onSaveLocations) return;
        if (!shouldClearResidentCoordsOnAddressMutation(locationsState, previousValue, isPrimary)) return;
        const cleared = withoutPreciseCoords(locationsState.resident);
        const nextLocations: ContactLocations = { ...locationsState };
        if (cleared) nextLocations.resident = cleared;
        else delete nextLocations.resident;
        await onSaveLocations(current.docId, nextLocations);
        if (!detailAlive) return;
        locationsState = nextLocations;
        current = { ...current, locations: nextLocations };
        onChanged();
    }

    async function syncPrimaryChannelToDatabase(type: ChannelType, val: string) {
        if (type === "phone" && current.phone !== val) {
            const report = await updateContactFields(settings, current.itemId, { ...current, phone: val }, { onlyFields: ["phone"] });
            if (!report.complete) {
                throw new Error(report.unresolved.map((u) => `${u.label}（${u.message}）`).join("、") || "主电话同步未完成");
            }
            current.phone = val;
        } else if (type === "wechat" && current.wechat !== val) {
            const report = await updateContactFields(settings, current.itemId, { ...current, wechat: val }, { onlyFields: ["wechat"] });
            if (!report.complete) {
                throw new Error(report.unresolved.map((u) => `${u.label}（${u.message}）`).join("、") || "主微信同步未完成");
            }
            current.wechat = val;
        } else if (type === "email" && current.email !== val) {
            const report = await updateContactFields(settings, current.itemId, { ...current, email: val }, { onlyFields: ["email"] });
            if (!report.complete) {
                throw new Error(report.unresolved.map((u) => `${u.label}（${u.message}）`).join("、") || "主邮箱同步未完成");
            }
            current.email = val;
        }
    }

    // ---- 实体纸质名片档案（保持原图比例、长边 1200px 高清压缩、点击放大查阅） ----
    let businessCardUrl = $state("");
    let cardSaving = $state(false);
    let cardError = $state("");
    let cardViewerOpen = $state(false);
    let cardFileInput: HTMLInputElement | undefined = $state();

    /** 名片查看器动态层级：跟随思源递增的 window.siyuan.zIndex，上限 1349 低于确认框 1350，避免长会话中被原生弹窗反盖 */
    function viewerZIndex(): number {
        try {
            const currentZ = (window as any).siyuan?.zIndex;
            const base = typeof currentZ === "number" && Number.isFinite(currentZ) ? Math.max(1300, Math.floor(currentZ) + 20) : 1300;
            return Math.min(1349, base);
        } catch {
            return 1300;
        }
    }

    async function loadBusinessCard() {
        if (!onLoadBusinessCard || !current?.docId) return;
        const targetDocId = current.docId;
        cardError = "";
        try {
            const url = await onLoadBusinessCard(targetDocId);
            if (detailAlive && current.docId === targetDocId) {
                if (url || !businessCardUrl) {
                    businessCardUrl = url;
                }
            }
        } catch (err) {
            if (detailAlive && current.docId === targetDocId && !businessCardUrl) businessCardUrl = "";
        }
    }

    async function handleBusinessCardUpload(e: Event) {
        const input = e.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (!file || cardSaving || !onSaveBusinessCard) return;
        cardSaving = true;
        cardError = "";
        try {
            const processed = await processBusinessCardFile(file, 1200);
            // RM6：新名片先写资源文件并回读成功，插件返回实际引用（资源路径）。
            const stored = await onSaveBusinessCard(current.docId, processed.dataUrl);
            businessCardUrl = stored || processed.dataUrl;
            onChanged();
        } catch (err) {
            cardError = `上传名片失败：${requestErrorMessage(err)}`;
        } finally {
            cardSaving = false;
            input.value = "";
        }
    }

    async function handleDeleteBusinessCard() {
        const ok = await confirmDialog({
            title: "删除实体名片",
            message: `确定删除 ${current.name} 的名片照片吗？`,
            confirmLabel: "删除名片",
            cancelLabel: "保留",
            danger: true,
        });
        if (!ok || !onSaveBusinessCard || cardSaving) return;
        cardSaving = true;
        cardError = "";
        try {
            await onSaveBusinessCard(current.docId, "");
            businessCardUrl = "";
            cardViewerOpen = false;
            onChanged();
        } catch (err) {
            cardError = `删除名片失败：${requestErrorMessage(err)}`;
        } finally {
            cardSaving = false;
        }
    }

    loadChannels();
    loadBusinessCard();

    let kinships = $state<KinshipMemberItem[]>([]);
    let kinshipsReadFailed = $state(false);
    let kinshipsError = $state("");

    async function loadKinships() {
        if (!onLoadKinships || !current?.docId) return;
        const targetDocId = current.docId;
        kinshipsError = "";
        try {
            const list = await onLoadKinships(targetDocId);
            if (detailAlive && current.docId === targetDocId) {
                kinships = list;
                kinshipsReadFailed = false;
            }
        } catch (err) {
            console.warn("[LvContacts] 读取亲属成员失败：", err);
            if (detailAlive && current.docId === targetDocId) {
                kinships = [];
                kinshipsReadFailed = true;
                kinshipsError = text("personKinshipsReadFailed", "亲属成员读取失败，请重试读取以避免把失败误当作空名单。{err}", { err: requestErrorMessage(err) });
            }
        }
    }

    let promises = $state<PersonPromiseItem[]>([]);
    let promisesReadFailed = $state(false);
    let promisesError = $state("");

    async function loadPromises() {
        if (!onLoadPromises || !current?.docId) return;
        const targetDocId = current.docId;
        promisesError = "";
        try {
            const list = await onLoadPromises(targetDocId);
            if (detailAlive && current.docId === targetDocId) {
                promises = list;
                promisesReadFailed = false;
            }
        } catch (err) {
            console.warn("[LvContacts] 读取双向承诺失败：", err);
            if (detailAlive && current.docId === targetDocId) {
                promises = [];
                promisesReadFailed = true;
                promisesError = text("personPromisesReadFailed", "双向信诺读取失败，请重试读取以避免把失败误当作空列表。{err}", { err: requestErrorMessage(err) });
            }
        }
    }

    let lifecycleRecord = $state<PersonLifecycleRecord | null>(null);
    let lifecycleReadFailed = $state(false);
    let lifecycleError = $state("");

    async function loadLifecycleStage() {
        if (!onLoadLifecycleStage || !current?.docId) return;
        const targetDocId = current.docId;
        lifecycleError = "";
        try {
            const res = await onLoadLifecycleStage(targetDocId);
            if (detailAlive && current.docId === targetDocId) {
                lifecycleRecord = res;
                lifecycleReadFailed = false;
            }
        } catch (err) {
            console.warn("[LvContacts] 读取交往阶段失败：", err);
            if (detailAlive && current.docId === targetDocId) {
                lifecycleRecord = null;
                lifecycleReadFailed = true;
                lifecycleError = text("personLifecycleReadFailed", "交往阶段读取失败，请重试读取以避免误显示为未设置。{err}", { err: requestErrorMessage(err) });
            }
        }
    }

    let scratchpads = $state<PersonScratchpadItem[]>([]);
    let scratchpadsReadFailed = $state(false);
    let scratchpadsError = $state("");

    async function loadScratchpads() {
        if (!onLoadScratchpads || !current?.docId) return;
        const targetDocId = current.docId;
        scratchpadsError = "";
        try {
            const list = await onLoadScratchpads(targetDocId);
            if (detailAlive && current.docId === targetDocId) {
                scratchpads = list;
                scratchpadsReadFailed = false;
            }
        } catch (err) {
            console.warn("[LvContacts] 读取闪念便签失败：", err);
            if (detailAlive && current.docId === targetDocId) {
                scratchpads = [];
                scratchpadsReadFailed = true;
                scratchpadsError = text("personScratchpadsReadFailed", "闪念便签读取失败，请重试读取以避免把失败误当作空列表。{err}", { err: requestErrorMessage(err) });
            }
        }
    }

    let socialPreferences = $state<PersonSocialPreferenceItem[]>([]);
    let socialPreferencesReadFailed = $state(false);
    let socialPreferencesError = $state("");

    async function loadSocialPreferences() {
        if (!onLoadSocialPreferences || !current?.docId) return;
        const targetDocId = current.docId;
        socialPreferencesError = "";
        try {
            const list = await onLoadSocialPreferences(targetDocId);
            if (detailAlive && current.docId === targetDocId) {
                socialPreferences = list;
                socialPreferencesReadFailed = false;
            }
        } catch (err) {
            console.warn("[LvContacts] 读取社交偏好失败：", err);
            if (detailAlive && current.docId === targetDocId) {
                socialPreferences = [];
                socialPreferencesReadFailed = true;
                socialPreferencesError = text("personSocialPrefsReadFailed", "社交偏好读取失败，请重试读取以避免把失败误当作空档案。{err}", { err: requestErrorMessage(err) });
            }
        }
    }

    let itineraries = $state<PersonItineraryItem[]>([]);
    let itinerariesReadFailed = $state(false);
    let itinerariesError = $state("");

    async function loadItineraries() {
        if (!onLoadItineraries || !current?.docId) return;
        const targetDocId = current.docId;
        itinerariesError = "";
        try {
            const list = await onLoadItineraries(targetDocId);
            if (detailAlive && current.docId === targetDocId) {
                itineraries = list;
                itinerariesReadFailed = false;
            }
        } catch (err) {
            console.warn("[LvContacts] 读取拜访行程失败：", err);
            if (detailAlive && current.docId === targetDocId) {
                itineraries = [];
                itinerariesReadFailed = true;
                itinerariesError = text("personItinerariesReadFailed", "拜访行程读取失败，请重试读取以避免把失败误当作无行程。{err}", { err: requestErrorMessage(err) });
            }
        }
    }

    let currentOrigin = $state<PersonOrigin | null>(null);
    let originReadFailed = $state(false);
    let originLoadError = $state("");
    let originEditing = $state(false);
    let originSaving = $state(false);
    let originError = $state("");
    let metAtDraft = $state("");
    let introducedByDraft = $state("");
    let preferencesDraft = $state("");
    let icebreakerModalOpen = $state(false);
    let greetingReminderSending = $state(false);
    let greetingReminderSent = $state(false);
    let greetingReminderError = $state("");
    let greetingReminderTimer: ReturnType<typeof setTimeout> | null = null;

    const originDirty = $derived(
        originEditing && (
            metAtDraft.trim() !== (currentOrigin?.metAt ?? "") ||
            introducedByDraft !== (currentOrigin?.introducedByDocId ?? "") ||
            preferencesDraft.trim() !== (currentOrigin?.preferences ?? "")
        ),
    );

    async function loadOrigin() {
        if (!onLoadOrigin || !current?.docId) return;
        const targetDocId = current.docId;
        originLoadError = "";
        try {
            const origin = await onLoadOrigin(targetDocId);
            if (detailAlive && current.docId === targetDocId) {
                currentOrigin = origin;
                originReadFailed = false;
                if (!originEditing) {
                    metAtDraft = origin?.metAt ?? "";
                    introducedByDraft = origin?.introducedByDocId ?? "";
                    preferencesDraft = origin?.preferences ?? "";
                }
            }
        } catch (err) {
            console.warn("[LvContacts] 读取初识溯源失败：", err);
            if (detailAlive && current.docId === targetDocId) {
                currentOrigin = null;
                originReadFailed = true;
                originLoadError = text("personOriginReadFailed", "初识溯源读取失败，请重试读取以避免把失败误当作未记录。{err}", { err: requestErrorMessage(err) });
            }
        }
    }

    async function handleSaveOrigin(rethrow = false) {
        if (originReadFailed) {
            originError = text("personOriginNotReady", "初识溯源尚未读取成功，请先重试读取再修改。");
            return;
        }
        if (!onSaveOrigin || originSaving) return;
        originSaving = true;
        originError = "";
        try {
            const updated = await onSaveOrigin({
                personDocId: current.docId,
                metAt: metAtDraft.trim() || undefined,
                introducedByDocId: introducedByDraft || undefined,
                preferences: preferencesDraft.trim() || undefined,
            });
            if (detailAlive) {
                const hasContent = Boolean(updated?.metAt || updated?.introducedByDocId || updated?.preferences);
                currentOrigin = hasContent ? updated : null;
                originReadFailed = false;
                originEditing = false;
                originError = "";
                onChanged();
            }
        } catch (err) {
            if (detailAlive) originError = requestErrorMessage(err);
            if (rethrow) throw err;
        } finally {
            if (detailAlive) originSaving = false;
        }
    }

    useCloseGuard({
        busy: () => originSaving || greetingReminderSending,
        dirty: () => originDirty,
        changes: () => (originDirty ? ["初识溯源与引荐人尚未保存"] : []),
        save: async () => {
            if (originDirty) await handleSaveOrigin(true);
        },
    });

    async function handleCopyPreMeetingBrief() {
        const textToCopy = formatPreMeetingBriefText(preMeetingBrief);
        try {
            await copyPlainText(textToCopy);
        } catch (err) {
            copyFieldError = `复制会前简报失败：${requestErrorMessage(err)}`;
            if (copyFieldErrorTimer) clearTimeout(copyFieldErrorTimer);
            copyFieldErrorTimer = setTimeout(() => { copyFieldError = ""; }, 2500);
            throw err;
        }
    }

    async function handleCopyPreMeetingBriefCallout() {
        const textToCopy = formatPreMeetingBriefCallout(preMeetingBrief);
        try {
            await copyPlainText(textToCopy);
        } catch (err) {
            copyFieldError = `复制思源引述块失败：${requestErrorMessage(err)}`;
            if (copyFieldErrorTimer) clearTimeout(copyFieldErrorTimer);
            copyFieldErrorTimer = setTimeout(() => { copyFieldError = ""; }, 2500);
            throw err;
        }
    }

    async function handleSendGreetingReminder() {
        if (!onSendGreetingReminder || greetingReminderSending || !relationshipHealth.overdue) return;
        greetingReminderSending = true;
        greetingReminderError = "";
        try {
            const ok = await onSendGreetingReminder(current.name, relationshipHealth.overdueDays);
            if (!detailAlive) return;
            if (ok) {
                greetingReminderSent = true;
                if (greetingReminderTimer) clearTimeout(greetingReminderTimer);
                greetingReminderTimer = setTimeout(() => {
                    if (detailAlive) greetingReminderSent = false;
                }, 3000);
            } else {
                greetingReminderError = "未检测到已启用的小驴管家，无法同步问候备忘";
            }
        } catch (err) {
            if (detailAlive) greetingReminderError = requestErrorMessage(err);
        } finally {
            if (detailAlive) greetingReminderSending = false;
        }
    }

    const upcomingAnniversaryMilestones = $derived.by(() => {
        return extractUpcomingMilestones(anniversaries, current.name, new Date(), 14);
    });

    // ---- 谈资与事实画像（RF-09 / Issue #135；D-0040 统一承载偏好与忌口红线） ----
    let facts: PersonFactItem[] = $state([]);
    let factsLoading = $state(false);
    let factsSaving = $state(false);
    let factsError = $state("");
    let factsSaveError = $state("");
    let factsReadVerified = $state(false);
    let newFactText = $state("");
    let newFactCategory: FactCategory = $state("quote");
    let newFactIsTaboo = $state(false);
    let newFactSource = $state("");
    let detailSaveAsFact = $state(false);
    let detailFactCategory: FactCategory = $state("quote");
    let detailFactIsTaboo = $state(false);
    let detailFollowUpRequestId = "";
    let detailFollowUpKey = "";

    const mergedSocialPreferences = $derived.by<PersonSocialPreferenceItem[]>(() => {
        const seen = new Set(socialPreferences.map((item) => item.content.trim()));
        const fromFacts: PersonSocialPreferenceItem[] = [];
        for (const fact of facts) {
            if (fact.category !== "preference") continue;
            const trimmed = fact.text.trim();
            if (!trimmed || seen.has(trimmed)) continue;
            seen.add(trimmed);
            fromFacts.push({
                id: fact.id,
                personDocId: current.docId,
                category: fact.isTaboo ? "taboos" : "dietary",
                content: trimmed,
                isTaboo: Boolean(fact.isTaboo),
                createdAt: 0,
                updatedAt: 0,
            });
        }
        return [...fromFacts, ...socialPreferences];
    });

    let extractedFactsPreview = $state<PersonFactItem[]>([]);

    function handleAutoExtractFacts(): void {
        const text = noteText.trim();
        if (!text) return;
        const autoFacts = extractFactsFromText(text, toLocalDateKey(new Date()));
        if (autoFacts.length > 0) {
            extractedFactsPreview = autoFacts;
        }
    }

    async function ensureVerifiedFactsBaseline(targetDocId: string): Promise<PersonFactItem[]> {
        if (factsReadVerified) return facts;
        if (!onLoadPersonFacts) return facts;
        const loaded = await onLoadPersonFacts(targetDocId);
        if (detailAlive && current.docId === targetDocId) {
            facts = loaded;
            factsReadVerified = true;
            factsError = "";
        }
        return loaded;
    }

    /** M-12：优先走文档锁内原子更新；旧 onSavePersonFacts 仅在未接线新方法时兜底。 */
    async function commitFactsUpdate(
        targetDocId: string,
        mutate: (current: readonly PersonFactItem[]) => readonly PersonFactItem[],
    ): Promise<PersonFactItem[]> {
        if (onUpdatePersonFacts) return await onUpdatePersonFacts(targetDocId, mutate);
        if (!onSavePersonFacts) throw new Error("事实保存接口未接入");
        const baseline = await ensureVerifiedFactsBaseline(targetDocId);
        const next = [...mutate(baseline)];
        await onSavePersonFacts(targetDocId, next);
        return next;
    }

    /** topic#195 备注提炼：确认后只把勾选要点写入偏好要点；保留既有事实并去重，失败时抛出供候选区重试。 */
    async function commitPersonNoteExtractedFacts(selected: readonly PersonFactItem[]): Promise<void> {
        if (!current?.docId) throw new Error(text("c3_1255_contacts_noteExtractClosed", "编辑窗口已关闭，未发送新写入"));
        const targetDocId = current.docId;
        const next = await commitFactsUpdate(targetDocId, (currentFacts) => mergeFactsWithoutDuplicates(currentFacts, selected));
        if (detailAlive && current.docId === targetDocId) {
            facts = next;
            factsReadVerified = true;
            factsSaveError = "";
        }
    }

    async function adoptExtractedFact(fact: PersonFactItem): Promise<void> {
        if ((!onUpdatePersonFacts && !onSavePersonFacts) || !current?.docId || factsSaving) return;
        const targetDocId = current.docId;
        factsSaving = true;
        factsSaveError = "";
        try {
            const next = await commitFactsUpdate(targetDocId, (current) => [fact, ...current]);
            facts = next;
            factsReadVerified = true;
            extractedFactsPreview = extractedFactsPreview.filter((f) => f.id !== fact.id);
        } catch (err) {
            factsSaveError = `保存事实失败：${requestErrorMessage(err)}`;
        } finally {
            factsSaving = false;
        }
    }

    async function adoptAllExtractedFacts(): Promise<void> {
        if ((!onUpdatePersonFacts && !onSavePersonFacts) || !current?.docId || extractedFactsPreview.length === 0 || factsSaving) return;
        const targetDocId = current.docId;
        factsSaving = true;
        factsSaveError = "";
        try {
            const preview = extractedFactsPreview.map((item) => ({ ...item }));
            const next = await commitFactsUpdate(targetDocId, (current) => [...preview, ...current]);
            facts = next;
            factsReadVerified = true;
            extractedFactsPreview = [];
        } catch (err) {
            factsSaveError = `保存事实失败：${requestErrorMessage(err)}`;
        } finally {
            factsSaving = false;
        }
    }

    async function loadFacts(): Promise<void> {
        if (!onLoadPersonFacts || !current?.docId) return;
        const targetDocId = current.docId;
        factsLoading = true;
        factsError = "";
        factsSaveError = "";
        factsReadVerified = false;
        try {
            const list = await onLoadPersonFacts(targetDocId);
            if (detailAlive && current.docId === targetDocId) {
                facts = list;
                factsReadVerified = true;
            }
        } catch (err) {
            if (detailAlive && current.docId === targetDocId) {
                facts = [];
                factsReadVerified = false;
                factsError = `读取事实画像失败：${err instanceof Error ? err.message : String(err)}`;
            }
        } finally {
            if (detailAlive && current.docId === targetDocId) factsLoading = false;
        }
    }

    async function handleAddFact(): Promise<void> {
        if ((!onUpdatePersonFacts && !onSavePersonFacts) || !current?.docId || !newFactText.trim() || factsSaving) return;
        const targetDocId = current.docId;
        factsSaving = true;
        factsSaveError = "";
        try {
            const newItem: PersonFactItem = {
                id: `fact-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                text: newFactText.trim(),
                category: newFactCategory,
                date: toLocalDateKey(new Date()),
                ...(newFactSource.trim() ? { sourceRef: newFactSource.trim() } : {}),
                ...(newFactCategory === "preference" && newFactIsTaboo ? { isTaboo: true } : {}),
            };
            const next = await commitFactsUpdate(targetDocId, (current) => [newItem, ...current]);
            facts = next;
            factsReadVerified = true;
            newFactText = "";
            newFactSource = "";
            newFactIsTaboo = false;
        } catch (err) {
            factsSaveError = `保存事实失败：${requestErrorMessage(err)}`;
        } finally {
            factsSaving = false;
        }
    }

    async function handleRemoveFact(id: string): Promise<void> {
        if ((!onUpdatePersonFacts && !onSavePersonFacts) || !current?.docId || factsSaving) return;
        const confirmed = await confirmDialog({
            title: text("personDeleteFactTitle", "删除要点"),
            message: text("personDeleteFactMsg", "确定删除这条记录要点吗？删除后无法自动恢复。"),
            confirmLabel: text("common.delete", "删除"),
            cancelLabel: text("common.cancel", "取消"),
            danger: true,
        });
        if (!confirmed) return;
        const targetDocId = current.docId;
        factsSaving = true;
        factsSaveError = "";
        try {
            const next = await commitFactsUpdate(targetDocId, (current) => current.filter((f) => f.id !== id));
            facts = next;
            factsReadVerified = true;
        } catch (err) {
            factsSaveError = `删除事实失败：${requestErrorMessage(err)}`;
        } finally {
            factsSaving = false;
        }
    }
    let flashcardToastId = $state("");
    let flashcardToastTimer: ReturnType<typeof setTimeout> | null = null;
    async function makeFactFlashcard(fact: PersonFactItem) {
        const catLabel = FACT_CATEGORY_META[fact.category]?.label || "社交备忘";
        const front = `[人脉常识] ${current.name} 的【${catLabel}】是什么？`;
        const back = `${fact.text}${fact.sourceRef ? `（出处：${fact.sourceRef}）` : ""}`;
        try {
            const pushed = await pushFlashcardSafely({
                front,
                back,
                deckName: "人脉常识",
                tags: ["人脉常识", current.name],
                sourceDocId: current.docId,
                callerProof: getContactsBridgeCallerProof(),
            });
            if (!pushed) {
                await copyPlainText(`Q: ${front}\nA: ${back}`);
            }
            flashcardToastId = fact.id;
            if (flashcardToastTimer) clearTimeout(flashcardToastTimer);
            flashcardToastTimer = setTimeout(() => { flashcardToastId = ""; }, 1800);
        } catch (err) {
            factsSaveError = `制作闪卡失败：${requestErrorMessage(err)}`;
        }
    }

    loadFacts();

    // ---- 互动备注模板（F09） ----
    const templatesSupported = $derived(Boolean(onListTemplates && onSaveTemplates));
    let templates: NoteTemplate[] = $state([]);
    let templateLoadError = $state("");
    let templateChoice = $state("");
    let templateManagerOpen = $state(false);

    async function loadTemplates() {
        if (!onListTemplates) return;
        templateLoadError = "";
        try {
            templates = await onListTemplates();
        } catch (error) {
            templates = [];
            templateLoadError = requestErrorMessage(error);
        }
    }
    loadTemplates();

    async function applyTemplate() {
        if (!templateChoice) return;
        const template = templates.find((item) => item.id === templateChoice);
        if (!template) return;
        if (noteText.trim() && !(await confirmDialog({ message: "应用模板将覆盖当前备注，继续吗？" }))) {
            templateChoice = "";
            return;
        }
        const aff = current.profile?.affiliations?.state === "known" ? current.profile.affiliations.value.work?.[0] : undefined;
        const lwAff = lightweightOrgs[0] ?? current.lightweightOrgs?.[0];
        const region = extractNormalizedRegion({ ...current, channels, locations: locationsState });
        const cityStr = region.city !== "未知" ? region.city : (region.province && region.province !== "未知" ? region.province : "");
        noteText = renderTemplate(template.content, {
            name: current.name,
            date: toLocalDateKey(new Date()),
            lastInteraction: insights?.timeline?.[0]?.localDate ?? "无",
            company: aff?.orgName || lwAff?.company || (current as any).company || "",
            title: aff?.title || lwAff?.title || "",
            city: cityStr,
        });
        const templateType = resolveTemplateType(template);
        if (templateType) setRecordType(templateType);
        recordDirection = resolveTemplateDirection(template);
        recorded = false;
        templateChoice = "";
        if (activeTab === "activity") {
            await focusActivityQuickNote();
        } else {
            await focusOverviewQuickNote();
        }
    }

    async function persistTemplates(list: NoteTemplate[], expected: readonly NoteTemplate[]): Promise<NoteTemplate[]> {
        const saved = await onSaveTemplates!(list, expected);
        templates = saved;
        return saved;
    }

    async function reloadTemplates(): Promise<NoteTemplate[]> {
        const latest = await onListTemplates!();
        templates = latest;
        templateLoadError = "";
        return latest;
    }

    const relatedPeople = $derived(
        resolveRelated(current, others),
    );
    const candidates = $derived(
        others.filter((item) => item.itemId !== current.itemId && !item.isSelf && !relatedPeople.some((related) => related.itemId === item.itemId)),
    );
    const recommendedTies = $derived.by<PersonTieRecommendation[]>(() => {
        if (!current.docId || others.length === 0) return [];
        return discoverPersonTies(current.docId, others, [], {
            knownCoAttendance: insights?.coAttendance,
            knownCommonOrgs: commonOrgs,
            minScore: 1,
            maxResults: 6,
        });
    });
    const kinshipPickerItems = $derived.by((): PickerItem[] =>
        others
            .filter((p) => p.docId && p.docId !== current.docId)
            .map((p) => ({
                id: p.docId,
                docId: p.docId,
                itemId: p.itemId,
                label: p.name,
                hint: [p.group, p.tags.slice(0, 2).join("·")].filter(Boolean).join(" · ") || undefined,
                keywords: buildContactSearchKeywords(p),
                person: p,
            })),
    );
    const orderedPeople = $derived(navigationOrder ?? others);
    const currentIndex = $derived(orderedPeople.findIndex((item) => item.itemId === current.itemId));
    const previousPerson = $derived(currentIndex > 0 ? orderedPeople[currentIndex - 1] : null);
    const nextPerson = $derived(currentIndex >= 0 && currentIndex < orderedPeople.length - 1 ? orderedPeople[currentIndex + 1] : null);
    const birthday = $derived(nextBirthday(current.birthday, current.isLunar, new Date(), Boolean(current.lunarLeap)));

    async function loadOthers() {
        if (!detailAlive) return;
        const request = ++othersRequest;
        othersLoading = true;
        othersError = "";
        const target = { docId: current.docId, itemId: current.itemId };
        try {
            const people = await listContacts(settings);
            if (!detailAlive || request !== othersRequest || current.docId !== target.docId || current.itemId !== target.itemId) return;
            others = people;
            const matches = people.filter((item) => item.docId === target.docId || item.itemId === target.itemId);
            if (matches.length === 1 && matches[0].docId === target.docId && matches[0].itemId === target.itemId) {
                if (current.avatar && !matches[0].avatar) matches[0].avatar = current.avatar;
                current = matches[0];
            }
            else othersError = "原人物的文档与行绑定已变化或不唯一，当前详情保留；请重新核对稳定文档 ID";
        } catch (error) {
            if (detailAlive && request === othersRequest && current.docId === target.docId && current.itemId === target.itemId) {
                othersError = requestErrorMessage(error);
            }
        } finally {
            if (detailAlive && request === othersRequest) othersLoading = false;
        }
    }

    loadOthers();

    function isRelationMutationReport(value: unknown): value is RelationMutationReport {
        return typeof value === "object" && value !== null && "fact" in value && "projections" in value;
    }

    function rememberRelationProjections(results: readonly RelationProjectionResult[]) {
        const merged = new Map(relationProjections.map((item) => [item.docId, item]));
        for (const result of results) merged.set(result.docId, result);
        relationProjections = [...merged.values()];
    }

    async function retryRelatedDocuments() {
        if (busy || !detailAlive) return;
        busy = true;
        errorText = "";
        try {
            const result = await retryRelationProjections(settings, pendingRelationProjections.map((item) => item.docId));
            if (!detailAlive) return;
            rememberRelationProjections(result);
            onChanged();
            await loadOthers();
        } catch (error) {
            if (detailAlive) errorText = requestErrorMessage(error);
        } finally {
            if (detailAlive) busy = false;
        }
    }

    async function mutate(action: () => Promise<unknown>, onFailure?: () => void) {
        if (busy) return;
        busy = true;
        errorText = "";
        try {
            const result = await action();
            if (!detailAlive) return;
            onChanged();
            const fresh = await refreshPerson(settings, current);
            if (!detailAlive) return;
            if (fresh) {
                if (current.avatar && !fresh.avatar) fresh.avatar = current.avatar;
                current = fresh;
            }
            if (isRelationMutationReport(result)) {
                rememberRelationProjections(result.projections);
                await loadOthers();
            }
        } catch (error) {
            if (detailAlive) {
                errorText = requestErrorMessage(error);
                onFailure?.();
            }
        } finally {
            if (detailAlive) busy = false;
        }
    }

    function mutateRelationAction(operation: "add" | "remove", other: ContactSummary): void {
        void mutate(async () => {
            const result = operation === "add"
                ? await addRelation(settings, current, other)
                : await removeRelation(settings, current, other);
            pendingRelationMutation = null;
            if (operation === "add") {
                // 标准库 v1.6.0：capsule 不承载动作按钮，撤销确认改由紧凑卡片承载
                lvNotify.card({
                    source: "小驴人脉",
                    message: `已建立与「${other.name}」的关联关系`,
                    level: "success",
                    duration: 5000,
                    actions: [
                        {
                            label: "撤销",
                            primary: true,
                            onClick: async () => {
                                try {
                                    await removeRelation(settings, current, other);
                                    await refreshAfterEdit();
                                    lvNotify.capsule({
                                        source: "小驴人脉",
                                        message: `已撤销与「${other.name}」的关联`,
                                        level: "info",
                                    });
                                } catch (err) {
                                    lvNotify.card({
                                        source: "小驴人脉",
                                        title: "撤销关系失败",
                                        message: `未能撤销关联关系：${err instanceof Error ? err.message : String(err)}`,
                                        level: "error",
                                    });
                                }
                            },
                        },
                    ],
                });
            } else {
                lvNotify.card({
                    source: "小驴人脉",
                    message: `已解除与「${other.name}」的关联关系`,
                    level: "info",
                    duration: 5000,
                    actions: [
                        {
                            label: "撤销",
                            primary: true,
                            onClick: async () => {
                                try {
                                    await addRelation(settings, current, other);
                                    await refreshAfterEdit();
                                    lvNotify.capsule({
                                        source: "小驴人脉",
                                        message: `已恢复与「${other.name}」的关联`,
                                        level: "success",
                                    });
                                } catch (err) {
                                    lvNotify.card({
                                        source: "小驴人脉",
                                        title: "撤销解除失败",
                                        message: `未能恢复关联关系：${err instanceof Error ? err.message : String(err)}`,
                                        level: "error",
                                    });
                                }
                            },
                        },
                    ],
                });
            }
            return result;
        }, () => { pendingRelationMutation = { operation, other }; });
    }

    function retryRelationMutation(): void {
        const pending = pendingRelationMutation;
        if (pending) mutateRelationAction(pending.operation, pending.other);
    }

    async function refreshAfterEdit() {
        const fresh = await refreshPerson(settings, current);
        if (fresh && detailAlive) {
            if (current.avatar && !fresh.avatar) fresh.avatar = current.avatar;
            current = fresh;
        }
        await loadChannels();
        await loadOthers();
        await loadInsights();
        syncDocProfileInBackground();
        onChanged();
    }

    // ---- E-32 会面谈资与备忘 ----
    const topicsSupported = $derived(Boolean(onLoadTopics));
    let topics = $state<import("../../domain/topics").PersonTopicItem[]>([]);
    let topicsLoading = $state(false);
    let topicsError = $state("");
    let newTopicText = $state("");
    let addingTopic = $state(false);
    let copiedTopicId = $state("");
    let pendingConvertedTopicId = $state("");
    let busyTopicId = $state("");

    async function loadTopics() {
        if (!onLoadTopics) return;
        const docId = current.docId;
        topicsLoading = true;
        topicsError = "";
        try {
            const list = await onLoadTopics(docId);
            if (detailAlive && current.docId === docId) topics = list;
        } catch (error) {
            if (detailAlive && current.docId === docId) topicsError = requestErrorMessage(error);
        } finally {
            if (detailAlive && current.docId === docId) topicsLoading = false;
        }
    }
    loadTopics();

    async function handleAddTopic() {
        if (!onAddTopic || addingTopic || !newTopicText.trim()) return;
        addingTopic = true;
        topicsError = "";
        try {
            const list = await onAddTopic(current.docId, newTopicText.trim());
            if (detailAlive) {
                topics = list;
                newTopicText = "";
                onChanged();
            }
        } catch (error) {
            if (detailAlive) topicsError = requestErrorMessage(error);
        } finally {
            if (detailAlive) addingTopic = false;
        }
    }

    async function handleRemoveTopic(topicId: string) {
        if (!onRemoveTopic || Boolean(busyTopicId)) return;
        busyTopicId = topicId;
        try {
            const list = await onRemoveTopic(current.docId, topicId);
            if (detailAlive) {
                topics = list;
                onChanged();
            }
        } catch (error) {
            if (detailAlive) topicsError = requestErrorMessage(error);
        } finally {
            busyTopicId = "";
        }
    }

    let copiedTopicTimer: ReturnType<typeof setTimeout> | null = null;
    async function handleCopyTopic(topic: import("../../domain/topics").PersonTopicItem) {
        try {
            await copyPlainText(topic.text);
            copiedTopicId = topic.id;
            if (copiedTopicTimer) clearTimeout(copiedTopicTimer);
            copiedTopicTimer = setTimeout(() => {
                if (copiedTopicId === topic.id) copiedTopicId = "";
            }, 1500);
        } catch (err) {
            topicsError = `复制失败：${requestErrorMessage(err)}`;
        }
    }

    async function handleConvertToInteraction(topic: import("../../domain/topics").PersonTopicItem) {
        if (noteText.trim() && noteText.trim() !== topic.text) {
            const ok = await confirmDialog({
                title: text("topicsConvertConfirmTitle", ""),
                message: text("topicsConvertConfirmMsg", ""),
                confirmLabel: text("topicsConvertConfirmBtn", ""),
                cancelLabel: text("topicsConvertCancelBtn", ""),
            });
            if (!ok) return;
        }
        noteText = topic.text;
        recorded = false;
        pendingConvertedTopicId = topic.id;
        await focusOverviewQuickNote();
    }

    let copiedField = $state<string>("");
    let copyFieldError = $state<string>("");
    let copiedFieldTimer: ReturnType<typeof setTimeout> | null = null;
    let copyFieldErrorTimer: ReturnType<typeof setTimeout> | null = null;

    // svelte-ignore state_referenced_locally
    let privacyMaskActive = $state(preferences?.privacyShieldEnabled ?? false);
    let revealSeconds = $state(0);
    let revealInterval: ReturnType<typeof setInterval> | null = null;
    let privacyUndoVisible = $state(false);
    let privacyUndoTimer: ReturnType<typeof setTimeout> | null = null;
    let privacyLongPressTimer: ReturnType<typeof setTimeout> | null = null;
    let privacyLongPressFired = false;
    let lastPreferencePrivacyShield: boolean | null = null;

    $effect(() => {
        if (preferences && typeof preferences.privacyShieldEnabled === "boolean") {
            if (lastPreferencePrivacyShield === preferences.privacyShieldEnabled) return;
            lastPreferencePrivacyShield = preferences.privacyShieldEnabled;
            privacyMaskActive = preferences.privacyShieldEnabled;
            revealSeconds = 0;
            if (revealInterval) {
                clearInterval(revealInterval);
                revealInterval = null;
            }
        }
    });

    let vcardCopied = $state(false);
    let vcardCopiedTimer: ReturnType<typeof setTimeout> | null = null;
    let generatingFlashcards = $state(false);
    let flashcardsDocInfo = $state<{ docId: string; hpath: string; count: number } | null>(null);
    let flashcardsError = $state("");

    async function handleGenerateFlashcards(): Promise<void> {
        if (!onCreateFlashcardsDoc || generatingFlashcards) return;
        generatingFlashcards = true;
        flashcardsError = "";
        try {
            const res = await onCreateFlashcardsDoc(current, facts, topics);
            if (detailAlive) {
                if (res) {
                    flashcardsDocInfo = res;
                } else {
                    flashcardsError = text("detailFlashcardsFailed", "");
                }
            }
        } catch (err) {
            if (detailAlive) {
                flashcardsError = isEncryptedNotebookError(err)
                    ? text("encryptedNotebookBlocked", "", { name: err.notebookName })
                    : requestErrorMessage(err);
            }
        } finally {
            if (detailAlive) generatingFlashcards = false;
        }
    }

    let vcfExported = $state(false);
    let vcfExportedTimer: ReturnType<typeof setTimeout> | null = null;

    function handleExportVcf(): void {
        const vcfText = exportSinglePersonVcf(current);
        const blob = new Blob([vcfText], { type: "text/vcard;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `${current.name.trim() || "联系人"}.vcf`;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        vcfExported = true;
        if (vcfExportedTimer) clearTimeout(vcfExportedTimer);
        vcfExportedTimer = setTimeout(() => { vcfExported = false; }, 1800);
    }

    async function handleCopyVcf(): Promise<void> {
        const vcfText = exportSinglePersonVcf(current);
        try {
            await copyPlainText(vcfText);
            vcardCopied = true;
            if (vcardCopiedTimer) clearTimeout(vcardCopiedTimer);
            vcardCopiedTimer = setTimeout(() => { vcardCopied = false; }, 1800);
        } catch (err) {
            console.warn("[LvContacts] 复制名片文本失败", err);
            copyFieldError = requestErrorMessage(err);
            if (copyFieldErrorTimer) clearTimeout(copyFieldErrorTimer);
            copyFieldErrorTimer = setTimeout(() => { copyFieldError = ""; }, 2500);
        }
    }

    function privacySnapshot(): PrivacyShieldSnapshot {
        return { active: privacyMaskActive, revealSeconds, undoVisible: privacyUndoVisible };
    }

    function clearPrivacyRevealTimer(): void {
        if (revealInterval) {
            clearInterval(revealInterval);
            revealInterval = null;
        }
    }

    function clearPrivacyLongPressTimer(): void {
        if (privacyLongPressTimer) {
            clearTimeout(privacyLongPressTimer);
            privacyLongPressTimer = null;
        }
    }

    function clearPrivacyUndoTimer(): void {
        if (privacyUndoTimer) {
            clearTimeout(privacyUndoTimer);
            privacyUndoTimer = null;
        }
    }

    function schedulePrivacyUndoAutoHide(): void {
        clearPrivacyUndoTimer();
        privacyUndoTimer = setTimeout(() => {
            privacyUndoTimer = null;
            privacyUndoVisible = false;
        }, PRIVACY_SHIELD_UNDO_MS);
    }

    function ensurePrivacyRevealInterval(): void {
        if (revealInterval) return;
        revealInterval = setInterval(() => {
            const next = privacyShieldAfterTick(privacySnapshot());
            revealSeconds = next.revealSeconds;
            if (revealSeconds <= 0) clearPrivacyRevealTimer();
        }, 1000);
    }

    /** 点击：关闭→开启遮挡；遮挡→显形 5 秒；显形倒计时内点击→立即重新掩盖（绝不整体关闭遮挡）。 */
    function togglePrivacyMask(): void {
        const next = privacyShieldAfterClick(privacySnapshot());
        privacyMaskActive = next.active;
        revealSeconds = next.revealSeconds;
        privacyUndoVisible = next.undoVisible;
        if (next.revealSeconds > 0) ensurePrivacyRevealInterval();
        else clearPrivacyRevealTimer();
        if (!next.undoVisible) clearPrivacyUndoTimer();
    }

    function startPrivacyLongPress(): void {
        clearPrivacyLongPressTimer();
        privacyLongPressFired = false;
        privacyLongPressTimer = setTimeout(() => {
            privacyLongPressTimer = null;
            privacyLongPressFired = true;
            const next = privacyShieldAfterLongPress(privacySnapshot());
            privacyMaskActive = next.active;
            revealSeconds = next.revealSeconds;
            privacyUndoVisible = next.undoVisible;
            clearPrivacyRevealTimer();
            if (next.undoVisible) schedulePrivacyUndoAutoHide();
            else clearPrivacyUndoTimer();
        }, PRIVACY_SHIELD_LONG_PRESS_MS);
    }

    function handlePrivacyPointerDown(event: PointerEvent): void {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        startPrivacyLongPress();
    }

    function handlePrivacyPointerUp(): void {
        clearPrivacyLongPressTimer();
        if (privacyLongPressFired) {
            setTimeout(() => { privacyLongPressFired = false; }, 0);
        }
    }

    function handlePrivacyClick(): void {
        if (privacyLongPressFired) {
            privacyLongPressFired = false;
            return;
        }
        togglePrivacyMask();
    }

    function handlePrivacyKeyDown(event: KeyboardEvent): void {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        if (event.repeat) return;
        startPrivacyLongPress();
    }

    function handlePrivacyKeyUp(event: KeyboardEvent): void {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        clearPrivacyLongPressTimer();
        if (privacyLongPressFired) {
            privacyLongPressFired = false;
            return;
        }
        togglePrivacyMask();
    }

    function handlePrivacyKeyBlur(): void {
        clearPrivacyLongPressTimer();
        privacyLongPressFired = false;
    }

    function undoPrivacyMaskDisable(): void {
        const next = privacyShieldAfterUndo(privacySnapshot());
        privacyMaskActive = next.active;
        revealSeconds = next.revealSeconds;
        privacyUndoVisible = next.undoVisible;
        clearPrivacyUndoTimer();
        clearPrivacyRevealTimer();
    }

    async function handleCopyField(value: string, fieldKey: string) {
        if (!value) return;
        try {
            await copyPlainText(value);
            copiedField = fieldKey;
            copyFieldError = "";
            if (copiedFieldTimer) clearTimeout(copiedFieldTimer);
            copiedFieldTimer = setTimeout(() => {
                if (copiedField === fieldKey) copiedField = "";
            }, 1800);
        } catch (err) {
            copyFieldError = requestErrorMessage(err);
            if (copyFieldErrorTimer) clearTimeout(copyFieldErrorTimer);
            copyFieldErrorTimer = setTimeout(() => {
                copyFieldError = "";
            }, 2500);
        }
    }

    // ---- E-14 & Wave 2 人物详情各区块折叠偏好与智能排序 ----
    let localCollapsed = $state<DetailCollapsedSections>({});
    let localAutoSort = $state(untrack(() => preferences?.autoSortPopulatedSections ?? true));
    let moreRecordsOpen = $state(false);
    let pulsedRecordSection = $state<RecordGroupKey | "note" | "channels" | "career" | "dates" | "">("");
    let pulseSectionTimer: ReturnType<typeof setTimeout> | null = null;

    $effect(() => {
        localCollapsed = { ...(collapsedSections ?? {}) };
    });
    $effect(() => {
        if (preferences && typeof preferences.autoSortPopulatedSections === "boolean") {
            localAutoSort = preferences.autoSortPopulatedSections;
        }
    });
    onDestroy(() => {
        if (pulseSectionTimer) clearTimeout(pulseSectionTimer);
    });

    function isRecordGroupOpen(key: RecordGroupKey, hasContent: boolean): boolean {
        const stored = localCollapsed[key];
        if (typeof stored === "boolean") return !stored;
        if (key === "assets" && typeof localCollapsed.advanced === "boolean") {
            return !localCollapsed.advanced;
        }
        return hasContent;
    }

    function toggleRecordGroup(key: RecordGroupKey, hasContent: boolean): void {
        const currentlyOpen = isRecordGroupOpen(key, hasContent);
        const nextCollapsed = currentlyOpen;
        localCollapsed = { ...localCollapsed, [key]: nextCollapsed };
        onToggleSection?.(key, nextCollapsed);
    }

    async function toggleAutoSortPreference(): Promise<void> {
        const next = !localAutoSort;
        localAutoSort = next;
        if (preferences && onPreferencesChange) {
            try {
                await onPreferencesChange({ ...preferences, autoSortPopulatedSections: next });
            } catch {}
        }
    }

    async function jumpToChannelsSection(): Promise<void> {
        pulsedRecordSection = "channels";
        if (pulseSectionTimer) clearTimeout(pulseSectionTimer);
        pulseSectionTimer = setTimeout(() => {
            if (detailAlive && pulsedRecordSection === "channels") pulsedRecordSection = "";
        }, 1200);
        await tick();
        const el = detailRootEl?.querySelector<HTMLElement>("#lvct-rec-channels");
        const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
        el?.scrollIntoView?.({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
    }

    /** 概览「联系方式」编辑图标：切到完整档案并直达联系方式区；无条目时直接展开手机号输入表单。 */
    async function openChannelsEditor(): Promise<void> {
        activateModule("channels");
        await selectTab("records");
        await jumpToChannelsSection();
        if (channels.length === 0 && !addingChannel && !channelsReadFailed) {
            openAddChannel("phone");
        }
    }

    async function jumpToRecordSection(target: "note" | "career" | "dates" | RecordGroupKey): Promise<void> {
        if (target === "identity" || target === "memory" || target === "social" || target === "assets") {
            moreRecordsOpen = true;
            localCollapsed = { ...localCollapsed, [target]: false };
            onToggleSection?.(target, false);
        }
        pulsedRecordSection = target;
        if (pulseSectionTimer) clearTimeout(pulseSectionTimer);
        pulseSectionTimer = setTimeout(() => {
            if (detailAlive && pulsedRecordSection === target) pulsedRecordSection = "";
        }, 1200);
        await tick();
        const el = detailRootEl?.querySelector<HTMLElement>(`#lvct-rec-${target}`);
        const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
        el?.scrollIntoView?.({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
    }

    // ---- E-26 礼物点子与偏好清单 ----
    const giftIdeasSupported = $derived(Boolean(onLoadGiftIdeas));
    let giftIdeas = $state<GiftIdeaItem[]>([]);
    let giftIdeasLoading = $state(false);
    let giftIdeasError = $state("");
    let newGiftTitle = $state("");
    let newGiftType = $state<GiftIdeaType>("idea");
    let newGiftPrice = $state<string | number>("");
    let newGiftOccasion = $state("");
    let addingGift = $state(false);
    let busyGiftId = $state("");

    async function loadGiftIdeas() {
        if (!onLoadGiftIdeas) return;
        const docId = current.docId;
        giftIdeasLoading = true;
        giftIdeasError = "";
        try {
            const list = await onLoadGiftIdeas(docId);
            if (detailAlive && current.docId === docId) giftIdeas = list;
        } catch (error) {
            if (detailAlive && current.docId === docId) giftIdeasError = requestErrorMessage(error);
        } finally {
            if (detailAlive && current.docId === docId) giftIdeasLoading = false;
        }
    }
    loadGiftIdeas();

    async function handleAddGiftIdea() {
        if (!onAddGiftIdea || addingGift || !newGiftTitle.trim()) return;
        addingGift = true;
        giftIdeasError = "";
        try {
            const rawPrice = typeof newGiftPrice === "number" ? newGiftPrice : newGiftPrice.trim() ? Number(newGiftPrice.trim()) : undefined;
            const item: GiftIdeaItem = {
                id: newGiftIdeaId(),
                personDocId: current.docId,
                type: newGiftType,
                status: "idea",
                title: newGiftTitle.trim(),
                priceEstimate: typeof rawPrice === "number" && Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : undefined,
                targetOccasion: newGiftOccasion.trim() || undefined,
                createdAt: Date.now(),
                updatedAt: Date.now(),
            };
            const list = await onAddGiftIdea(item);
            if (detailAlive) {
                giftIdeas = list;
                newGiftTitle = "";
                newGiftPrice = "";
                newGiftOccasion = "";
                onChanged();
            }
        } catch (error) {
            if (detailAlive) giftIdeasError = requestErrorMessage(error);
        } finally {
            if (detailAlive) addingGift = false;
        }
    }

    async function handleToggleGiftStatus(item: GiftIdeaItem) {
        if (!onUpdateGiftIdea || Boolean(busyGiftId)) return;
        busyGiftId = item.id;
        const nextStatus: GiftIdeaStatus = item.status === "idea" ? "purchased" : item.status === "purchased" ? "given" : "idea";
        try {
            const list = await onUpdateGiftIdea(current.docId, item.id, { status: nextStatus });
            if (detailAlive) {
                giftIdeas = list;
                onChanged();
            }
        } catch (error) {
            if (detailAlive) giftIdeasError = requestErrorMessage(error);
        } finally {
            busyGiftId = "";
        }
    }

    let convertedGiftIds = $state<string[]>([]);
    let exchangeReloadKey = $state(0);

    async function handleConvertGiftToExchange(item: GiftIdeaItem) {
        if (!onCreateExchange || Boolean(busyGiftId) || convertedGiftIds.includes(item.id)) return;
        busyGiftId = item.id;
        giftIdeasError = "";
        const todayStr = toLocalDateKey(new Date());
        const exchange = convertGiftIdeaToExchange(item, todayStr);
        try {
            await onCreateExchange({
                requestId: newExchangeRequestId(),
                personDocId: exchange.personDocId,
                kind: exchange.kind,
                direction: exchange.direction,
                description: exchange.description,
                amount: exchange.amount,
                currency: exchange.currency,
                occurredOn: exchange.occurredOn,
                dueOn: exchange.dueOn,
                note: exchange.note,
            });
            if (item.status !== "given" && onUpdateGiftIdea) {
                const updated = await onUpdateGiftIdea(current.docId, item.id, { status: "given" });
                if (detailAlive) giftIdeas = updated;
            }
            if (detailAlive) {
                convertedGiftIds = [...convertedGiftIds, item.id];
                exchangeReloadKey += 1;
            }
            onChanged();
        } catch (error) {
            if (detailAlive) giftIdeasError = requestErrorMessage(error);
        } finally {
            busyGiftId = "";
        }
    }

    async function handleRemoveGiftIdea(ideaId: string) {
        if (!onRemoveGiftIdea || Boolean(busyGiftId)) return;
        busyGiftId = ideaId;
        try {
            const list = await onRemoveGiftIdea(current.docId, ideaId);
            if (detailAlive) {
                giftIdeas = list;
                onChanged();
            }
        } catch (error) {
            if (detailAlive) giftIdeasError = requestErrorMessage(error);
        } finally {
            busyGiftId = "";
        }
    }

    // ---- E-36 重要日期与周年纪念日 ----
    const anniversariesSupported = $derived(Boolean(onLoadAnniversaries));
    let anniversaries = $state<AnniversaryItem[]>([]);
    let anniversariesLoading = $state(false);
    let anniversariesError = $state("");
    let newAnnivTitle = $state("");
    let newAnnivCategory = $state<AnniversaryCategory>("wedding");
    let newAnnivDate = $state(toLocalDateKey(new Date()));
    let newAnnivLunar = $state(false);
    let newAnnivLunarLeap = $state(false);
    let newAnnivOffsets = $state<number[]>([30, 14, 7, 1]);
    let addingAnniv = $state(false);
    let busyAnnivId = $state("");
    let editingAnnivId = $state("");
    let editAnnivTitle = $state("");
    let editAnnivCategory = $state<AnniversaryCategory>("wedding");
    let editAnnivDate = $state("");
    let editAnnivLunar = $state(false);
    let editAnnivLunarLeap = $state(false);
    let editAnnivOffsets = $state<number[]>([]);

    async function loadAnniversaries() {
        if (!onLoadAnniversaries) return;
        const docId = current.docId;
        anniversariesLoading = true;
        anniversariesError = "";
        try {
            const list = await onLoadAnniversaries(docId);
            if (detailAlive && current.docId === docId) anniversaries = list;
        } catch (error) {
            if (detailAlive && current.docId === docId) anniversariesError = requestErrorMessage(error);
        } finally {
            if (detailAlive && current.docId === docId) anniversariesLoading = false;
        }
    }
    loadAnniversaries();

    async function handleAddAnniversary() {
        if (!onAddAnniversary || addingAnniv || !newAnnivTitle.trim()) return;
        addingAnniv = true;
        anniversariesError = "";
        try {
            const offsets = newAnnivOffsets.length ? [...newAnnivOffsets] : [7];
            const item: AnniversaryItem = {
                id: newAnniversaryId(),
                personDocId: current.docId,
                title: newAnnivTitle.trim(),
                category: newAnnivCategory,
                date: newAnnivDate,
                isLunar: newAnnivLunar,
                ...(newAnnivLunar && newAnnivLunarLeap ? { lunarLeap: true } : {}),
                remindDaysBefore: Math.max(...offsets),
                remindOffsets: offsets.sort((a, b) => b - a),
                createdAt: Date.now(),
                updatedAt: Date.now(),
            };
            const list = await onAddAnniversary(item);
            if (detailAlive) {
                anniversaries = list;
                newAnnivTitle = "";
                newAnnivLunarLeap = false;
                newAnnivOffsets = [...DEFAULT_ANNIVERSARY_REMIND_OFFSETS];
                onChanged();
                syncDocProfileInBackground();
            }
        } catch (error) {
            if (detailAlive) anniversariesError = requestErrorMessage(error);
        } finally {
            if (detailAlive) addingAnniv = false;
        }
    }

    function toggleAnnivOffset(target: "new" | "edit", offset: number): void {
        const list = target === "new" ? newAnnivOffsets : editAnnivOffsets;
        const next = list.includes(offset) ? list.filter((value) => value !== offset) : [...list, offset];
        const sorted = [...new Set(next)].sort((a, b) => b - a);
        if (target === "new") newAnnivOffsets = sorted;
        else editAnnivOffsets = sorted;
    }

    function startEditAnniversary(anniv: AnniversaryItem): void {
        editingAnnivId = anniv.id;
        editAnnivTitle = anniv.title;
        editAnnivCategory = anniv.category;
        editAnnivDate = anniv.date;
        editAnnivLunar = anniv.isLunar;
        editAnnivLunarLeap = anniv.lunarLeap === true;
        editAnnivOffsets = anniversaryRemindOffsets(anniv);
    }

    function cancelEditAnniversary(): void {
        editingAnnivId = "";
        editAnnivTitle = "";
        editAnnivOffsets = [];
    }

    async function handleSaveAnniversaryEdit(): Promise<void> {
        if (!onUpdateAnniversary || !editingAnnivId || Boolean(busyAnnivId) || !editAnnivTitle.trim()) return;
        const id = editingAnnivId;
        busyAnnivId = id;
        anniversariesError = "";
        try {
            const offsets = editAnnivOffsets.length ? [...editAnnivOffsets].sort((a, b) => b - a) : [7];
            const list = await onUpdateAnniversary(current.docId, id, {
                title: editAnnivTitle.trim(),
                category: editAnnivCategory,
                date: editAnnivDate,
                isLunar: editAnnivLunar,
                ...(editAnnivLunar && editAnnivLunarLeap ? { lunarLeap: true } : { lunarLeap: false }),
                remindDaysBefore: Math.max(...offsets),
                remindOffsets: offsets,
            });
            if (detailAlive) {
                anniversaries = list;
                cancelEditAnniversary();
                onChanged();
                syncDocProfileInBackground();
            }
        } catch (error) {
            if (detailAlive) anniversariesError = requestErrorMessage(error);
        } finally {
            busyAnnivId = "";
        }
    }

    async function handleRemoveAnniversary(annivId: string) {
        if (!onRemoveAnniversary || Boolean(busyAnnivId)) return;
        const target = anniversaries.find((item) => item.id === annivId);
        const confirmed = await confirmDialog({
            title: text("personDeleteAnniversaryTitle", "删除纪念日"),
            message: text("personDeleteAnniversaryMsg", "确定删除纪念日「{title}」吗？删除后无法自动恢复。", { title: target?.title || "" }),
            confirmLabel: text("common.delete", "删除"),
            cancelLabel: text("common.cancel", "取消"),
            danger: true,
        });
        if (!confirmed) return;
        busyAnnivId = annivId;
        try {
            const list = await onRemoveAnniversary(current.docId, annivId);
            if (detailAlive) {
                anniversaries = list;
                onChanged();
                syncDocProfileInBackground();
            }
        } catch (error) {
            if (detailAlive) anniversariesError = requestErrorMessage(error);
        } finally {
            busyAnnivId = "";
        }
    }

    async function handleToggleAnnivRemind(anniv: AnniversaryItem) {
        if (!onUpdateAnniversary || Boolean(busyAnnivId)) return;
        busyAnnivId = anniv.id;
        const nextDisabled = !anniv.remindDisabled;
        try {
            const list = await onUpdateAnniversary(current.docId, anniv.id, { remindDisabled: nextDisabled });
            if (detailAlive) {
                anniversaries = list;
                onChanged();
                syncDocProfileInBackground();
            }
        } catch (error) {
            if (detailAlive) anniversariesError = requestErrorMessage(error);
        } finally {
            busyAnnivId = "";
        }
    }

    function handleExportIcs() {
        if (!onExportAnniversariesIcs) return;
        const res = onExportAnniversariesIcs(current, anniversaries);
        const blob = new Blob([res.content], { type: "text/calendar;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = res.filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
    }

    // ---- E-37 协作项目与主题 ----
    const projectsSupported = $derived(Boolean(onLoadProjects));
    let projects = $state<PersonProjectItem[]>([]);
    let projectsLoading = $state(false);
    let projectsError = $state("");
    let newProjTitle = $state("");
    let newProjRole = $state("");
    let newProjDocId = $state("");
    let addingProj = $state(false);
    let busyProjectId = $state("");
    let projectDocQuery = $state("");
    let projectDocHits = $state<DocumentSearchHit[]>([]);
    let projectDocSearching = $state(false);
    let projectDocSearchError = $state("");
    let projectDocSearchSeq = 0;
    let projectDocTimer: ReturnType<typeof setTimeout> | null = null;
    let selectedProjectDoc = $state<DocumentSearchHit | null>(null);

    function handleProjectDocInput(value: string): void {
        projectDocQuery = value;
        if (projectDocTimer) clearTimeout(projectDocTimer);
        if (!value.trim()) {
            projectDocHits = [];
            projectDocSearchError = "";
            projectDocSearching = false;
            return;
        }
        projectDocTimer = setTimeout(() => void runProjectDocSearch(value), 220);
    }

    async function runProjectDocSearch(query: string): Promise<void> {
        const seq = ++projectDocSearchSeq;
        projectDocSearching = true;
        projectDocSearchError = "";
        try {
            const hits = await searchDocuments(query.trim(), 8);
            if (seq === projectDocSearchSeq && detailAlive) projectDocHits = hits;
        } catch (err) {
            if (seq === projectDocSearchSeq && detailAlive) {
                projectDocHits = [];
                projectDocSearchError = requestErrorMessage(err);
            }
        } finally {
            if (seq === projectDocSearchSeq && detailAlive) projectDocSearching = false;
        }
    }

    function selectProjectDoc(hit: DocumentSearchHit): void {
        selectedProjectDoc = hit;
        newProjDocId = hit.id;
        projectDocQuery = hit.content;
        projectDocHits = [];
        projectDocSearchError = "";
    }

    function clearProjectDoc(): void {
        selectedProjectDoc = null;
        newProjDocId = "";
        projectDocQuery = "";
        projectDocHits = [];
        projectDocSearchError = "";
    }

    async function loadProjects() {
        if (!onLoadProjects) return;
        const docId = current.docId;
        projectsLoading = true;
        projectsError = "";
        try {
            const list = await onLoadProjects(docId);
            if (detailAlive && current.docId === docId) projects = list;
        } catch (error) {
            if (detailAlive && current.docId === docId) projectsError = requestErrorMessage(error);
        } finally {
            if (detailAlive && current.docId === docId) projectsLoading = false;
        }
    }
    loadProjects();

    async function handleAddProject() {
        if (!onAddProject || addingProj || !newProjTitle.trim()) return;
        addingProj = true;
        projectsError = "";
        try {
            const item: PersonProjectItem = {
                id: newProjectId(),
                personDocId: current.docId,
                title: newProjTitle.trim(),
                docId: selectedProjectDoc?.id || newProjDocId.trim() || undefined,
                status: "active",
                role: newProjRole.trim() || undefined,
                createdAt: Date.now(),
                updatedAt: Date.now(),
            };
            const list = await onAddProject(item);
            if (detailAlive) {
                projects = list;
                newProjTitle = "";
                newProjRole = "";
                newProjDocId = "";
                selectedProjectDoc = null;
                projectDocQuery = "";
                projectDocHits = [];
                onChanged();
            }
        } catch (error) {
            if (detailAlive) projectsError = requestErrorMessage(error);
        } finally {
            if (detailAlive) addingProj = false;
        }
    }

    async function handleRemoveProject(projectId: string) {
        if (!onRemoveProject || Boolean(busyProjectId)) return;
        const target = projects.find((item) => item.id === projectId);
        const confirmed = await confirmDialog({
            title: text("personDeleteProjectTitle", "删除协作项目"),
            message: text("personDeleteProjectMsg", "确定删除协作项目「{title}」吗？删除后无法自动恢复。", { title: target?.title || "" }),
            confirmLabel: text("common.delete", "删除"),
            cancelLabel: text("common.cancel", "取消"),
            danger: true,
        });
        if (!confirmed) return;
        busyProjectId = projectId;
        try {
            const list = await onRemoveProject(current.docId, projectId);
            if (detailAlive) {
                projects = list;
                onChanged();
            }
        } catch (error) {
            if (detailAlive) projectsError = requestErrorMessage(error);
        } finally {
            busyProjectId = "";
        }
    }

    async function handleToggleProjectStatus(proj: PersonProjectItem) {
        if (!onUpdateProject || Boolean(busyProjectId)) return;
        busyProjectId = proj.id;
        const nextStatus = getNextProjectStatus(proj.status);
        try {
            const list = await onUpdateProject(current.docId, proj.id, { status: nextStatus });
            if (detailAlive) {
                projects = list;
                onChanged();
            }
        } catch (error) {
            if (detailAlive) projectsError = requestErrorMessage(error);
        } finally {
            busyProjectId = "";
        }
    }

    // ---- 会面简报导出（F11） ----
    let briefingExportOpen = $state(false);
    let briefingLimit = $state(10);
    let briefingGeneratedAt = $state("");
    let briefingCopied = $state(false);
    let briefingCopying = $state(false);
    let briefingCopyTimer: ReturnType<typeof setTimeout> | null = null;
    let briefingDocBusy = $state(false);
    let briefingDocCreated = $state<{ docId: string; hpath: string } | null>(null);
    let briefingDocError = $state("");
    let cardModalOpen = $state(false);
    let siyuanRefCopied = $state(false);
    let siyuanRefTimer: ReturnType<typeof setTimeout> | null = null;
    let siyuanUriCopied = $state(false);
    let siyuanUriTimer: ReturnType<typeof setTimeout> | null = null;
    let timelineCopied = $state(false);
    let timelineCopyTimer: ReturnType<typeof setTimeout> | null = null;

    async function copyTimelineMarkdown() {
        if (filteredTimeline.length === 0) return;
        const lines = [`## 与 ${current.name} 的往来记录`, ""];
        for (const item of filteredTimeline) {
            const typeLabel = interactionTypeLabel(item.type, item.direction);
            const icon = INTERACTION_TYPE_LABELS[item.type]?.icon ?? "📝";
            const noteStr = item.note ? `：${item.note}` : "";
            lines.push(`- ${item.localDate} ${icon} ${typeLabel}${noteStr}`);
        }
        try {
            await copyPlainText(lines.join("\n"));
            timelineCopied = true;
            if (timelineCopyTimer) clearTimeout(timelineCopyTimer);
            timelineCopyTimer = setTimeout(() => {
                timelineCopied = false;
            }, 1500);
        } catch (err) {
            errorText = `复制失败：${requestErrorMessage(err)}`;
        }
    }

    let convertedBlockIds = $state<string[]>([]);
    let activityComposerRef: { focusInput?: () => void } | undefined = $state();

    async function scrollToRecordSection() {
        if (activeTab === "activity") {
            await focusActivityQuickNote();
            return;
        }
        if (await selectTab("activity")) {
            await tick();
            activityComposerRef?.focusInput?.();
        }
    }
    const allConvertedBlockIds = $derived.by(() => {
        const ids = new Set<string>(convertedBlockIds);
        if (insights?.timeline) {
            for (const item of insights.timeline) {
                if (item.externalRef?.startsWith("block:")) {
                    ids.add(item.externalRef.slice("block:".length));
                }
            }
        }
        return ids;
    });

    let backlinkQuery = $state("");
    let backlinkFilterKind = $state<"all" | "link" | "mention">("all");

    const filteredBacklinks = $derived.by(() => {
        if (!insights?.backlinks) return [];
        let list = insights.backlinks;
        if (backlinkFilterKind !== "all") {
            list = list.filter((item) => item.kind === backlinkFilterKind);
        }
        const q = backlinkQuery.trim().toLowerCase();
        if (q) {
            list = list.filter((item) =>
                item.content.toLowerCase().includes(q) ||
                item.docTitle.toLowerCase().includes(q) ||
                item.date.includes(q),
            );
        }
        return list;
    });

    const backlinkMonthGroups = $derived.by(() => {
        const list = filteredBacklinks.map((bItem) => {
            const timeInfo = parseBacklinkOccurredTime(bItem);
            return {
                ...bItem,
                timeInfo,
                localDate: timeInfo.localDate,
            };
        });
        return groupByMonth(list);
    });

    let copiedBlockUriId = $state("");
    let copiedBlockUriTimer: ReturnType<typeof setTimeout> | null = null;

    async function copyBlockUri(blockId: string, event?: MouseEvent) {
        if (!blockId) return;
        const uri = `siyuan://blocks/${blockId}`;
        if (event?.ctrlKey || event?.metaKey) {
            await handleOpenPersonDoc(blockId);
            return;
        }
        try {
            await copyPlainText(uri);
            copiedBlockUriId = blockId;
            if (copiedBlockUriTimer) clearTimeout(copiedBlockUriTimer);
            copiedBlockUriTimer = setTimeout(() => {
                if (copiedBlockUriId === blockId) copiedBlockUriId = "";
            }, 1500);
        } catch (err) {
            errorText = `复制块链接失败：${requestErrorMessage(err)}`;
        }
    }

    let backlinkSummaryCopied = $state(false);
    let backlinkSummaryTimer: ReturnType<typeof setTimeout> | null = null;

    async function copyBacklinkSummaryMarkdown() {
        if (!filteredBacklinks.length) return;
        const lines = [`## 关于 ${current.name} 的笔记反链与提及（共 ${filteredBacklinks.length} 条）`, ""];
        for (const b of filteredBacklinks) {
            const timeInfo = parseBacklinkOccurredTime(b);
            const kindTag = b.kind === "mention" ? "💡 提及" : "🔗 双链";
            lines.push(`- ${timeInfo.localDate} ${kindTag} 📝 《${b.docTitle}》：${b.content}`);
        }
        try {
            await copyPlainText(lines.join("\n"));
            backlinkSummaryCopied = true;
            if (backlinkSummaryTimer) clearTimeout(backlinkSummaryTimer);
            backlinkSummaryTimer = setTimeout(() => {
                backlinkSummaryCopied = false;
            }, 1500);
        } catch (err) {
            errorText = `复制反链摘要失败：${requestErrorMessage(err)}`;
        }
    }

    interface EditingBacklinkDraft {
        blockId: string;
        date: string;
        type: InteractionType;
        note: string;
        originalItem: import("../../services/insights").BacklinkMentionItem;
    }
    let editingBacklink = $state<EditingBacklinkDraft | null>(null);
    let batchConverting = $state(false);
    let backlinksCollapsed = $state(false);
    let expandedBacklinkIds = $state<string[]>([]);
    let overflowingBacklinkIds = $state<string[]>([]);

    function isBacklinkExpanded(id: string): boolean {
        return expandedBacklinkIds.includes(id);
    }

    function toggleBacklinkCard(id: string): void {
        expandedBacklinkIds = toggleBacklinkExpanded(expandedBacklinkIds, id);
    }

    /** 反链正文限高：超过 CSS 阈值才显示展开按钮；ResizeObserver 兜住宽度变化。 */
    function backlinkClamp(node: HTMLElement, id: string) {
        const sync = () => {
            const raw = getComputedStyle(node).getPropertyValue("--lvct-backlink-clamp-h").trim();
            const limit = Number.parseFloat(raw) || 200;
            const over = isBacklinkOverflow(node.scrollHeight, limit);
            const known = overflowingBacklinkIds.includes(id);
            if (over !== known) {
                overflowingBacklinkIds = over
                    ? [...overflowingBacklinkIds, id]
                    : overflowingBacklinkIds.filter((item) => item !== id);
            }
        };
        const timer = setTimeout(sync, 0);
        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
        observer?.observe(node);
        return {
            update() { sync(); },
            destroy() {
                clearTimeout(timer);
                observer?.disconnect();
            },
        };
    }

    function startEditBacklink(item: import("../../services/insights").BacklinkMentionItem) {
        if (editingBacklink?.blockId === item.blockId) {
            editingBacklink = null;
            return;
        }
        const timeInfo = parseBacklinkOccurredTime(item);
        const note = cleanInteractionNote(item.content, item.docTitle);
        const type = inferInteractionType(item.content);
        editingBacklink = {
            blockId: item.blockId,
            date: timeInfo.localDate,
            type,
            note,
            originalItem: item,
        };
    }

    async function commitEditBacklink() {
        const draft = editingBacklink;
        if (!draft || busy) return;
        const item = draft.originalItem;
        const targetDate = draft.date || toLocalDateKey();
        const occurredAt = new Date(`${targetDate}T12:00:00`).getTime();
        busy = true;
        try {
            await onRecord(current.docId, draft.note.trim() || undefined, draft.type, {
                occurredAt,
                source: "diary",
                externalRef: `block:${item.blockId}`,
                skipDailyNoteSync: true,
            });
            convertedBlockIds = [...convertedBlockIds, item.blockId];
            editingBacklink = null;
            await loadInsights();
            onChanged();
            syncDocProfileInBackground();
        } catch (err) {
            console.warn("[LvContacts] 反链微调转互动未完成", err);
            if (detailAlive) insightsError = requestErrorMessage(err);
        } finally {
            busy = false;
        }
    }

    async function convertAllBacklinks() {
        if (!insights?.backlinks || busy || batchConverting) return;
        const unconverted = insights.backlinks.filter((item) => !allConvertedBlockIds.has(item.blockId));
        if (unconverted.length === 0) return;
        batchConverting = true;
        busy = true;
        const newlyConverted: string[] = [];
        try {
            for (const item of unconverted) {
                const timeInfo = parseBacklinkOccurredTime(item);
                const note = cleanInteractionNote(item.content, item.docTitle);
                const type = inferInteractionType(item.content);
                await onRecord(current.docId, note, type, {
                    occurredAt: timeInfo.occurredAt,
                    source: "diary",
                    externalRef: `block:${item.blockId}`,
                    skipDocSync: true,
                    skipDailyNoteSync: true,
                });
                newlyConverted.push(item.blockId);
            }
            convertedBlockIds = [...convertedBlockIds, ...newlyConverted];
            await loadInsights();
            onChanged();
            syncDocProfileInBackground();
        } catch (err) {
            console.warn("[LvContacts] 批量反链转互动未完成", err);
            if (detailAlive) insightsError = requestErrorMessage(err);
        } finally {
            busy = false;
            batchConverting = false;
        }
    }

    async function convertBacklinkToInteraction(item: import("../../services/insights").BacklinkMentionItem) {
        if (!item || busy || allConvertedBlockIds.has(item.blockId)) return;
        const timeInfo = parseBacklinkOccurredTime(item);
        const note = cleanInteractionNote(item.content, item.docTitle);
        const type = inferInteractionType(item.content);
        busy = true;
        try {
            await onRecord(current.docId, note, type, {
                occurredAt: timeInfo.occurredAt,
                source: "diary",
                externalRef: `block:${item.blockId}`,
                skipDailyNoteSync: true,
            });
            convertedBlockIds = [...convertedBlockIds, item.blockId];
            await loadInsights();
            onChanged();
            syncDocProfileInBackground();
        } catch (err) {
            console.warn("[LvContacts] 反链转互动未完成", err);
            if (detailAlive) insightsError = requestErrorMessage(err);
        } finally {
            busy = false;
        }
    }

    let docSynced = $state(false);
    let docSyncTimer: ReturnType<typeof setTimeout> | null = null;
    let docSyncing = $state(false);
    const DOC_SYNC_WARN_THROTTLE_MS = 30_000;
    let docSyncWarnAt = 0;

    /** 后台同步档案到正文失败时给出可重试的明确警告，30s 内只提示一次，避免批量操作刷屏。 */
    function notifyDocSyncFailure(error: unknown): void {
        const now = Date.now();
        if (now - docSyncWarnAt < DOC_SYNC_WARN_THROTTLE_MS) return;
        docSyncWarnAt = now;
        lvNotify.card({
            source: "小驴人脉",
            title: "档案未同步到正文",
            message: `界面已保存，但人物文档（.sy）档案未更新：${requestErrorMessage(error)}。可点击「重试同步」再次写入正文。`,
            level: "warn",
            duration: 8000,
            actions: [
                {
                    label: "重试同步",
                    primary: true,
                    onClick: () => { void handleSyncDocProfile(); },
                },
            ],
        });
    }

    function syncDocProfileInBackground(): void {
        if (!onSyncDocProfile || !current?.docId) return;
        // 与后台镜像共用同一单飞调度器：800ms 去抖 + 同文档合并，避免前后台双发全量同步。
        if (onScheduleDocSync) {
            onScheduleDocSync(current.docId, 800);
            return;
        }
        void onSyncDocProfile(current).catch((err: unknown) => notifyDocSyncFailure(err));
    }

    async function handleSyncDocProfile(forceAdoptHash = false) {
        if (!onSyncDocProfile || !current?.docId || docSyncing) return;
        docSyncing = true;
        copyFieldError = "";
        try {
            await onSyncDocProfile(current, forceAdoptHash ? { forceAdoptHash: true } : undefined);
            docSynced = true;
            if (docSyncTimer) clearTimeout(docSyncTimer);
            docSyncTimer = setTimeout(() => {
                docSynced = false;
            }, 2000);
        } catch (err) {
            const unverifiable = !forceAdoptHash && err instanceof Error
                && err.name === "ManagedSectionUserEditError"
                && /缺少可核验的管理哈希|unverifiable/.test(err.message);
            if (unverifiable) {
                lvNotify.card({
                    source: "小驴人脉",
                    title: "受控区块待人工确认",
                    message: `${requestErrorMessage(err)}。如确认以当前正文为基线，可一次性采用并建立托管指纹；否则请先在文档中核对。`,
                    level: "warn",
                    duration: 15000,
                    actions: [{ label: "确认采用并建立指纹", primary: true, onClick: () => { void handleSyncDocProfile(true); } }],
                });
                return;
            }
            copyFieldError = `同步档案到正文未完成：${requestErrorMessage(err)}`;
            if (copyFieldErrorTimer) clearTimeout(copyFieldErrorTimer);
            copyFieldErrorTimer = setTimeout(() => {
                copyFieldError = "";
            }, 4000);
        } finally {
            docSyncing = false;
        }
    }

    async function copySiyuanRef() {
        const refText = `((${current.docId} "${current.name}"))`;
        try {
            await copyPlainText(refText);
            siyuanRefCopied = true;
            if (siyuanRefTimer) clearTimeout(siyuanRefTimer);
            siyuanRefTimer = setTimeout(() => {
                siyuanRefCopied = false;
            }, 2000);
        } catch (err) {
            console.warn("[LvContacts] 复制思源块引用失败", err);
        }
    }

    async function copySiyuanUri() {
        const uriText = `siyuan://blocks/${current.docId}`;
        try {
            await copyPlainText(uriText);
            siyuanUriCopied = true;
            if (siyuanUriTimer) clearTimeout(siyuanUriTimer);
            siyuanUriTimer = setTimeout(() => {
                siyuanUriCopied = false;
            }, 2000);
        } catch (err) {
            console.warn("[LvContacts] 复制思源 URI 失败", err);
        }
    }

    async function copyBriefing() {
        if (!briefingPreview || briefingCopying) return;
        briefingCopying = true;
        try {
            await copyPlainText(briefingPreview);
            briefingCopied = true;
            if (briefingCopyTimer) clearTimeout(briefingCopyTimer);
            briefingCopyTimer = setTimeout(() => {
                briefingCopied = false;
            }, 2000);
        } catch (err) {
            errorText = `复制简报失败：${requestErrorMessage(err)}`;
        } finally {
            briefingCopying = false;
        }
    }

    onDestroy(() => {
        if (greetingReminderTimer) clearTimeout(greetingReminderTimer);
        if (briefingCopyTimer) clearTimeout(briefingCopyTimer);
        if (siyuanRefTimer) clearTimeout(siyuanRefTimer);
        if (siyuanUriTimer) clearTimeout(siyuanUriTimer);
        if (timelineCopyTimer) clearTimeout(timelineCopyTimer);
        if (copiedBlockUriTimer) clearTimeout(copiedBlockUriTimer);
        if (backlinkSummaryTimer) clearTimeout(backlinkSummaryTimer);
        if (docSyncTimer) clearTimeout(docSyncTimer);
        if (copiedTopicTimer) clearTimeout(copiedTopicTimer);
        if (copiedFieldTimer) clearTimeout(copiedFieldTimer);
        if (copyFieldErrorTimer) clearTimeout(copyFieldErrorTimer);
        if (revealInterval) clearInterval(revealInterval);
        clearPrivacyLongPressTimer();
        clearPrivacyUndoTimer();
        if (vcardCopiedTimer) clearTimeout(vcardCopiedTimer);
        if (vcfExportedTimer) clearTimeout(vcfExportedTimer);
        if (flashcardToastTimer) clearTimeout(flashcardToastTimer);
    });
    function openBriefingExport() {
        const now = new Date();
        const pad = (value: number) => String(value).padStart(2, "0");
        briefingGeneratedAt = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
        briefingDocCreated = null;
        briefingDocError = "";
        briefingExportOpen = true;
    }
    const briefingInput = $derived.by((): import("../../domain/briefing-export").BriefingExportInput | null => {
        if (!briefingExportOpen) return null;
        return {
            person: current,
            timeline: insights?.timeline ?? [],
            followUps: openFollowUps.map((item) => ({ title: item.title, dueDate: item.dueDate })),
            relatedNames: relatedPeople.map((item) => item.name),
            coAttendance: insights?.coAttendance ?? [],
            limit: briefingLimit,
            generatedAt: briefingGeneratedAt,
            topics: topics.map((item) => item.text),
            anniversaries: anniversaries.map((a) => {
                const proj = nextAnniversary(a);
                return {
                    title: a.title,
                    category: a.category,
                    date: a.date,
                    isLunar: a.isLunar,
                    daysUntil: proj?.daysUntil,
                    yearsCount: proj?.yearsCount,
                    displayDate: proj?.displayDate,
                };
            }),
            commonOrgs: commonOrgs.map((org) => ({
                orgName: org.orgName,
                peers: org.peers.map((p) => ({
                    name: p.name,
                    samePeriod: p.samePeriod,
                    overlapText: p.overlapText,
                })),
            })),
            backlinks: (insights?.backlinks ?? []).slice(0, 5).map((b) => ({
                date: b.date,
                docTitle: b.docTitle,
                content: b.content,
                kind: b.kind,
                blockId: b.blockId,
            })),
            kinships: kinships.map((k) => ({
                role: k.role,
                name: k.name,
                relationLabel: k.relationLabel,
                birthYearOrDate: k.birthYearOrDate,
                note: k.note,
            })),
            promises: promises.map((p) => ({
                direction: p.direction,
                title: p.title,
                detail: p.detail,
                promisedOn: p.promisedOn,
                dueOn: p.dueOn,
                status: p.status,
                fulfilledOn: p.fulfilledOn,
            })),
            socialPreferences: mergedSocialPreferences.map((p) => ({
                category: p.category,
                content: p.content,
                isTaboo: p.isTaboo,
            })),
        };
    });
    const briefingPreview = $derived.by(() => {
        if (!briefingInput) return "";
        return buildBriefingMarkdown(briefingInput);
    });
    async function handleCreateBriefingDoc() {
        if (!onCreateBriefingDoc || !briefingInput || briefingDocBusy) return;
        briefingDocBusy = true;
        briefingDocError = "";
        try {
            const res = await onCreateBriefingDoc(briefingInput);
            if (res) {
                briefingDocCreated = res;
            } else {
                briefingDocError = text("briefingDocFail", "");
            }
        } catch (err: unknown) {
            briefingDocError = err instanceof Error ? err.message : String(err);
        } finally {
            briefingDocBusy = false;
        }
    }
    function downloadBriefing() {
        const blob = new Blob([briefingPreview], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        const stamp = toLocalDateKey(new Date());
        anchor.download = buildBriefingFilename(current.name, stamp);
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
    }

    let deleteModalOpen = $state(false);
    let archiveDocument = $state(false);

    function confirmDelete() {
        if (deleting || busy) return;
        if (current.isSelf) {
            errorText = "本人档案不可删除或移入回收站。";
            return;
        }
        errorText = "";
        archiveDocument = false;
        deleteModalOpen = true;
    }

    async function executeDeleteContact() {
        if (deleting || busy) return;
        if (current.isSelf) {
            errorText = "本人档案不可删除或移入回收站。";
            deleteModalOpen = false;
            return;
        }
        deleting = true;
        errorText = "";
        try {
            if (onRemoveContactToTrash) {
                await onRemoveContactToTrash(current, { mode: archiveDocument ? "archive-document" : "roster-only" });
            } else {
                await removeContact(settings, current);
            }
            emitDataChanged({ topics: ["people"], docIds: [current.docId] });
            deleteModalOpen = false;
            onDeleted();
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            deleting = false;
        }
    }

    // ---- 跟进计划（F05） ----
    const followUpSupported = $derived(Boolean(onListFollowUps && onCreateFollowUp && onSetFollowUpStatus && onSnoozeFollowUp));
    /* B12：组织归属区块（onLoadOrgMemberships 接线即显示） */
    const orgSectionSupported = $derived(Boolean(onLoadOrgMemberships));
    let followUps: FollowUpItem[] = $state([]);
    let followUpsLoading = $state(true);
    let followUpsLoadedDocId = $state("");
    const initialFollowUpDate = toLocalDateKey(new Date());
    let followUpTitle = $state("");
    let followUpDate = $state(initialFollowUpDate);
    let followUpSavedTitle = $state("");
    let followUpSavedDate = $state(initialFollowUpDate);
    let followUpBusy = $state(false);
    let followUpRecorded = $state(false);
    let followUpError = $state("");
    /* 写入已经成功但随后列表回读失败时，不能把成功误报为写入失败。 */
    let followUpActionError = $state("");
    /** 写后回读/同步失败时保留原请求和输入；编辑任一字段后必须放弃该 key。 */
    let followUpFailedRequest = $state<{ requestId: string; title: string; dueDate: string } | null>(null);
    let followUpRefreshWarning = $state("");
    let followUpRequest = 0;
    let followUpRequestId = $state("");
    let snoozeForId = $state("");
    let snoozeCustomDate = $state("");
    const todayKey = $derived(toLocalDateKey(new Date()));
    const followUpPlanDirty = $derived(hasFollowUpDraft({
        title: followUpTitle,
        dueDate: followUpDate,
        savedTitle: followUpSavedTitle,
        savedDueDate: followUpSavedDate,
        snoozeCustomDate: "",
    }));
    const followUpSnoozeDirty = $derived(snoozeCustomDate.trim().length > 0);
    const followUpDraftDirty = $derived(followUpPlanDirty || followUpSnoozeDirty);
    const openFollowUps = $derived(followUps.filter((item) => item.status === "open"));
    const closedFollowUps = $derived(followUps.filter((item) => item.status !== "open"));

    /* 跟进输入没有「保存并离开」：离开确认只能放弃或取消，避免隐式创建/推迟。 */
    useCloseGuard({
        busy: () => busy || deleting || personNoteSaving || followUpBusy || cadenceSaving,
        dirty: () => followUpDraftDirty,
        changes: () => [
            ...(followUpPlanDirty ? [text("guardFollowUpDraft", "")] : []),
            ...(followUpSnoozeDirty ? [text("guardSnoozeDraft", "")] : []),
        ],
    });

    async function loadFollowUps(): Promise<boolean> {
        if (!onListFollowUps) return false;
        const request = ++followUpRequest;
        const targetDocId = current.docId;
        if (followUpsLoadedDocId !== targetDocId || Boolean(followUpError)) {
            followUpsLoading = true;
        }
        followUpError = ""; /* FUNC-01.12：重试先清错误态，成功后不得残留旧错误分支 */
        try {
            const next = await onListFollowUps(targetDocId);
            /* 旧请求被新请求取代时，交给当前请求继续显示结果，不制造假失败。 */
            if (!detailAlive || request !== followUpRequest || current.docId !== targetDocId) return true;
            followUps = next;
            followUpsLoadedDocId = targetDocId;
            followUpRefreshWarning = "";
            return true;
        } catch (error) {
            if (detailAlive && request === followUpRequest && current.docId === targetDocId) {
                followUpError = requestErrorMessage(error);
                followUpsLoadedDocId = "";
                return false;
            }
            return true;
        } finally {
            if (detailAlive && request === followUpRequest) followUpsLoading = false;
        }
    }

    async function refreshFollowUpsAfterMutation(): Promise<void> {
        const refreshed = await loadFollowUps();
        syncDocProfileInBackground();
        if (!refreshed && detailAlive) {
            followUpRefreshWarning = text("fuSavedRefreshFail", "",
            );
        }
    }

    loadFollowUps();

    /* ---- B12：组织归属投影（可选：未接线时隐藏该区） ---- */
    let orgMemberships: import("../../services/org").PersonOrgMembershipView[] = $state([]);
    let orgLoading = $state(false);
    let orgReadError = $state("");
    let orgReadRequest = 0;
    let orgCandidatesRequest = 0;
    let orgCandidatesLoading = $state(false);
    let createOrganizationTrigger: HTMLButtonElement | undefined = $state();
    let addOrganizationSelect: HTMLSelectElement | undefined = $state();
    let orgCandidatesError = $state("");
    let orgMembershipReport = $state<OrgMembershipWriteReport | null>(null);
    let removingOrgMembershipId = $state("");
    let editingOrgMembershipId = $state("");
    let editOrgDepartment = $state("");
    let editOrgTitle = $state("");
    let editOrgJoinedOn = $state("");
    let editOrgLeftOn = $state("");
    let editOrgStatus = $state<"active" | "former">("active");
    let editOrgStatusLabel = $state("");
    let editOrgNote = $state("");
    let editOrgAffiliationKind = $state<OrgAffiliationKind>("unspecified");
    let editingOrgSnapshot = $state<OrgMembership | null>(null);
    let removingOrgSnapshot = $state<OrgMembership | null>(null);

    function orgMembershipSnapshot(membership: import("../../services/org").PersonOrgMembershipView): OrgMembership {
        return { id: membership.id, orgDocId: membership.orgDocId, personDocId: current.docId,
            department: membership.department, title: membership.title, joinedOn: membership.joinedOn,
            leftOn: membership.leftOn, status: membership.status,
            ...(membership.statusLabel ? { statusLabel: membership.statusLabel } : {}),
            ...(membership.affiliationKind === undefined ? {} : { affiliationKind: membership.affiliationKind }),
            ...(membership.note ? { note: membership.note } : {}) };
    }
    async function loadOrgMemberships(): Promise<void> {
        if (!onLoadOrgMemberships) return;
        const request = ++orgReadRequest;
        const docId = current.docId;
        orgLoading = true;
        orgReadError = "";
        try {
            const next = await onLoadOrgMemberships(docId);
            if (detailAlive && request === orgReadRequest && docId === current.docId) orgMemberships = next;
        } catch (error) {
            if (detailAlive && request === orgReadRequest && docId === current.docId) orgReadError = requestErrorMessage(error);
        } finally { if (detailAlive && request === orgReadRequest && docId === current.docId) orgLoading = false; }
    }

    loadOrgMemberships();

    /* ---- B13.5 双向编辑完整版：人物详情内直接添加/移除组织归属 ---- */
    const orgAddSupported = $derived(Boolean(onLoadOrgCandidates && onAddOrgMembership));
    const orgRemoveSupported = $derived(Boolean(onRemoveOrgMembership));
    let orgCandidates: ReadonlyArray<{ docId: string; name: string; archived?: boolean }> = $state([]);
    let addOrgDocId = $state("");
    let addOrgDepartment = $state("");
    let addOrgTitle = $state("");
    let addOrgJoinedOn = $state("");
    let addOrgAffiliationKind = $state<OrgAffiliationKind>("unspecified");
    let addOrgStatus = $state<OrgMembershipStatus>("active");
    let addOrgStatusLabel = $state("");
    let addOrgNote = $state("");
    let addOrgLeftOn = $state("");
    const selectedAddOrg = $derived(orgCandidates.find((org) => org.docId === addOrgDocId));
    let addOrgBusy = $state(false);
    let orgAction = $state<"create" | "add" | "edit" | "remove" | "">("");
    let addOrgError = $state("");
    /*
     * 候选列表不能随状态下拉先行过滤掉已有当前组织：用户需要先选中
     * 该组织，才能把这次操作明确改成“补录历史”。否则同组织多段经历
     * 在详情页没有可达路径（状态控件又依赖先选组织）。提交时仍由
     * addOrgMembership 保持 active 幂等保护。
     */
    const orgCandidateOptions = $derived(orgCandidates);
    function hasActiveOrgMembership(orgDocId: string): boolean {
        return orgMemberships.some((membership) => membership.orgDocId === orgDocId && membership.status === "active");
    }
    useCloseGuard({
        busy: () => addOrgBusy,
        dirty: () => Boolean(addOrgDocId || addOrgDepartment.trim() || addOrgTitle.trim() || addOrgJoinedOn || addOrgLeftOn || addOrgStatusLabel.trim() || addOrgNote.trim() || addOrgStatus !== "active" || addOrgAffiliationKind !== "unspecified"
            || editingOrgMembershipId || removingOrgMembershipId),
        changes: () => [text("orgUnsaved", "")],
    });
    async function loadOrgCandidates(): Promise<void> {
        if (!onLoadOrgCandidates) return;
        const request = ++orgCandidatesRequest;
        orgCandidatesLoading = true;
        orgCandidatesError = "";
        try {
            const next = await onLoadOrgCandidates();
            if (detailAlive && request === orgCandidatesRequest) orgCandidates = next;
        } catch (error) {
            if (detailAlive && request === orgCandidatesRequest) orgCandidatesError = requestErrorMessage(error);
        } finally { if (detailAlive && request === orgCandidatesRequest) orgCandidatesLoading = false; }
    }
    async function createOrganizationFromDetail(): Promise<void> {
        if (!onCreateOrganization || addOrgBusy || orgCandidatesLoading) return;
        addOrgBusy = true;
        orgAction = "create";
        addOrgError = "";
        const personDocId = current.docId;
        try {
            const created = await onCreateOrganization();
            if (!detailAlive || current.docId !== personDocId) return;
            await loadOrgCandidates();
            if (!detailAlive || current.docId !== personDocId || !created) return;
            // 新组织的稳定身份来自创建结果；不能按同名猜测或覆盖其他归属草稿。
            if (!orgCandidates.some((org) => org.docId === created.docId)) orgCandidates = [...orgCandidates, created];
            addOrgDocId = created.docId;
            if (created.name.trim() === "家庭") addOrgAffiliationKind = "family";
        } catch (error) {
            if (detailAlive) addOrgError = requestErrorMessage(error);
        } finally {
            if (detailAlive) { addOrgBusy = false; orgAction = ""; }
            await tick();
            const target = createOrganizationTrigger ?? addOrganizationSelect;
            if (detailAlive && target?.isConnected && !target.disabled) target.focus({ preventScroll: true });
        }
    }
    async function addOrgMembership(): Promise<void> {
        if (!onAddOrgMembership || addOrgBusy || orgLoading || orgReadError || orgCandidatesError || orgCandidatesLoading || addOrgDocId === "") return;
        if (addOrgStatus === "active" && orgMemberships.some((membership) => membership.orgDocId === addOrgDocId && membership.status === "active")) {
            addOrgError = "该组织已有当前归属；请编辑已有记录，或将本次状态设为已离开/毕业以补录历史期间。";
            return;
        }
        addOrgBusy = true;
        orgAction = "add";
        addOrgError = "";
        try {
            const report = await onAddOrgMembership(current.docId, addOrgDocId, {
                department: addOrgDepartment.trim(),
                title: addOrgTitle.trim(),
                joinedOn: addOrgJoinedOn,
                leftOn: addOrgLeftOn,
                status: addOrgStatus,
                statusLabel: addOrgStatusLabel.trim(),
                affiliationKind: addOrgAffiliationKind,
                note: addOrgNote.trim(),
            });
            if (!detailAlive) return;
            orgMembershipReport = report ?? null;
            addOrgDocId = "";
            addOrgDepartment = "";
            addOrgTitle = "";
            addOrgJoinedOn = "";
            addOrgAffiliationKind = "unspecified";
            addOrgLeftOn = "";
            addOrgStatus = "active";
            addOrgStatusLabel = "";
            addOrgNote = "";
            onChanged();
            await loadOrgMemberships();
            await loadOrgCandidates();
        } catch (error) {
            if (detailAlive) addOrgError = requestErrorMessage(error);
        } finally {
            if (detailAlive) { addOrgBusy = false; orgAction = ""; }
        }
    }
    async function removeOrgMembership(membershipId: string): Promise<void> {
        if (!onRemoveOrgMembership || addOrgBusy || orgLoading || orgReadError || removingOrgMembershipId !== membershipId) return;
        addOrgBusy = true;
        orgAction = "remove";
        addOrgError = "";
        try {
            const report = await onRemoveOrgMembership(membershipId, removingOrgSnapshot ?? undefined);
            if (!detailAlive) return;
            orgMembershipReport = report ?? null;
            removingOrgMembershipId = "";
            onChanged();
            await loadOrgMemberships();
            await loadOrgCandidates();
        } catch (error) {
            if (detailAlive) addOrgError = requestErrorMessage(error);
        } finally {
            if (detailAlive) { addOrgBusy = false; orgAction = ""; }
        }
    }

    function startEditOrgMembership(membership: import("../../services/org").PersonOrgMembershipView): void {
        if (addOrgBusy || orgLoading || orgReadError || membership.removed) return;
        editingOrgMembershipId = membership.id;
        editingOrgSnapshot = orgMembershipSnapshot(membership);
        editOrgDepartment = membership.department;
        editOrgTitle = membership.title;
        editOrgJoinedOn = membership.joinedOn;
        editOrgLeftOn = membership.leftOn;
        editOrgStatus = membership.archived ? "former" : membership.status;
        editOrgStatusLabel = membership.statusLabel ?? "";
        editOrgNote = membership.note ?? "";
        editOrgAffiliationKind = membership.affiliationKind ?? "unspecified";
    }

    async function saveEditOrgMembership(): Promise<void> {
        if (!onUpdateOrgMembership || addOrgBusy || !editingOrgMembershipId || orgLoading || orgReadError) return;
        addOrgBusy = true;
        orgAction = "edit";
        addOrgError = "";
        try {
            const patch = { department: editOrgDepartment, title: editOrgTitle,
                joinedOn: editOrgJoinedOn, leftOn: editOrgLeftOn, status: editOrgStatus, statusLabel: editOrgStatusLabel,
                affiliationKind: editOrgAffiliationKind,
                ...((editOrgNote.trim() || editingOrgSnapshot?.note !== undefined) ? { note: editOrgNote } : {}) };
            const report = await onUpdateOrgMembership(editingOrgMembershipId, patch, editingOrgSnapshot ?? undefined);
            if (!detailAlive) return;
            orgMembershipReport = report ?? null;
            editingOrgMembershipId = "";
            onChanged();
            await loadOrgMemberships();
            await loadOrgCandidates();
        } catch (error) { if (detailAlive) addOrgError = requestErrorMessage(error); }
        finally { if (detailAlive) { addOrgBusy = false; orgAction = ""; } }
    }

    function affiliationLabel(kind: OrgAffiliationKind | undefined): string {
        return kind === "family" ? "家庭" : kind === "work" ? text("orgAffiliationWork", "") : kind === "education" ? text("orgAffiliationEducation", "") : text("orgAffiliationUnspecified", "");
    }

    function changeAddOrgStatus(status: OrgMembershipStatus): void {
        if (status === "active" && (selectedAddOrg?.archived || (addOrgDocId && hasActiveOrgMembership(addOrgDocId)))) {
            addOrgStatus = "former";
            addOrgError = "该组织已有当前归属或已归档，只能补录历史经历。";
            return;
        }
        addOrgStatus = status;
        if (status === "active") addOrgLeftOn = "";
    }

    function changeAddOrg(docId: string): void {
        addOrgDocId = docId;
        addOrgError = "";
        const org = orgCandidates.find((candidate) => candidate.docId === docId);
        if (org?.archived || hasActiveOrgMembership(docId)) {
            /* 选中已有当前组织后直接进入历史模式，保留稳定组织身份，
             * 让用户继续填写期间/备注，而不是把选择器表现成“无反应”。 */
            addOrgStatus = "former";
            addOrgLeftOn = "";
        } else {
            /* 切换到普通新组织时恢复默认的当前模式，避免上一个
             * 历史补录的状态和结束日期串到新的组织草稿。 */
            addOrgStatus = "active";
            addOrgLeftOn = "";
        }
        if (org?.name.trim() === "家庭") addOrgAffiliationKind = "family";
    }

    function changeEditOrgStatus(status: OrgMembershipStatus): void {
        editOrgStatus = status;
        if (status === "active") editOrgLeftOn = "";
    }

    loadOrgCandidates();

    /* ---- B13.6 共同背景投影（只读展示，零写入；失败降级隐藏） ---- */
    const commonOrgsSupported = $derived(Boolean(onLoadCommonOrgs));
    let commonOrgs: import("../../domain/org-membership").CommonOrgBackground[] = $state([]);
    let commonOrgsLoading = $state(false);
    let commonOrgsFailed = $state(false);
    let commonOrgsRequest = 0;
    async function loadCommonOrgs(): Promise<void> {
        if (!onLoadCommonOrgs) return;
        const request = ++commonOrgsRequest;
        const docId = current.docId;
        commonOrgsLoading = true;
        commonOrgsFailed = false;
        try {
            const next = await onLoadCommonOrgs(docId);
            if (!detailAlive || request !== commonOrgsRequest || docId !== current.docId) return;
            commonOrgs = next;
            commonOrgsFailed = false;
        } catch (error) {
            if (!detailAlive || request !== commonOrgsRequest || docId !== current.docId) return;
            commonOrgs = [];
            commonOrgsFailed = true;
        } finally {
            if (detailAlive && request === commonOrgsRequest && docId === current.docId) commonOrgsLoading = false;
        }
    }

    loadCommonOrgs();

    /* ---- 职业／技能专长（独立多值，存人物文档 IAL custom-lv-occupations；编辑器在低频分包） ---- */
    let occupationsState = $state<PersonOccupation[]>(untrack(() => (person.occupations ?? []).map((item) => ({ ...item }))));
    let occupationEditorOpen = $state(false);
    let occupationsLoading = $state(false);
    let occupationsError = $state("");
    const occupationRosterUsage = $derived(collectOccupationUsage([current as unknown as { occupations?: readonly PersonOccupation[] }, ...(others as unknown as { occupations?: readonly PersonOccupation[] }[])]));
    async function loadOccupations(): Promise<boolean> {
        if (!onLoadOccupations || !current.docId) return true;
        const docId = current.docId;
        occupationsLoading = true;
        occupationsError = "";
        try {
            const fresh = await onLoadOccupations(docId);
            if (!detailAlive || current.docId !== docId) return false;
            occupationsState = (Array.isArray(fresh) ? fresh : []).map((item) => ({ ...item }));
            current = { ...current, occupations: occupationsState };
            return true;
        } catch (err) {
            if (detailAlive && current.docId === docId) {
                occupationsError = `职业／技能读取失败，禁止编辑：${requestErrorMessage(err)}`;
            }
            return false;
        } finally {
            if (detailAlive) occupationsLoading = false;
        }
    }
    void loadOccupations();
    async function openOccupationEditor(): Promise<void> {
        if (!onSaveOccupations || occupationsLoading) return;
        // 打开编辑器前从人物文档 IAL 新鲜读取并校验；读取失败时禁止以当前空态打开保存，避免覆盖既有内容
        const ok = await loadOccupations();
        if (!detailAlive || !ok) return;
        occupationEditorOpen = true;
    }
    async function handleSaveOccupations(items: readonly PersonOccupation[]): Promise<PersonOccupation[]> {
        if (!onSaveOccupations) throw new Error("当前环境暂不支持保存职业／技能专长");
        const saved = await onSaveOccupations(current.docId, items);
        if (detailAlive) {
            occupationsState = saved.map((item) => ({ ...item }));
            current = { ...current, occupations: saved };
            onChanged();
        }
        return saved;
    }

    /* ---- Wave 2：轻量单位与职务（无需先建独立机构文档） ---- */
    let lightweightOrgs = $state<LightweightAffiliation[]>(untrack(() => person.lightweightOrgs ? [...person.lightweightOrgs] : []));
    let lightweightOrgsLoading = $state(false);
    let lightweightOrgsBusy = $state(false);
    let lightweightOrgsError = $state("");
    let upgradingLightweightId = $state("");
    let upgradeLightweightMessage = $state("");
    let addUnitOpen = $state(false);
    let addUnitCompany = $state("");
    let addUnitFormalDocId = $state("");
    let addUnitDept = $state("");
    let addUnitTitle = $state("");
    let addUnitKind = $state<OrgAffiliationKind>("work");
    let editingLightweightId = $state("");
    let editLwCompany = $state("");
    let editLwDept = $state("");
    let editLwTitle = $state("");
    let editLwKind = $state<OrgAffiliationKind>("work");
    let lightweightOrgsRequest = 0;

    async function loadLightweightOrgs(): Promise<void> {
        if (!onLoadLightweightOrgs || !current.docId) return;
        const request = ++lightweightOrgsRequest;
        const docId = current.docId;
        lightweightOrgsLoading = true;
        try {
            const next = await onLoadLightweightOrgs(docId);
            if (detailAlive && request === lightweightOrgsRequest && current.docId === docId) {
                lightweightOrgs = next;
                current = { ...current, lightweightOrgs: next };
            }
        } catch (err) {
            if (detailAlive && request === lightweightOrgsRequest && current.docId === docId) {
                lightweightOrgsError = requestErrorMessage(err);
            }
        } finally {
            if (detailAlive && request === lightweightOrgsRequest && current.docId === docId) {
                lightweightOrgsLoading = false;
            }
        }
    }
    void loadLightweightOrgs();

    async function submitAddUnit(): Promise<void> {
        const company = addUnitCompany.trim();
        if (!company || lightweightOrgsBusy || addOrgBusy) return;
        lightweightOrgsError = "";
        upgradeLightweightMessage = "";
        if (addUnitFormalDocId && onAddOrgMembership) {
            if (hasActiveOrgMembership(addUnitFormalDocId)) {
                lightweightOrgsError = "该正式机构已有当前归属，请在下方已有记录中编辑或补录历史。";
                return;
            }
            addOrgBusy = true;
            orgAction = "add";
            try {
                const report = await onAddOrgMembership(current.docId, addUnitFormalDocId, {
                    department: addUnitDept.trim(),
                    title: addUnitTitle.trim(),
                    affiliationKind: addUnitKind,
                    status: "active",
                });
                if (!detailAlive) return;
                orgMembershipReport = report ?? null;
                addUnitCompany = "";
                addUnitFormalDocId = "";
                addUnitDept = "";
                addUnitTitle = "";
                addUnitOpen = false;
                onChanged();
                await loadOrgMemberships();
                await loadOrgCandidates();
            } catch (err) {
                if (detailAlive) lightweightOrgsError = requestErrorMessage(err);
            } finally {
                if (detailAlive) { addOrgBusy = false; orgAction = ""; }
            }
            return;
        }
        if (!onSaveLightweightOrgs) return;
        lightweightOrgsBusy = true;
        try {
            const nextItem: LightweightAffiliation = {
                id: newLightweightAffiliationId(),
                company,
                ...(addUnitDept.trim() ? { department: addUnitDept.trim() } : {}),
                ...(addUnitTitle.trim() ? { title: addUnitTitle.trim() } : {}),
                kind: addUnitKind,
                updatedAt: Date.now(),
            };
            const saved = await onSaveLightweightOrgs(current.docId, [...lightweightOrgs, nextItem]);
            if (!detailAlive) return;
            lightweightOrgs = saved;
            current = { ...current, lightweightOrgs: saved };
            addUnitCompany = "";
            addUnitFormalDocId = "";
            addUnitDept = "";
            addUnitTitle = "";
            addUnitOpen = false;
            onChanged();
        } catch (err) {
            if (detailAlive) lightweightOrgsError = requestErrorMessage(err);
        } finally {
            if (detailAlive) lightweightOrgsBusy = false;
        }
    }

    function startEditLightweightOrg(item: LightweightAffiliation): void {
        if (lightweightOrgsBusy || upgradingLightweightId) return;
        editingLightweightId = item.id;
        editLwCompany = item.company;
        editLwDept = item.department ?? "";
        editLwTitle = item.title ?? "";
        editLwKind = item.kind ?? "work";
        lightweightOrgsError = "";
    }

    async function saveEditLightweightOrg(): Promise<void> {
        if (!onSaveLightweightOrgs || !editingLightweightId || lightweightOrgsBusy) return;
        const company = editLwCompany.trim();
        if (!company) {
            lightweightOrgsError = "单位名称不能为空";
            return;
        }
        lightweightOrgsBusy = true;
        lightweightOrgsError = "";
        try {
            const nextList = lightweightOrgs.map((item) => item.id === editingLightweightId
                ? {
                    ...item,
                    company,
                    ...(editLwDept.trim() ? { department: editLwDept.trim() } : { department: undefined }),
                    ...(editLwTitle.trim() ? { title: editLwTitle.trim() } : { title: undefined }),
                    kind: editLwKind,
                    updatedAt: Date.now(),
                }
                : item);
            const saved = await onSaveLightweightOrgs(current.docId, nextList);
            if (!detailAlive) return;
            lightweightOrgs = saved;
            current = { ...current, lightweightOrgs: saved };
            editingLightweightId = "";
            onChanged();
        } catch (err) {
            if (detailAlive) lightweightOrgsError = requestErrorMessage(err);
        } finally {
            if (detailAlive) lightweightOrgsBusy = false;
        }
    }

    async function removeLightweightOrg(id: string): Promise<void> {
        if (!onSaveLightweightOrgs || lightweightOrgsBusy || upgradingLightweightId) return;
        const target = lightweightOrgs.find((item) => item.id === id);
        const confirmed = await confirmDialog({
            title: text("personDeleteLightweightOrgTitle", "删除常用单位"),
            message: text("personDeleteLightweightOrgMsg", "确定删除常用单位「{name}」吗？删除后无法自动恢复。", { name: target?.company || "" }),
            confirmLabel: text("common.delete", "删除"),
            cancelLabel: text("common.cancel", "取消"),
            danger: true,
        });
        if (!confirmed) return;
        lightweightOrgsBusy = true;
        lightweightOrgsError = "";
        try {
            const saved = await onSaveLightweightOrgs(current.docId, lightweightOrgs.filter((item) => item.id !== id));
            if (!detailAlive) return;
            lightweightOrgs = saved;
            current = { ...current, lightweightOrgs: saved };
            if (editingLightweightId === id) editingLightweightId = "";
            onChanged();
        } catch (err) {
            if (detailAlive) lightweightOrgsError = requestErrorMessage(err);
        } finally {
            if (detailAlive) lightweightOrgsBusy = false;
        }
    }

    async function handleUpgradeLightweightOrg(item: LightweightAffiliation): Promise<void> {
        if (!onUpgradeLightweightOrg || lightweightOrgsBusy || upgradingLightweightId) return;
        upgradingLightweightId = item.id;
        lightweightOrgsError = "";
        upgradeLightweightMessage = "";
        try {
            const res = await onUpgradeLightweightOrg(current.docId, item.id);
            if (!detailAlive) return;
            lightweightOrgs = res.remaining;
            current = { ...current, lightweightOrgs: res.remaining };
            if (editingLightweightId === item.id) editingLightweightId = "";
            if (res.upgraded) {
                upgradeLightweightMessage = res.createdOrg
                    ? `已新建正式机构「${res.orgName}」并完成成员迁移`
                    : `已关联至同名正式机构「${res.orgName}」并清理轻量项`;
            } else if (res.alreadyUpgraded) {
                upgradeLightweightMessage = "该轻量单位已升级为正式机构";
            }
            onChanged();
            await Promise.all([loadOrgMemberships(), loadOrgCandidates(), loadCommonOrgs()]);
        } catch (err) {
            if (detailAlive) lightweightOrgsError = requestErrorMessage(err);
        } finally {
            if (detailAlive) upgradingLightweightId = "";
        }
    }

    /* ---- 完整档案子模块计数预加载（精确识别 0 内容模块与胶囊化） ---- */
    let aliasesCountState = $state<number>(untrack(() => person.aliasProfile?.state === "known" ? person.aliasProfile.values.length : 0));
    let aliasesReadFailed = $state(false);
    let relLabelsCountState = $state<number>(untrack(() => person.profile?.relationship.state === "known" ? person.profile.relationship.labels.length : 0));
    let relLabelsReadFailed = $state(false);
    let personFieldsCountState = $state<number>(0);
    let personFieldsReadFailed = $state(false);

    async function preloadRecordSubmoduleCounts(): Promise<void> {
        const docId = current.docId;
        if (!docId) return;
        if (onLoadAliases) {
            void onLoadAliases(docId).then((list) => {
                if (detailAlive && current.docId === docId) {
                    aliasesCountState = list.length;
                    aliasesReadFailed = false;
                }
            }).catch(() => {
                if (detailAlive && current.docId === docId) aliasesReadFailed = true;
            });
        }
        if (onLoadRelationshipLabels && !current.isSelf) {
            void onLoadRelationshipLabels(docId).then((res) => {
                if (detailAlive && current.docId === docId) {
                    relLabelsCountState = res.record?.labels?.length ?? 0;
                    relLabelsReadFailed = false;
                }
            }).catch(() => {
                if (detailAlive && current.docId === docId) relLabelsReadFailed = true;
            });
        }
        if (onLoadPersonFields) {
            void onLoadPersonFields(docId).then((res) => {
                if (detailAlive && current.docId === docId) {
                    personFieldsCountState = res.snapshot.items.filter((i) => i.kind === "entry").length;
                    personFieldsReadFailed = false;
                }
            }).catch(() => {
                if (detailAlive && current.docId === docId) personFieldsReadFailed = true;
            });
        }
    }
    void preloadRecordSubmoduleCounts();

    /* FUNC-01.7-a & K-04：数据变化（跨窗口/宿主）→ 原地重载洞察、跟进与组织成员事实；
       各模块独立守卫未保存草稿，彼此不串锁阻断，当前人物与输入草稿严格保留 */
    let lastSeenRevision = untrack(() => revision);
    let refreshPending = $state(false);
    let orgRefreshPending = $state(false);
    $effect(() => {
        if (revision !== lastSeenRevision) {
            lastSeenRevision = revision;
            refreshPending = true;
            orgRefreshPending = true;
        }
        if (refreshPending && !busy && !followUpBusy && !personNoteSaving && !personNoteLegacyBusy && !cadenceSaving && personNoteDraft === personNote) {
            refreshPending = false;
            void loadOthers();
            void loadInsights();
            void loadFollowUps();
            void loadPersonNoteState(true);
            void loadFacts();
            void loadTopics();
            void loadKinships();
            void loadPromises();
            void loadLifecycleStage();
            void loadScratchpads();
            void loadSocialPreferences();
            void loadGiftIdeas();
            exchangeReloadKey += 1;
            void loadItineraries();
            if (!originEditing && !originSaving) void loadOrigin();
            void loadAnniversaries();
            void loadProjects();
            if (!cadenceDirty) void loadCadence();
            void loadChannels();
            if (!locationEditing && !locationSaving) void loadLocations();
            void loadBusinessCard();
            void loadLightweightOrgs();
            void preloadRecordSubmoduleCounts();
        }
        if (orgRefreshPending && !addOrgBusy && !editingOrgMembershipId && !removingOrgMembershipId && !addOrgDocId) {
            orgRefreshPending = false;
            void loadOrgMemberships();
            void loadOrgCandidates();
            void loadCommonOrgs();
        }
    });

    async function createFollowUp() {
        if (followUpBusy || !onCreateFollowUp) return;
        followUpBusy = true;
        followUpError = "";
        followUpActionError = "";
        followUpRefreshWarning = "";
        const title = followUpTitle.trim();
        const dueDate = followUpDate;
        const requestId = followUpRequestId || newFollowUpRequestId();
        followUpRequestId = requestId;
        try {
            await onCreateFollowUp(current.docId, title, dueDate, requestId);
            followUpTitle = "";
            followUpSavedTitle = "";
            followUpSavedDate = followUpDate;
            followUpRecorded = true;
            followUpRequestId = "";
            followUpFailedRequest = null;
            onChanged();
            await refreshFollowUpsAfterMutation();
        } catch (error) {
            followUpActionError = requestErrorMessage(error);
            const failedRequestId = (error as { requestId?: unknown })?.requestId;
            followUpFailedRequest = typeof failedRequestId === "string" && failedRequestId === requestId
                ? { requestId, title, dueDate }
                : null;
        } finally {
            followUpBusy = false;
        }
    }

    function clearFailedFollowUpRequest(): void {
        const failed = followUpFailedRequest;
        if (!failed) return;
        if (failed.title !== followUpTitle.trim() || failed.dueDate !== followUpDate) {
            followUpFailedRequest = null;
            followUpRequestId = "";
        }
    }

    function retryFailedFollowUp(): void {
        const failed = followUpFailedRequest;
        if (!failed || failed.title !== followUpTitle.trim() || failed.dueDate !== followUpDate) return;
        void createFollowUp();
    }

    async function completeFollowUp(item: FollowUpItem) {
        if (followUpBusy || !onSetFollowUpStatus) return;
        followUpBusy = true;
        followUpError = "";
        followUpActionError = "";
        followUpRefreshWarning = "";
        try {
            await onSetFollowUpStatus(item.id, "done");
            await refreshFollowUpsAfterMutation();
            onChanged();
        } catch (error) {
            followUpActionError = requestErrorMessage(error);
        } finally {
            followUpBusy = false;
        }
    }

    async function cancelFollowUp(item: FollowUpItem) {
        if (followUpBusy || !onSetFollowUpStatus) return;
        const confirmed = await confirmDialog({
            title: "取消跟进计划",
            message: `取消跟进「${item.title || text("fuKeepInTouch", "")}」？取消后不再出现在待办中。`,
            confirmLabel: "取消计划",
            cancelLabel: "保留",
            danger: true,
        });
        if (!confirmed) return;
        followUpBusy = true;
        followUpError = "";
        followUpActionError = "";
        followUpRefreshWarning = "";
        try {
            await onSetFollowUpStatus(item.id, "cancelled");
            await refreshFollowUpsAfterMutation();
            onChanged();
        } catch (error) {
            followUpActionError = requestErrorMessage(error);
        } finally {
            followUpBusy = false;
        }
    }

    async function snooze(item: FollowUpItem, option: SnoozeOption) {
        if (followUpBusy || !onSnoozeFollowUp) return;
        if (option === "custom" && !snoozeCustomDate) return;
        followUpBusy = true;
        followUpError = "";
        followUpActionError = "";
        followUpRefreshWarning = "";
        try {
            await onSnoozeFollowUp(item.id, option, option === "custom" ? snoozeCustomDate : undefined);
            snoozeForId = "";
            snoozeCustomDate = "";
            await refreshFollowUpsAfterMutation();
            onChanged();
        } catch (error) {
            followUpActionError = requestErrorMessage(error);
        } finally {
            followUpBusy = false;
        }
    }

    // ---- 联系节奏（F06） ----
    const cadenceSupported = $derived(Boolean(onGetCadence && onSaveCadence));
    let cadenceLoaded = $state(false);
    const lastContactLabel = $derived.by(() => {
        const first = insights?.timeline?.[0];
        return first?.localDate ?? "";
    });
    const relationshipHealth = $derived.by<RelationshipHealth>(() => {
        const lastTime = insights?.timeline?.[0]?.occurredAt;
        const targetDays = cadenceMode === "custom" ? cadenceDays : (preferences?.staleThresholdDays ?? 30);
        return computeRelationshipHealth({
            cadenceDays: targetDays,
            lastInteractionTime: lastTime,
            paused: cadenceMode === "paused",
        });
    });

    const currentIntroducer = $derived.by(() => {
        if (!currentOrigin?.introducedByDocId) return null;
        return others.find((p) => p.docId === currentOrigin?.introducedByDocId) ?? null;
    });
    const originPickerItems = $derived(others
        .filter((p) => p.docId !== current.docId)
        .map((p) => ({
            id: p.docId,
            label: p.name,
            docId: p.docId,
            itemId: p.itemId,
            hint: [p.group, p.phone || p.email].filter(Boolean).join(" · ") || undefined,
            person: p,
        })));

    const preMeetingBrief = $derived.by((): PreMeetingBrief => {
        const relLabelRaw = profileText(current.profile, "relationship");
        const relationshipLabel = relLabelRaw && relLabelRaw !== "—" && relLabelRaw !== "未填写" ? relLabelRaw : undefined;
        const firstMilestone = upcomingAnniversaryMilestones[0];
        const upcomingMilestoneText = firstMilestone
            ? `${firstMilestone.title}${firstMilestone.daysUntil === 0 ? "（今天）" : `（${firstMilestone.daysUntil}天后）`}`
            : undefined;
        return buildPreMeetingBrief({
            person: current,
            origin: currentOrigin ?? undefined,
            socialPreferences,
            facts,
            timeline: insights?.timeline ?? [],
            coAttendance: insights?.coAttendance ?? [],
            promises,
            topics,
            exchanges: exchangesList,
            introducerName: currentIntroducer?.name,
            relationshipLabel,
            orgText: activeOrgDisplay || undefined,
            upcomingMilestoneText,
            cadenceDays: cadenceMode === "custom" ? cadenceDays : (preferences?.staleThresholdDays ?? 30),
        });
    });

    async function loadCadence() {
        if (!onGetCadence) return;
        const request = ++cadenceRequest;
        const targetDocId = current.docId;
        cadenceLoaded = false;
        cadenceError = "";
        cadenceLoadError = "";
        try {
            const cadence = await onGetCadence(targetDocId);
            if (!detailAlive || request !== cadenceRequest || current.docId !== targetDocId) return;
            cadenceMode = cadence?.paused ? "paused" : cadence ? "custom" : "global";
            cadenceDays = cadence?.days ?? 14;
            cadenceSavedMode = cadenceMode;
            cadenceSavedDays = cadenceDays;
            cadenceLoadError = "";
            cadenceLoaded = true;
        } catch (error) {
            if (detailAlive && request === cadenceRequest && current.docId === targetDocId) {
                cadenceLoadError = requestErrorMessage(error);
                cadenceLoaded = true;
            }
        }
    }
    loadCadence();

    async function saveCadence(rethrowOnFailure = false) {
        if (cadenceSaving || !onSaveCadence) return;
        cadenceSaving = true;
        cadenceError = "";
        cadenceMessage = "";
        try {
            const days = Math.max(1, Math.min(365, Math.round(cadenceDays || 14)));
            const next: PersonCadence | null = cadenceMode === "global" ? null : { days, paused: cadenceMode === "paused" };
            await onSaveCadence(current.docId, next);
            cadenceDays = days;
            cadenceSavedMode = cadenceMode;
            cadenceSavedDays = days;
            cadenceMessage = cadenceMode === "global"
                ? "已清除覆盖，跟随全局阈值"
                : cadenceMode === "paused"
                    ? "已暂停对该人的联系提醒"
                    : `已设为每 ${days} 天联系一次`;
            onChanged();
        } catch (error) {
            cadenceError = requestErrorMessage(error);
            if (rethrowOnFailure) throw error;
        } finally {
            cadenceSaving = false;
        }
    }

    let locationsState = $state<ContactLocations>(untrack(() => extractLocationsFromPerson({ ...person })));
    let locationEditing = $state(false);
    let residentDraft = $state<ContactLocation | undefined>(undefined);
    let hometownDraft = $state<ContactLocation | undefined>(undefined);
    let locationSaving = $state(false);
    let locationError = $state("");
    /** 读取失败时禁止编辑，避免用降级数据覆盖未知的常住地/籍贯。 */
    let locationsReadFailed = $state(false);

    async function loadLocations() {
        const docId = current.docId;
        if (!docId) return;
        const fallback = extractLocationsFromPerson({ ...current, channels });
        if (!onLoadLocations) {
            locationsState = fallback;
            locationsReadFailed = false;
            return;
        }
        locationError = "";
        try {
            const loaded = await onLoadLocations(docId);
            if (!detailAlive || current.docId !== docId) return;
            locationsState = {
                resident: loaded.resident ?? fallback.resident,
                hometown: loaded.hometown ?? fallback.hometown,
                ...((loaded.mapPrimaryRole ?? fallback.mapPrimaryRole)
                    ? { mapPrimaryRole: loaded.mapPrimaryRole ?? fallback.mapPrimaryRole }
                    : {}),
            };
            locationsReadFailed = false;
        } catch (err) {
            if (detailAlive && current.docId === docId) {
                locationsReadFailed = true;
                locationError = `常住地/籍贯读取失败，已禁止修改以避免覆盖；请重试。${requestErrorMessage(err)}`;
            }
        }
    }
    void loadLocations();

    function startEditLocations() {
        if (locationsReadFailed) {
            locationError = "常住地/籍贯尚未读取成功，请先重试读取再修改。";
            return;
        }
        const effective = extractLocationsFromPerson({ ...current, channels, locations: locationsState });
        residentDraft = effective.resident ? { ...effective.resident } : undefined;
        hometownDraft = effective.hometown ? { ...effective.hometown } : undefined;
        locationError = "";
        locationEditing = true;
    }

    async function handleSaveLocations() {
        if (locationsReadFailed) {
            locationError = "常住地/籍贯尚未读取成功，请先重试读取再修改。";
            return;
        }
        if (!onSaveLocations || locationSaving) return;
        locationSaving = true;
        locationError = "";
        try {
            const nextLocations: ContactLocations = {
                ...(residentDraft ? { resident: residentDraft } : {}),
                ...(hometownDraft ? { hometown: hometownDraft } : {}),
                ...(locationsState.mapPrimaryRole ? { mapPrimaryRole: locationsState.mapPrimaryRole } : {}),
            };
            await onSaveLocations(current.docId, nextLocations);
            if (!detailAlive) return;
            locationsState = nextLocations;
            current = { ...current, locations: nextLocations };
            locationEditing = false;
            onChanged();
        } catch (err: unknown) {
            if (detailAlive) locationError = requestErrorMessage(err);
        } finally {
            if (detailAlive) locationSaving = false;
        }
    }

    const selfForLocationMatch = $derived({ ...current, channels, locations: locationsState });
    const effectiveLocations = $derived(extractLocationsFromPerson(selfForLocationMatch));
    const personRegion = $derived(extractNormalizedRegion(selfForLocationMatch));
    const hometownKey = $derived(getHometownCityMatchKey(selfForLocationMatch));
    const hasResidentCity = $derived(Boolean(onOpenPeople && personRegion.city && personRegion.city !== "未知"));
    const hasHometownCity = $derived(Boolean(onOpenPeople && hometownKey));
    const regionUsagePeople = $derived([
        selfForLocationMatch,
        ...others.filter((p) => p.itemId !== current.itemId),
    ]);
    const isStarred = $derived(preferences ? isPersonStarred(preferences, current.docId) : false);
    let starError = $state("");
    async function handleToggleStar(): Promise<void> {
        if (!preferences || !onPreferencesChange) return;
        starError = "";
        try {
            const next = togglePersonStarred(preferences, current.docId);
            await onPreferencesChange(next);
        } catch (err) {
            if (detailAlive) starError = `${text("wb2_starFailed", "星标操作失败：")}${requestErrorMessage(err)}`;
        }
    }
    const detailSuggestedTags = $derived(inferPersonaTags({
        name: current.name,
        workText: profileText(current.profile, "work"),
        city: personRegion.city,
        facts,
        topics,
        socialPreferences,
        promises,
        existingTags: current.tags,
    }));

    let adoptingTags = $state(false);
    let tagAddOpen = $state(false);
    let newTagDraft = $state("");
    // Tab 3 完整档案：通讯/轻量单位/地区/纪念日/项目/标签编辑态统一纳入关闭守卫（初识溯源已有独立守卫）
    useCloseGuard({
        busy: () => busy || channelsSaving || lightweightOrgsBusy || locationSaving || addingAnniv || Boolean(busyAnnivId) || addingProj || Boolean(busyProjectId) || adoptingTags,
        dirty: () => addingChannel || Boolean(editingChannelId) || Boolean(editingLightweightId) || locationEditing || addingAnniv || Boolean(editingAnnivId) || addingProj || (tagAddOpen && newTagDraft.trim().length > 0),
        changes: () => [
            ...(addingChannel || editingChannelId ? [text("wb2_guardChannelEdit", "通讯条目编辑尚未保存")] : []),
            ...(editingLightweightId ? [text("wb2_guardLightweightEdit", "常用单位编辑尚未保存")] : []),
            ...(locationEditing ? [text("wb2_guardLocationEdit", "常住地/籍贯编辑尚未保存")] : []),
            ...(addingAnniv || editingAnnivId ? [text("wb2_guardAnnivEdit", "纪念日编辑尚未保存")] : []),
            ...(addingProj ? [text("wb2_guardProjectEdit", "协作项目编辑尚未保存")] : []),
            ...(tagAddOpen && newTagDraft.trim() ? [text("wb2_guardTagEdit", "标签编辑尚未保存")] : []),
        ],
    });
    const frequentHistoryTags = $derived.by(() => {
        const counts = new Map<string, number>();
        for (const p of others) {
            for (const tag of p.tags ?? []) {
                const t = tag.trim();
                if (!t || current.tags.includes(t)) continue;
                counts.set(t, (counts.get(t) ?? 0) + 1);
            }
        }
        return [...counts.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
            .slice(0, 8)
            .map(([t]) => t);
    });

    async function saveQuickTags(nextTags: string[]): Promise<boolean> {
        if (adoptingTags || busy) return false;
        const prevTags = current.tags;
        adoptingTags = true;
        errorText = "";
        current = { ...current, tags: nextTags };
        try {
            const report = await updateContactFields(settings, current.itemId, { ...current, tags: nextTags }, { onlyFields: ["tags"] });
            if (!report.complete) {
                throw new Error(report.unresolved.map((u) => `${u.label}（${u.message}）`).join("、") || "标签写入未完成");
            }
            emitDataChanged({ topics: ["people"], docIds: [current.docId] });
            onChanged();
            return true;
        } catch (err: unknown) {
            current = { ...current, tags: prevTags };
            errorText = requestErrorMessage(err);
            return false;
        } finally {
            adoptingTags = false;
        }
    }

    async function handleAdoptTag(tag: string) {
        await saveQuickTags(adoptSuggestedTags(current.tags, [tag]));
    }

    async function handleAdoptAllTags() {
        if (detailSuggestedTags.length === 0) return;
        await saveQuickTags(adoptSuggestedTags(current.tags, detailSuggestedTags));
    }

    async function handleRemoveTag(tag: string) {
        await saveQuickTags(current.tags.filter((t) => t !== tag));
    }

    async function handleAddCustomTag() {
        const clean = newTagDraft.trim();
        if (!clean) return;
        const nextTags = adoptSuggestedTags(current.tags, [clean]);
        if (nextTags.length === current.tags.length) {
            newTagDraft = "";
            return;
        }
        if (await saveQuickTags(nextTags)) {
            newTagDraft = "";
        }
    }

    let avatarFileInput: HTMLInputElement | undefined = $state();
    let avatarSaving = $state(false);
    let avatarError = $state("");

    $effect(() => {
        const docId = current.docId;
        if (docId && !current.avatar && onLoadAvatar) {
            onLoadAvatar(docId).then((av) => {
                if (detailAlive && current.docId === docId && av) {
                    current = { ...current, avatar: av };
                }
            }).catch(() => {});
        }
    });

    async function handleAvatarUpload(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (!file || avatarSaving) return;
        avatarSaving = true;
        avatarError = "";
        try {
            const processed = await processAvatarFile(file, 160);
            const stored = onSaveAvatar ? await onSaveAvatar(current.docId, processed.dataUrl) : "";
            // RM6：插件把新头像写成资源文件并回读成功后才返回引用；显示优先用实际引用。
            current = { ...current, avatar: stored || processed.dataUrl };
            onChanged();
        } catch (err) {
            avatarError = requestErrorMessage(err);
        } finally {
            avatarSaving = false;
            input.value = "";
        }
    }

    async function handleClearAvatar() {
        if (avatarSaving) return;
        avatarSaving = true;
        avatarError = "";
        try {
            if (onSaveAvatar) {
                await onSaveAvatar(current.docId, "");
            }
            current = { ...current, avatar: "" };
            onChanged();
        } catch (err) {
            avatarError = requestErrorMessage(err);
        } finally {
            avatarSaving = false;
        }
    }

    async function handlePickAssetAvatar() {
        if (avatarSaving) return;
        avatarSaving = true;
        avatarError = "";
        try {
            const res = await openNativeAssetPicker({ exts: ["png", "jpg", "jpeg", "webp", "gif"] });
            if (res?.path) {
                const assetPath = res.path.trim();
                const stored = onSaveAvatar ? await onSaveAvatar(current.docId, assetPath) : "";
                current = { ...current, avatar: stored || assetPath };
                onChanged();
            }
        } catch (err) {
            avatarError = requestErrorMessage(err);
        } finally {
            avatarSaving = false;
        }
    }

    // ---- v3 清晰化重构：3 页签 + 4 合 1 记忆要点 + 空模块按需启用 ----
    let exchangesList = $state<import("../../domain/exchanges").ExchangeRecord[]>([]);
    const exchangeCount = $derived(exchangesList.length);
    $effect(() => {
        const docId = current.docId;
        exchangeReloadKey;
        if (!onLoadExchanges || !docId) { exchangesList = []; return; }
        void onLoadExchanges(docId).then((list) => {
            if (detailAlive && current.docId === docId) exchangesList = list;
        }).catch(() => {});
    });

    let activatedModules = $state<Set<string>>(new Set());
    let unifiedMemoryFilter = $state<"all" | "taboo" | "pref" | "topic" | "fact">("all");
    let editingMemoryId = $state("");
    let editingMemoryText = $state("");
    let memoryActionBusy = $state("");
    let memoryActionError = $state("");
    let showTabooAndPrefManager = $state(false);
    let showTopicsManager = $state(false);
    let showFactComposer = $state(false);
    let showFollowUpCreator = $state(false);
    let showCadenceEditor = $state(false);

    let lastModuleResetDocId = untrack(() => current.docId);
    $effect(() => {
        const docId = current.docId;
        if (docId === lastModuleResetDocId) return;
        untrack(() => {
            lastModuleResetDocId = docId;
            activatedModules = new Set();
            moreRecordsOpen = false;
            showTabooAndPrefManager = false;
            showTopicsManager = false;
            showFactComposer = false;
            showFollowUpCreator = false;
            showCadenceEditor = false;
            addUnitOpen = false;
            editingLightweightId = "";
            lightweightOrgsError = "";
            upgradeLightweightMessage = "";
        });
    });

    function activateModule(key: string): void {
        const next = new Set(activatedModules);
        next.add(key);
        activatedModules = next;
    }

    function isModuleActive(key: string, count: number): boolean {
        return count > 0 || activatedModules.has(key);
    }

    const unifiedMemoryItems = $derived.by(() => {
        const items: Array<{ id: string; kind: "taboo" | "pref" | "topic" | "fact"; label: string; text: string; meta?: string; source: "fact" | "social" | "gift" | "origin" | "topic"; rawId?: string }> = [];
        const seen = new Set<string>();
        const pushItem = (item: typeof items[number]) => {
            const key = `${item.kind}:${item.text.trim().toLowerCase()}`;
            if (!item.text.trim() || seen.has(key)) return;
            seen.add(key);
            items.push(item);
        };
        for (const sp of socialPreferences) {
            if (sp.isTaboo || sp.category === "taboos") {
                pushItem({ id: `sp-${sp.id}`, kind: "taboo", label: "忌口红线", text: sp.content, source: "social", rawId: sp.id });
            } else {
                pushItem({ id: `sp-${sp.id}`, kind: "pref", label: "偏好习惯", text: sp.content, source: "social", rawId: sp.id });
            }
        }
        for (const f of facts) {
            if (f.category === "preference") {
                pushItem({
                    id: `fact-${f.id}`,
                    kind: f.isTaboo ? "taboo" : "pref",
                    label: f.isTaboo ? "忌口红线" : "偏好习惯",
                    text: f.text,
                    meta: f.sourceRef ? `${f.date} · ${f.sourceRef}` : f.date,
                    source: "fact",
                    rawId: f.id,
                });
            } else {
                pushItem({
                    id: `fact-${f.id}`,
                    kind: "fact",
                    label: FACT_CATEGORY_META[f.category]?.label || "背景金句",
                    text: f.text,
                    meta: f.sourceRef ? `${f.date} · ${f.sourceRef}` : f.date,
                    source: "fact",
                    rawId: f.id,
                });
            }
        }
        for (const g of giftIdeas) {
            if (g.type === "preference") {
                pushItem({ id: `gift-${g.id}`, kind: "pref", label: "礼物偏好", text: g.title, source: "gift", rawId: g.id });
            }
        }
        if (currentOrigin?.preferences?.trim()) {
            pushItem({ id: "origin-pref", kind: "pref", label: "初识偏好", text: currentOrigin.preferences.trim(), source: "origin" });
        }
        for (const t of topics) {
            pushItem({ id: `topic-${t.id}`, kind: "topic", label: "会面谈资", text: t.text, source: "topic", rawId: t.id });
        }
        return items;
    });

    const filteredUnifiedMemoryItems = $derived.by(() => {
        if (unifiedMemoryFilter === "all") return unifiedMemoryItems;
        return unifiedMemoryItems.filter((item) => item.kind === unifiedMemoryFilter);
    });

    function canInlineEditMemory(item: { source: string; rawId?: string }): boolean {
        if (!item.rawId) return false;
        if (item.source === "fact") return Boolean(onUpdatePersonFacts || onSavePersonFacts);
        if (item.source === "social") return Boolean(onUpdateSocialPreference && onRemoveSocialPreference);
        if (item.source === "topic") return Boolean(onRemoveTopic && onAddTopic);
        return false;
    }

    function startEditMemory(item: { id: string; source: string; rawId?: string; text: string }): void {
        if (!canInlineEditMemory(item) || memoryActionBusy) return;
        editingMemoryId = item.id;
        editingMemoryText = item.text;
        memoryActionError = "";
    }

    function cancelEditMemory(): void {
        editingMemoryId = "";
        editingMemoryText = "";
        memoryActionError = "";
    }

    async function saveMemoryEdit(item: { id: string; source: "fact" | "social" | "gift" | "origin" | "topic"; rawId?: string; text: string }): Promise<void> {
        if (!item.rawId || memoryActionBusy) return;
        const nextText = editingMemoryText.trim();
        if (!nextText) {
            memoryActionError = text("wd1_memoryTextRequired", "要点内容不能为空");
            return;
        }
        if (nextText === item.text) {
            cancelEditMemory();
            return;
        }
        memoryActionBusy = item.id;
        memoryActionError = "";
        try {
            if (item.source === "fact") {
                if (!onUpdatePersonFacts && !onSavePersonFacts) throw new Error(text("wd1_memoryEditUnavailable", "当前窗口未接入编辑接口"));
                const next = await commitFactsUpdate(current.docId, (list) => list.map((fact) => fact.id === item.rawId ? { ...fact, text: nextText } : fact));
                facts = next;
                factsReadVerified = true;
            } else if (item.source === "social") {
                if (!onUpdateSocialPreference) throw new Error(text("wd1_memoryEditUnavailable", "当前窗口未接入编辑接口"));
                socialPreferences = await onUpdateSocialPreference(current.docId, item.rawId, { content: nextText });
            } else if (item.source === "topic") {
                if (!onRemoveTopic || !onAddTopic) throw new Error(text("wd1_memoryEditUnavailable", "当前窗口未接入编辑接口"));
                await onRemoveTopic(current.docId, item.rawId);
                try {
                    topics = await onAddTopic(current.docId, nextText);
                } catch (addError) {
                    try { topics = await onAddTopic(current.docId, item.text); } catch { /* 回滚失败保留错误提示 */ }
                    throw addError;
                }
            } else {
                throw new Error(text("wd1_memoryEditUnavailable", "当前窗口未接入编辑接口"));
            }
            if (detailAlive) {
                editingMemoryId = "";
                editingMemoryText = "";
                onChanged();
            }
        } catch (err) {
            if (detailAlive) memoryActionError = text("wd1_memorySaveFailed", "保存要点修改失败：{error}", { error: requestErrorMessage(err) });
        } finally {
            if (detailAlive) memoryActionBusy = "";
        }
    }

    async function removeMemoryItem(item: { id: string; source: "fact" | "social" | "gift" | "origin" | "topic"; rawId?: string; text: string }): Promise<void> {
        if (!item.rawId || memoryActionBusy) return;
        if (item.source === "fact") {
            await handleRemoveFact(item.rawId);
            return;
        }
        if (item.source === "social") {
            if (!onRemoveSocialPreference) return;
            const confirmed = await confirmDialog({
                title: text("wd1_memoryDeleteTitle", "删除要点"),
                message: text("wd1_memoryDeleteMsg", "确定删除「{text}」吗？删除后无法自动恢复。", { text: item.text }),
                confirmLabel: text("common.delete", "删除"),
                cancelLabel: text("common.cancel", "取消"),
                danger: true,
            });
            if (!confirmed) return;
            memoryActionBusy = item.id;
            memoryActionError = "";
            try {
                socialPreferences = await onRemoveSocialPreference(current.docId, item.rawId);
                onChanged();
            } catch (err) {
                if (detailAlive) memoryActionError = text("wd1_memorySaveFailed", "保存要点修改失败：{error}", { error: requestErrorMessage(err) });
            } finally {
                if (detailAlive) memoryActionBusy = "";
            }
            return;
        }
        if (item.source === "topic") {
            if (!onRemoveTopic) return;
            const confirmed = await confirmDialog({
                title: text("wd1_memoryDeleteTitle", "删除要点"),
                message: text("wd1_memoryDeleteMsg", "确定删除「{text}」吗？删除后无法自动恢复。", { text: item.text }),
                confirmLabel: text("common.delete", "删除"),
                cancelLabel: text("common.cancel", "取消"),
                danger: true,
            });
            if (!confirmed) return;
            await handleRemoveTopic(item.rawId);
        }
    }

    let detailRootEl: HTMLElement | undefined = $state();
    let moreToolsEl: HTMLDetailsElement | undefined = $state();
    let moreToolsPanelEl: HTMLElement | undefined = $state();
    let moreToolsOpen = $state(false);
    let cardViewerMaskPointerDownTarget: EventTarget | null = null;

    $effect(() => {
        if (!moreToolsOpen || !moreToolsEl || !moreToolsPanelEl) return;
        const summary = moreToolsEl.querySelector<HTMLElement>("summary") ?? moreToolsEl;
        return attachPopover(moreToolsPanelEl, moreToolsEl, () => {
            moreToolsOpen = false;
        }, { anchor: summary });
    });
    let quickSaveSuccessToast = $state(false);
    let quickSaveSuccessTimer: ReturnType<typeof setTimeout> | null = null;
    onDestroy(() => {
        if (quickSaveSuccessTimer) clearTimeout(quickSaveSuccessTimer);
    });

    async function handleDetailComposerSave(payload: QuickRecordPayload, ctx: { closeAfter: boolean; interactionRecorded: boolean; factRecorded: boolean; followUpRecorded: boolean }): Promise<QuickRecordSaveResult> {
        if (busy) return { ok: false, errorMessage: text("commonSaving", "") };
        busy = true;
        errorText = "";
        noteText = payload.note;
        recordType = payload.type;
        recordDirection = payload.direction;
        recordDate = payload.date;
        detailSaveAsFact = payload.saveAsFact && !ctx.factRecorded;
        detailFactCategory = payload.factCategory;
        detailFactIsTaboo = payload.factCategory === "preference" && Boolean(payload.isTaboo);
        try {
            await persistNote();
            detailFactIsTaboo = false;
            if (!detailAlive) return { ok: true, interactionRecorded: true, factRecorded: payload.saveAsFact };
            let followUpRecorded = ctx.followUpRecorded;
            if (payload.followUp && !ctx.followUpRecorded) {
                if (typeof onCreateFollowUp !== "function") {
                    return {
                        ok: false,
                        interactionRecorded: true,
                        factRecorded: payload.saveAsFact,
                        followUpPendingRetry: true,
                        errorMessage: text("wd1_followUpUnavailable", "当前窗口未接入创建跟进，暂时无法顺带创建下次跟进"),
                    };
                }
                const key = `${current.docId}|${payload.followUp.dueDate}|${payload.followUp.title}`;
                if (detailFollowUpKey !== key) {
                    detailFollowUpKey = key;
                    detailFollowUpRequestId = newFollowUpRequestId();
                }
                try {
                    await onCreateFollowUp(current.docId, payload.followUp.title, payload.followUp.dueDate, detailFollowUpRequestId);
                    detailFollowUpKey = "";
                    detailFollowUpRequestId = "";
                    followUpRecorded = true;
                } catch (followUpError) {
                    const message = text("wd1_followUpFailed", "下次跟进创建失败：{error}", { error: requestErrorMessage(followUpError) });
                    if (detailAlive) errorText = message;
                    return {
                        ok: false,
                        interactionRecorded: true,
                        factRecorded: payload.saveAsFact,
                        followUpPendingRetry: true,
                        errorMessage: message,
                    };
                }
            }
            onChanged();
            const fresh = await refreshPerson(settings, current);
            if (detailAlive && fresh) {
                if (current.avatar && !fresh.avatar) fresh.avatar = current.avatar;
                current = fresh;
            }
            if (detailAlive && recorded) {
                recordDate = toLocalDateKey(new Date());
                recordDirection = undefined;
                quickSaveSuccessToast = true;
                if (quickSaveSuccessTimer) clearTimeout(quickSaveSuccessTimer);
                quickSaveSuccessTimer = setTimeout(() => {
                    if (detailAlive) quickSaveSuccessToast = false;
                }, 2400);
            }
            return {
                ok: true,
                interactionRecorded: true,
                factRecorded: payload.saveAsFact,
                ...(payload.followUp ? { followUpRecorded } : {}),
            };
        } catch (err) {
            const message = requestErrorMessage(err);
            if (detailAlive) errorText = message;
            return {
                ok: false,
                interactionRecorded: recorded,
                factPendingRetry: recorded && payload.saveAsFact,
                errorMessage: message,
            };
        } finally {
            if (detailAlive) busy = false;
        }
    }

    const activeFormalOrgsDisplay = $derived.by(() => {
        const actives = orgMemberships.filter((m) => m.status === "active" && !m.removed);
        if (actives.length > 0) {
            return actives.map((m) => [m.orgName, m.department, m.title].filter(Boolean).join(" · ")).join("；");
        }
        const work = profileText(current.profile, "work");
        return work && work !== "—" && work !== "未填写" && work !== "尚未核实" && work !== "组织归属尚未核实" ? work : "";
    });
    const lightweightOrgsDisplay = $derived(
        lightweightOrgs.map((item) => formatLightweightAffiliation(item)).filter(Boolean).join("；"),
    );
    // 单位数量用于分组摘要，避免在摘要里重复铺开单位名称；完整列表只在「单位与组织归属」区。
    const unitCount = $derived(
        orgMemberships.filter((m) => m.status === "active" && !m.removed).length + lightweightOrgs.length,
    );
    const activeOrgDisplay = $derived(
        [activeFormalOrgsDisplay, lightweightOrgsDisplay].filter(Boolean).join("；"),
    );
    const heroOrgDisplay = $derived(activeFormalOrgsDisplay || lightweightOrgsDisplay);
    const cityDisplay = $derived.by(() => {
        if (personRegion.city && personRegion.city !== "未知") {
            return personRegion.province && personRegion.province !== personRegion.city
                ? `${personRegion.province} · ${personRegion.city}`
                : personRegion.city;
        }
        return "";
    });
    const heroIdentityLine = $derived([heroOrgDisplay, cityDisplay].filter(Boolean).join(" · "));
    const quickChannels = $derived(channels.filter((ch) => ch.type !== "address"));
    const addressChannels = $derived(channels.filter((ch) => ch.type === "address"));

    // ---- 概览（快速浏览）结构化摘要：固定优先级、有内容才展示、每块限高/限条 ----
    type OverviewCardKey = "org" | "occupations" | "relations";
    interface OverviewCardModel {
        key: OverviewCardKey;
        title: string;
        lines: Array<{ text: string; tag: string }>;
        chips: Array<{ name: string; meta: string }>;
        overflow: number;
    }
    const overviewAddressRowsResult = $derived.by(() => buildOverviewAddressRows({
        resident: effectiveLocations.resident,
        hometown: effectiveLocations.hometown,
        cityDisplay,
        addressChannels,
        limit: 3,
    }));
    const overviewAddressRows = $derived(overviewAddressRowsResult.rows);
    const overviewAddressHidden = $derived(overviewAddressRowsResult.hiddenCount);

    const overviewOrgData = $derived.by(() => {
        const activeFormal = orgMemberships.filter((m) => m.status === "active" && !m.removed);
        const pastFormal = orgMemberships.filter((m) => m.status !== "active" && !m.removed);
        const activeItems = [
            ...activeFormal.map((m) => ({
                text: [m.orgName, m.department, m.title].filter(Boolean).join(" · "),
                tag: orgMembershipStatusLabel(m),
            })),
            ...lightweightOrgs.map((item) => ({
                text: formatLightweightAffiliation(item),
                tag: text("c3_personDetailLightweightRecord", "轻量记录"),
            })),
        ].filter((item) => item.text.trim());
        const activeCap = capOverviewItems(activeItems, 2);
        const lines: Array<{ text: string; tag: string }> = [...activeCap.visible];
        let overflow = activeCap.overflow;
        const pastNames = pastFormal
            .map((m) => m.orgName.trim())
            .filter(Boolean);
        if (pastNames.length > 0) {
            const visiblePast = pastNames.slice(0, 2).join("、");
            const pastText = pastNames.length > 2
                ? `${visiblePast} ${text("c3_personDetailOverviewEtcCount", "等 {p0} 个", { p0: pastNames.length })}`
                : visiblePast;
            lines.push({ text: text("c3_personDetailOverviewPastOrgs", "过往：{p0}", { p0: pastText }), tag: "" });
            overflow += Math.max(0, pastNames.length - 2);
        }
        return { lines, overflow };
    });

    const overviewOccupationData = $derived.by(() => {
        const items = occupationsState
            .map((occ) => ({
                name: occ.name.trim(),
                meta: [occupationKindLabel(occ.kind, true), occ.level ? occupationLevelLabel(occ.level, true) : ""].filter(Boolean).join(" · "),
            }))
            .filter((item) => item.name);
        return capOverviewItems(items, 3);
    });

    const overviewRelationData = $derived.by(() => {
        const lines: Array<{ text: string; tag: string }> = [];
        if (birthday) {
            const dateText = formatBirthdayDisplay(current.birthday, current.isLunar, Boolean(current.lunarLeap));
            const countdown = birthday.daysUntil === 0
                ? text("c3_personDetailOverviewBirthdayToday", "今天")
                : text("c3_personDetailOverviewBirthdayInDays", "还有 {p0} 天", { p0: birthday.daysUntil });
            lines.push({ text: text("c3_personDetailOverviewBirthdayLine", "生日：{p0}", { p0: `${dateText} · ${countdown}` }), tag: "" });
        }
        const originParts = [
            currentOrigin?.metAt?.trim() || "",
            currentIntroducer ? text("c3_personDetailOverviewIntroducer", "{p0} 引荐", { p0: currentIntroducer.name }) : "",
        ].filter(Boolean);
        if (originParts.length > 0) {
            lines.push({ text: text("c3_personDetailOverviewOriginLine", "初识：{p0}", { p0: originParts.join(" · ") }), tag: "" });
        }
        if (relatedPeople.length > 0) {
            const names = relatedPeople.slice(0, 3).map((p) => p.name.trim()).filter(Boolean);
            if (names.length > 0) {
                const suffix = relatedPeople.length > names.length
                    ? text("c3_personDetailOverviewEtcPeople", " 等 {p0} 人", { p0: relatedPeople.length })
                    : "";
                lines.push({ text: text("c3_personDetailOverviewRelatedLine", "相关人脉：{p0}", { p0: names.join("、") + suffix }), tag: "" });
            }
        }
        return capOverviewItems(lines, 3);
    });

    const overviewCards = $derived.by<OverviewCardModel[]>(() => {
        const cards: OverviewCardModel[] = [];
        if (overviewOrgData.lines.length > 0) {
            cards.push({
                key: "org",
                title: text("c3_personDetailOverviewOrgTitle", "单位与组织"),
                lines: overviewOrgData.lines,
                chips: [],
                overflow: overviewOrgData.overflow,
            });
        }
        if (overviewOccupationData.visible.length > 0) {
            cards.push({
                key: "occupations",
                title: text("c3_personDetailOverviewOccupationsTitle", "职业与特长"),
                lines: [],
                chips: overviewOccupationData.visible,
                overflow: overviewOccupationData.overflow,
            });
        }
        if (overviewRelationData.visible.length > 0) {
            cards.push({
                key: "relations",
                title: text("c3_personDetailOverviewRelationsTitle", "关系与重要日期"),
                lines: overviewRelationData.visible,
                chips: [],
                overflow: overviewRelationData.overflow,
            });
        }
        return cards;
    });

    const locationsCount = $derived(
        (effectiveLocations.resident || personRegion.city !== "未知" ? 1 : 0) + (effectiveLocations.hometown ? 1 : 0),
    );
    const originHasContent = $derived(Boolean(currentOrigin?.metAt?.trim() || currentOrigin?.introducedByDocId || currentOrigin?.preferences?.trim()));
    const identityGroupCount = $derived(
        locationsCount + relatedPeople.length + aliasesCountState + relLabelsCountState + kinships.length + commonOrgs.length,
    );
    const identityHasContent = $derived(
        identityGroupCount > 0 || locationsReadFailed || kinshipsReadFailed || Boolean(othersError) || aliasesReadFailed || relLabelsReadFailed,
    );
    const memoryGroupCount = $derived(unifiedMemoryItems.length);
    const memoryHasContent = $derived(memoryGroupCount > 0 || Boolean(factsError) || Boolean(topicsError) || socialPreferencesReadFailed);
    const socialGroupCount = $derived(
        exchangeCount + promises.length + giftIdeas.length + itineraries.length + anniversaries.length + projects.length,
    );
    const socialHasContent = $derived(
        socialGroupCount > 0 || promisesReadFailed || itinerariesReadFailed || Boolean(giftIdeasError) || Boolean(anniversariesError) || Boolean(projectsError),
    );
    const assetsGroupCount = $derived(
        scratchpads.length + (businessCardUrl ? 1 : 0) + personFieldsCountState,
    );
    const assetsHasContent = $derived(
        assetsGroupCount > 0 || scratchpadsReadFailed || Boolean(cardError) || personFieldsReadFailed,
    );
    const moreRecordsCount = $derived(identityGroupCount + memoryGroupCount + socialGroupCount + assetsGroupCount);
    const recentInteractions = $derived.by(() => {
        const list = insights?.timeline;
        return Array.isArray(list) ? list.slice(0, 3) : [];
    });
    const recordGroupMetas = $derived<RecordGroupMeta[]>([
        { key: "identity", title: "身份与人脉", anchorLabel: "身份与人脉", count: identityGroupCount, hasContent: identityHasContent },
        { key: "memory", title: "偏好要点", anchorLabel: "偏好要点", count: memoryGroupCount, hasContent: memoryHasContent },
        { key: "social", title: "人情行程", anchorLabel: "人情行程", count: socialGroupCount, hasContent: socialHasContent },
        { key: "assets", title: "文档资产", anchorLabel: "文档资产", count: assetsGroupCount, hasContent: assetsHasContent },
    ]);
    const orderedRecordGroupsResult = $derived(orderRecordGroups(recordGroupMetas, localAutoSort));
    const orderedRecordGroups = $derived(orderedRecordGroupsResult.ordered);
    const populatedRecordGroups = $derived(orderedRecordGroupsResult.populated);
    const emptyRecordGroups = $derived(orderedRecordGroupsResult.empty);
    const heroStatusText = $derived.by(() => {
        const parts: string[] = [];
        if (current.group) parts.push(current.group);
        if (relationshipHealth.elapsedDays != null) {
            parts.push(relationshipHealth.elapsedDays === 0 ? "今天联系" : `${relationshipHealth.elapsedDays} 天前联系`);
        } else if (lastContactLabel) {
            parts.push(lastContactLabel);
        } else if (!insightsLoading) {
            parts.push("暂无互动");
        }
        return parts.join(" · ") || "暂无互动";
    });
    const activityTabCount = $derived.by(() => (insights?.timeline?.length ?? 0) + openFollowUps.length);
    const recordsTabCount = $derived(
        exchangeCount + promises.length + giftIdeas.length + anniversaries.length + itineraries.length + projects.length + scratchpads.length + relatedPeople.length + kinships.length
    );
    const nextFollowUp = $derived(openFollowUps[0] ?? null);
    const targetCadenceDays = $derived.by(() => (String(cadenceMode) === "custom" ? cadenceDays : (preferences?.staleThresholdDays ?? 30)));
    const rhythmProgressPct = $derived.by(() => {
        if (String(cadenceMode) === "paused" || relationshipHealth.elapsedDays == null) return 0;
        if (targetCadenceDays <= 0) return 100;
        return Math.min(100, Math.max(4, Math.round((relationshipHealth.elapsedDays / targetCadenceDays) * 100)));
    });
    const rhythmStatusText = $derived.by(() => {
        if (String(cadenceMode) === "paused") return "已暂停联络节奏提醒";
        if (relationshipHealth.elapsedDays == null) return "尚无互动记录 · 记一笔即开始计时";
        const remain = targetCadenceDays - relationshipHealth.elapsedDays;
        if (remain > 0) return `节奏健康 · 距下次建议联络还有 ${remain} 天`;
        if (remain === 0) return "建议今日联系";
        return `已逾期 ${Math.abs(remain)} 天 · 建议尽快联络`;
    });

    function maskContactValue(type: ChannelType, value: string): string {
        if (type === "phone") return maskPhone(value);
        if (type === "wechat") return maskWechat(value);
        if (type === "email") return maskEmail(value);
        return value;
    }

    function handleDetailPointerDown(event: PointerEvent) {
        if (!moreToolsOpen || !moreToolsEl) return;
        const target = event.target as Node | null;
        if (target && !moreToolsEl.contains(target)) {
            moreToolsOpen = false;
        }
    }

    function hasSecondaryOverlayOpen(): boolean {
        if (cardModalOpen || cardViewerOpen || templateManagerOpen || briefingExportOpen || icebreakerModalOpen) return true;
        if (typeof document === "undefined") return false;
        if (document.querySelector(".b3-dialog, .lvct-confirm-dialog-root")) return true;
        const ownMask = detailRootEl?.closest?.(".lvct-dialog-mask") ?? null;
        const masks = Array.from(document.querySelectorAll(".lvct-dialog-mask"));
        return masks.some((m) => m !== ownMask);
    }

    function handleDetailGlobalKeydown(event: KeyboardEvent) {
        if (moreToolsOpen && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            moreToolsOpen = false;
            moreToolsEl?.querySelector<HTMLElement>("summary")?.focus();
            return;
        }
        if (cardViewerOpen && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cardViewerOpen = false;
            return;
        }
        if (addingChannel && event.key === "Escape") {
            if (event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            addingChannel = false;
            channelsError = "";
            return;
        }
        if (editingChannelId && event.key === "Escape") {
            if (event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            editingChannelId = null;
            channelsError = "";
            return;
        }
        if (editing || deleting || hasSecondaryOverlayOpen()) return;
        if (event.altKey && (event.key === "ArrowLeft" || event.key === "Left")) {
            if (previousPerson && !busy) {
                event.preventDefault();
                void navigate(previousPerson);
            }
        } else if (event.altKey && (event.key === "ArrowRight" || event.key === "Right")) {
            if (nextPerson && !busy) {
                event.preventDefault();
                void navigate(nextPerson);
            }
        }
    }

    // 首屏加载：必须位于脚本最末（所有 $state 声明均已初始化之后），避免 TDZ（F3）。
    loadInsights();
    loadPersonNoteState();
    loadKinships();
    loadPromises();
    loadLifecycleStage();
    loadScratchpads();
    loadSocialPreferences();
    loadItineraries();
    loadOrigin();
</script>

<svelte:window onpointerdowncapture={handleDetailPointerDown} onkeydown={handleDetailGlobalKeydown} />

{#snippet noteFactExtractor()}
    {#if noteFactExtractSupported}
        <NoteFactExtractor
            {i18n}
            note={personNoteDraft}
            mode="immediate"
            disabled={personNoteSaving || personNoteLegacyBusy}
            onConfirm={commitPersonNoteExtractedFacts}
            onBusyChange={(busy) => { noteExtractBusy = busy; }}
        />
    {/if}
{/snippet}

{#snippet sharedPersonNoteCard(title: string, extraClass = "", compact = false)}
    <PersonNoteCard
        {title}
        {extraClass}
        {compact}
        note={personNote}
        draft={personNoteDraft}
        editing={personNoteEditing}
        loading={personNoteLoading}
        saving={personNoteSaving || noteExtractBusy}
        saved={personNoteSaved}
        error={personNoteError}
        errorKind={personNoteErrorKind}
        dirty={personNoteDirty}
        reloadConfirm={personNoteReloadConfirm}
        latestVisible={personNoteLatestVisible}
        legacySnapshot={personNoteLegacySnapshot}
        legacyBusy={personNoteLegacyBusy}
        legacyError={personNoteLegacyError}
        legacyDetached={personNoteLegacyDetached}
        canInspectLegacy={Boolean(onInspectLegacyPersonNote && onDetachLegacyPersonNote)}
        onDraftChange={handlePersonNoteDraftChange}
        onEditingChange={(next) => { personNoteEditing = next; }}
        onSave={handlePersonNoteSave}
        onCancelEdit={handlePersonNoteCancelEdit}
        onReloadRequest={requestPersonNoteReload}
        onReloadConfirm={(keepDraft) => void reloadPersonNote(keepDraft)}
        onReloadCancel={() => (personNoteReloadConfirm = false)}
        onInspectLegacy={() => void inspectPersonNoteLegacy()}
        onDetachLegacy={() => void detachPersonNoteLegacy()}
        editorBelow={noteFactExtractor}
    />
{/snippet}

<div class="lvct-detail lvct-detail--flat" bind:this={detailRootEl}>
    <div class="lvct-detail__header lvct-detail__hero" class:lvct-detail__header--starred={isStarred}>
        <div class="lvct-detail__hero-identity">
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_interactive_supports_focus -->
            <div
                class="lvct-detail__avatar lvct-detail__avatar--ring"
                data-group={current.group || "未分组"}
                role="button"
                tabindex="0"
                title="点击更换头像，右键从思源资源库挑选"
                onclick={() => avatarFileInput?.click()}
                onkeydown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); avatarFileInput?.click(); } }}
                oncontextmenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void handlePickAssetAvatar();
                }}
            >
                {#if current.avatar}
                    <img src={resolveAvatarUrl(current.avatar)} alt={current.name} class="lvct-avatar-img" />
                {:else}
                    {current.name.slice(0, 1)}
                {/if}
                <span class="lvct-detail__avatar-overlay">
                    <Camera size={13} strokeWidth={1.6} />
                </span>
            </div>
            <input
                bind:this={avatarFileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                style="display: none;"
                onchange={handleAvatarUpload}
                disabled={avatarSaving}
                aria-label="上传联系人头像"
            />
            <div class="lvct-detail__id lvct-detail__hero-text">
                <div class="lvct-detail__hero-title-line">
                    <h3>{current.name}</h3>
                    <span class="lvct-detail__status-badge">
                        <span
                            class="lvct-detail__status-dot"
                            class:lvct-detail__status-dot--warn={relationshipHealth.overdue || relationshipHealth.level === "cold" || relationshipHealth.level === "cool"}
                            class:lvct-detail__status-dot--accent={relationshipHealth.level === "paused"}
                        ></span>
                        {heroStatusText}
                    </span>
                    {#if current.isSelf}
                        <span class="lvct-detail__status-badge">{text("c3_personDetailSelf", "本人")}</span>
                    {/if}
                    {#if preferences && onPreferencesChange}
                        <button
                            type="button"
                            class="lvct-detail__star-icon-btn"
                            class:is-starred={isStarred}
                            title={isStarred ? "取消星标常用" : "设为星标常用"}
                            aria-label={isStarred ? `取消 ${current.name} 的星标` : `将 ${current.name} 设为星标`}
                            onclick={() => void handleToggleStar()}
                        >
                            <Star size={14} strokeWidth={1.6} fill={isStarred ? "currentColor" : "none"} />
                        </button>
                    {/if}
                </div>
                {#if starError}<span class="ft__smaller ft__error" role="alert">{starError}</span>{/if}
                {#if heroIdentityLine || hasResidentCity || hasHometownCity || insights?.backlinks?.length}
                    <p class="lvct-detail__hero-subtitle">
                        {#if heroIdentityLine}<span>{heroIdentityLine}</span>{:else if hometownKey}<span>{text("c3_personDetailHometownP0", "籍贯 · {p0}", { p0: hometownKey.city })}</span>{/if}
                        {#if hasResidentCity}
                            <button
                                type="button"
                                class="lvct-detail__inline-link"
                                style="margin-left: 6px;"
                                title={`筛选 ${personRegion.city} 的同城联系人`}
                                onclick={() => {
                                    void (async () => {
                                        if (await canLeave.requestClose()) {
                                            onClose();
                                            const selfForCity = { ...current, channels, locations: locationsState };
                                            const matched = others.filter((p) => isSameResidentCity(selfForCity, p));
                                            onOpenPeople?.({ itemIds: [current.itemId, ...matched.map((p) => p.itemId)], label: `同城人脉 · ${personRegion.city}` });
                                        }
                                    })();
                                }}
                            >{text("c3_personDetailSameCityContacts", "同城人脉")}</button>
                        {/if}
                        {#if hasHometownCity && hometownKey}
                            <button
                                type="button"
                                class="lvct-detail__inline-link"
                                style={heroIdentityLine || hasResidentCity || hometownKey ? "margin-left: 6px;" : undefined}
                                title={`筛选老家在 ${hometownKey.city} 的同乡联系人`}
                                onclick={() => {
                                    const targetHometownCity = hometownKey.city;
                                    void (async () => {
                                        if (await canLeave.requestClose()) {
                                            onClose();
                                            const selfForHometown = { ...current, channels, locations: locationsState };
                                            const matched = others.filter((p) => p.itemId !== current.itemId && isSameHometownCity(selfForHometown, p));
                                            onOpenPeople?.({ itemIds: [current.itemId, ...matched.map((p) => p.itemId)], label: `同乡人脉 · ${targetHometownCity}` });
                                        }
                                    })();
                                }}
                            >{text("c3_personDetailSameHometownContacts", "同乡人脉")}</button>
                        {/if}
                        {#if insights?.backlinks?.length}
                            <button
                                type="button"
                                class="lvct-detail__inline-link"
                                style="margin-left: 6px;"
                                onclick={() => void selectTab("activity")}
                            >{insights.backlinks.length} {text("c3_personDetailBacklinks", "处反链")}</button>
                        {/if}
                    </p>
                {/if}
                {#if avatarError}
                    <span class="ft__smaller ft__error" role="alert">{avatarError}</span>
                {/if}
                <div class="lvct-detail__hero-tags" aria-label="联系人标签">
                    {#each current.tags as tag (tag)}
                        <span class="lvct-detail__tag-chip">
                            <span>#{tag}</span>
                            <button
                                type="button"
                                class="lvct-detail__tag-remove"
                                aria-label={`移除标签 ${tag}`}
                                title={`移除标签 ${tag}`}
                                disabled={adoptingTags || busy}
                                onclick={() => void handleRemoveTag(tag)}
                            >×</button>
                        </span>
                    {/each}
                    <button
                        type="button"
                        class="lvct-detail__tag-add-btn"
                        aria-expanded={tagAddOpen}
                        disabled={adoptingTags || busy}
                        onclick={() => { tagAddOpen = !tagAddOpen; }}
                    >{text("c3_personDetailTag", "+ 标签")}</button>
                </div>
                {#if tagAddOpen}
                    <div class="lvct-detail__tag-editor" role="group" aria-label="添加标签">
                        <div class="lvct-detail__tag-input-row">
                            <input
                                type="text"
                                class="b3-text-field b3-text-field--small"
                                placeholder="输入标签按 Enter 添加…"
                                aria-label="输入新标签"
                                maxlength="40"
                                disabled={adoptingTags || busy}
                                bind:value={newTagDraft}
                                onkeydown={(e) => {
                                    if (e.isComposing || e.keyCode === 229) return;
                                    if (e.key === "Enter") { e.preventDefault(); void handleAddCustomTag(); }
                                    else if (e.key === "Escape") { e.stopPropagation(); tagAddOpen = false; }
                                }}
                            />
                            <button
                                type="button"
                                class="b3-button b3-button--primary b3-button--small"
                                disabled={adoptingTags || busy || !newTagDraft.trim()}
                                onclick={() => void handleAddCustomTag()}
                            >{text("personAliasesAdd", "添加")}</button>
                        </div>
                        {#if frequentHistoryTags.length > 0}
                            <div class="lvct-detail__tag-presets">
                                {#each frequentHistoryTags as htag (htag)}
                                    <button
                                        type="button"
                                        class="b3-chip font-size-11"
                                        disabled={adoptingTags || busy}
                                        onclick={() => void handleAdoptTag(htag)}
                                    >+ {htag}</button>
                                {/each}
                            </div>
                        {/if}
                    </div>
                {/if}
            </div>
        </div>

        <div class="lvct-detail__header-actions lvct-detail__hero-actions">
            {#if previousPerson || nextPerson}
                <div class="lvct-detail__header-nav" role="group" aria-label={text("wb2_detailNavAria", "上一位 / 下一位联系人")}>
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small lvct-detail__nav-btn"
                        style="min-height:44px;min-width:44px;"
                        onclick={() => void navigate(previousPerson)}
                        disabled={!previousPerson || busy}
                        aria-label={previousPerson ? text("wb2_detailPreviousAria", "上一位：{name}", { name: previousPerson.name }) : text("detailPrevious", "")}
                        title={previousPerson ? text("wb2_detailPreviousTitle", "上一位：{name} (Alt+←)", { name: previousPerson.name }) : undefined}
                    >{text("detailPrevious", "")}</button>
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small lvct-detail__nav-btn"
                        style="min-height:44px;min-width:44px;"
                        onclick={() => void navigate(nextPerson)}
                        disabled={!nextPerson || busy}
                        aria-label={nextPerson ? text("wb2_detailNextAria", "下一位：{name}", { name: nextPerson.name }) : text("detailNext", "")}
                        title={nextPerson ? text("wb2_detailNextTitle", "下一位：{name} (Alt+→)", { name: nextPerson.name }) : undefined}
                    >{text("detailNext", "")}</button>
                </div>
            {/if}
            <button
                type="button"
                class="b3-button b3-button--primary lvct-detail__quick-record-btn"
                onclick={scrollToRecordSection}
                title="为当前联系人快速记录一笔互动"
            >
                <Plus size={14} strokeWidth={1.6} /> <span>{text("dashQuickRecord", "记一笔")}</span>
            </button>
            <button
                type="button"
                class="b3-button b3-button--outline lvct-detail__edit-btn"
                onclick={() => (editing = true)}
                disabled={busy || deleting}
            ><span>{text("detailEdit", "")}</span></button>
            <button
                type="button"
                class="b3-button b3-button--outline lvct-detail__icebreaker-btn"
                onclick={() => (icebreakerModalOpen = true)}
                title={text("detailPreMeetingTitle", "")}
            >
                <Sparkles size={14} strokeWidth={1.6} /> <span>{text("detailPreMeeting", "")}</span>
            </button>
            <details class="lvct-detail__more-tools" bind:this={moreToolsEl} bind:open={moreToolsOpen}>
                <summary class="b3-button b3-button--outline lvct-detail__more-trigger" title={text("detailMoreTitle", "")} aria-label={text("detailMoreTitle", "")}>
                    <MoreHorizontal size={15} strokeWidth={1.6} />
                    <span>{text("detailMore", "")}</span>
                </summary>
                <div class="lvct-detail__more-tools-panel" bind:this={moreToolsPanelEl} role="group" aria-label={text("detailMoreAria", "")}>
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        onclick={() => { moreToolsOpen = false; void handleOpenPersonDoc(current.docId); }}
                    ><FileText size={13} strokeWidth={1.6} /> {text("detailOpenNoteDoc", "")}</button>
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        onclick={copySiyuanRef}
                    >
                        {#if siyuanRefCopied}
                            <Check size={13} strokeWidth={1.6} class="lvct-text-success" /> {text("detailSiyuanRefCopied", "")}
                        {:else}
                            <Link size={13} strokeWidth={1.6} /> {text("detailCopySiyuanRef", "")}
                        {/if}
                    </button>
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        onclick={copySiyuanUri}
                    >
                        {#if siyuanUriCopied}
                            <Check size={13} strokeWidth={1.6} class="lvct-text-success" /> {text("detailSiyuanUriCopied", "")}
                        {:else}
                            <ExternalLink size={13} strokeWidth={1.6} /> {text("detailCopySiyuanUri", "")}
                        {/if}
                    </button>
                    {#if onOpenGraphPerson}
                        <button
                            type="button"
                            class="b3-button b3-button--outline b3-button--small"
                            onclick={() => { moreToolsOpen = false; void (async () => { if (await canLeave.requestClose()) { onClose(); onOpenGraphPerson?.(current.docId); } })(); }}
                        ><Network size={13} strokeWidth={1.6} /> {text("detailOpenGraph", "")}</button>
                    {/if}
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small lvct-detail__briefing-btn"
                        onclick={() => { moreToolsOpen = false; openBriefingExport(); }}
                    ><CalendarDays size={13} strokeWidth={1.6} /> {text("detailExportBriefing", "")}</button>
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small lvct-detail__business-card-btn"
                        onclick={() => { moreToolsOpen = false; cardModalOpen = true; }}
                    ><Image size={13} strokeWidth={1.6} /> {text("detailGenerateCard", "")}</button>
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        onclick={handleExportVcf}
                    >
                        {#if vcfExported}
                            <Check size={13} strokeWidth={1.6} class="lvct-text-success" /> {text("detailVcfExported", "")}
                        {:else}
                            <ContactRound size={13} strokeWidth={1.6} /> {text("detailExportVcf", "")}
                        {/if}
                    </button>
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        onclick={handleCopyVcf}
                    >
                        {#if vcardCopied}
                            <Check size={13} strokeWidth={1.6} class="lvct-text-success" /> {text("detailVcfCopied", "")}
                        {:else}
                            <Copy size={13} strokeWidth={1.6} /> {text("detailCopyVcf", "")}
                        {/if}
                    </button>
                    {#if onCreateFlashcardsDoc}
                        <button
                            type="button"
                            class="b3-button b3-button--outline b3-button--small lvct-detail__flashcard-btn"
                            onclick={() => { moreToolsOpen = false; void handleGenerateFlashcards(); }}
                            disabled={generatingFlashcards}
                        ><Layers size={13} strokeWidth={1.6} /> {generatingFlashcards ? text("detailFlashcardsGenerating", "") : text("detailFlashcardsBtn", "")}</button>
                    {/if}
                    {#if onSyncDocProfile}
                        <button
                            type="button"
                            class="b3-button b3-button--outline b3-button--small"
                            onclick={() => { void handleSyncDocProfile(); }}
                            disabled={docSyncing}
                        >
                            {#if docSynced}
                                <Check size={13} strokeWidth={1.6} class="lvct-text-success" /> {text("detailDocSynced", "")}
                            {:else}
                                <RefreshCw size={13} strokeWidth={1.6} /> {docSyncing ? text("detailDocSyncing", "") : text("detailSyncDocProfile", "")}
                            {/if}
                        </button>
                    {/if}
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        disabled={avatarSaving}
                        onclick={() => { moreToolsOpen = false; void handlePickAssetAvatar(); }}
                    ><Camera size={13} strokeWidth={1.6} /> {text("c3_personDetailChooseAvatarFromAssets", "从资源库选头像")}</button>
                    {#if current.avatar}
                        <button
                            type="button"
                            class="b3-button b3-button--outline b3-button--small"
                            disabled={avatarSaving}
                            onclick={() => { moreToolsOpen = false; void handleClearAvatar(); }}
                        ><X size={13} strokeWidth={1.6} /> {text("c3_personDetailRemoveAvatar", "移除头像")}</button>
                    {/if}
                    {#if !current.isSelf}
                    <button
                        type="button"
                        class="b3-button b3-button--cancel b3-button--small lvct-detail__delete"
                        onclick={() => { moreToolsOpen = false; confirmDelete(); }}
                        disabled={busy || deleting}
                    ><Trash2 size={13} strokeWidth={1.6} /> {deleting ? text("detailRemoving", "") : text("detailRemove", "")}</button>
                    {/if}
                </div>
            </details>
        </div>
    </div>

    {#if flashcardsDocInfo}
        <div class="lvct-detail__flashcards-notice" role="status">
            <span>{text("detailFlashcardsNotice", "", { count: flashcardsDocInfo.count, hpath: flashcardsDocInfo.hpath })}</span>
            <div class="fn__flex" style="gap: 6px;">
                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => void handleOpenPersonDoc(flashcardsDocInfo!.docId)}>
                    {text("detailOpenInMainEditor", "")}
                </button>
                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (flashcardsDocInfo = null)} title={text("detailCloseNotice", "")}>✕</button>
            </div>
        </div>
    {/if}
    {#if flashcardsError}
        <div class="ft__smaller lvct-text-danger" style="padding: 0 24px;">{flashcardsError}</div>
    {/if}

    <div class="lvct-detail__tabs" role="tablist" tabindex="-1" aria-label="人物详情内容" onkeydown={handleTabKeydown}>
        <button id="lvct-detail-tab-overview" type="button" role="tab" aria-controls="lvct-detail-panel-overview" aria-selected={activeTab === "overview"} tabindex={activeTab === "overview" ? 0 : -1} class:lvct-detail__tab--active={activeTab === "overview"} onclick={() => void selectTab("overview")}>
            {text("detailOverview", "")}
        </button>
        <button id="lvct-detail-tab-activity" type="button" role="tab" aria-controls="lvct-detail-panel-activity" aria-selected={activeTab === "activity"} tabindex={activeTab === "activity" ? 0 : -1} class:lvct-detail__tab--active={activeTab === "activity"} onclick={() => void selectTab("activity")}>
            {text("detailActivity", "")}
            {#if activityTabCount > 0}<span class="lvct-detail__tab-num">{activityTabCount}</span>{/if}
        </button>
        <button id="lvct-detail-tab-records" type="button" role="tab" aria-controls="lvct-detail-panel-records" aria-selected={activeTab === "records"} tabindex={activeTab === "records" ? 0 : -1} class:lvct-detail__tab--active={activeTab === "records"} onclick={() => void selectTab("records")}>
            {text("detailRecords", "")}
            {#if recordsTabCount > 0}<span class="lvct-detail__tab-num">{recordsTabCount}</span>{/if}
        </button>
    </div>

    {#if activeTab === "overview"}
    <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -- tabpanel semantics are required for the tablist contract. -->
    <section id="lvct-detail-panel-overview" class="lvct-detail__overview-panel" role="tabpanel" aria-labelledby="lvct-detail-tab-overview" tabindex="0">
        <div class="lvct-detail__overview-split">
            <!-- 左主栏 65%：无套娃边框，纯靠留白与 1px 细线呼吸 -->
            <div class="lvct-detail__overview-main">
                {#if lifecycleReadFailed}
                    <div class="lvct-form__error" role="alert">
                        {lifecycleError}
                        <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => void loadLifecycleStage()}>{text("retryRead", "重试读取")}</button>
                    </div>
                {/if}
                {#if nextFollowUp}
                    <div class="lvct-detail__followup-strip" class:is-done={nextFollowUp.status === "done"}>
                        <div>
                            <div class="lvct-detail__followup-kicker">{dueLabel(nextFollowUp.dueDate, todayKey)} · {nextFollowUp.dueDate}</div>
                            <div class="lvct-detail__followup-title">{nextFollowUp.title || text("fuKeepInTouch", "")}</div>
                        </div>
                        <button
                            type="button"
                            class="lvct-detail__check-pill"
                            disabled={followUpBusy}
                            onclick={() => void completeFollowUp(nextFollowUp)}
                        >
                            <span class="lvct-detail__check-circle"></span>
                            <span>{text("c3_personDetailMarkDone", "标记完成")}</span>
                        </button>
                    </div>
                {:else if !current.isSelf && (relationshipHealth.level === "cold" || (relationshipHealth.overdue && relationshipHealth.overdueDays >= 14))}
                    <div class="lvct-detail__followup-strip lvct-detail__followup-strip--cool" role="status">
                        <div>
                            <div class="lvct-detail__followup-kicker">{relationshipHealth.elapsedDays != null ? text("c3_personDetailCoolingRelationshipReminderP0DaySSinceLast", "关系渐冷提醒 · 已隔 {p0} 天", { p0: relationshipHealth.elapsedDays }) : text("c3_personDetailCoolingRelationshipReminderManyDays", "关系渐冷提醒 · 已隔多天")}</div>
                            <div class="lvct-detail__followup-title">{text("c3_personDetailTimeSinceYourLastContactExceedsTheSuggested", "距上次联系已超过建议节奏，顺手记一笔或安排回访")}</div>
                        </div>
                        <button type="button" class="lvct-detail__link-action" onclick={() => void selectTab("activity")}>{text("c3_personDetailScheduleFollowUp", "安排跟进 →")}</button>
                    </div>
                {/if}

                {#if !current.isSelf && upcomingAnniversaryMilestones.length > 0}
                    <AnniversaryMilestoneBanner
                        milestones={upcomingAnniversaryMilestones}
                        onApplyGreeting={async (greeting) => {
                            if (noteText.trim() && noteText.trim() !== greeting) {
                                const ok = await confirmDialog({
                                    title: text("topicsConvertConfirmTitle", ""),
                                    message: "当前已有未记录的互动备注草稿，填入祝贺词将替换当前草稿。确定继续吗？",
                                    confirmLabel: text("topicsConvertConfirmBtn", ""),
                                    cancelLabel: text("topicsConvertCancelBtn", ""),
                                });
                                if (!ok) return;
                            }
                            noteText = greeting;
                            await focusActivityQuickNote();
                        }}
                        {i18n}
                    />
                {/if}

                <!-- 手机端 390×844 首屏快联胶囊条（桌面端隐藏，移动端 order:1 紧接个人备注） -->
                {#if channels.some((c) => c.type !== "address") || cityDisplay}
                    <div class="lvct-detail__mobile-quick-contacts" role="region" aria-label="快捷联系方式">
                        {#each channels.filter((c) => c.type !== "address").slice(0, 4) as ch (ch.id)}
                            {@const isMasked = privacyMaskActive && revealSeconds === 0 && (ch.type === "phone" || ch.type === "wechat" || ch.type === "email")}
                            {@const displayValue = isMasked ? maskContactValue(ch.type, ch.value) : ch.value}
                            <button
                                type="button"
                                class="lvct-detail__mobile-quick-pill"
                                title={copiedField === ch.id ? "已复制" : "点击复制 " + ch.label}
                                onclick={() => void handleCopyField(ch.value, ch.id)}
                            >
                                {#if ch.type === "phone"}<Phone size={12} strokeWidth={1.6} />
                                {:else if ch.type === "wechat"}<MessageCircle size={12} strokeWidth={1.6} />
                                {:else if ch.type === "email"}<Mail size={12} strokeWidth={1.6} />
                                {:else if ch.type === "address"}<MapPin size={12} strokeWidth={1.6} />
                                {:else}<Globe size={12} strokeWidth={1.6} />{/if}
                                <span class="lvct-mono">{copiedField === ch.id ? "已复制 ✓" : displayValue}</span>
                            </button>
                        {/each}
                    </div>
                {/if}

                <!-- 结构化档案摘要：固定优先级（单位与组织 → 职业与特长 → 关系与重要日期），有内容才展示、空块不占位 -->
                {#if overviewCards.length > 0}
                    <section class="lvct-detail__overview-cards" aria-label={text("c3_personDetailOverviewCardsAria", "结构化档案摘要")}>
                        {#each overviewCards as card (card.key)}
                            <article class="lvct-detail__overview-card lvct-detail__overview-card--{card.key}">
                                <div class="lvct-detail__overview-card-head">
                                    <span class="lvct-detail__overview-card-title">
                                        {#if card.key === "org"}<Building2 size={13.5} strokeWidth={1.6} />{/if}
                                        {#if card.key === "occupations"}<Star size={13.5} strokeWidth={1.6} />{/if}
                                        {#if card.key === "relations"}<CalendarDays size={13.5} strokeWidth={1.6} />{/if}
                                        {card.title}
                                    </span>
                                    {#if card.overflow > 0}
                                        <button type="button" class="lvct-detail__link-action lvct-detail__overview-card-more" title={text("c3_personDetailViewFullArchive", "查看完整档案")} onclick={() => void selectTab("records")}>
                                            {text("c3_personDetailOverviewMore", "还有 {p0} 项 →", { p0: card.overflow })}
                                        </button>
                                    {/if}
                                </div>
                                {#if card.key === "occupations"}
                                    <div class="lvct-detail__overview-card-chips">
                                        {#each card.chips as chip (chip.name + ":" + chip.meta)}
                                            <span class="lvct-chip lvct-chip--tag lvct-detail__overview-card-chip" title={[chip.name, chip.meta].filter(Boolean).join(" · ")}>
                                                {chip.name}{#if chip.meta}<small> · {chip.meta}</small>{/if}
                                            </span>
                                        {/each}
                                    </div>
                                {:else}
                                    <div class="lvct-detail__overview-card-lines">
                                        {#each card.lines as line, index (index + ":" + line.text)}
                                            <div class="lvct-detail__overview-card-line" title={line.text}>
                                                <span class="lvct-detail__overview-card-line-text">{line.text}</span>
                                                {#if line.tag}<span class="lvct-detail__overview-card-tag">{line.tag}</span>{/if}
                                            </div>
                                        {/each}
                                    </div>
                                {/if}
                            </article>
                        {/each}
                    </section>
                {/if}

                {#if overviewCards.length === 0 && !personNote.trim() && !personNoteLoading && !personNoteEditing}
                    <p class="lvct-detail__overview-empty-hint">{text("c3_personDetailOverviewEmptyHint", "还没有结构化档案；点右上角「编辑」补充单位、职业和联系方式，或在下方记录个人备注。")}</p>
                {/if}

                {#if onLoadPersonNote && onSavePersonNote}
                    <div class="lvct-detail__main-section lvct-detail__overview-note-wrap">
                        {@render sharedPersonNoteCard("个人备注", "lvct-detail__overview-note-card", true)}
                    </div>
                {/if}
            </div>

            <!-- 右信息侧栏 35%：极淡冷雾底 + 左侧 1px 分割线 -->
            <aside class="lvct-detail__overview-rail" aria-label="联系与档案侧栏">
                <!-- 联系方式 -->
                <div class="lvct-detail__rail-group">
                    <div class="lvct-detail__rail-head">
                        <span>{text("c3_personDetailContactInfo", "联系方式")}</span>
                        <div class="lvct-detail__rail-head-actions">
                            <button
                                type="button"
                                class="lvct-detail__icon-toggle lvct-privacy-shield-btn"
                                class:is-on={privacyMaskActive && revealSeconds === 0}
                                aria-pressed={privacyMaskActive}
                                aria-label={!privacyMaskActive
                                    ? text("detailPrivacyMaskTip", "")
                                    : revealSeconds > 0
                                        ? text("detailPrivacyClickToRemask", "")
                                        : text("detailPrivacyLongPressHint", "")}
                                title={!privacyMaskActive
                                    ? text("detailPrivacyMaskTip", "")
                                    : revealSeconds > 0
                                        ? text("detailPrivacyRevealedTip", "", { seconds: revealSeconds })
                                        : text("detailPrivacyLongPressHint", "")}
                                onpointerdown={handlePrivacyPointerDown}
                                onpointerup={handlePrivacyPointerUp}
                                onpointerleave={handlePrivacyPointerUp}
                                onpointercancel={handlePrivacyPointerUp}
                                onclick={handlePrivacyClick}
                                onkeydown={handlePrivacyKeyDown}
                                onkeyup={handlePrivacyKeyUp}
                                onblur={handlePrivacyKeyBlur}
                                oncontextmenu={(event) => event.preventDefault()}
                            >
                                {#if privacyMaskActive && revealSeconds === 0}
                                    <EyeOff size={13} strokeWidth={1.6} />
                                    <span>{text("c3_personDetailMasked", "已遮挡")}</span>
                                {:else if privacyMaskActive && revealSeconds > 0}
                                    <Eye size={13} strokeWidth={1.6} />
                                    <span>{revealSeconds}s</span>
                                {:else}
                                    <Eye size={13} strokeWidth={1.6} />
                                    <span>{text("c3_personDetailMask", "遮挡")}</span>
                                {/if}
                            </button>
                            <button type="button" class="lvct-detail__icon-toggle" onclick={() => void openChannelsEditor()} title={text("c3_personDetailContactInfo", "联系方式")} aria-label={text("c3_personDetailContactInfo", "联系方式")}>
                                <Pencil size={12} strokeWidth={1.6} />
                            </button>
                        </div>
                    </div>
                    {#if privacyMaskActive}
                        <p class="ft__smaller ft__on-surface lvct-privacy-shield-hint" style="margin: 2px 0 6px;">
                            {revealSeconds > 0
                                ? text("wb2_privacyRevealedHint", "已临时显示 {seconds} 秒；点击可重新遮挡，长按或右键切换常显", { seconds: revealSeconds })
                                : text("wb2_privacyClickRevealHint", "点击临时显示，长按或右键切换常显")}
                        </p>
                    {/if}
                    {#if privacyUndoVisible}
                        <div class="lvct-privacy-shield-undo" role="status" aria-live="polite">
                            <span>{text("detailPrivacyOffUndoHint", "")}</span>
                            <button type="button" class="lvct-detail__link-action" onclick={undoPrivacyMaskDisable}>
                                {text("detailPrivacyUndo", "")}
                            </button>
                        </div>
                    {/if}

                    {#if quickChannels.length === 0 && overviewAddressRows.length === 0}
                        <p class="lvct-detail__quiet-hint">{text("c3_personDetailNoContactInfoRecordedYet", "暂未登记联系方式，")}<button type="button" class="lvct-detail__inline-link" onclick={() => (editing = true)}>{text("c3_personDetailAddNow", "去补充")}</button></p>
                    {:else}
                        {#if quickChannels.length > 0}
                            <div class="lvct-detail__contact-rows">
                                {#each quickChannels as ch (ch.id)}
                                    {@const isMasked = privacyMaskActive && revealSeconds === 0 && (ch.type === "phone" || ch.type === "wechat" || ch.type === "email")}
                                    {@const displayValue = isMasked ? maskContactValue(ch.type, ch.value) : ch.value}
                                    <button
                                        type="button"
                                        class="lvct-detail__contact-row"
                                        title={copiedField === ch.id ? text("copied", "已复制") : text("c3_personDetailClickToCopyField", "点击复制 {p0}", { p0: ch.label })}
                                        onclick={() => void handleCopyField(ch.value, ch.id)}
                                    >
                                        <span class="lvct-detail__contact-main">
                                            {#if ch.type === "phone"}
                                                <Phone size={13.5} strokeWidth={1.6} />
                                            {:else if ch.type === "wechat"}
                                                <MessageCircle size={13.5} strokeWidth={1.6} />
                                            {:else if ch.type === "email"}
                                                <Mail size={13.5} strokeWidth={1.6} />
                                            {:else}
                                                <Globe size={13.5} strokeWidth={1.6} />
                                            {/if}
                                            <span class="lvct-detail__contact-val" class:is-text={ch.type === "custom"}>{displayValue}</span>
                                        </span>
                                        <span class="lvct-detail__copy-hint" class:is-copied={copiedField === ch.id}>
                                            {#if copiedField === ch.id}
                                                <Check size={12.5} strokeWidth={1.6} />
                                                <span>{text("copied", "")}</span>
                                            {:else}
                                                <Copy size={12.5} strokeWidth={1.6} />
                                            {/if}
                                        </span>
                                    </button>
                                {/each}
                            </div>
                        {/if}

                        {#if overviewAddressRows.length > 0}
                            <div class="lvct-detail__address-overview" role="group" aria-label={text("c3_personDetailAddressLocationShort", "地址与位置")}>
                                <div class="lvct-detail__rail-subhead">{text("c3_personDetailAddressLocationShort", "地址与位置")}</div>
                                <div class="lvct-detail__contact-rows lvct-detail__address-rows">
                                    {#each overviewAddressRows as row (row.id)}
                                        {@const addressMasked = privacyMaskActive && revealSeconds === 0}
                                        {@const addressDisplay = addressMasked ? text("c3_personDetailAddressMasked", "已遮挡") : row.value}
                                        {@const addressCopyValue = row.channel.value || row.value}
                                        <div class="lvct-detail__contact-row lvct-detail__contact-row--address lvct-detail__overview-address-row">
                                            <div class="lvct-detail__contact-main lvct-detail__overview-address-main">
                                                <MapPin size={13.5} strokeWidth={1.6} />
                                                <span class="lvct-detail__address-label">{row.label}</span>
                                                <span class="lvct-detail__contact-val is-text lvct-detail__address-value" title={row.value}>{addressDisplay}</span>
                                            </div>
                                            <span class="lvct-detail__contact-row-actions">
                                                <button
                                                    type="button"
                                                    class="lvct-detail__icon-toggle"
                                                    title={copiedField === row.id ? text("copied", "已复制") : text("c3_personDetailCopyField", "复制{p0}", { p0: row.label })}
                                                    aria-label={copiedField === row.id ? text("copied", "已复制") : text("c3_personDetailCopyField", "复制{p0}", { p0: row.label })}
                                                    onclick={() => void handleCopyField(addressCopyValue, row.id)}
                                                >
                                                    {#if copiedField === row.id}
                                                        <Check size={12.5} strokeWidth={1.6} />
                                                    {:else}
                                                        <Copy size={12.5} strokeWidth={1.6} />
                                                    {/if}
                                                </button>
                                                <button
                                                    type="button"
                                                    class="lvct-detail__icon-toggle lvct-detail__overview-amap-btn"
                                                    title={text("c3_personDetailViewThisAddressInAmap", "在高德查看此地址")}
                                                    aria-label={text("c3_personDetailViewThisAddressInAmap", "在高德查看此地址")}
                                                    onclick={() => openAmapAddressConfirm(row.channel)}
                                                >
                                                    <ExternalLink size={12.5} strokeWidth={1.6} />
                                                </button>
                                                {#if row.kind === "channel"}
                                                    <button
                                                        type="button"
                                                        class="lvct-detail__icon-toggle"
                                                        title={text("c3_personDetailEditField", "编辑{p0}", { p0: row.label })}
                                                        aria-label={text("c3_personDetailEditField", "编辑{p0}", { p0: row.label })}
                                                        onclick={() => void editAddressChannel(row.channel)}
                                                    >
                                                        <Pencil size={12.5} strokeWidth={1.6} />
                                                    </button>
                                                {/if}
                                            </span>
                                        </div>
                                    {/each}
                                </div>
                                {#if overviewAddressHidden > 0}
                                    <button type="button" class="lvct-detail__link-action lvct-detail__overview-address-more" onclick={() => void selectTab("records")}>
                                        {text("c3_personDetailOverviewMoreAddresses", "还有 {p0} 个地址，见完整档案 →", { p0: overviewAddressHidden })}
                                    </button>
                                {/if}
                            </div>
                        {/if}
                    {/if}
                    {#if copyFieldError}
                        <p class="lvct-form__error" role="alert" style="margin: 6px 0 0;">{copyFieldError}</p>
                    {/if}
                </div>

                <!-- 联系节奏（极简文字摘要 + 细腻 4px 单色进度细条） -->
                <div class="lvct-detail__rail-group">
                    <div class="lvct-detail__rail-head">
                        <span>{text("storeModuleCadences", "联系节奏")}</span>
                        <span>{text("c3_personDetailP0InteractionSInTotal", "累计 {p0} 次往来", { p0: insights?.totalEvents ?? 0 })}</span>
                    </div>
                    <div class="lvct-detail__rhythm-summary">
                        <strong>
                            {#if cadenceMode === "paused"}
                                {text("cadencePausedDesc", "已暂停提醒")}
                            {:else if relationshipHealth.elapsedDays != null}
                                {text("c3_personDetailP0DaySSinceLastContactEveryP1", "已隔 {p0} 天 / 建议每 {p1} 天", { p0: relationshipHealth.elapsedDays, p1: targetCadenceDays })}
                            {:else}
                                {text("c3_personDetailNoInteractionsYetEveryP0DaySRecommended", "尚未建立互动记录 · 建议每 {p0} 天", { p0: targetCadenceDays })}
                            {/if}
                        </strong>
                        <span>{cadenceMode === "paused" || relationshipHealth.elapsedDays == null ? "—" : rhythmProgressPct + "%"}</span>
                    </div>
                    <div class="lvct-detail__rhythm-track" role="progressbar" aria-valuenow={rhythmProgressPct} aria-valuemin={0} aria-valuemax={100}>
                        <div class="lvct-detail__rhythm-fill" class:is-overdue={relationshipHealth.overdue} style={"width: " + rhythmProgressPct + "%;"}></div>
                    </div>
                    <p class="lvct-detail__rhythm-caption">{rhythmStatusText}</p>
                </div>

            </aside>
        </div>

        <!-- 底部极轻一行入口提示 -->
        <div class="lvct-detail__sheet-footer">
            <span>{recordsTabCount > 0
                ? text("c3_personDetailTheOtherP0ProfileFavorAndRelationshipItems", "其余 {p0} 项档案、人情与关系已收在「完整档案」页签", { p0: recordsTabCount })
                : text("c3_personDetailMoreProfileFavorAndRelationsInFullProfile", "更多档案、人情与关系在「完整档案」页签")}</span>
            <button type="button" class="lvct-detail__link-action" onclick={() => void selectTab("records")}>
                {text("c3_personDetailViewFullProfile", "查看完整档案")} <ArrowRight size={12.5} strokeWidth={1.6} />
            </button>
        </div>
    </section>
    {:else if activeTab === "activity"}

    <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -- tabpanel semantics are required for the tablist contract. -->
    <section id="lvct-detail-panel-activity" class="lvct-detail__tab-panel" role="tabpanel" aria-labelledby="lvct-detail-tab-activity" tabindex="0">
    <div class="lvct-detail__activity-quickbar">
        <QuickRecordComposer
            bind:this={activityComposerRef}
            mode="compact"
            multiline={false}
            person={current}
            {i18n}
            bind:note={noteText}
            bind:type={recordType}
            bind:direction={recordDirection}
            bind:date={recordDate}
            bind:saveAsFact={detailSaveAsFact}
            bind:factCategory={detailFactCategory}
            bind:isTaboo={detailFactIsTaboo}
            showPersonPicker={false}
            showDiarySync={false}
            showFactOption={true}
            showTemplates={true}
            inputWrapClass="lvct-detail__record lvct-detail__quick-note-wrap"
            inputClass="lvct-detail__quick-note-input"
            submitClass="lvct-detail__quick-note-enter"
            submitLabel={text("wb2_quickRecordAction", "记一笔")}
            onNoteInput={() => { recorded = false; quickSaveSuccessToast = false; }}
            onSave={handleDetailComposerSave}
        />
        {#if noteText.trim().length >= 4}
            <div class="lvct-detail__quick-type-row" style="margin-top: 6px; justify-content: space-between;">
                <button type="button" class="lvct-detail__link-action" disabled={busy} onclick={handleAutoExtractFacts}>
                    <Sparkles size={12} strokeWidth={1.6} /> {text("c3_personDetailExtractKeyPoints", "智能提炼要点")}
                </button>
            </div>
        {/if}
        {#if extractedFactsPreview.length > 0}
            <div class="lvct-detail__extracted-preview" role="region" aria-label={text("c3_personDetailExtractKeyPoints", "智能提炼要点")}>
                <div class="lvct-detail__section-label-row" style="margin-bottom: 6px;">
                    <span class="lvct-detail__section-hint">{text("c3_personDetailFoundP0MemoryPointS", "识别出 {p0} 条记忆要点", { p0: extractedFactsPreview.length })}</span>
                    <button type="button" class="lvct-detail__link-action" disabled={factsSaving} onclick={() => void adoptAllExtractedFacts()}>{text("c3_personDetailAdoptAll", "全部采纳")}</button>
                </div>
                {#each extractedFactsPreview as ef (ef.id)}
                    <div class="lvct-detail__extracted-row">
                        <span>{ef.text}</span>
                        <button type="button" class="lvct-detail__link-action" disabled={factsSaving} onclick={() => void adoptExtractedFact(ef)}>{text("c3_personDetailAccept", "+ 采纳")}</button>
                    </div>
                {/each}
            </div>
        {/if}
        {#if factsSaveError}
            <div class="lvct-form__error" role="alert" style="margin-top: 6px;">{factsSaveError}</div>
        {/if}
        {#if quickSaveSuccessToast}
            <div class="lvct-detail__quick-note-toast" role="status">{text("c3_personDetailAddedToInteractionTimelineP0", "已记入互动时间线{p0}", { p0: detailSaveAsFact ? text("c3_personDetailAndSyncedToRememberedFacts", "并同步至记住的事") : "" })}</div>
        {/if}
        {#if templatesSupported}
            {#if templateLoadError}
                <div class="lvct-form__error" role="alert">
                    {text("c3_personDetailFailedToLoadTemplateP0", "模板读取失败：{p0}", { p0: templateLoadError })}
                    <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={loadTemplates}>{text("c3_personDetailRetryTemplate", "重试模板")}</button>
                </div>
            {/if}
            <div class="lvct-detail__record fn__flex lvct-detail__template-row" style="margin-bottom: 8px;">
                <select class="b3-select fn__flex-1" aria-label="选用备注模板" bind:value={templateChoice} onchange={applyTemplate} disabled={busy || templates.length === 0}>
                    <option value="">{templates.length === 0 ? text("tplEmptyHint", "") : text("tplPick", "")}</option>
                    {#each templates as template (template.id)}<option value={template.id}>{template.name}</option>{/each}
                </select>
                <button class="b3-button b3-button--outline b3-button--small" onclick={() => (templateManagerOpen = true)} disabled={busy}>{text("tplManage", "")}</button>
            </div>
        {/if}
    </div>
    <section class="lvct-detail__section">
        <div class="lvct-detail__section-head" style="margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
            <h4 style="margin: 0;">{text("c3_personDetailInteractionsSharedAttendanceP0", "互动与共同出席{p0}", { p0: insights ? text("c3_personDetailP0Total", "（共 {p0} 条）", { p0: insights.totalEvents }) : "" })}</h4>
            {#if filteredTimeline.length > 0}
                <button
                    type="button"
                    class="b3-button b3-button--text b3-button--small lvct-detail__copy-timeline-btn"
                    style="display: inline-flex; align-items: center; gap: 4px;"
                    title="将当前联系人的互动往来记录格式化为 Markdown 列表复制到剪贴板"
                    onclick={copyTimelineMarkdown}
                >
                    {#if timelineCopied}
                        <Check size={12} strokeWidth={1.6} class="lvct-text-success" />
                        <span class="lvct-text-success">{text("c3_personDetailInteractionHistoryCopied", "已复制往来记录")}</span>
                    {:else}
                        <Copy size={12} strokeWidth={1.6} />
                        <span>{text("c3_personDetailCopyInteractionHistory", "复制往来记录")}</span>
                    {/if}
                </button>
            {/if}
        </div>
        {#if historyToday.length > 0}
            <div class="lvct-detail__history" role="region" aria-label="历史上的今天">
                <b><CalendarDays size={14} aria-hidden="true" /> {text("c3_personDetailOnThisDay", "历史上的今天")}</b>
                {#each historyToday as item (item.eventId)}
                    <div class="lvct-detail__timeline-row">
                        <span class="ft__on-surface">{item.localDate}</span>
                        <span class="lvct-detail__timeline-note">{item.note || "互动"}</span>
                    </div>
                {/each}
            </div>
        {/if}

        <div class="lvct-detail__activity-subnav" style="margin-bottom: 12px;">
            <div class="lvct-seg" role="group" aria-label="互动子视图切换">
                <button
                    type="button"
                    class="lvct-seg__item"
                    class:lvct-seg__item--active={activitySubTab === "log"}
                    aria-pressed={activitySubTab === "log"}
                    onclick={() => (activitySubTab = "log")}
                >
                    <Clock size={13} strokeWidth={1.6} />
                    <span>{text("activitySubTabLog", "")}</span>
                </button>
                <button
                    type="button"
                    class="lvct-seg__item"
                    class:lvct-seg__item--active={activitySubTab === "milestones"}
                    aria-pressed={activitySubTab === "milestones"}
                    onclick={() => (activitySubTab = "milestones")}
                >
                    <Flag size={13} strokeWidth={1.6} />
                    <span>{text("activitySubTabMilestones", "")} ({contactMilestones.length})</span>
                </button>
            </div>
        </div>

        {#if activitySubTab === "milestones"}
            <PersonMilestonesTimeline
                person={current}
                milestones={contactMilestones}
                onCreateDoc={onCreateMilestonesDoc ? (p, m) => onCreateMilestonesDoc!(p, m) : undefined}
                onOpenDoc={(docId) => void handleOpenPersonDoc(docId)}
                {i18n}
            />
        {:else}
        {@const trend12m = computeMonthlyInteractionTrend(insights?.timeline ? insights.timeline.map((t) => ({ id: t.eventId, personDocId: current.docId, occurredAt: t.occurredAt ?? (t.localDate ? new Date(t.localDate).getTime() : 0), localDate: t.localDate, source: t.source as any, note: t.note })) : [], 12)}
        <div class="lvct-twenty-activity-header">
            <div class="lvct-twenty-activity-stats">
                <span class="lvct-twenty-activity-title" style="display: inline-flex; align-items: center; gap: 6px;"><TrendingUp size={14} strokeWidth={1.6} /> {text("c3_personDetailInteractionsOverThePastYearP0Times", "近一年互动分布 ({p0} 次)", { p0: trend12m.totalCount })}</span>
                <span class="lvct-twenty-activity-freq">{text("c3_personDetailMonthlyPeakP0Times", "月峰值: {p0} 次", { p0: trend12m.maxCount })}</span>
            </div>
            <div class="lvct-twenty-activity-spark">
                {#each trend12m.months as month}
                    {@const heightPercent = trend12m.maxCount > 0 ? Math.max(10, Math.round((month.count / trend12m.maxCount) * 100)) : 10}
                    <div class="lvct-twenty-spark-bar-wrap" title={`${month.monthKey}：${month.count}次互动`}>
                        <div class="lvct-twenty-spark-bar" style={`height: ${heightPercent}%;`} class:lvct-twenty-spark-bar--active={month.count > 0}></div>
                        <span class="lvct-twenty-spark-label">{month.label}</span>
                    </div>
                {/each}
            </div>
        </div>

        <div class="lvct-detail__activity-filters">
            <input class="b3-text-field" type="search" aria-label="搜索互动备注或日期" placeholder="搜索备注或日期" bind:value={activitySearch} oninput={() => (activityLimit = 20)} />
            <select class="b3-select" aria-label="互动来源" bind:value={activitySource} onchange={() => (activityLimit = 20)}>
                <option value="">{text("c3_personDetailAllSources", "全部来源")}</option>
                <option value="manual">{text("reviewSourceManual", "手动记录")}</option>
                <option value="diary">{text("reviewSourceDiary", "笔记捕获")}</option>
                <option value="api">{text("reviewSourceApi", "外部联动")}</option>
            </select>
        </div>
        <div class="lvct-detail__activity-filters" aria-label="日期范围">
            <input type="date" class="b3-text-field" aria-label="互动开始日期" bind:value={activityFrom} onchange={() => (activityLimit = 20)} />
            <span class="ft__on-surface">~</span>
            <input type="date" class="b3-text-field" aria-label="互动结束日期" bind:value={activityTo} onchange={() => (activityLimit = 20)} />
            <button type="button" class="b3-button b3-button--outline" onclick={() => setQuickRange(30)}>{text("reviewRange30", "最近 30 天")}</button>
            <button type="button" class="b3-button b3-button--outline" onclick={() => setQuickRange(90)}>{text("reviewRange90", "最近 90 天")}</button>
            {#if activityFrom || activityTo || activityType !== "all"}
                <button type="button" class="b3-button b3-button--text" onclick={clearDateRange}>{text("graphClearFilters", "清除筛选")}</button>
            {/if}
        </div>
        <div class="lvct-detail__type-filters" role="tablist" aria-label="按互动类型筛选">
            <button
                type="button"
                role="tab"
                class="b3-chip font-size-11"
                class:b3-chip--primary={activityType === "all"}
                aria-selected={activityType === "all"}
                onclick={() => { activityType = "all"; activityLimit = 20; }}
            >{text("graphTimelineAll", "全部")}</button>
            {#each INTERACTION_TYPES as itype}
                <button
                    type="button"
                    role="tab"
                    class="b3-chip font-size-11"
                    class:b3-chip--primary={activityType === itype}
                    aria-selected={activityType === itype}
                    onclick={() => { activityType = itype; activityLimit = 20; }}
                >
                    {#if itype === "meeting"}<Users size={11.5} strokeWidth={1.6} />{:else if itype === "call"}<Phone size={11.5} strokeWidth={1.6} />{:else if itype === "message"}<MessageCircle size={11.5} strokeWidth={1.6} />{:else if itype === "email"}<Mail size={11.5} strokeWidth={1.6} />{:else if itype === "meal"}<Utensils size={11.5} strokeWidth={1.6} />{:else if itype === "gift"}<Gift size={11.5} strokeWidth={1.6} />{:else}<FileText size={11.5} strokeWidth={1.6} />{/if}
                    <span>{INTERACTION_TYPE_LABELS[itype].label}</span>
                </button>
            {/each}
        </div>
        {#if insights && insights.coAttendance.length > 0}
            <div class="lvct-strip__chips" style="margin-bottom: 6px;">
                {#each insights.coAttendance.slice(0, 5) as item (item.otherDocId)}
                    <span class="lvct-chip lvct-chip--group" style="font-variant-numeric: tabular-nums;">{text("c3_personDetailCoAttendedWithP0P1TimeS", "与 {p0} 同场 {p1} 次", { p0: item.name || text("unknownPerson", "未知联系人"), p1: item.count })}</span>
                {/each}
            </div>
        {/if}
        {#if insightsLoading}
            <ViewState compact loading title="正在加载互动记录" />
        {:else if insightsError}
            <ViewState compact error title="互动记录加载失败" description={insightsError}>
                <button class="b3-button b3-button--outline" onclick={loadInsights}>{text("commonRetry", "")}</button>
            </ViewState>
        {:else if filteredTimeline.length > 0}
            <div class="lvct-detail__timeline">
                {#each monthGroups as group (group.month)}
                    <div class="lvct-detail__month-head">{group.label}（{group.items.length}）</div>
                    {#each group.items as item (item.eventId)}
                        <div class="lvct-detail__timeline-row lvct-bubble-row">
                            <div class="lvct-bubble-badge" title={interactionTypeLabel(item.type, item.direction)}>
                                {#if item.type === "meeting"}<Users size={13.5} strokeWidth={1.6} />{:else if item.type === "call"}<Phone size={13.5} strokeWidth={1.6} />{:else if item.type === "message"}<MessageCircle size={13.5} strokeWidth={1.6} />{:else if item.type === "email"}<Mail size={13.5} strokeWidth={1.6} />{:else if item.type === "meal"}<Utensils size={13.5} strokeWidth={1.6} />{:else if item.type === "gift"}<Gift size={13.5} strokeWidth={1.6} />{:else}<FileText size={13.5} strokeWidth={1.6} />{/if}
                            </div>
                            <div class="lvct-bubble-box">
                                <div class="lvct-bubble-header">
                                    <span class="ft__on-surface lvct-bubble-date">{item.localDate}</span>
                                    <span class="lvct-chip lvct-chip--type" style="padding: 1px 7px; font-size: 12px;">
                                        {interactionTypeLabel(item.type, item.direction)}
                                    </span>
                                    <span class="lvct-detail__timeline-source">{sourceLabels[item.source]}</span>
                                    {#if item.groupSize > 1}<span class="lvct-chip font-size-11">{item.groupSize} {text("c3_personDetailPeopleCoAttended", "人同场")}</span>{/if}
                                    <div class="lvct-bubble-actions">
                                        {#if item.externalRef?.startsWith("block:")}
                                            {@const refBlockId = item.externalRef.slice(6)}
                                            <button
                                                type="button"
                                                class="lvct-detail__ghost-btn lvct-detail__timeline-source-link"
                                                title="点击复制块定位链接 (siyuan://blocks/...)，按住 Ctrl 点击可直接在思源中打开定位该块"
                                                onclick={(e) => copyBlockUri(refBlockId, e)}
                                            >
                                                {#if copiedBlockUriId === refBlockId}
                                                    <Check size={11} strokeWidth={1.6} class="lvct-text-success" />
                                                    <span class="lvct-text-success">{text("copied", "已复制")}</span>
                                                {:else}
                                                    <Link size={11} strokeWidth={1.6} />
                                                    <span>{text("c3_personDetailOriginalText", "原文")}</span>
                                                {/if}
                                            </button>
                                        {/if}
                                        {#if onAmendInteraction}
                                            <button type="button" class="lvct-detail__ghost-btn" title="修改这条互动" aria-label={`修改 ${item.localDate} 的互动`} disabled={busy || editingTimeline?.eventId === item.eventId} onclick={() => startEditTimelineItem(item)}>{text("detailEdit", "编辑")}</button>
                                        {/if}
                                        {#if onDeleteInteraction}
                                            <button type="button" class="lvct-detail__ghost-btn lvct-detail__ghost-btn--danger" title="删除这条互动" aria-label={`删除 ${item.localDate} 的互动`} disabled={busy} onclick={() => deleteTimelineItem(item.eventId)}>{text("tplManagerDelete", "删除")}</button>
                                        {/if}
                                    </div>
                                </div>
                                {#if editingTimeline && editingTimeline.eventId === item.eventId}
                                    <form class="lvct-detail__timeline-edit" onsubmit={(event) => { event.preventDefault(); void commitEditTimelineItem(); }}>
                                        <div class="lvct-detail__timeline-edit-row">
                                            <input class="b3-text-field" type="date" required bind:value={editingTimeline.date} aria-label="互动日期" max={toLocalDateKey(new Date())} />
                                            <select class="b3-select" bind:value={editingTimeline.type} aria-label="互动类型">
                                                {#each INTERACTION_TYPES as itype}
                                                    <option value={itype}>{INTERACTION_TYPE_LABELS[itype].icon} {INTERACTION_TYPE_LABELS[itype].label}</option>
                                                {/each}
                                            </select>
                                            {#if supportsInteractionDirection(editingTimeline.type)}
                                                {@const editDirectionMeta = INTERACTION_DIRECTION_LABELS[editingTimeline.type]}
                                                <select class="b3-select" bind:value={editingTimeline.direction} aria-label="互动方向">
                                                    <option value="">{text("c3_personDetailNoDirection", "不标注方向")}</option>
                                                    {#if editDirectionMeta}
                                                        <option value="outbound">{editDirectionMeta.outbound}</option>
                                                        <option value="inbound">{editDirectionMeta.inbound}</option>
                                                    {/if}
                                                </select>
                                            {/if}
                                        </div>
                                        <textarea
                                            class="b3-text-field"
                                            rows="3"
                                            bind:value={editingTimeline.note}
                                            aria-label="互动内容"
                                            aria-invalid={timelineEditError ? "true" : undefined}
                                            aria-describedby={timelineEditError ? `lvct-timeline-edit-error-${item.eventId}` : undefined}
                                            onkeydown={(event) => { if (event.isComposing || event.keyCode === 229) return; if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void commitEditTimelineItem(); } else if (event.key === "Escape") { event.stopPropagation(); editingTimeline = null; } }}
                                        ></textarea>
                                        {#if timelineEditError}
                                            <div class="lvct-detail__timeline-edit-error" id={`lvct-timeline-edit-error-${item.eventId}`} role="alert">{timelineEditError}</div>
                                        {/if}
                                        <div class="lvct-detail__timeline-edit-actions">
                                            <button type="button" class="b3-button b3-button--text b3-button--small" disabled={busy} onclick={() => { editingTimeline = null; timelineEditError = ""; }}>{text("cancel", "")}</button>
                                            <button type="submit" class="b3-button b3-button--small" disabled={busy}>{busy ? "保存中…" : "保存修改"}</button>
                                        </div>
                                    </form>
                                {:else}
                                <div class="lvct-detail__timeline-note lvct-bubble-note">
                                    {item.note || "互动"}
                                </div>
                                {/if}
                            </div>
                        </div>
                    {/each}
                {/each}
            </div>
            <div class="lvct-detail__activity-more">
                <span class="ft__smaller ft__on-surface">{text("c3_personDetailShowingP0OfP1", "显示 {p0} / {p1} 条", { p0: Math.min(activityLimit, filteredTimeline.length), p1: filteredTimeline.length })}</span>
                {#if activityLimit < filteredTimeline.length}
                    <button class="b3-button b3-button--outline" onclick={() => (activityLimit += 20)}>{text("orgMembersLoadMore", "加载更多")}</button>
                {/if}
            </div>
        {:else if insights && insights.timeline.length > 0}
            <ViewState compact title="没有匹配的互动">
                <button class="b3-button b3-button--outline" onclick={() => { activitySearch = ""; activitySource = ""; activityFrom = ""; activityTo = ""; activityLimit = 20; }}>{text("graphClearFilters", "清除筛选")}</button>
            </ViewState>
        {:else}
            <ViewState compact title="还没有互动记录" description="从一次聊天或见面开始，记录你们的往来。">
                <button class="b3-button b3-button--text" onclick={() => void selectTab("overview")}>{text("c3_personDetailLogAnEntry", "去记一笔")}</button>
            </ViewState>
        {/if}
        {/if}

        <!-- Issue #87：笔记与日志反向链接（Backlinks / 提及）视窗 -->
        {#if insights && insights.backlinks && insights.backlinks.length > 0}
            {@const unconvertedCount = insights.backlinks.filter((item) => !allConvertedBlockIds.has(item.blockId)).length}
            <div class="lvct-detail__section" style="margin-top: 16px; border-top: 1px dashed var(--lvct-border-subtle); padding-top: 14px;">
                <div class="lvct-detail__section-head" style="margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                    <div
                        role="button"
                        tabindex="0"
                        style="cursor: pointer; display: flex; align-items: center; gap: 6px; user-select: none;"
                        onclick={() => (backlinksCollapsed = !backlinksCollapsed)}
                        onkeydown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); backlinksCollapsed = !backlinksCollapsed; } }}
                    >
                        {#if backlinksCollapsed}
                            <ChevronRight size={14} strokeWidth={1.6} />
                        {:else}
                            <ChevronDown size={14} strokeWidth={1.6} />
                        {/if}
                        <h4 style="margin: 0; display: inline-flex; align-items: center; gap: 5px;"><Link2 size={14.5} strokeWidth={1.6} /> {text("c3_personDetailNoteJournalBacklinksP0", "笔记与日志反链（{p0}）", { p0: insights.backlinks.length })}</h4>
                        {#if unconvertedCount > 0}
                            <span class="lvct-chip lvct-bucket--today" style="font-size: 12px; padding: 1px 7px;">{unconvertedCount} {text("c3_personDetailToTransfer", "条待转入")}</span>
                        {:else}
                            <span class="lvct-chip lvct-chip--group font-size-11" style="padding: 1px 7px;">{text("c3_personDetailAllTransferred", "已全部转入")}</span>
                        {/if}
                    </div>
                    <div class="lvct-detail__backlinks-header-actions">
                        <button
                            type="button"
                            class="lvct-detail__ghost-btn lvct-detail__backlinks-copy-summary"
                            title="复制当前过滤后的全部笔记反链为 Markdown 文本"
                            onclick={copyBacklinkSummaryMarkdown}
                        >
                            {#if backlinkSummaryCopied}
                                <Check size={12} strokeWidth={1.6} class="lvct-text-success" />
                                <span class="lvct-text-success">{text("c3_personDetailBacklinkSummaryCopied", "已复制反链摘要")}</span>
                            {:else}
                                <Copy size={12} strokeWidth={1.6} />
                                <span>{text("c3_personDetailCopyBacklinkSummary", "复制反链摘要")}</span>
                            {/if}
                        </button>
                        <button
                            type="button"
                            class="lvct-detail__ghost-btn lvct-detail__backlinks-refresh-btn"
                            title="重新扫描全库笔记中的双链与提及反链"
                            disabled={busy || insightsLoading}
                            onclick={() => void loadInsights()}
                        ><RefreshCw size={12} strokeWidth={1.6} class={insightsLoading ? "fn__rotate" : ""} /> <span>{text("c3_personDetailRefreshBacklinks", "刷新反链")}</span></button>
                        {#if !backlinksCollapsed && unconvertedCount > 0}
                            <button
                                type="button"
                                class="b3-button b3-button--outline b3-button--small lvct-detail__backlinks-convert-all"
                                disabled={busy || batchConverting}
                                onclick={convertAllBacklinks}
                            ><Zap size={12} strokeWidth={1.6} /> <span>{text("c3_personDetailConvertAllToInteractionsP0", "全部转为互动（{p0}）", { p0: unconvertedCount })}</span></button>
                        {/if}
                    </div>
                </div>
                {#if !backlinksCollapsed}
                    <div class="lvct-detail__activity-filters">
                        <input
                            class="b3-text-field fn__flex-1 lvct-detail__backlinks-search"
                            type="search"
                            placeholder="搜索反链笔记标题、内容或日期…"
                            aria-label="搜索反链笔记标题、内容或日期"
                            bind:value={backlinkQuery}
                            style="min-width: 160px;"
                        />
                        <div class="lvct-seg" role="group" aria-label="反链类型筛选">
                            <button
                                type="button"
                                class="lvct-seg__item"
                                class:lvct-seg__item--active={backlinkFilterKind === "all"}
                                aria-pressed={backlinkFilterKind === "all"}
                                onclick={() => (backlinkFilterKind = "all")}
                            >{text("c3_personDetailAllP0", "全部 ({p0})", { p0: insights.backlinks.length })}</button>
                            <button
                                type="button"
                                class="lvct-seg__item"
                                class:lvct-seg__item--active={backlinkFilterKind === "link"}
                                aria-pressed={backlinkFilterKind === "link"}
                                onclick={() => (backlinkFilterKind = "link")}
                            ><Link2 size={12} strokeWidth={1.6} /><span>{text("c3_personDetailLinksP0", "双链 ({p0})", { p0: insights.backlinks.filter((i) => i.kind === "link").length })}</span></button>
                            <button
                                type="button"
                                class="lvct-seg__item"
                                class:lvct-seg__item--active={backlinkFilterKind === "mention"}
                                aria-pressed={backlinkFilterKind === "mention"}
                                onclick={() => (backlinkFilterKind = "mention")}
                            ><AtSign size={12} strokeWidth={1.6} /><span>{text("c3_personDetailMentionsP0", "提及 ({p0})", { p0: insights.backlinks.filter((i) => i.kind === "mention").length })}</span></button>
                        </div>
                    </div>
                    <div class="lvct-detail__backlinks-list">
                        {#if filteredBacklinks.length === 0}
                            <div class="lvct-detail__empty-notice" style="padding: 20px 16px; text-align: center; color: var(--lvct-text-2); font-size: 12px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;">
                                <FileText size={24} strokeWidth={1.6} style="opacity: 0.35;" />
                                <span>{text("c3_personDetailNoMatchingBacklinkRecords", "没有匹配的反链记录。")}</span>
                                {#if backlinkQuery || backlinkFilterKind !== "all"}
                                    <button type="button" class="lvct-detail__ghost-btn" onclick={() => { backlinkQuery = ""; backlinkFilterKind = "all"; }}>{text("graphClearFilters", "清除筛选")}</button>
                                {/if}
                            </div>
                        {/if}
                        {#each backlinkMonthGroups as group (group.month)}
                            <div class="lvct-detail__month-head" style="margin-top: 8px; margin-bottom: 4px;">
                                {text("c3_personDetailP0P1Backlinks", "{p0}（{p1} 条反链）", { p0: group.label, p1: group.items.length })}
                            </div>
                            {#each group.items as bItem (bItem.blockId)}
                                {@const timeInfo = bItem.timeInfo}
                                {@const inferredType = inferInteractionType(bItem.content)}
                                <div class="lvct-detail__timeline-row lvct-backlink-card">
                                    <div class="lvct-detail__backlink-head">
                                        <div class="lvct-detail__backlink-meta">
                                            <span class="ft__on-surface" style="font-weight: 600; font-size: 12px; display: inline-flex; align-items: center; gap: 4px;" title={timeInfo.sourceKind === "diary_title" ? "根据日记标题识别发生日期" : "根据段落创建时间识别发生日期"}>
                                                <Calendar size={12.5} strokeWidth={1.6} /> {timeInfo.localDate}
                                            </span>
                                            <span class="lvct-chip lvct-chip--group font-size-11" style="display: inline-flex; align-items: center; gap: 3px;">
                                                <FileText size={11.5} strokeWidth={1.6} /> {bItem.docTitle}
                                            </span>
                                            {#if bItem.kind === "link"}
                                                <span class="lvct-chip--link-pill"><Link2 size={11} strokeWidth={1.6} /> {text("captureBadgeLink", "双链")}</span>
                                            {:else}
                                                <span class="lvct-chip--mention-pill"><AtSign size={11} strokeWidth={1.6} /> {text("c3_personDetailMention", "提及")}</span>
                                            {/if}
                                            <span class="lvct-detail__timeline-source" title={`智能识别互动类型为 ${INTERACTION_TYPE_LABELS[inferredType]?.label ?? "其他"}`}>
                                                {INTERACTION_TYPE_LABELS[inferredType]?.label ?? "互动"}
                                            </span>
                                        </div>
                                        <div class="lvct-detail__backlink-actions">
                                            <button
                                                type="button"
                                                class="lvct-detail__ghost-btn"
                                                title="在思源中打开该日志文档"
                                                onclick={() => void handleOpenPersonDoc(bItem.rootId)}
                                            >{text("captureOpenNote", "打开原笔记")}</button>
                                            <button
                                                type="button"
                                                class="lvct-detail__ghost-btn lvct-detail__copy-block-ref-btn"
                                                title="点击复制块引用深度定位链接，按住 Ctrl 点击可直接在思源中打开定位该块"
                                                onclick={(e) => copyBlockUri(bItem.blockId, e)}
                                            >
                                                {#if copiedBlockUriId === bItem.blockId}
                                                    <Check size={11} strokeWidth={1.6} class="lvct-text-success" />
                                                    <span class="lvct-text-success">{text("c3_personDetailLinkCopied", "已复制链接")}</span>
                                                {:else}
                                                    <Link size={11} strokeWidth={1.6} />
                                                    <span>{text("c3_personDetailCopyBlockReference", "复制块引")}</span>
                                                {/if}
                                            </button>
                                            {#if !allConvertedBlockIds.has(bItem.blockId)}
                                                <button
                                                    type="button"
                                                    class="lvct-detail__ghost-btn lvct-detail__backlink-edit-btn"
                                                    title="微调发生日期、分类与备注后再转录"
                                                    disabled={busy}
                                                    onclick={() => startEditBacklink(bItem)}
                                                >{editingBacklink?.blockId === bItem.blockId ? "收起微调" : "微调转入"}</button>
                                            {/if}
                                            <button
                                                type="button"
                                                class="b3-button b3-button--outline b3-button--small lvct-detail__convert-btn"
                                                class:lvct-text-success={allConvertedBlockIds.has(bItem.blockId)}
                                                title={allConvertedBlockIds.has(bItem.blockId) ? "已转录为互动事件" : `按历史日期 ${timeInfo.localDate} 转录为正式互动事件`}
                                                disabled={busy || allConvertedBlockIds.has(bItem.blockId)}
                                                onclick={() => convertBacklinkToInteraction(bItem)}
                                            >
                                                {#if allConvertedBlockIds.has(bItem.blockId)}
                                                    <Check size={11.5} strokeWidth={1.6} /><span>{text("c3_personDetailConverted", "已转互动")}</span>
                                                {:else}
                                                    <Zap size={11.5} strokeWidth={1.6} /><span>{text("c3_personDetailConvertToInteraction", "转为互动")}</span>
                                                {/if}
                                            </button>
                                        </div>
                                    </div>
                                    <div
                                        class="lvct-detail__timeline-note"
                                        class:is-clamped={overflowingBacklinkIds.includes(bItem.blockId) && !isBacklinkExpanded(bItem.blockId)}
                                        use:backlinkClamp={bItem.blockId}
                                    >
                                        {bItem.content}
                                    </div>
                                    {#if overflowingBacklinkIds.includes(bItem.blockId)}
                                        <button
                                            type="button"
                                            class="lvct-detail__ghost-btn lvct-detail__backlink-expand"
                                            aria-expanded={isBacklinkExpanded(bItem.blockId)}
                                            onclick={() => toggleBacklinkCard(bItem.blockId)}
                                        >
                                            {isBacklinkExpanded(bItem.blockId) ? "收起 ↑" : "展开全部 ↓"}
                                        </button>
                                    {/if}
                                    {#if editingBacklink && editingBacklink.blockId === bItem.blockId}
                                        <div class="lvct-detail__quick-form lvct-detail__backlink-edit-box" style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 6px; padding: 8px; background: var(--lvct-bg-surface); border-radius: 6px; border: 1px solid var(--lvct-border-subtle);">
                                            <input
                                                class="b3-text-field"
                                                type="date"
                                                style="width: 135px;"
                                                bind:value={editingBacklink.date}
                                                aria-label="互动发生日期"
                                            />
                                            <select class="b3-select" bind:value={editingBacklink.type} aria-label="互动类型">
                                                {#each INTERACTION_TYPES as itype}
                                                    <option value={itype}>{INTERACTION_TYPE_LABELS[itype].icon} {INTERACTION_TYPE_LABELS[itype].label}</option>
                                                {/each}
                                            </select>
                                            <input
                                                class="b3-text-field fn__flex-1"
                                                type="text"
                                                placeholder="互动备注内容"
                                                bind:value={editingBacklink.note}
                                                aria-label="互动备注内容"
                                            />
                                            <button
                                                type="button"
                                                class="b3-button b3-button--small lvct-detail__backlink-commit-btn"
                                                disabled={busy || !editingBacklink.note.trim()}
                                                onclick={commitEditBacklink}
                                            >{text("c3_personDetailConfirmTransfer", "确认转入")}</button>
                                            <button
                                                type="button"
                                                class="b3-button b3-button--text b3-button--small"
                                                disabled={busy}
                                                onclick={() => (editingBacklink = null)}
                                            >{text("dashCancel", "取消")}</button>
                                        </div>
                                    {/if}
                                </div>
                            {/each}
                        {/each}
                    </div>
                {/if}
            </div>
        {/if}
    </section>
        <div class="lvct-detail__activity-followup-split">
    {#if followUpSupported}
    <section class="lvct-detail__section">
        <h4>{text("fuSectionTitle", "")}</h4>
        {#if followUpActionError}
            <div class="lvct-form__error" role="alert">{text("fuActionFail", "", { msg: followUpActionError })}</div>
            {#if followUpFailedRequest}
                <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={retryFailedFollowUp}>
                    {text("c3_personDetailRetryWithOriginalRequest", "使用原请求重试")}
                </button>
            {/if}
        {/if}
        {#if followUpRefreshWarning}
            <StatusNotice error message={followUpRefreshWarning} actionLabel={text("commonRetry", "")} onAction={() => void loadFollowUps()} {i18n} />
        {/if}
        {#if followUpError}
            <ViewState compact error title={text("fuLoadFailTitle", "")} description={followUpError}>
                <button type="button" class="b3-button b3-button--outline" onclick={loadFollowUps}>{text("commonRetry", "")}</button>
            </ViewState>
        {:else if followUpsLoading}
            <ViewState compact loading title={text("fuLoading", "")} />
        {:else}
            {#if openFollowUps.length === 0}
                <p class="ft__smaller ft__on-surface">{text("fuEmpty", "")}</p>
            {:else}
                <div class="lvct-detail__timeline">
                    {#each openFollowUps as item (item.id)}
                        <div class="lvct-detail__timeline-row">
                            <span class="ft__on-surface">{item.dueDate}</span>
                            <span class="lvct-detail__timeline-note">{item.title || text("fuKeepInTouch", "")}</span>
                            {#if item.docMissing}<span class="lvct-chip lvct-bucket--stale">{text("fuDocMissing", "")}</span>{/if}
                            <span class="lvct-chip {item.dueDate < todayKey ? "lvct-bucket--stale" : ""}">{dueLabel(item.dueDate, todayKey)}</span>
                        </div>
                        {#if snoozeForId === item.id}
                            <div class="lvct-detail__snooze">
                                <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={() => snooze(item, "tomorrow")}>{text("fuSnoozeTomorrow", "")}</button>
                                <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={() => snooze(item, "threeDays")}>{text("fuSnoozeThreeDays", "")}</button>
                                <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={() => snooze(item, "nextMonday")}>{text("fuSnoozeNextMonday", "")}</button>
                                <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={() => snooze(item, "nextMonth")}>{text("fuSnoozeNextMonth", "")}</button>
                                <span class="lvct-detail__snooze-custom">
                                    <input type="date" class="b3-text-field" aria-label={text("fuSnoozeDateLabel", "")} bind:value={snoozeCustomDate} />
                                    <button type="button" class="b3-button b3-button--text" disabled={followUpBusy || !snoozeCustomDate} onclick={() => snooze(item, "custom")}>{text("fuSnoozeByDate", "")}</button>
                                </span>
                            </div>
                        {/if}
                        <div class="lvct-detail__followup-actions">
                            <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={() => { snoozeForId = snoozeForId === item.id ? "" : item.id; snoozeCustomDate = ""; }} aria-expanded={snoozeForId === item.id}>{text("fuPostpone", "")}</button>
                            <button type="button" class="b3-button b3-button--text" aria-label="完成跟进" title="完成跟进；不会自动记录互动" disabled={followUpBusy} onclick={() => completeFollowUp(item)}>{text("fuComplete", "")}</button>
                            <button type="button" class="b3-button b3-button--cancel" disabled={followUpBusy} onclick={() => cancelFollowUp(item)}>{text("fuCancelPlan", "")}</button>
                        </div>
                    {/each}
                </div>
            {/if}
            {#if closedFollowUps.length > 0}
                <p class="ft__smaller ft__on-surface">{text("fuRecentlyClosed", "")}{closedFollowUps.slice(0, 3).map((item) => `${item.title || text("fuKeepInTouch", "")}（${item.status === "done" ? "已完成" : "已取消"}）`).join("、")}</p>
            {/if}
            {#if showFollowUpCreator}
                <div class="lvct-detail__record fn__flex">
                    <input
                        class="b3-text-field fn__flex-1"
                        type="text"
                        placeholder={text("fuTitlePlaceholder", "")}
                        aria-label={text("fuTitleLabel", "")}
                        bind:value={followUpTitle}
                        oninput={clearFailedFollowUpRequest}
                        disabled={followUpBusy}
                    />
                    <input type="date" class="b3-text-field" aria-label={text("fuDateLabel", "")} bind:value={followUpDate} onchange={clearFailedFollowUpRequest} disabled={followUpBusy} />
                    <button class="b3-button b3-button--text" disabled={followUpBusy} onclick={createFollowUp}>
                        {followUpBusy ? text("fuAdding", "") : followUpRecorded ? text("fuAddAnother", "") : text("fuAddPlan", "")}
                    </button>
                    <button type="button" class="b3-button b3-button--cancel" onclick={() => (showFollowUpCreator = false)} disabled={followUpBusy}>{text("dashCollapse", "收起")}</button>
                </div>
            {:else}
                <div style="margin-top: 6px;">
                    <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => (showFollowUpCreator = true)}>{text("c3_personDetailNewFollowUp", "+ 新建跟进")}</button>
                </div>
            {/if}
            {#if followUpFailedRequest && followUpFailedRequest.title === followUpTitle.trim() && followUpFailedRequest.dueDate === followUpDate}
                <StatusNotice error message="该跟进请求尚未完全核实。使用原请求重试会先核对已有记录，避免重复创建。" actionLabel="用原请求重试" onAction={retryFailedFollowUp} actionDisabled={followUpBusy} {i18n} />
            {/if}
        {/if}
    </section>
    {/if}
    {#if cadenceSupported}
    <section class="lvct-detail__section">
        <div class="fn__flex" style="align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
            <div class="fn__flex" style="align-items: center; gap: 8px;">
                <h4 style="margin: 0;">{text("cadenceSectionTitle", "")}</h4>
                {#if cadenceLoaded && !cadenceLoadError}
                    <span class="lvct-chip font-size-11">
                        {cadenceMode === "paused" ? text("cadencePausedDesc", "") : cadenceMode === "custom" ? text("cadenceCustomDesc", "", { n: cadenceDays }) : `跟随全局 (${preferences?.staleThresholdDays ?? 30}天)`}
                    </span>
                {/if}
            </div>
            {#if cadenceLoaded && !cadenceLoadError}
                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (showCadenceEditor = !showCadenceEditor)}>
                    {showCadenceEditor ? "收起" : "调整"}
                </button>
            {/if}
        </div>
        {#if cadenceLoadError}
            <ViewState compact error title={text("cadenceLoadFailTitle", "")} description={cadenceLoadError}>
                <button type="button" class="b3-button b3-button--outline" onclick={loadCadence}>{text("commonRetry", "")}</button>
            </ViewState>
        {:else if !cadenceLoaded}
            <ViewState compact loading title={text("cadenceLoading", "")} />
        {:else if showCadenceEditor}
            {#if cadenceError}<div class="lvct-form__error" role="alert">{cadenceError}</div>{/if}
            <p class="ft__smaller ft__on-surface" style="margin-top: 6px;">
                {text("cadenceLastLabel", "")}{lastContactLabel || text("cadenceNoInteraction", "")}
            </p>
            <div class="lvct-detail__record fn__flex">
                <select class="b3-select fn__flex-1" aria-label={text("cadenceModeLabel", "")} bind:value={cadenceMode} disabled={cadenceSaving}>
                    <option value="global">{text("cadenceOptionGlobal", "")}</option>
                    <option value="custom">{text("cadenceOptionCustom", "")}</option>
                    <option value="paused">{text("cadenceOptionPaused", "")}</option>
                </select>
                {#if cadenceMode === "custom"}
                    <input type="number" inputmode="numeric" class="b3-text-field" min="1" max="365" aria-label="自定义天数" bind:value={cadenceDays} disabled={cadenceSaving} />
                {/if}
                <button class="b3-button b3-button--text" onclick={() => void saveCadence()} disabled={cadenceSaving}>
                    {cadenceSaving ? text("cadenceSaving", "") : text("cadenceSave", "")}
                </button>
            </div>
            <div class="lvct-cadence-tiers" style="display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px;">
                {#each CADENCE_TIERS as tier}
                    <button
                        type="button"
                        class="b3-chip font-size-11 lvct-cadence-tier-btn"
                        style="cursor: pointer;"
                        class:b3-chip--primary={cadenceMode === "custom" && cadenceDays === tier.days}
                        onclick={() => { cadenceMode = "custom"; cadenceDays = tier.days; void saveCadence(); }}
                        title={tier.description}
                        disabled={cadenceSaving}
                    >
                        {tier.label}
                    </button>
                {/each}
            </div>
            {#if onSendGreetingReminder && relationshipHealth.overdue}
                <div style="margin-top: 8px;">
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        onclick={handleSendGreetingReminder}
                        disabled={greetingReminderSending || greetingReminderSent}
                        title="将逾期问候事项同步到小驴管家备忘录"
                    >
                        <Bell size={12} strokeWidth={1.6} class="lvct-icon-inline" />
                        {greetingReminderSent ? "已同步至管家备忘 ✓" : greetingReminderSending ? "正在同步管家…" : "提醒问候（同步到小驴管家）"}
                    </button>
                    {#if greetingReminderError}
                        <div class="lvct-form__error" role="alert" style="margin-top: 6px;">{greetingReminderError}</div>
                    {/if}
                </div>
            {/if}
            <StatusNotice message={cadenceMessage} onDismiss={() => (cadenceMessage = "")} {i18n} />
            <p class="ft__smaller ft__on-surface">{text("cadenceNote", "")}</p>
        {/if}
    </section>
    {/if}
        </div>
    </section>
    {:else}

    <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -- tabpanel semantics are required for the tablist contract. -->
    <section id="lvct-detail-panel-records" class="lvct-detail__tab-panel lvct-detail__records-panel" role="tabpanel" aria-labelledby="lvct-detail-tab-records" tabindex="0">
        <!-- 顶部轻量化锚点跳转条 + 智能排序开关 -->
        <div class="lvct-detail__anchor-bar" aria-label="完整档案分区快速导航">
            <div class="lvct-detail__anchor-pills">
                <button
                    type="button"
                    class="lvct-detail__anchor-pill is-primary"
                    class:is-empty={channels.length === 0}
                    onclick={() => void jumpToChannelsSection()}
                >{text("c3_personDetailContactInfo", "联系方式")}{#if channels.length > 0} ({channels.length}){/if}</button>
                <button
                    type="button"
                    class="lvct-detail__anchor-pill"
                    onclick={() => void jumpToRecordSection("note")}
                >{text("c3_personDetailPersonalNotes", "个人备注")}</button>
                <button
                    type="button"
                    class="lvct-detail__anchor-pill"
                    onclick={() => void jumpToRecordSection("career")}
                >{text("c3_1255_contacts_profileCoreCareer", "单位与职业")}</button>
                <button
                    type="button"
                    class="lvct-detail__anchor-pill"
                    onclick={() => void jumpToRecordSection("dates")}
                >{text("c3_1255_contacts_profileCoreDates", "重要日期与最近交互")}</button>
                {#each orderedRecordGroups as grp (grp.key)}
                    <button
                        type="button"
                        class="lvct-detail__anchor-pill"
                        class:is-empty={!grp.hasContent}
                        onclick={() => void jumpToRecordSection(grp.key)}
                    >{grp.anchorLabel} ({grp.count})</button>
                {/each}
            </div>
            {#if preferences && onPreferencesChange}
                <button
                    type="button"
                    class="lvct-detail__sort-toggle"
                    class:is-active={localAutoSort}
                    aria-pressed={localAutoSort}
                    title={localAutoSort ? "已开启：有内容模块自动排前，空模块沉底收纳；点击切回固定顺位" : "当前为固定顺位；点击开启有内容模块自动排前"}
                    onclick={() => void toggleAutoSortPreference()}
                >
                    <ArrowUpDown size={12} strokeWidth={1.6} />
                    <span>{localAutoSort ? "有内容靠前" : "固定顺位"}</span>
                </button>
            {/if}
        </div>

        <!-- 联系方式（基础电话/微信/邮箱等多维条目；始终置顶，概览「联系方式」编辑图标直达此处） -->
        <div id="lvct-rec-channels" class:lvct-detail__section-pulsed={pulsedRecordSection === "channels"}>
            {@render channelsGroupBody()}
        </div>

        <!-- 个人备注（固定置顶第 1 顺位，与概览共用响应式草稿与阅读/编辑态组件） -->
        {#if onLoadPersonNote && onSavePersonNote}
            <div id="lvct-rec-note" class:lvct-detail__section-pulsed={pulsedRecordSection === "note"}>
                {@render sharedPersonNoteCard("个人备注", "lvct-detail__person-note")}
            </div>
        {/if}

        <!-- 核心模块：单位与职业（默认展示；其余低频档案收进下方「更多资料」） -->
        {#if orgSectionSupported || Boolean(onLoadLightweightOrgs) || onSaveOccupations || orgMemberships.length > 0 || lightweightOrgs.length > 0 || occupationsState.length > 0 || Boolean(orgReadError) || Boolean(lightweightOrgsError) || Boolean(occupationsError)}
            <section id="lvct-rec-career" class="lvct-detail__section lvct-detail__core-module" class:lvct-detail__section-pulsed={pulsedRecordSection === "career"}>
                <div class="lvct-detail__section-head" style="margin-bottom: 8px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <h4 style="margin: 0;">{text("c3_1255_contacts_profileCoreCareer", "单位与职业")}</h4>
                    <span class="ft__smaller ft__on-surface">
                        {[unitCount > 0 ? `${unitCount} 个单位` : "", occupationsState.length > 0 ? `${occupationsState.length} 项职业/技能` : ""].filter(Boolean).join(" · ")}
                    </span>
                </div>
                {@render careerGroupBody()}
            </section>
        {/if}

        <!-- 核心模块：重要日期（生日 / 初识）与最近交互（最近 3 条） -->
        <section id="lvct-rec-dates" class="lvct-detail__section lvct-detail__core-module" class:lvct-detail__section-pulsed={pulsedRecordSection === "dates"}>
            <div class="lvct-detail__section-head" style="margin-bottom: 8px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                <h4 style="margin: 0;">{text("c3_1255_contacts_profileCoreDates", "重要日期与最近交互")}</h4>
            </div>
            {@render keyDatesGroupBody()}
        </section>

        {#snippet channelsGroupBody()}
                <section class="lvct-detail__section lvct-detail__comm-section">
                    <div class="lvct-detail__fields-header fn__flex" style="align-items: center; justify-content: space-between; margin-bottom: 8px; gap: 8px; flex-wrap: wrap;">
                        <h4 style="margin: 0; font-size: 13px; font-weight: 600;">{text("c3_personDetailContactInfo", "联系方式")}{#if channels.length > 0}<span class="ft__smaller ft__on-surface" style="font-weight: 400; margin-left: 6px;">({channels.length})</span>{/if}</h4>
                        <button type="button" class="b3-button b3-button--outline b3-button--small" disabled={channelsReadFailed} onclick={() => openAddChannel("phone")}>
                            <Plus size={12} /> {text("c3_personDetailAddEntry", "添加条目")}
                        </button>
                    </div>
                    <div class="lvct-detail__channel-quick" role="group" aria-label={text("c3_1253_contacts_channelsQuickGroupLabel", "添加基础联系方式")}>
                        <button type="button" class="b3-chip" disabled={channelsReadFailed} onclick={() => openAddChannel("phone")}>{text("c3_1253_contacts_channelsQuickPhone", "手机号")}</button>
                        <button type="button" class="b3-chip" disabled={channelsReadFailed} onclick={() => openAddChannel("wechat")}>{text("c3_1253_contacts_channelsQuickWechat", "微信")}</button>
                        <button type="button" class="b3-chip" disabled={channelsReadFailed} onclick={() => openAddChannel("email")}>{text("c3_1253_contacts_channelsQuickEmail", "邮箱")}</button>
                    </div>
                    {#if channels.length === 0 && !addingChannel && !channelsReadFailed}
                        <p class="ft__smaller ft__on-surface" style="margin: 0 0 8px;">{text("c3_1253_contacts_channelsEmptyHint", "电话、微信、邮箱等基础联系方式可直接在这里添加；与顶部「编辑资料」为同一份数据，两处修改会保持同步。")}</p>
                    {/if}
                    {#if channelsReadFailed}
                        <div class="lvct-form__error" role="alert">
                            {channelsError}
                            <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => void loadChannels()}>{text("retryRead", "重试读取")}</button>
                        </div>
                    {/if}
                    {#if addingChannel}
                        <div class="lvct-channel-form-card" role="region" aria-label="添加新条目">
                            <div class="lvct-channel-form__types">
                                {#each CHANNEL_TYPES as meta}
                                    <button type="button" class="b3-chip font-size-11 lvct-channel-type-btn {draftType === meta.type ? 'is-active' : ''}" onclick={() => changeDraftType(meta.type)}>{meta.label}</button>
                                {/each}
                            </div>
                            <div class="lvct-channel-form__row">
                                <input type="text" class="b3-text-field b3-text-field--small lvct-channel-form__label-input" aria-label="条目标签" placeholder="标签名称" bind:value={draftLabel} />
                                <input type="text" class="b3-text-field b3-text-field--small lvct-channel-form__value-input fn__flex-1" aria-label={`${CHANNEL_TYPE_MAP[draftType].label}内容`} maxlength={draftType === "address" ? 200 : 500} placeholder={CHANNEL_TYPE_MAP[draftType].placeholder} bind:value={draftValue} oninput={(e) => handleAddressTextInput("draft", e.currentTarget.value)} onkeydown={(e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === "Enter") void handleSaveNewChannel(); }} />
                                <label class="fn__flex lvct-channel-form__primary-toggle" style="align-items: center; gap: 4px;"><input type="checkbox" bind:checked={draftIsPrimary} /><span>{text("c3_personDetailSetAsPrimary", "设为主条目")}</span></label>
                            </div>
                            {#if draftType === "address"}
                                <div class="ft__smaller lvct-text-muted">{text("c3_personDetailAddressIsOptionalMax200CharactersSavedCollapsed", "地址选填，最多 200 字；默认折叠保存，不会自动上传或发送给高德。")}</div>
                                <AmapAddressAssist
                                    {i18n}
                                    enabled={preferences?.amapAddressSearchEnabled ?? false}
                                    city={draftIsPrimary ? (locationsState.resident?.cityName ?? "") : ""}
                                    onPick={(hit) => applyDetailAmapPick(hit, "draft")}
                                />
                            {/if}
                            {#if channelsError}<div class="ft__smaller lvct-text-danger">{channelsError}</div>{/if}
                            <div class="lvct-channel-form__actions">
                                <button type="button" class="b3-button b3-button--primary b3-button--small" disabled={channelsSaving} onclick={handleSaveNewChannel}>{text("c3_personDetailConfirmAdd", "确认添加")}</button>
                                <button type="button" class="b3-button b3-button--cancel b3-button--small" disabled={channelsSaving} onclick={() => { addingChannel = false; channelsError = ""; draftPickedLocation = undefined; draftPickedAddress = ""; }}>{text("dashCancel", "取消")}</button>
                            </div>
                        </div>
                    {/if}
                    {#each channels as ch (ch.id)}
                        {@const actionHref = getChannelActionHref(ch)}
                        {#if editingChannelId === ch.id}
                            <div class="lvct-channel-form-card lvct-channel-form-card--edit">
                                <div class="lvct-channel-form__row lvct-channel-form__row--edit">
                                    <input type="text" class="b3-text-field b3-text-field--small lvct-channel-form__label-input" aria-label="编辑条目标签" bind:value={editLabel} />
                                    <input type="text" class="b3-text-field b3-text-field--small lvct-channel-form__value-input fn__flex-1" aria-label={`编辑${CHANNEL_TYPE_MAP[editType].label}内容`} maxlength={editType === "address" ? 200 : 500} bind:value={editValue} oninput={(e) => handleAddressTextInput("edit", e.currentTarget.value)} onkeydown={(e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === "Enter") void handleSaveEditedChannel(ch.id); }} />
                                    <button type="button" class="b3-button b3-button--primary b3-button--small" disabled={channelsSaving} onclick={() => void handleSaveEditedChannel(ch.id)}>{text("orgMemberSave", "保存")}</button>
                                    <button type="button" class="b3-button b3-button--cancel b3-button--small" disabled={channelsSaving} onclick={() => { editingChannelId = null; editPickedLocation = undefined; editPickedAddress = ""; }}>{text("dashCancel", "取消")}</button>
                                </div>
                                {#if editType === "address"}
                                    <div class="ft__smaller lvct-text-muted">{text("c3_personDetailAddressIsOptionalMax200CharactersSavedCollapsed", "地址选填，最多 200 字；默认折叠保存，不会自动上传或发送给高德。")}</div>
                                    <AmapAddressAssist
                                        {i18n}
                                        enabled={preferences?.amapAddressSearchEnabled ?? false}
                                        city={(editIsPrimary || ch.isPrimary) ? (locationsState.resident?.cityName ?? "") : ""}
                                        onPick={(hit) => applyDetailAmapPick(hit, "edit")}
                                    />
                                {/if}
                            </div>
                        {:else}
                            {@const isChannelMasked = privacyMaskActive && revealSeconds === 0 && (ch.type === "phone" || ch.type === "wechat" || ch.type === "email")}
                            {@const displayChannelValue = isChannelMasked ? maskContactValue(ch.type, ch.value) : ch.value}
                            <div class="lvct-channel-item">
                                <div class="lvct-channel-item__lead"><span class="lvct-channel-label">{ch.label}</span></div>
                                <div class="lvct-channel-item__body">
                                    {#if actionHref && !isChannelMasked}
                                        <a href={actionHref} class="lvct-channel-val-link">{displayChannelValue}</a>
                                    {:else}
                                        <span class="lvct-channel-val-text">{displayChannelValue}</span>
                                    {/if}
                                </div>
                                <div class="lvct-channel-item__actions">
                                    <button type="button" class="b3-button b3-button--text b3-button--small" disabled={channelsReadFailed} aria-label={`编辑${ch.label}`} title="编辑条目" onclick={() => startEditChannel(ch)}><Edit3 size={12} /></button>
                                    <button type="button" class="b3-button b3-button--text b3-button--small lvct-text-danger" disabled={channelsReadFailed} aria-label={`删除${ch.label}`} title="删除条目" onclick={() => void handleRemoveChannel(ch.id)}><Trash2 size={12} /></button>
                                </div>
                            </div>
                        {/if}
                    {/each}
                </section>
        {/snippet}

        {#snippet careerGroupBody()}
            {#if (!isModuleActive("orgs", orgMemberships.length + lightweightOrgs.length) && (orgSectionSupported || Boolean(onLoadLightweightOrgs))) || (occupationsState.length === 0 && onSaveOccupations)}
                <div class="lvct-detail__career-actions" role="group" aria-label={text("c3_1255_contacts_profileCareerActions", "补充单位与职业")}>
                    {#if !isModuleActive("orgs", orgMemberships.length + lightweightOrgs.length) && (orgSectionSupported || Boolean(onLoadLightweightOrgs))}
                        <button type="button" class="b3-chip" onclick={() => { activateModule("orgs"); addUnitOpen = true; }}>{text("c3_personDetailEmployerOrganizations", "+ 单位与组织")}</button>
                    {/if}
                    {#if occupationsState.length === 0 && onSaveOccupations}
                        <button type="button" class="b3-chip" disabled={occupationsLoading} onclick={() => void openOccupationEditor()}>{text("c3_personDetailOccupationSkillsExpertise2", "+ 职业／技能专长")}</button>
                    {/if}
                </div>
            {/if}
                <!-- 单位与组织归属（兼容正式 orgMemberships 与轻量单位） -->
                {#if (orgSectionSupported || Boolean(onLoadLightweightOrgs)) && (isModuleActive("orgs", orgMemberships.length + lightweightOrgs.length) || Boolean(orgReadError) || Boolean(lightweightOrgsError) || addUnitOpen)}
                    <section class="lvct-detail__section" aria-busy={addOrgBusy || lightweightOrgsLoading || lightweightOrgsBusy || Boolean(upgradingLightweightId)}>
                        <div class="fn__flex" style="align-items: center; gap: 8px; flex-wrap: wrap;">
                            <h4 class="fn__flex-1" style="margin: 0;">{text("orgSectionTitle", "")}</h4>
                            {#if onSaveLightweightOrgs || orgAddSupported}
                                <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => { addUnitOpen = !addUnitOpen; lightweightOrgsError = ""; }}>
                                    {addUnitOpen ? "收起录入" : "+ 添加单位/职务"}
                                </button>
                            {/if}
                            {#if onOpenOrgManager}
                                <button type="button" class="b3-button b3-button--text" onclick={onOpenOrgManager}>
                                    {text("orgSectionManage", "")}</button>
                            {/if}
                        </div>

                        {#if addUnitOpen && (onSaveLightweightOrgs || orgAddSupported)}
                            <div class="lvct-org-combo-card">
                                <label class="lvct-form__item">
                                    <span>{text("c3_personDetailCompanyOrganizationNameChooseAnExistingOrganizat", "单位 / 机构名称（选已有机构或直接输入轻量单位）")}</span>
                                    <OrgComboBox {i18n}
                                        formalOrgs={orgCandidates}
                                        people={others}
                                        value={addUnitCompany}
                                        selectedFormalDocId={addUnitFormalDocId}
                                        disabled={lightweightOrgsBusy || addOrgBusy}
                                        onCreateFormal={onCreateOrganization ? async (initialName) => {
                                            const created = await onCreateOrganization(initialName);
                                            if (created && detailAlive) {
                                                await loadOrgCandidates();
                                                addUnitCompany = created.name;
                                                addUnitFormalDocId = created.docId;
                                            }
                                        } : undefined}
                                        onChange={(sel) => {
                                            addUnitCompany = sel.company;
                                            addUnitFormalDocId = sel.formalOrgDocId;
                                            lightweightOrgsError = "";
                                        }}
                                    />
                                </label>
                                <LightweightOrgMetaFields {i18n}
                                    compact
                                    bind:kind={addUnitKind}
                                    bind:department={addUnitDept}
                                    bind:title={addUnitTitle}
                                    disabled={lightweightOrgsBusy || addOrgBusy}
                                    deptPlaceholder="例如：研发部"
                                    titlePlaceholder="例如：技术负责人"
                                />
                                <div class="lvct-org-combo-card__footer">
                                    <span class="ft__smaller ft__on-surface">
                                        {addUnitFormalDocId ? "已选择正式机构：保存后将登记为正式成员" : "直接输入保存为轻量单位，无需建机构文档，可随时一键升级"}
                                    </span>
                                    <button
                                        type="button"
                                        class="b3-button b3-button--primary b3-button--small"
                                        disabled={!addUnitCompany.trim() || lightweightOrgsBusy || addOrgBusy}
                                        onclick={() => void submitAddUnit()}
                                    >
                                        {lightweightOrgsBusy || addOrgBusy ? "保存中…" : addUnitFormalDocId ? "关联正式机构" : "保存轻量单位"}
                                    </button>
                                </div>
                            </div>
                        {/if}

                        {#if upgradeLightweightMessage}
                            <StatusNotice message={upgradeLightweightMessage} onDismiss={() => (upgradeLightweightMessage = "")} {i18n} />
                        {/if}
                        {#if lightweightOrgsError}
                            <p class="lvct-form__error" role="alert">{lightweightOrgsError}</p>
                        {/if}

                        {#if lightweightOrgs.length > 0}
                            <ul class="lvct-detail__timeline lvct-detail__org-list lvct-detail__lworg-list">
                                {#each lightweightOrgs as lw (lw.id)}
                                    <li class="lvct-detail__timeline-row lvct-detail__org-timeline-row">
                                        <div class="lvct-detail__org-main">
                                            <span class="lvct-detail__timeline-note lvct-detail__org-title-wrap">
                                                <Building2 size={13} strokeWidth={1.6} class="lvct-icon-inline" />
                                                <strong class="lvct-detail__org-name">{lw.company}</strong>
                                                {#if lw.kind}<span class="ft__smaller ft__on-surface"> · {affiliationLabel(lw.kind)}</span>{/if}
                                                {#if lw.department}<span class="ft__smaller"> · {lw.department}</span>{/if}
                                                {#if lw.title}<span class="ft__smaller"> · {lw.title}</span>{/if}
                                            </span>
                                            <div class="lvct-detail__org-badges">
                                                <span class="lvct-chip lvct-chip--neutral">{text("c3_personDetailLightweightRecord", "轻量记录")}</span>
                                            </div>
                                        </div>
                                        <span class="lvct-detail__org-actions">
                                            {#if onUpgradeLightweightOrg}
                                                <button
                                                    type="button"
                                                    class="b3-button b3-button--outline b3-button--small"
                                                    disabled={lightweightOrgsBusy || Boolean(upgradingLightweightId)}
                                                    onclick={() => void handleUpgradeLightweightOrg(lw)}
                                                    title="自动匹配或新建同名正式机构，将原部门/职务迁移为正式成员并清理此轻量项"
                                                >
                                                    <ArrowUpRight size={12} strokeWidth={1.6} />
                                                    <span>{upgradingLightweightId === lw.id ? "升级中…" : "转为正式机构"}</span>
                                                </button>
                                            {/if}
                                            {#if onSaveLightweightOrgs}
                                                <button type="button" class="b3-button b3-button--text" disabled={lightweightOrgsBusy || Boolean(upgradingLightweightId)} onclick={() => startEditLightweightOrg(lw)}>{text("detailEdit", "编辑")}</button>
                                                <button type="button" class="b3-button b3-button--cancel" disabled={lightweightOrgsBusy || Boolean(upgradingLightweightId)} onclick={() => void removeLightweightOrg(lw.id)}>{text("orgMembershipRemove", "移除")}</button>
                                            {/if}
                                        </span>
                                        {#if editingLightweightId === lw.id}
                                            <div class="lvct-org-add lvct-org-add--edit lvct-detail__org-full-row">
                                                <label class="lvct-org-add__field lvct-org-add__field--wide"><span>{text("c3_personDetailOrganizationName", "单位名称")}</span><input class="b3-text-field" maxlength="120" bind:value={editLwCompany} disabled={lightweightOrgsBusy} /></label>
                                                <div class="lvct-org-add__field lvct-org-add__field--wide">
                                                    <LightweightOrgMetaFields {i18n} compact bind:kind={editLwKind} bind:department={editLwDept} bind:title={editLwTitle} disabled={lightweightOrgsBusy} />
                                                </div>
                                                <div class="lvct-org-add__footer">
                                                    <div class="lvct-org-add__btns">
                                                        <button type="button" class="b3-button b3-button--text" disabled={lightweightOrgsBusy || !editLwCompany.trim()} onclick={() => void saveEditLightweightOrg()}>{text("orgMemberSave", "保存")}</button>
                                                        <button type="button" class="b3-button b3-button--cancel" disabled={lightweightOrgsBusy} onclick={() => (editingLightweightId = "")}>{text("dashCancel", "取消")}</button>
                                                    </div>
                                                </div>
                                            </div>
                                        {/if}
                                    </li>
                                {/each}
                            </ul>
                        {/if}

                        {#if addOrgBusy}
                            <p class="ft__smaller ft__on-surface" role="status" aria-live="polite">
                                {orgAction === "create" ? "正在创建组织…" : orgAction === "add" ? "正在添加组织归属…" : orgAction === "edit" ? "正在保存组织归属…" : orgAction === "remove" ? "正在移除组织归属…" : "正在处理组织归属…"}
                            </p>
                        {/if}
                        {#if orgReadError}
                            <p class="lvct-form__error" role="alert">{text("orgMembershipReadUnknown", "")}{orgReadError}</p>
                            <button class="b3-button b3-button--outline" disabled={addOrgBusy || orgLoading} onclick={() => void loadOrgMemberships()}>{text("orgMembershipReload", "")}</button>
                        {:else if orgLoading}
                            <p role="status">{text("orgMembersLoading", "")}</p>
                        {:else if orgMemberships.length > 0}
                            <ul class="lvct-detail__timeline lvct-detail__org-list">
                                {#each orgMemberships as membership (membership.id)}
                                    {@const effKind = membership.orgName?.trim() === "家庭" ? "family" : (membership.affiliationKind ?? "unspecified")}
                                    {@const kindText = affiliationLabel(effKind)}
                                    <li class="lvct-detail__timeline-row lvct-detail__org-timeline-row">
                                        <div class="lvct-detail__org-main">
                                            <span class="lvct-detail__timeline-note lvct-detail__org-title-wrap">
                                                <strong class="lvct-detail__org-name">{membership.orgName}</strong>
                                                {#if kindText && kindText !== membership.orgName?.trim()}<span class="ft__smaller ft__on-surface"> · {kindText}</span>{/if}
                                                {#if membership.department}<span class="ft__smaller"> · {membership.department}</span>{/if}
                                                {#if membership.title}<span class="ft__smaller"> · {membership.title}</span>{/if}
                                            </span>
                                            <div class="lvct-detail__org-badges">
                                                <span class="lvct-chip {membership.status === "former" ? "lvct-chip--muted" : "lvct-chip--success"}">{orgMembershipStatusLabel({ ...membership, affiliationKind: effKind })}</span>
                                                {#if membership.removed}<span class="lvct-chip lvct-bucket--stale">{text("c3_personDetailOrganizationRemoved", "组织已移除")}</span>
                                                {:else if membership.archived}<span class="lvct-chip lvct-bucket--stale">{text("orgMembershipArchived", "")}</span>{/if}
                                                {#if membership.reachable === false}<span class="lvct-chip lvct-bucket--stale">{text("orgMembershipUnreachable", "")}</span>{/if}
                                                {#if membership.joinedOn || membership.leftOn}<span class="ft__smaller ft__on-surface lvct-detail__org-period">{membership.joinedOn || "?"}{membership.leftOn ? ` – ${membership.leftOn}` : " – 至今"}</span>{/if}
                                            </div>
                                        </div>
                                        {#if orgRemoveSupported || onUpdateOrgMembership}
                                            <span class="lvct-detail__org-actions">
                                                {#if onUpdateOrgMembership}<button class="b3-button b3-button--text" disabled={addOrgBusy || membership.removed} onclick={() => startEditOrgMembership(membership)}>{text("orgMemberEdit", "")}</button>{/if}
                                                {#if orgRemoveSupported}<button type="button" class="b3-button b3-button--cancel" aria-label={`移除归属 ${membership.orgName}`} disabled={addOrgBusy || membership.removed} onclick={() => { removingOrgMembershipId = membership.id; removingOrgSnapshot = orgMembershipSnapshot(membership); }}>{text("orgMembershipRemove", "")}</button>{/if}
                                            </span>
                                        {/if}
                                        {#if editingOrgMembershipId === membership.id}
                                            <div class="lvct-org-add lvct-org-add--edit lvct-detail__org-full-row">
                                                <label class="lvct-org-add__field"><span>{text("orgAffiliationKind", "归属分类")}</span><select class="b3-select" bind:value={editOrgAffiliationKind} disabled={addOrgBusy}><option value="work">{affiliationLabel("work")}</option><option value="education">{affiliationLabel("education")}</option><option value="family">{affiliationLabel("family")}</option><option value="unspecified">{affiliationLabel("unspecified")}</option></select></label>
                                                <label class="lvct-org-add__field"><span>{text("c3_personDetailCurrentStatus", "当前状态")}</span><select class="b3-select" value={editOrgStatus} onchange={(event) => changeEditOrgStatus(event.currentTarget.value as OrgMembershipStatus)} disabled={addOrgBusy}><option value="active" disabled={membership.archived}>{text("c3_personDetailCurrentlyEmployedEnrolled", "当前在职/就读")}</option><option value="former">{text("c3_personDetailLeftGraduated", "已离开/毕业")}</option></select></label>
                                                <label class="lvct-org-add__field"><span>{text("c3_personDetailDepartmentFaculty", "部门/院系")}</span><input class="b3-text-field" bind:value={editOrgDepartment} disabled={addOrgBusy} /></label>
                                                <label class="lvct-org-add__field"><span>{text("c3_personDetailPositionRole", "职位/身份")}</span><input class="b3-text-field" bind:value={editOrgTitle} disabled={addOrgBusy} /></label>
                                                <label class="lvct-org-add__field"><span>{text("c3_personDetailStartDate", "开始日期")}</span><input class="b3-text-field" type="date" bind:value={editOrgJoinedOn} disabled={addOrgBusy} /></label>
                                                <label class="lvct-org-add__field"><span>{text("c3_personDetailEndDate", "结束日期")}</span><input class="b3-text-field" type="date" bind:value={editOrgLeftOn} disabled={addOrgBusy || editOrgStatus === "active"} /></label>
                                                <div class="lvct-org-add__footer">
                                                    <div class="lvct-org-add__btns">
                                                        <button class="b3-button b3-button--text" disabled={addOrgBusy} onclick={() => void saveEditOrgMembership()}>{addOrgBusy && orgAction === "edit" ? "保存中…" : text("orgMemberSave", "")}</button>
                                                        <button class="b3-button b3-button--cancel" disabled={addOrgBusy} onclick={() => (editingOrgMembershipId = "")}>{text("orgMemberCancel", "")}</button>
                                                    </div>
                                                </div>
                                            </div>
                                        {/if}
                                        {#if removingOrgMembershipId === membership.id}
                                            <div class="lvct-org-remove-confirm lvct-detail__org-full-row" role="group">
                                                <p class="ft__smaller">{text("orgMembershipRemoveImpact", "")}</p>
                                                <div class="lvct-org-add__btns">
                                                    <button class="b3-button b3-button--cancel" disabled={addOrgBusy} onclick={() => void removeOrgMembership(membership.id)}>{text("orgMembershipRemoveConfirm", "")}</button>
                                                    <button class="b3-button b3-button--outline" disabled={addOrgBusy} onclick={() => (removingOrgMembershipId = "")}>{text("orgMemberCancel", "")}</button>
                                                </div>
                                            </div>
                                        {/if}
                                    </li>
                                {/each}
                            </ul>
                        {/if}
                        {#if orgAddSupported}
                            <details class="lvct-org-add-details" open={Boolean(addOrgDocId || addOrgError)}>
                                <summary class="lvct-org-add-summary"><span class="lvct-org-add-summary__title">{text("c3_personDetailAdvancedBackfillHistoryOrAssignToAnOfficial", "+ 高级：补录历史或指定正式机构归属")}</span></summary>
                                <div class="lvct-org-add">
                                    <label class="lvct-org-add__field lvct-org-add__field--wide"><span>{text("c3_personDetailSelectOrganization", "选择组织")}</span>
                                        <select class="b3-select" value={addOrgDocId} onchange={(event) => changeAddOrg(event.currentTarget.value)} disabled={addOrgBusy || orgLoading || orgCandidatesLoading} bind:this={addOrganizationSelect}>
                                            <option value="">{text("orgAddOrgPick", "")}</option>
                                            {#each orgCandidateOptions as org (org.docId)}
                                                <option value={org.docId}>{org.name}{org.archived ? "（已归档）" : ""}</option>
                                            {/each}
                                        </select>
                                    </label>
                                    <label class="lvct-org-add__field"><span>{text("orgAffiliationKind", "归属分类")}</span><select class="b3-select" bind:value={addOrgAffiliationKind} disabled={addOrgBusy}><option value="work">{text("orgAffiliationWork", "工作单位")}</option><option value="education">{text("orgAffiliationEducation", "学校")}</option><option value="family">{text("c3_personDetailFamily", "家庭")}</option><option value="unspecified">{text("c3_personDetailOtherOrganizations", "其他组织")}</option></select></label>
                                    <label class="lvct-org-add__field"><span>{text("c3_personDetailCurrentStatus", "当前状态")}</span><select class="b3-select" value={addOrgStatus} onchange={(event) => changeAddOrgStatus(event.currentTarget.value as OrgMembershipStatus)} disabled={addOrgBusy || !addOrgDocId}><option value="active">{text("c3_personDetailCurrentlyEmployedEnrolled", "当前在职/就读")}</option><option value="former">{text("c3_personDetailLeftGraduated", "已离开/毕业")}</option></select></label>
                                    <label class="lvct-org-add__field"><span>{text("c3_personDetailDepartmentFaculty", "部门/院系")}</span><input class="b3-text-field" placeholder="选填" bind:value={addOrgDepartment} disabled={addOrgBusy} /></label>
                                    <label class="lvct-org-add__field"><span>{text("c3_personDetailPositionRole", "职位/身份")}</span><input class="b3-text-field" placeholder="选填" bind:value={addOrgTitle} disabled={addOrgBusy} /></label>
                                    <label class="lvct-org-add__field"><span>{text("c3_personDetailStartDate", "开始日期")}</span><input class="b3-text-field" type="date" bind:value={addOrgJoinedOn} disabled={addOrgBusy} /></label>
                                    <label class="lvct-org-add__field"><span>{text("c3_personDetailEndDate", "结束日期")}</span><input class="b3-text-field" type="date" bind:value={addOrgLeftOn} disabled={addOrgBusy || !addOrgDocId || addOrgStatus === "active"} /></label>
                                    <div class="lvct-org-add__footer">
                                        <div class="lvct-org-add__btns">
                                            {#if onCreateOrganization}<button type="button" class="b3-button b3-button--outline" disabled={addOrgBusy} bind:this={createOrganizationTrigger} onclick={() => void createOrganizationFromDetail()}>{text("orgCreateFirst", "")}</button>{/if}
                                            <button type="button" class="b3-button b3-button--primary" disabled={addOrgBusy || addOrgDocId === ""} onclick={() => void addOrgMembership()}>{text("orgAddSubmit", "")}</button>
                                        </div>
                                    </div>
                                </div>
                            </details>
                        {/if}
                        <OrgMembershipResult report={orgMembershipReport} {i18n} />
                        {#if addOrgError}<p class="lvct-form__error" role="alert">{addOrgError}</p>{/if}
                    </section>
                {/if}
                {#if occupationsState.length > 0}
                    <div class="lvct-detail__occupations" style="display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-top:8px;">
                        <span class="ft__smaller ft__on-surface">{text("c3_personDetailOccupationSkillsExpertise", "职业／技能专长：")}</span>
                        {#each occupationsState as occ (occ.kind + ":" + occ.name)}
                            <span class="lvct-chip lvct-chip--tag" title={`${occupationKindLabel(occ.kind, true)}${occ.level ? ` · ${occupationLevelLabel(occ.level, true)}` : ""}${occ.note ? ` · ${occ.note}` : ""}`}>
                                {occ.name}{#if occ.level}<small>（{occupationLevelLabel(occ.level, true)}）</small>{/if}
                            </span>
                        {/each}
                        {#if onSaveOccupations}
                            <button type="button" class="b3-button b3-button--text b3-button--small" disabled={occupationsLoading} onclick={() => void openOccupationEditor()}>{occupationsLoading ? "读取中…" : "编辑职业／技能"}</button>
                        {/if}
                    </div>
                {/if}
                {#if occupationsError}
                    <div class="ft__smaller" role="alert" style="margin-top:6px; color: var(--b3-theme-error, #b91c1c);">
                        {occupationsError}
                        {#if onLoadOccupations && onSaveOccupations}
                            <button type="button" class="b3-button b3-button--text b3-button--small" disabled={occupationsLoading} onclick={() => void openOccupationEditor()}>{text("commonRetry", "重试")}</button>
                        {/if}
                    </div>
                {/if}
        {/snippet}

        {#snippet keyDatesGroupBody()}
            <div class="lvct-detail__key-dates">
                <div class="lvct-detail__key-date-row">
                    <span class="lvct-detail__key-date-label">{text("formBirthday", "生日")}</span>
                    {#if current.birthday && current.birthday.trim()}
                        <span class="lvct-detail__key-date-value">{formatBirthdayDisplay(current.birthday, current.isLunar, Boolean(current.lunarLeap))}{#if birthday && birthday.daysUntil === 0} · {text("c3_personDetailOverviewBirthdayToday", "今天")}{:else if birthday} · {text("c3_personDetailOverviewBirthdayInDays", "还有 {p0} 天", { p0: birthday.daysUntil })}{/if}</span>
                    {:else}
                        <span class="ft__smaller ft__on-surface">{text("c3_1255_contacts_profileBirthdayUnset", "未填写生日，可在编辑资料中补充")}</span>
                    {/if}
                </div>
                {#if !isModuleActive("origin", originHasContent ? 1 : 0) && onLoadOrigin && onSaveOrigin && !originReadFailed && !originEditing}
                    <div class="lvct-detail__enable-bar" role="group" aria-label={text("c3_1255_contacts_profileOriginActions", "补充初识溯源")}>
                        <button type="button" class="b3-chip" onclick={() => { activateModule("origin"); originEditing = true; }}>{text("c3_personDetailHowWeMet", "+ 初识溯源")}</button>
                    </div>
                {/if}
                {#if isModuleActive("origin", originHasContent ? 1 : 0) || originEditing || Boolean(originError) || originReadFailed}
                    <section class="lvct-origin-section">
                        <div class="lvct-detail__section-head" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                            <h4 style="margin: 0; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 6px;">
                                <Compass size={13.5} strokeWidth={1.6} />
                                <span>{text("c3_personDetailHowWeMetReferral", "初识溯源与引荐人")}</span>
                            </h4>
                            {#if originReadFailed}
                                <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => void loadOrigin()}>{text("retryRead", "重试读取")}</button>
                            {:else if onLoadOrigin && onSaveOrigin && !originEditing}
                                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => { originEditing = true; originError = ""; metAtDraft = currentOrigin?.metAt ?? ""; introducedByDraft = currentOrigin?.introducedByDocId ?? ""; preferencesDraft = currentOrigin?.preferences ?? ""; }}>
                                    <Pencil size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("c3_personDetailEditFirstMeeting", "编辑初识")}
                                </button>
                            {/if}
                        </div>
                        {#if originReadFailed}
                            <div class="lvct-form__error" role="alert">{originLoadError}</div>
                        {:else if originEditing}
                            <div class="lvct-origin-edit-box">
                                {#if originError}<div class="lvct-form__error" role="alert">{originError}</div>{/if}
                                <label class="lvct-form__item"><span>{text("c3_personDetailFirstMeetingOccasionOrTime", "初识场合或时间：")}</span><input class="b3-text-field fn__block" type="text" maxlength="200" bind:value={metAtDraft} disabled={originSaving} /></label>
                                <div class="lvct-form__item">
                                    <span>{text("wb2_originIntroducerLabel", "引荐人（库内好友）：")}</span>
                                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                        <div style="flex:1 1 220px;min-width:0;">
                                            <PersonPicker
                                                items={originPickerItems}
                                                value={introducedByDraft}
                                                placeholder={text("wb2_originIntroducerPlaceholder", "搜索并选择引荐人（可留空）")}
                                                emptyText={text("wb2_originIntroducerEmpty", "暂无可选联系人")}
                                                searchText={text("wb2_originIntroducerSearch", "输入姓名/单位/电话筛选")}
                                                ariaLabel={text("wb2_originIntroducerAria", "选择引荐人")}
                                                disabled={originSaving}
                                                {i18n}
                                                onSelect={(id) => { introducedByDraft = id; }}
                                            />
                                        </div>
                                        {#if introducedByDraft}
                                            <button type="button" class="b3-button b3-button--text b3-button--small" disabled={originSaving} onclick={() => { introducedByDraft = ""; }}>{text("wb2_originIntroducerClear", "清除引荐人")}</button>
                                        {/if}
                                    </div>
                                </div>
                                <label class="lvct-form__item"><span>{text("c3_personDetailFirstMeetingNotes", "初识偏好备忘：")}</span><textarea class="b3-text-field fn__block" rows="2" maxlength="2000" bind:value={preferencesDraft} disabled={originSaving}></textarea></label>
                                <div class="lvct-origin-actions" style="display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px;">
                                    <button type="button" class="b3-button b3-button--cancel" disabled={originSaving} onclick={() => { originEditing = false; originError = ""; }}>{text("dashCancel", "取消")}</button>
                                    <button type="button" class="b3-button b3-button--primary" onclick={() => void handleSaveOrigin()} disabled={originSaving}>{text("c3_personDetailSaveFirstMeetingInfo", "保存初识信息")}</button>
                                </div>
                            </div>
                        {:else}
                            <div class="lvct-origin-display">
                                <div class="lvct-origin-row"><span class="lvct-origin-label">{text("c3_personDetailFirstMeetingOccasion", "初识场合：")}</span><span class="lvct-origin-val">{currentOrigin?.metAt || "未记录"}</span></div>
                                <div class="lvct-origin-row"><span class="lvct-origin-label">{text("c3_personDetailReferredBy", "引荐伙伴：")}</span><span class="lvct-origin-val">{currentIntroducer ? currentIntroducer.name : "无引荐人"}</span></div>
                            </div>
                        {/if}
                    </section>
                {/if}
            </div>
            <div class="lvct-detail__core-recent">
                <div class="lvct-detail__core-recent-head">
                    <span class="lvct-detail__key-date-label">{text("peopleRecent", "最近互动")}</span>
                    <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => void selectTab("activity")}>{text("c3_1255_contacts_profileViewAllInteractions", "查看全部互动")}</button>
                </div>
                {#if insightsLoading}
                    <p class="ft__smaller ft__on-surface">{text("c3_1255_contacts_profileRecentLoading", "正在加载互动记录…")}</p>
                {:else if recentInteractions.length > 0}
                    {#each recentInteractions as item (item.eventId)}
                        <div class="lvct-detail__core-recent-row">
                            <span class="ft__on-surface">{item.localDate}</span>
                            <span class="lvct-chip lvct-chip--type" style="padding: 1px 7px; font-size: 12px;">{interactionTypeLabel(item.type, item.direction)}</span>
                            <span class="lvct-detail__core-recent-note">{item.note || interactionTypeLabel(item.type, item.direction)}</span>
                        </div>
                    {/each}
                {:else}
                    <p class="ft__smaller ft__on-surface">{text("c3_1255_contacts_profileRecentEmpty", "还没有互动记录，可在顶部「记一笔」记录。")}</p>
                {/if}
            </div>
        {/snippet}

        {#snippet identityGroupBody()}
            <!-- 常住地与籍贯（有数据或点选胶囊时展开） -->
            {#if isModuleActive("locations", locationsCount) || locationEditing || locationsReadFailed}
                <div class="lvct-detail__locations-box">
                    <div class="fn__flex" style="align-items: center; justify-content: space-between; margin-bottom: 6px;">
                        <span style="font-size: 12.5px; font-weight: 600; color: var(--lvct-text-1); display: inline-flex; align-items: center; gap: 4px;">
                            <MapPin size={13} strokeWidth={1.6} /> {text("c3_personDetailResidenceHometown", "常住地与籍贯")}
                        </span>
                        {#if onSaveLocations && !locationEditing && !locationsReadFailed}
                            <button type="button" class="b3-button b3-button--text b3-button--small" onclick={startEditLocations}>
                                <Pencil size={12} class="lvct-icon-inline" /> {text("c3_personDetailEditRegion", "编辑地区")}
                            </button>
                        {/if}
                    </div>
                    {#if locationsReadFailed}
                        <div class="lvct-form__error" role="alert">
                            {locationError}
                            <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => void loadLocations()}>{text("retryRead", "重试读取")}</button>
                        </div>
                    {/if}
                    {#if locationEditing}
                        <div class="lvct-detail__locations-editor" style="display: flex; flex-direction: column; gap: 10px; padding: 10px; border-radius: var(--lvct-r-md, 8px); background: var(--lvct-bg-canvas, var(--b3-theme-background)); border: 1px solid var(--lvct-border-subtle);">
                            <RegionPicker kind="resident" label="常住地（同城匹配依据）" value={residentDraft} people={regionUsagePeople} disabled={locationSaving} {i18n} onChange={(next) => (residentDraft = next)} />
                            <RegionPicker kind="hometown" label="籍贯 / 老家（用于同乡人脉）" value={hometownDraft} people={regionUsagePeople} disabled={locationSaving} {i18n} onChange={(next) => (hometownDraft = next)} />
                            {#if locationError}<div class="lvct-form__error" role="alert">{locationError}</div>{/if}
                            <div class="fn__flex" style="justify-content: flex-end; gap: 8px;">
                                <button type="button" class="b3-button b3-button--cancel b3-button--small" disabled={locationSaving} onclick={() => { locationEditing = false; locationError = ""; }}>{text("cancel", "")}</button>
                                <button type="button" class="b3-button b3-button--primary b3-button--small" disabled={locationSaving} onclick={() => void handleSaveLocations()}>
                                    {locationSaving ? "保存中…" : "保存地区"}
                                </button>
                            </div>
                        </div>
                    {:else}
                        <dl class="lvct-detail__fields" style="margin: 0;">
                            {#if effectiveLocations.resident || personRegion.city !== "未知"}
                                <div>
                                    <dt>{text("c3_personDetailResidence", "常住地")}</dt>
                                    <dd>{formatContactLocation(effectiveLocations.resident) || `${personRegion.province && personRegion.province !== personRegion.city ? `${personRegion.province} · ` : ""}${personRegion.city}`}</dd>
                                </div>
                            {/if}
                            {#if effectiveLocations.hometown}
                                <div>
                                    <dt>{text("offlineMapRoleHometown", "籍贯")}</dt>
                                    <dd>{formatContactLocation(effectiveLocations.hometown)}</dd>
                                </div>
                            {/if}
                            {#if !effectiveLocations.resident && personRegion.city === "未知" && !effectiveLocations.hometown}
                                <div><dt>{text("c3_personDetailRegion", "地区")}</dt><dd class="ft__smaller ft__on-surface">{text("c3_personDetailNoResidenceOrHometownRecorded", "尚未登记常住地或籍贯")}</dd></div>
                            {/if}
                        </dl>
                    {/if}
                </div>
            {/if}

            <!-- 相关人脉与关系（0 数据收为胶囊） -->
            {#if isModuleActive("related", relatedPeople.length) || Boolean(othersError)}
                <PersonRelationsTab
                    {current}
                    {relatedPeople}
                    {others}
                    {candidates}
                    {relationCandidates}
                    {recommendedTies}
                    {pendingRelationProjections}
                    {othersLoading}
                    {othersError}
                    {busy}
                    onLoadOthers={loadOthers}
                    onNavigate={(p) => void navigate(p)}
                    onOpenPersonDoc={(docId) => void handleOpenPersonDoc(docId)}
                    onOpenGraph={onOpenGraphPerson}
                    onClose={onClose}
                    onMutateRelation={(action, target) => void mutateRelationAction(action, target)}
                    onRetryProjections={retryRelatedDocuments}
                    {text}
                />
            {/if}

            {#if onLoadAliases && onAddAlias && onRemoveAlias && (isModuleActive("aliases", aliasesCountState) || aliasesReadFailed)}
                <PersonAliases
                    personDocId={current.docId}
                    {i18n}
                    onLoad={onLoadAliases}
                    onAdd={onAddAlias}
                    onRemove={onRemoveAlias}
                    {onChanged}
                    onCountChange={(n) => { aliasesCountState = n; }}
                />
            {/if}
            {#if onLoadRelationshipLabels && onSaveRelationshipLabels && !current.isSelf && (isModuleActive("relLabels", relLabelsCountState) || relLabelsReadFailed)}
                <RelationshipLabels
                    {i18n}
                    personDocId={current.docId}
                    {revision}
                    onLoad={onLoadRelationshipLabels}
                    onSave={onSaveRelationshipLabels}
                    {onChanged}
                    onCountChange={(n) => { relLabelsCountState = n; }}
                />
            {/if}
            {#if kinshipsReadFailed}
                <div class="lvct-form__error" role="alert">
                    {kinshipsError}
                    <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => void loadKinships()}>{text("retryRead", "重试读取")}</button>
                </div>
            {/if}
            {#if onLoadKinships && onAddKinship && onRemoveKinship && !current.isSelf && isModuleActive("kinships", kinships.length)}
                <FamilyKinshipTree
                    personDocId={current.docId}
                    items={kinships}
                    candidates={kinshipPickerItems}
                    onAddMember={async (item) => { kinships = await onAddKinship!(item); }}
                    onRemoveMember={async (id) => { kinships = await onRemoveKinship!(current.docId, id); }}
                    onOpenPersonDetail={(docId) => void (async () => {
                        if (!detailAlive) return;
                        if (onNavigateDocId) {
                            await onNavigateDocId(docId);
                            return;
                        }
                        const target = others.find((p) => p.docId === docId);
                        if (target && await canLeave.requestClose() && detailAlive) {
                            onNavigate(target);
                            return;
                        }
                        await handleOpenPersonDoc(docId);
                    })()}
                    onOpenDoc={(docId) => void handleOpenPersonDoc(docId)}
                    {i18n}
                />
            {/if}
            {#if commonOrgsSupported && (commonOrgs.length > 0 || commonOrgsFailed)}
                <PersonOrgCommonSection
                    {commonOrgs}
                    {commonOrgsLoading}
                    {commonOrgsFailed}
                    onReload={loadCommonOrgs}
                    onOpenOrganization={onOpenOrganization ? (docId) => onOpenOrganization(docId) : undefined}
                    onNavigatePeer={(peer) => void (async () => {
                        if (!detailAlive) return;
                        if (onNavigateDocId) await onNavigateDocId(peer.docId);
                        else if (await canLeave.requestClose() && detailAlive && peer.contact) onNavigate(peer.contact);
                    })()}
                    {text}
                />
            {/if}
            {#if detailSuggestedTags.length > 0 && isModuleActive("suggestedTags", 0)}
                <div class="lvct-detail__suggested-tags" style="display: flex; gap: 4px; flex-wrap: wrap; align-items: center; margin-top: 6px;">
                    <span class="ft__smaller" style="color: var(--lvct-accent-text, #4756bc); display: inline-flex; align-items: center; gap: 3px;">
                        <Sparkles size={11} /> {text("suggTagsLabel", "推荐标签：")}
                    </span>
                    {#each detailSuggestedTags as stag}
                        <button type="button" class="b3-chip font-size-11" disabled={adoptingTags} onclick={() => void handleAdoptTag(stag)}>+ {stag}</button>
                    {/each}
                    {#if detailSuggestedTags.length > 1}
                        <button type="button" class="b3-button b3-button--text b3-button--small" disabled={adoptingTags} onclick={() => void handleAdoptAllTags()}>{text("c3_personDetailAdoptAll", "全部采纳")}</button>
                    {/if}
                </div>
            {/if}

            <!-- 身份与归属 · 空态按需启用胶囊 -->
            <div class="lvct-detail__enable-bar" role="group" aria-label="补充身份维度">
                <span class="ft__smaller ft__on-surface">{text("c3_personDetailAdditionalIdentityDimensions", "补充身份维度：")}</span>
                {#if !isModuleActive("locations", locationsCount) && !locationEditing}
                    <button type="button" class="b3-chip" onclick={() => { activateModule("locations"); startEditLocations(); }}>{text("c3_personDetailResidenceHometown2", "+ 常住地与籍贯")}</button>
                {/if}
                {#if !isModuleActive("related", relatedPeople.length)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("related")}>{text("c3_personDetailRelatedContactsP0", "+ 相关人脉{p0}", { p0: recommendedTies.length > 0 ? text("c3_personDetailP0Recommended", " ({p0} 推荐)", { p0: recommendedTies.length }) : "" })}</button>
                {/if}
                {#if onLoadAliases && onAddAlias && onRemoveAlias && !isModuleActive("aliases", aliasesCountState)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("aliases")}>{text("c3_personDetailNamesAliases", "+ 称呼与别名")}</button>
                {/if}
                {#if onLoadRelationshipLabels && onSaveRelationshipLabels && !current.isSelf && !isModuleActive("relLabels", relLabelsCountState)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("relLabels")}>{text("c3_personDetailMyRelationship", "+ 与我的关系")}</button>
                {/if}
                {#if onLoadKinships && onAddKinship && onRemoveKinship && !current.isSelf && !isModuleActive("kinships", kinships.length)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("kinships")}>{text("c3_personDetailFamilyTree", "+ 家庭亲属树")}</button>
                {/if}
                {#if detailSuggestedTags.length > 0 && !isModuleActive("suggestedTags", 0)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("suggestedTags")}>{text("c3_personDetailSuggestedTagsP0", "+ 推荐标签 ({p0})", { p0: detailSuggestedTags.length })}</button>
                {/if}
            </div>
        {/snippet}

        {#snippet memoryGroupBody()}
            {#if unifiedMemoryItems.length > 0}
                <div class="lvct-detail__memory-filter-row" role="tablist" aria-label="记忆要点分类筛选">
                    <button type="button" role="tab" class="b3-chip" class:b3-chip--primary={unifiedMemoryFilter === "all"} onclick={() => (unifiedMemoryFilter = "all")}>{text("c3_personDetailAllP0", "全部 ({p0})", { p0: unifiedMemoryItems.length })}</button>
                    <button type="button" role="tab" class="b3-chip" class:b3-chip--primary={unifiedMemoryFilter === "taboo"} onclick={() => (unifiedMemoryFilter = "taboo")}>{text("c3_personDetailDietaryRedLines", "忌口红线")}</button>
                    <button type="button" role="tab" class="b3-chip" class:b3-chip--primary={unifiedMemoryFilter === "pref"} onclick={() => (unifiedMemoryFilter = "pref")}>{text("c3_personDetailPreferencesHabits", "偏好习惯")}</button>
                    <button type="button" role="tab" class="b3-chip" class:b3-chip--primary={unifiedMemoryFilter === "topic"} onclick={() => (unifiedMemoryFilter = "topic")}>{text("c3_personDetailConversationStarters", "会面谈资")}</button>
                    <button type="button" role="tab" class="b3-chip" class:b3-chip--primary={unifiedMemoryFilter === "fact"} onclick={() => (unifiedMemoryFilter = "fact")}>{text("c3_personDetailBackgroundHighlights", "背景金句")}</button>
                </div>

                {#if filteredUnifiedMemoryItems.length > 0}
                    <ul class="lvct-facts-list">
                        {#each filteredUnifiedMemoryItems as item (item.id)}
                            <li class="lvct-facts-item" class:lvct-facts-item--taboo={item.kind === "taboo"}>
                                <span class="lvct-chip {item.kind === 'taboo' ? 'lvct-chip--error' : 'lvct-chip--fact'}">{item.label}</span>
                                <div class="lvct-facts-content">
                                    {#if editingMemoryId === item.id}
                                        <div class="fn__flex" style="gap: 6px; align-items: center; flex-wrap: wrap;">
                                            <input class="b3-text-field fn__flex-1" style="min-width: 120px; min-height: 44px;" type="text" bind:value={editingMemoryText} disabled={Boolean(memoryActionBusy)} aria-label={text("wd1_memoryEditAria", "编辑要点内容")}
                                                onkeydown={(event) => { if (isImeComposingEvent(event)) return; if (event.key === "Enter") { event.preventDefault(); void saveMemoryEdit(item); } else if (event.key === "Escape") { event.preventDefault(); cancelEditMemory(); } }} />
                                            <button type="button" class="b3-button b3-button--primary b3-button--small" style="min-height: 44px;" disabled={Boolean(memoryActionBusy)} onclick={() => void saveMemoryEdit(item)}>{text("commonSave", "保存")}</button>
                                            <button type="button" class="b3-button b3-button--cancel b3-button--small" style="min-height: 44px;" disabled={Boolean(memoryActionBusy)} onclick={cancelEditMemory}>{text("commonCancel", "取消")}</button>
                                        </div>
                                    {:else}
                                        <div class="lvct-facts-text">{item.text}</div>
                                    {/if}
                                    {#if item.meta}<div class="lvct-facts-meta"><span>{item.meta}</span></div>{/if}
                                </div>
                                {#if editingMemoryId !== item.id}
                                    {#if item.source === "fact" && item.rawId}
                                        {@const matchedFact = facts.find((f) => f.id === item.rawId)}
                                        {#if matchedFact}
                                            <button type="button" class="b3-button b3-button--text lvct-facts-del-btn" onclick={() => makeFactFlashcard(matchedFact)} title="复制为常识闪卡">
                                                {#if flashcardToastId === matchedFact.id}<Check size={13} />{:else}<Sparkles size={13} />{/if}
                                            </button>
                                        {/if}
                                    {/if}
                                    {#if canInlineEditMemory(item)}
                                        <button type="button" class="b3-button b3-button--text lvct-facts-del-btn" style="min-height: 44px; min-width: 44px;" onclick={() => startEditMemory(item)} title={text("wd1_memoryEdit", "就地编辑")} aria-label={text("wd1_memoryEditAriaNamed", "编辑 {text}", { text: item.text })} disabled={Boolean(memoryActionBusy)}>
                                            <Pencil size={13} strokeWidth={1.6} />
                                        </button>
                                        <button type="button" class="b3-button b3-button--text lvct-facts-del-btn" style="min-height: 44px; min-width: 44px;" onclick={() => void removeMemoryItem(item)} title={text("common.delete", "删除")} aria-label={text("wd1_memoryDeleteAria", "删除 {text}", { text: item.text })} disabled={Boolean(memoryActionBusy) || factsSaving}>
                                            <X size={13} strokeWidth={1.6} />
                                        </button>
                                    {/if}
                                {/if}
                            </li>
                        {/each}
                    </ul>
                    {#if memoryActionError}<p class="lvct-form__error" role="alert" style="margin: 4px 0;">{memoryActionError}</p>{/if}
                {:else}
                    <p class="ft__smaller ft__on-surface">{text("c3_personDetailNoMatchingPointsInThisCategory", "当前分类暂无匹配要点。")}</p>
                {/if}
            {:else}
                <p class="ft__smaller ft__on-surface" style="margin: 0;">{text("c3_personDetailNoPreferencesDietaryNotesOrMemoryPointsYet", "暂无偏好、忌口或记忆要点，按需点击下方胶囊补充。")}</p>
            {/if}

            {#if factsError}
                <div class="lvct-form__error" role="alert">{factsError} <button type="button" class="b3-button b3-button--text b3-button--small" onclick={loadFacts}>{text("commonRetry", "重试")}</button></div>
            {/if}

            {#if onLoadPersonFacts && (onSavePersonFacts || onUpdatePersonFacts) && showFactComposer}
                <div class="lvct-facts-form">
                    {#if factsSaveError}<div class="lvct-form__error" role="alert">{factsSaveError}</div>{/if}
                    <div class="lvct-facts-form__cats">
                        {#each (["quote", "preference", "background", "fact"] as const) as cat}
                            <button type="button" class="b3-chip" class:b3-chip--primary={newFactCategory === cat} onclick={() => { newFactCategory = cat; if (cat !== "preference") newFactIsTaboo = false; }}>
                                {FACT_CATEGORY_META[cat].label}
                            </button>
                        {/each}
                        {#if newFactCategory === "preference"}
                            <button type="button" class="b3-chip" class:lvct-chip--error={newFactIsTaboo} aria-pressed={newFactIsTaboo} onclick={() => (newFactIsTaboo = !newFactIsTaboo)}>
                                <AlertTriangle size={11} strokeWidth={1.6} /> {newFactIsTaboo ? "已标为忌口红线" : "设为忌口红线"}
                            </button>
                        {/if}
                    </div>
                    <input
                        class="b3-text-field"
                        style="width: 100%; box-sizing: border-box;"
                        aria-label="记住的事内容"
                        placeholder={newFactCategory === "quote" ? "记录金句或观点…" : newFactCategory === "preference" ? "记录饮食忌口或偏好…" : "记录背景或关键事实…"}
                        bind:value={newFactText}
                        disabled={factsSaving}
                        onkeydown={(e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === "Enter" && newFactText.trim()) { e.preventDefault(); void handleAddFact(); } }}
                    />
                    <div class="fn__flex" style="gap: 8px; align-items: center;">
                        <input class="b3-text-field" style="flex: 1; font-size: 12px;" aria-label="事实出处（可选）" placeholder="出处（可选）" bind:value={newFactSource} disabled={factsSaving} />
                        <button type="button" class="b3-button b3-button--outline" style="flex-shrink: 0;" disabled={!newFactText.trim() || factsSaving} onclick={handleAddFact}>
                            {factsSaving ? "保存中…" : "+ 记录要点"}
                        </button>
                    </div>
                </div>
            {/if}

            <div class="lvct-detail__enable-bar">
                {#if onLoadPersonFacts && (onSavePersonFacts || onUpdatePersonFacts)}
                    <button type="button" class="b3-chip" onclick={() => (showFactComposer = !showFactComposer)}>
                        {showFactComposer ? "收起要点录入" : "+ 记录要点"}
                    </button>
                {/if}
                {#if onLoadSocialPreferences && onAddSocialPreference && onUpdateSocialPreference && onRemoveSocialPreference && !current.isSelf}
                    <button type="button" class="b3-chip" onclick={() => (showTabooAndPrefManager = !showTabooAndPrefManager)}>
                        {showTabooAndPrefManager ? "收起社交偏好分类管理" : `+ 社交偏好与忌口管理 (${socialPreferences.length})`}
                    </button>
                {/if}
                {#if topicsSupported}
                    <button type="button" class="b3-chip" onclick={() => (showTopicsManager = !showTopicsManager)}>
                        {showTopicsManager ? "收起会面谈资管理" : `+ 会面谈资管理 (${topics.length})`}
                    </button>
                {/if}
            </div>

            {#if socialPreferencesReadFailed}
                <div class="lvct-form__error" role="alert">
                    {socialPreferencesError}
                    <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => void loadSocialPreferences()}>{text("retryRead", "重试读取")}</button>
                </div>
            {/if}
            {#if showTabooAndPrefManager && onLoadSocialPreferences && onAddSocialPreference && onUpdateSocialPreference && onRemoveSocialPreference && !current.isSelf}
                <PersonSocialPreferences
                    personDocId={current.docId}
                    items={socialPreferences}
                    onAdd={async (item) => { socialPreferences = await onAddSocialPreference!(item); }}
                    onUpdate={async (prefId, patch) => { socialPreferences = await onUpdateSocialPreference!(current.docId, prefId, patch); }}
                    onRemove={async (prefId) => { socialPreferences = await onRemoveSocialPreference!(current.docId, prefId); }}
                    {i18n}
                />
            {/if}

            {#if showTopicsManager && topicsSupported}
                <section class="lvct-detail__section lvct-detail__topics-section" aria-labelledby="lvct-topics-title">
                    <h4 id="lvct-topics-title" style="margin: 0 0 6px 0;">{text("topicsTitle", "")}</h4>
                    {#if topicsError}<p class="ft__smaller lvct-text-danger" role="alert">{topicsError}</p>{/if}
                    <div class="lvct-detail__topics-input-row">
                        <input
                            class="b3-text-field fn__flex-1"
                            type="text"
                            placeholder={text("topicsPlaceholder", "")}
                            aria-label={text("topicsAddAria", "")}
                            bind:value={newTopicText}
                            disabled={addingTopic || topicsLoading}
                            onkeydown={(event) => { if (event.isComposing || event.keyCode === 229) return; if (event.key === "Enter") { event.preventDefault(); void handleAddTopic(); } }}
                        />
                        <button type="button" class="b3-button b3-button--outline" disabled={addingTopic || topicsLoading || !newTopicText.trim()} onclick={handleAddTopic}>
                            {addingTopic ? text("topicsAdding", "") : text("topicsAddBtn", "")}
                        </button>
                    </div>
                    {#if topics.length > 0}
                        <ul class="lvct-detail__topics-list">
                            {#each topics as topic (topic.id)}
                                <li class="lvct-detail__topic-item">
                                    <span class="lvct-detail__topic-text" style="display: inline-flex; align-items: center;"><Pin size={12} class="lvct-icon-inline" /> {topic.text}</span>
                                    <span class="lvct-detail__topic-actions">
                                        <button type="button" class="b3-button b3-button--text" onclick={() => void handleCopyTopic(topic)}>{copiedTopicId === topic.id ? "已复制 ✓" : "复制"}</button>
                                        <button type="button" class="b3-button b3-button--text" onclick={() => void handleConvertToInteraction(topic)}>{text("topicsConvertBtn", "转互动")}</button>
                                        <button type="button" class="b3-button b3-button--cancel" disabled={Boolean(busyTopicId)} onclick={() => void handleRemoveTopic(topic.id)}>×</button>
                                    </span>
                                </li>
                            {/each}
                        </ul>
                    {/if}
                </section>
            {/if}
        {/snippet}

        {#snippet socialGroupBody()}
            {#if onLoadExchanges && onCreateExchange && onChangeExchangeStatus && isModuleActive("exchanges", exchangeCount)}
                <ExchangeLedger
                    personDocId={current.docId}
                    reloadKey={exchangeReloadKey}
                    {i18n}
                    onLoad={onLoadExchanges}
                    onCreate={onCreateExchange}
                    onChangeStatus={onChangeExchangeStatus}
                    onChanged={() => { onChanged(); syncDocProfileInBackground(); }}
                />
            {/if}
            {#if promisesReadFailed}
                <div class="lvct-form__error" role="alert">
                    {promisesError}
                    <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => void loadPromises()}>{text("retryRead", "重试读取")}</button>
                </div>
            {/if}
            {#if onLoadPromises && onAddPromise && onUpdatePromise && onRemovePromise && !current.isSelf && isModuleActive("promises", promises.length)}
                <PersonPromisesLedger
                    personDocId={current.docId}
                    personName={current.name}
                    items={promises}
                    onAddPromise={async (item) => { promises = await onAddPromise!(item); }}
                    onUpdatePromise={async (id, patch) => { promises = await onUpdatePromise!(current.docId, id, patch); }}
                    onRemovePromise={async (id) => { promises = await onRemovePromise!(current.docId, id); }}
                    onConvertPromiseToInteraction={async (prm) => {
                        const prefix = prm.direction === "i_promised" ? "【履约兑现-我承诺】" : "【履约兑现-对方承诺】";
                        const draft = `${prefix}${prm.title}${prm.detail ? `：${prm.detail}` : ""}`;
                        if (noteText.trim() && noteText.trim() !== draft) {
                            const ok = await confirmDialog({
                                title: text("topicsConvertConfirmTitle", ""),
                                message: "当前已有未记录的互动备注草稿，填入信诺履约将替换当前草稿。确定继续吗？",
                                confirmLabel: text("topicsConvertConfirmBtn", ""),
                                cancelLabel: text("topicsConvertCancelBtn", ""),
                            });
                            if (!ok) return;
                        }
                        noteText = draft;
                        recorded = false;
                        await focusOverviewQuickNote();
                    }}
                    {i18n}
                />
            {/if}
            {#if giftIdeasSupported && isModuleActive("gifts", giftIdeas.length)}
                <section class="lvct-detail__section lvct-detail__gifts-section" aria-labelledby="lvct-gifts-title">
                    <div class="lvct-detail__section-head">
                        <h4 id="lvct-gifts-title" style="margin: 0;">{text("giftsTitle", "")} ({giftIdeas.length})</h4>
                    </div>
                    {#if giftIdeasError}<p class="ft__smaller lvct-text-danger" role="alert">{giftIdeasError}</p>{/if}
                    <div class="lvct-detail__topics-input-row">
                        <select class="b3-select" bind:value={newGiftType} aria-label={text("giftsTypeAria", "")}>
                            <option value="idea">{text("giftsTypeIdea", "")}</option>
                            <option value="preference">{text("giftsTypePref", "")}</option>
                        </select>
                        <input
                            class="b3-text-field fn__flex-1"
                            type="text"
                            placeholder={newGiftType === "idea" ? text("giftsPlaceholderIdea", "") : text("giftsPlaceholderPref", "")}
                            aria-label={text("giftsTitleAria", "")}
                            bind:value={newGiftTitle}
                            disabled={addingGift || giftIdeasLoading}
                            onkeydown={(event) => { if (event.isComposing || event.keyCode === 229) return; if (event.key === "Enter") { event.preventDefault(); void handleAddGiftIdea(); } }}
                        />
                        {#if newGiftType === "idea"}
                            <input class="b3-text-field" style="width: 80px;" type="number" inputMode="numeric" min="0" placeholder="预算￥" bind:value={newGiftPrice} disabled={addingGift || giftIdeasLoading} />
                        {/if}
                        <button type="button" class="b3-button b3-button--outline" disabled={addingGift || giftIdeasLoading || !newGiftTitle.trim()} onclick={handleAddGiftIdea}>
                            {addingGift ? text("giftsAdding", "") : text("giftsAddBtn", "")}
                        </button>
                    </div>
                    {#if giftIdeas.length > 0}
                        <ul class="lvct-detail__topics-list">
                            {#each giftIdeas as idea (idea.id)}
                                <li class="lvct-detail__topic-item">
                                    <span class="lvct-detail__topic-text">
                                        <span class={`lvct-chip ${idea.type === "idea" ? "lvct-bucket--soon" : "lvct-bucket--today"}`}>{idea.type === "idea" ? "点子" : "偏好"}</span>
                                        {idea.title}{#if idea.priceEstimate}（￥{idea.priceEstimate}）{/if}
                                    </span>
                                    <span class="lvct-detail__topic-actions">
                                        {#if idea.type === "idea"}
                                            <button type="button" class="b3-button b3-button--text" disabled={Boolean(busyGiftId)} onclick={() => void handleToggleGiftStatus(idea)}>
                                                {idea.status === "idea" ? "构思中" : idea.status === "purchased" ? "已采购" : "已送出 ✓"}
                                            </button>
                                            {#if idea.status === "given" && onCreateExchange}
                                                <button type="button" class="b3-button b3-button--outline" disabled={Boolean(busyGiftId) || convertedGiftIds.includes(idea.id)} onclick={() => void handleConvertGiftToExchange(idea)}>
                                                    {convertedGiftIds.includes(idea.id) ? "已入账" : "转入账本"}
                                                </button>
                                            {/if}
                                        {/if}
                                        <button type="button" class="b3-button b3-button--cancel" disabled={Boolean(busyGiftId)} onclick={() => void handleRemoveGiftIdea(idea.id)}>×</button>
                                    </span>
                                </li>
                            {/each}
                        </ul>
                    {/if}
                </section>
            {/if}
            {#if itinerariesReadFailed}
                <div class="lvct-form__error" role="alert">
                    {itinerariesError}
                    <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => void loadItineraries()}>{text("retryRead", "重试读取")}</button>
                </div>
            {/if}
            {#if onLoadItineraries && onSaveItinerary && onRemoveItinerary && onToggleItineraryChecklist && !current.isSelf && isModuleActive("itineraries", itineraries.length)}
                <PersonItinerary
                    personDocId={current.docId}
                    personName={current.name}
                    items={itineraries}
                    onSave={async (item) => { itineraries = await onSaveItinerary!(item); }}
                    onRemove={async (itineraryId) => { itineraries = await onRemoveItinerary!(current.docId, itineraryId); }}
                    onToggleChecklist={async (itineraryId, checklistId) => { itineraries = await onToggleItineraryChecklist!(current.docId, itineraryId, checklistId); }}
                    onConvertItineraryToInteraction={async (item) => {
                        const loc = item.location ? `在 ${item.location} ` : "";
                        const draft = `【会面拜访】${loc}与 ${current.name} 会见交流。\n主题：${item.title}${item.attendees ? `\n参会人员：${item.attendees}` : ""}${item.note ? `\n备忘：${item.note}` : ""}`;
                        if (noteText.trim() && noteText.trim() !== draft) {
                            const ok = await confirmDialog({
                                title: text("topicsConvertConfirmTitle", ""),
                                message: "当前已有未记录的互动备注草稿，转为交往记录将替换当前草稿。确定继续吗？",
                                confirmLabel: text("topicsConvertConfirmBtn", ""),
                                cancelLabel: text("topicsConvertCancelBtn", ""),
                            });
                            if (!ok) return;
                        }
                        recordType = "meeting";
                        noteText = draft;
                        recorded = false;
                        await focusOverviewQuickNote();
                    }}
                    {i18n}
                />
            {/if}
            {#if anniversariesSupported && isModuleActive("anniversaries", anniversaries.length)}
                <section class="lvct-detail__section lvct-detail__anniversaries">
                    <div class="lvct-detail__section-head">
                        <h4 style="margin: 0;">{text("c3_personDetailImportantDatesAnniversariesP0", "重要日期与纪念日 ({p0})", { p0: anniversaries.length })}</h4>
                        {#if onExportAnniversariesIcs && (current.birthday || anniversaries.length > 0)}
                            <button type="button" class="b3-button b3-button--text b3-button--small" style="margin-left: auto;" onclick={handleExportIcs}>
                                <Calendar size={13} style="margin-right: 2px;" /> {text("exportIcsBtn", "导出 .ics 日历")}
                            </button>
                        {/if}
                    </div>
                    {#if anniversariesError}<p class="ft__smaller lvct-text-danger" role="alert">{anniversariesError}</p>{/if}
                    <div class="lvct-detail__anniv-form fn__flex" style="flex-wrap: wrap; gap: 6px; margin: 6px 0;">
                        <input
                            class="b3-text-field fn__flex-1"
                            type="text"
                            placeholder="纪念日名称（如：相识周年、结婚纪念）"
                            aria-label="纪念日名称"
                            bind:value={newAnnivTitle}
                            disabled={addingAnniv || anniversariesLoading}
                            onkeydown={(e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === "Enter") { e.preventDefault(); void handleAddAnniversary(); } }}
                        />
                        <select class="b3-select" aria-label="纪念日分类" bind:value={newAnnivCategory} disabled={addingAnniv || anniversariesLoading}>
                            {#each ANNIVERSARY_CATEGORIES as cat}<option value={cat}>{ANNIVERSARY_CATEGORY_LABELS[cat].label}</option>{/each}
                        </select>
                        <input class="b3-text-field" type="date" aria-label="纪念日日期" bind:value={newAnnivDate} disabled={addingAnniv || anniversariesLoading} />
                        <label class="fn__flex" style="align-items: center; gap: 4px; font-size: 12px;">
                            <input type="checkbox" bind:checked={newAnnivLunar} disabled={addingAnniv || anniversariesLoading} />
                            <span>{text("formLunar", "农历")}</span>
                        </label>
                        {#if newAnnivLunar}
                            <label class="fn__flex" style="align-items: center; gap: 4px; font-size: 12px;">
                                <input type="checkbox" bind:checked={newAnnivLunarLeap} disabled={addingAnniv || anniversariesLoading} />
                                <span>{text("wb2_mergeLunarLeap", "闰月")}</span>
                            </label>
                        {/if}
                        <div class="lvct-detail__anniv-offsets" style="display: flex; flex-wrap: wrap; gap: 4px 8px; width: 100%;" role="group" aria-label="提前筹备档位">
                            {#each [30, 14, 7, 1] as offset}
                                <label class="fn__flex" style="align-items: center; gap: 3px; font-size: 12px;">
                                    <input type="checkbox" checked={newAnnivOffsets.includes(offset)} disabled={addingAnniv || anniversariesLoading} onchange={() => toggleAnnivOffset("new", offset)} />
                                    <span>{text("c3_personDetailP0DaysAgo", "{p0}天前", { p0: offset })}</span>
                                </label>
                            {/each}
                        </div>
                        <button type="button" class="b3-button b3-button--outline" disabled={addingAnniv || anniversariesLoading || !newAnnivTitle.trim()} onclick={handleAddAnniversary}>{text("c3_personDetailAddAnniversary", "添加纪念日")}</button>
                    </div>
                    {#if anniversaries.length > 0}
                        <ul class="lvct-detail__topics-list">
                            {#each anniversaries as anniv (anniv.id)}
                                <li class="lvct-detail__topic-item">
                                    {#if editingAnnivId === anniv.id}
                                        <div class="lvct-detail__anniv-edit" style="display: flex; flex-wrap: wrap; gap: 6px; width: 100%;">
                                            <input class="b3-text-field fn__flex-1" bind:value={editAnnivTitle} disabled={Boolean(busyAnnivId)} aria-label="编辑纪念日名称" />
                                            <select class="b3-select" bind:value={editAnnivCategory} disabled={Boolean(busyAnnivId)} aria-label="编辑纪念日分类">
                                                {#each ANNIVERSARY_CATEGORIES as cat}<option value={cat}>{ANNIVERSARY_CATEGORY_LABELS[cat].label}</option>{/each}
                                            </select>
                                            <input class="b3-text-field" type="date" bind:value={editAnnivDate} disabled={Boolean(busyAnnivId)} aria-label="编辑纪念日日期" />
                                            <label class="fn__flex" style="align-items: center; gap: 4px; font-size: 12px;"><input type="checkbox" bind:checked={editAnnivLunar} disabled={Boolean(busyAnnivId)} /><span>{text("formLunar", "农历")}</span></label>
                                            {#if editAnnivLunar}
                                                <label class="fn__flex" style="align-items: center; gap: 4px; font-size: 12px;"><input type="checkbox" bind:checked={editAnnivLunarLeap} disabled={Boolean(busyAnnivId)} /><span>{text("wb2_mergeLunarLeap", "闰月")}</span></label>
                                            {/if}
                                            <div class="lvct-detail__anniv-offsets" style="display: flex; flex-wrap: wrap; gap: 4px 8px; width: 100%;" role="group" aria-label="编辑提前筹备档位">
                                                {#each [30, 14, 7, 1] as offset}
                                                    <label class="fn__flex" style="align-items: center; gap: 3px; font-size: 12px;">
                                                        <input type="checkbox" checked={editAnnivOffsets.includes(offset)} disabled={Boolean(busyAnnivId)} onchange={() => toggleAnnivOffset("edit", offset)} />
                                                        <span>{text("c3_personDetailP0DaysAgo", "{p0}天前", { p0: offset })}</span>
                                                    </label>
                                                {/each}
                                            </div>
                                            <button type="button" class="b3-button b3-button--primary" disabled={Boolean(busyAnnivId) || !editAnnivTitle.trim()} onclick={() => void handleSaveAnniversaryEdit()}>{text("orgMemberSave", "保存")}</button>
                                            <button type="button" class="b3-button b3-button--cancel" disabled={Boolean(busyAnnivId)} onclick={cancelEditAnniversary}>{text("dashCancel", "取消")}</button>
                                        </div>
                                    {:else}
                                    <span class="lvct-detail__topic-text">
                                        <span class="lvct-chip lvct-chip--neutral">{ANNIVERSARY_CATEGORY_LABELS[anniv.category].label}</span>
                                        <b>{anniv.title}</b> · {anniv.date}{anniv.isLunar ? `（农历${anniv.lunarLeap ? "·闰月" : ""}）` : ""}
                                        <span class="ft__smaller ft__on-surface"> {text("c3_personDetailP0DaySBefore", "· 提前 {p0} 天", { p0: anniversaryRemindOffsets(anniv).join("/") })}</span>
                                    </span>
                                    <span class="lvct-detail__topic-actions">
                                        <button type="button" class="b3-button b3-button--text" disabled={Boolean(busyAnnivId)} onclick={() => startEditAnniversary(anniv)}>{text("detailEdit", "编辑")}</button>
                                        <button type="button" class="b3-button b3-button--text" disabled={Boolean(busyAnnivId)} onclick={() => void handleToggleAnnivRemind(anniv)}>
                                            {anniv.remindDisabled ? "已静音" : "提醒中"}
                                        </button>
                                        <button type="button" class="b3-button b3-button--cancel" aria-label="删除纪念日" disabled={Boolean(busyAnnivId)} onclick={() => void handleRemoveAnniversary(anniv.id)}>×</button>
                                    </span>
                                    {/if}
                                </li>
                            {/each}
                        </ul>
                    {/if}
                </section>
            {/if}
            {#if projectsSupported && isModuleActive("projects", projects.length)}
                <section class="lvct-detail__section lvct-detail__projects">
                    <h4 style="margin: 0 0 6px 0;">{text("c3_personDetailCollaborativeProjectsTopicsP0", "协作项目与主题 ({p0})", { p0: projects.length })}</h4>
                    {#if projectsError}<p class="ft__smaller lvct-text-danger" role="alert">{projectsError}</p>{/if}
                    <div class="lvct-detail__anniv-form fn__flex" style="flex-wrap: wrap; gap: 6px; margin: 6px 0;">
                        <input
                            class="b3-text-field fn__flex-1"
                            type="text"
                            aria-label="项目或主题名称"
                            placeholder="项目或主题名称"
                            bind:value={newProjTitle}
                            disabled={addingProj || projectsLoading}
                            onkeydown={(e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === "Enter") { e.preventDefault(); void handleAddProject(); } }}
                        />
                        <input class="b3-text-field" type="text" style="width: 120px;" placeholder="角色分工（可选）" bind:value={newProjRole} disabled={addingProj || projectsLoading} />
                        <div class="lvct-detail__project-doc-picker" style="flex: 1 1 180px; min-width: 0; position: relative;">
                            {#if selectedProjectDoc}
                                <div class="lvct-chip" style="display: inline-flex; align-items: center; gap: 6px; max-width: 100%;">
                                    <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">{selectedProjectDoc.content || selectedProjectDoc.hpath}</span>
                                    <button type="button" class="lvct-detail__link-action" aria-label={text("wb2_projectDocClear", "清除关联文档")} onclick={clearProjectDoc}>×</button>
                                </div>
                            {:else}
                                <input
                                    class="b3-text-field fn__block"
                                    type="search"
                                    placeholder={text("wb2_projectDocSearchPlaceholder", "搜索并关联思源文档（可选）")}
                                    aria-label={text("wb2_projectDocSearchAria", "搜索要关联的项目文档")}
                                    value={projectDocQuery}
                                    oninput={(e) => handleProjectDocInput((e.currentTarget as HTMLInputElement).value)}
                                    disabled={addingProj || projectsLoading}
                                />
                                {#if projectDocSearching}
                                    <p class="ft__smaller ft__on-surface" role="status">{text("wb2_projectDocSearching", "正在搜索文档…")}</p>
                                {:else if projectDocSearchError}
                                    <p class="ft__smaller lvct-text-danger" role="alert">{projectDocSearchError}</p>
                                {:else if projectDocHits.length > 0}
                                    <ul class="lvct-detail__project-doc-hits" role="listbox" aria-label={text("wb2_projectDocHitsAria", "匹配的文档")} style="list-style:none;margin:4px 0 0;padding:0;border:1px solid var(--lvct-border-subtle);border-radius:8px;max-height:160px;overflow:auto;">
                                        {#each projectDocHits as hit (hit.id)}
                                            <li>
                                                <button type="button" class="b3-button b3-button--text b3-button--small" style="width:100%;justify-content:flex-start;text-align:left;min-height:44px;" onclick={() => selectProjectDoc(hit)}>
                                                    {hit.content || hit.hpath}
                                                </button>
                                            </li>
                                        {/each}
                                    </ul>
                                {:else if projectDocQuery.trim()}
                                    <p class="ft__smaller ft__on-surface">{text("wb2_projectDocNoMatch", "未找到匹配文档，可留空不关联。")}</p>
                                {/if}
                            {/if}
                        </div>
                        <button type="button" class="b3-button b3-button--outline" disabled={addingProj || projectsLoading || !newProjTitle.trim()} onclick={handleAddProject}>{text("c3_personDetailAddProject", "添加项目")}</button>
                    </div>
                    {#if projects.length > 0}
                        <ul class="lvct-detail__topic-list">
                            {#each projects as proj (proj.id)}
                                <li class="lvct-detail__topic-item lvct-detail__project-item">
                                    <span class="lvct-detail__topic-text">
                                        <button type="button" class="lvct-chip lvct-detail__project-status-btn {getProjectStatusMeta(proj.status).className}" disabled={Boolean(busyProjectId)} onclick={() => void handleToggleProjectStatus(proj)}>
                                            {getProjectStatusMeta(proj.status).label}
                                        </button>
                                        <b>{proj.title}</b>
                                        {#if proj.role}<span class="ft__smaller"> · {proj.role}</span>{/if}
                                    </span>
                                    <span class="lvct-detail__topic-actions">
                                        {#if proj.docId}
                                            <button type="button" class="b3-button b3-button--text" style="min-height: 44px;" title={text("wd1_openLinkedDocTip", "在思源中打开这个项目关联文档")} onclick={() => void handleOpenPersonDoc(proj.docId!)}>
                                                <ExternalLink size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("wd1_openLinkedDoc", "打开关联文档")}
                                            </button>
                                        {/if}
                                        <button type="button" class="b3-button b3-button--cancel" aria-label="删除项目关联" disabled={Boolean(busyProjectId)} onclick={() => void handleRemoveProject(proj.id)}>×</button>
                                    </span>
                                </li>
                            {/each}
                        </ul>
                    {/if}
                </section>
            {/if}

            <!-- 按需启用空模块胶囊栏（Zero-Empty-Form Rule） -->
            <div class="lvct-detail__enable-bar" role="group" aria-label="按需启用扩展档案模块">
                <span class="ft__smaller ft__on-surface">{text("c3_personDetailEnableAsNeeded", "按需启用：")}</span>
                {#if onLoadExchanges && onCreateExchange && onChangeExchangeStatus && !isModuleActive("exchanges", exchangeCount)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("exchanges")}>{text("c3_personDetailInteractionLedger", "+ 往来账本")}</button>
                {/if}
                {#if onLoadPromises && onAddPromise && onUpdatePromise && onRemovePromise && !current.isSelf && !isModuleActive("promises", promises.length)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("promises")}>{text("c3_personDetailMutualCommitments", "+ 双向信诺")}</button>
                {/if}
                {#if giftIdeasSupported && !isModuleActive("gifts", giftIdeas.length)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("gifts")}>{text("c3_personDetailGiftIdeas", "+ 礼物点子")}</button>
                {/if}
                {#if onLoadItineraries && onSaveItinerary && onRemoveItinerary && onToggleItineraryChecklist && !current.isSelf && !isModuleActive("itineraries", itineraries.length)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("itineraries")}>{text("c3_personDetailMeetingPlans", "+ 会面行程")}</button>
                {/if}
                {#if anniversariesSupported && !isModuleActive("anniversaries", anniversaries.length)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("anniversaries")}>{text("c3_personDetailAnniversaries", "+ 纪念日")}</button>
                {/if}
                {#if projectsSupported && !isModuleActive("projects", projects.length)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("projects")}>{text("c3_personDetailProjects", "+ 协作项目")}</button>
                {/if}
            </div>
        {/snippet}

        {#snippet assetsGroupBody()}
            {#if scratchpadsReadFailed}
                <div class="lvct-form__error" role="alert">
                    {scratchpadsError}
                    <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => void loadScratchpads()}>{text("retryRead", "重试读取")}</button>
                </div>
            {/if}
            {#if onLoadScratchpads && onSaveScratchpad && onUpdateScratchpad && onRemoveScratchpad && !current.isSelf && isModuleActive("scratchpads", scratchpads.length)}
                <PersonScratchpad
                    personDocId={current.docId}
                    items={scratchpads}
                    onSave={async (item) => { scratchpads = await onSaveScratchpad!(item); }}
                    onUpdate={async (noteId, patch) => { scratchpads = await onUpdateScratchpad!(current.docId, noteId, patch); }}
                    onRemove={async (noteId) => { scratchpads = await onRemoveScratchpad!(current.docId, noteId); }}
                    onConvertToInteraction={async (content) => {
                        if (noteText.trim() && noteText.trim() !== content) {
                            const ok = await confirmDialog({
                                title: text("topicsConvertConfirmTitle", ""),
                                message: "当前已有未记录的互动备注草稿，转为互动记录将替换当前草稿。确定继续吗？",
                                confirmLabel: text("topicsConvertConfirmBtn", ""),
                                cancelLabel: text("topicsConvertCancelBtn", ""),
                            });
                            if (!ok) return;
                        }
                        noteText = content;
                        recorded = false;
                        await focusOverviewQuickNote();
                    }}
                    {i18n}
                />
            {/if}

            {#if isModuleActive("businessCard", businessCardUrl ? 1 : 0) || Boolean(cardError)}
                <PersonBusinessCardSection
                    {businessCardUrl}
                    {cardSaving}
                    {cardError}
                    {copyFieldError}
                    onUpload={(file) => void handleBusinessCardUpload({ target: { files: [file] } } as any)}
                    onDelete={handleDeleteBusinessCard}
                    onViewLarge={() => (cardViewerOpen = true)}
                />
            {/if}

            {#if onLoadPersonFields && onSavePersonFields && (isModuleActive("personFields", personFieldsCountState) || personFieldsReadFailed)}
                <LazyContactsLowFreq
                    name="person-fields"
                    loadingTitle="正在加载补充资料…"
                    loadingDescription="首次打开时按需加载补充资料编辑器，之后复用已缓存的分包。"
                    props={{
                        personDocId: current.docId,
                        revision,
                        onLoad: onLoadPersonFields,
                        onSave: onSavePersonFields,
                        onOpenDocument: () => void handleOpenPersonDoc(current.docId),
                        onCountChange: (n: number) => { personFieldsCountState = n; },
                    }}
                />
            {/if}

            <div class="lvct-detail__enable-bar" role="group" aria-label="按需启用文档与通讯模块">
                {#if onLoadScratchpads && onSaveScratchpad && onUpdateScratchpad && onRemoveScratchpad && !current.isSelf && !isModuleActive("scratchpads", scratchpads.length)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("scratchpads")}>{text("c3_personDetailQuickNotes", "+ 闪念便签")}</button>
                {/if}
                {#if !isModuleActive("businessCard", businessCardUrl ? 1 : 0)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("businessCard")}>{text("c3_personDetailPhysicalBusinessCard", "+ 实体名片")}</button>
                {/if}
                {#if onLoadPersonFields && onSavePersonFields && !isModuleActive("personFields", personFieldsCountState)}
                    <button type="button" class="b3-chip" onclick={() => activateModule("personFields")}>{text("detailAddContactFields", "+ 补充资料")}</button>
                {/if}
                <button type="button" class="lvct-detail__link-action" style="margin-left: auto;" onclick={openBriefingExport}>{text("c3_personDetailExportMeetingBriefOpenContactDoc", "导出会面简报 · 打开人物文档")}</button>
            </div>
        {/snippet}

        {#snippet recordGroupCard(grp: RecordGroupMeta)}
            {@const isOpen = isRecordGroupOpen(grp.key, grp.hasContent)}
            <details
                id={`lvct-rec-${grp.key}`}
                class="lvct-detail__group-card"
                class:lvct-detail__advanced={grp.key === "assets"}
                class:is-empty={!grp.hasContent}
                class:lvct-detail__section-pulsed={pulsedRecordSection === grp.key}
                open={isOpen}
            >
                <summary
                    class="lvct-detail__group-summary"
                    onclick={(e) => { e.preventDefault(); toggleRecordGroup(grp.key, grp.hasContent); }}
                >
                    <b>
                        {grp.title}
                        {#if !grp.hasContent}<span class="lvct-chip lvct-chip--neutral font-size-10" style="margin-left: 6px;">{text("c3_personDetail0ItemsEnableAsNeeded", "0 项 · 按需启用")}</span>{/if}
                    </b>
                    <span class="ft__smaller ft__on-surface">
                        {#if grp.key === "identity"}
                            {[locationsCount > 0 ? "地区" : "", relatedPeople.length > 0 ? `${relatedPeople.length} 位关联人` : "", aliasesCountState > 0 ? `${aliasesCountState} 个别名` : "", relLabelsCountState > 0 ? `${relLabelsCountState} 个称谓` : "", kinships.length > 0 ? `${kinships.length} 位亲属` : ""].filter(Boolean).join(" · ") || "按需补充"}
                        {:else if grp.key === "memory"}
                            {unifiedMemoryItems.length > 0 ? `${unifiedMemoryItems.length} 条要点` : "按需记录"}
                        {:else if grp.key === "social"}
                            {[exchangeCount > 0 ? `${exchangeCount} 笔人情` : "", promises.length > 0 ? `${promises.length} 项承诺` : "", itineraries.length > 0 ? `${itineraries.length} 次行程` : "", anniversaries.length > 0 ? `${anniversaries.length} 个纪念日` : ""].filter(Boolean).join(" · ") || "按需记录"}
                        {:else}
                            {[businessCardUrl ? "名片" : "", personFieldsCountState > 0 ? `${personFieldsCountState} 条补充` : ""].filter(Boolean).join(" · ") || "按需记录"}
                        {/if}
                    </span>
                </summary>
                <div class="lvct-detail__group-body">
                    {#if grp.key === "identity"}
                        {@render identityGroupBody()}
                    {:else if grp.key === "memory"}
                        {@render memoryGroupBody()}
                    {:else if grp.key === "social"}
                        {@render socialGroupBody()}
                    {:else}
                        {@render assetsGroupBody()}
                    {/if}
                </div>
            </details>
        {/snippet}

        <details id="lvct-rec-more" class="lvct-detail__group-card lvct-detail__more-card" open={moreRecordsOpen} ontoggle={(event) => { if (event.currentTarget.open !== moreRecordsOpen) moreRecordsOpen = event.currentTarget.open; }}>
            <summary class="lvct-detail__group-summary">
                <b>{text("c3_1255_contacts_profileMoreTitle", "更多资料")}<span class="lvct-chip lvct-chip--neutral font-size-10" style="margin-left: 6px;">{text("c3_1255_contacts_profileMoreCount", "{p0} 项", { p0: moreRecordsCount })}</span></b>
                <span class="ft__smaller ft__on-surface">{text("c3_1255_contacts_profileMoreHint", "偏好要点、人情行程、身份补充与文档资产")}</span>
            </summary>
            <div class="lvct-detail__group-body lvct-detail__more-body">
                {#if localAutoSort}
                    {#each populatedRecordGroups as grp (grp.key)}
                        {@render recordGroupCard(grp)}
                    {/each}
                    {#if emptyRecordGroups.length > 0}
                        <div class="lvct-detail__empty-tray" role="region" aria-label="暂未填写的模块（按需添加）">
                            <div class="lvct-detail__empty-tray-head">
                                <span>{text("c3_personDetailModulesNotYetFilledP0GroupsExpandTo", "暂未填写的模块（{p0} 组 · 按需展开添加）", { p0: emptyRecordGroups.length })}</span>
                            </div>
                            {#each emptyRecordGroups as grp (grp.key)}
                                {@render recordGroupCard(grp)}
                            {/each}
                        </div>
                    {/if}
                {:else}
                    {#each orderedRecordGroups as grp (grp.key)}
                        {@render recordGroupCard(grp)}
                    {/each}
                {/if}
            </div>
        </details>
    </section>
    {/if}

    {#if errorText}
        <div class="lvct-form__error" role="alert">{errorText}
            {#if pendingRelationMutation}
                <button type="button" class="b3-button b3-button--outline" disabled={busy} onclick={retryRelationMutation}>{text("c3_personDetailReloadAndContinueRelationshipAction", "重新读取并继续关系操作")}</button>
            {/if}
        </div>
    {/if}
</div>

{#if deleteModalOpen}
    <LvctDialog title={text("detailRemoveConfirmTitle", "", { name: current.name })} beforeClose={() => Promise.resolve(!deleting)} onClose={() => { deleteModalOpen = false; }}>
        <div class="lvct-form" style="padding: 12px 4px; display: flex; flex-direction: column; gap: 16px;">
            <div style="line-height: 1.6; color: var(--lvct-text-2); font-size: 13.5px;">
                {text("detailRemoveConfirmPrompt", "", { name: current.name })}
                <p style="margin: 8px 0 0; font-size: 12px; color: var(--lvct-text-3);">
                    {text("detailRemoveConfirmHint", "")}
                </p>
                {#if onRemoveContactToTrash}
                    <label style="display: flex; align-items: flex-start; gap: 8px; margin-top: 12px; padding: 10px 12px; border: 1px solid var(--b3-border-color); border-radius: 6px; cursor: pointer;">
                        <input type="checkbox" bind:checked={archiveDocument} disabled={deleting} style="margin-top: 2px;" />
                        <span>
                            <span style="color: var(--lvct-text-1); font-weight: 600;">
                                {text("detailRemoveArchiveToggle", "")}
                            </span>
                            <span style="display: block; margin-top: 4px; font-size: 12px; color: var(--lvct-text-3);">
                                {text("detailRemoveArchiveHint", "")}
                            </span>
                        </span>
                    </label>
                {/if}
            </div>
            {#if errorText}
                <div class="lvct-form__error" role="alert">{errorText}</div>
            {/if}
            <div class="lvct-form__actions" style="margin-top: 8px; display: flex; justify-content: flex-end; gap: 10px;">
                <button class="b3-button b3-button--cancel" onclick={() => { deleteModalOpen = false; }} disabled={deleting}>
                    {text("closeDialog", "")}
                </button>
                <button class="b3-button b3-button--error" onclick={executeDeleteContact} disabled={deleting || busy}>
                    {deleting ? text("detailRemoving", "") : text("detailRemoveConfirmTrash", "")}
                </button>
            </div>
        </div>
    </LvctDialog>
{/if}

{#if amapConfirmOpen}
    <LvctDialog title="在高德查看此地址" beforeClose={() => Promise.resolve(true)} onClose={closeAmapAddressConfirm}>
        <div class="lvct-address-confirm">
            <div class="lvct-address-confirm__preview">
                <span>{amapConfirmLabel || "地址"} · {amapConfirmCoords ? "将按坐标定位" : "将作为关键词发送"}</span>
                <strong>{amapConfirmAddress}</strong>
            </div>
            <p class="lvct-address-confirm__desc">
                {text("c3_personDetailThisAddressWillBeSentToAmapUri", "将把这条地址发送到高德地图（uri.amap.com）{p0}；手机端优先唤起高德 App，未安装时回退网页。", { p0: amapConfirmCoords ? text("c3_personDetailLocateByCoordinates", "按坐标定位") : text("c3_personDetailSearchAsKeyword", "作为关键词搜索") })}<b>{text("c3_personDetailSendThisTimeOnly", "仅本次发送")}</b>{text("c3_personDetailWithoutYourNamePhoneNumberOrContactList", "，不包含姓名、电话或联系人列表。")}
            </p>
            <p class="lvct-address-confirm__note">{text("c3_personDetailCancelingMakesNoNetworkRequestAmapOpensOnly", "取消不会产生任何网络请求；只有确认后才会打开高德。")}</p>
            <div class="lvct-address-confirm__actions">
                <button
                    type="button"
                    class="b3-button b3-button--cancel"
                    use:focusCancelOnMount
                    onclick={closeAmapAddressConfirm}
                >{text("dashCancel", "取消")}</button>
                <button type="button" class="b3-button b3-button--primary" onclick={confirmAmapAddressOpen}>
                    <ExternalLink size={13} strokeWidth={1.6} />
                    {text("c3_personDetailConfirmOpenInAmap", "确认并在高德打开")}
                </button>
            </div>
        </div>
    </LvctDialog>
{/if}

{#if occupationEditorOpen}
    <LvctDialog title={`职业／技能专长 · ${current.name}`} onClose={() => (occupationEditorOpen = false)}>
        <LazyContactsLowFreq
            name="occupation-editor"
            loadingTitle="正在加载职业／技能编辑器…"
            props={{
                initialItems: occupationsState,
                rosterSuggestions: occupationRosterUsage,
                i18n,
                onSave: (items: PersonOccupation[]) => handleSaveOccupations(items),
                onClose: () => (occupationEditorOpen = false),
            }}
        />
    </LvctDialog>
{/if}

{#if editing}
    <LvctDialog title={`编辑资料 · ${current.name}`} beforeClose={() => editCloseChannel.check?.() ?? Promise.resolve(true)} onClose={() => (editing = false)}>
        <LazyContactsLowFreq
            name="person-edit"
            loadingTitle="正在加载编辑资料…"
            props={{
                hostCloseChannel: editCloseChannel,
                settings,
                i18n,
                availableGroups,
                people: regionUsagePeople,
                person: current,
                onLoadRelationshipLabels,
                onSaveRelationshipLabels,
                onLoadOrgMemberships,
                onLoadOrgCandidates,
                onCreateOrganization,
                onAddOrgMembership,
                onUpdateOrgMembership,
                onRemoveOrgMembership,
                onLoadLocations,
                onSaveLocations,
                onLoadChannels,
                onSaveChannels,
                amapEnabled: preferences?.amapAddressSearchEnabled ?? false,
                onLoadLightweightOrgs,
                onSaveLightweightOrgs,
                onLoadPersonNote,
                onSavePersonNote,
                onLoadPersonFacts,
                onSavePersonFacts,
                onUpdatePersonFacts,
                onSaved: () => { emitDataChanged({ topics: ["people"], docIds: [current.docId] }); void loadLocations(); void loadLightweightOrgs(); void loadPersonNoteState(true); refreshAfterEdit(); },
                onClose: () => (editing = false),
            }}
        />
    </LvctDialog>
{/if}

{#if templateManagerOpen}
    <LvctDialog title={text("tplManagerTitle", "")} beforeClose={() => templateManagerLazyRef?.requestClose?.() ?? Promise.resolve(true)} onClose={() => (templateManagerOpen = false)}>
        <LazyContactsLowFreq
            bind:this={templateManagerLazyRef}
            name="template-manager"
            loadingTitle="正在加载模板管理…"
            props={{
                i18n,
                templates,
                onSave: persistTemplates,
                onReload: reloadTemplates,
                onClose: () => (templateManagerOpen = false),
            }}
        />
    </LvctDialog>
{/if}

{#if icebreakerModalOpen}
    <LvctDialog title={`会前 3 分钟破冰 · ${current.name}`} beforeClose={() => Promise.resolve(true)} onClose={() => (icebreakerModalOpen = false)}>
        <PreMeetingIcebreakerCard
            person={current}
            brief={preMeetingBrief}
            relationshipLabel={profileText(current.profile, "relationship") !== "—" ? profileText(current.profile, "relationship") : ""}
            showIdentity={true}
            loadingFacts={factsLoading}
            onCopyBrief={handleCopyPreMeetingBrief}
            onCopyCallout={handleCopyPreMeetingBriefCallout}
            onOpenRecords={() => { icebreakerModalOpen = false; void selectTab("records"); }}
        />
    </LvctDialog>
{/if}

{#if briefingExportOpen}
    <LvctDialog title={`导出会面简报 · ${current.name}`} wide beforeClose={() => Promise.resolve(!briefingDocBusy)} onClose={() => (briefingExportOpen = false)}>
        <div class="lvct-form">
            <label class="lvct-form__item">
                <span>{text("c3_personDetailInteractionCount", "互动条数范围")}</span>
                <select class="b3-select fn__block" style="border-radius: var(--lv-r-pill, 9999px);" aria-label="互动条数范围" bind:value={briefingLimit}>
                    <option value={5}>{text("c3_personDetailLatest5", "最近 5 条")}</option>
                    <option value={10}>{text("c3_personDetailLatest10", "最近 10 条")}</option>
                    <option value={20}>{text("c3_personDetailLatest20", "最近 20 条")}</option>
                    <option value={0}>{text("c3_personDetailAllInteractions", "全部互动")}</option>
                </select>
            </label>
            <pre class="lvct-briefing-preview" class:lvct-briefing-preview--copied={briefingCopied}>{briefingPreview}</pre>
            {#if briefingDocError}
                <div class="b3-label b3-label--error ft__smaller" style="margin-bottom: 6px;">
                    {briefingDocError}
                </div>
            {/if}
            {#if briefingDocCreated}
                <div class="b3-label b3-label--success ft__smaller" style="margin-bottom: 6px;">
                    {text("briefingDocSuccess", "")}{briefingDocCreated.hpath}
                </div>
            {/if}
            <div class="lvct-form__actions">
                <button class="b3-button b3-button--cancel" style="border-radius: var(--lv-r-pill, 9999px);" onclick={() => (briefingExportOpen = false)}>{text("closeDialog", "关闭")}</button>
                {#if onCreateBriefingDoc}
                    {#if briefingDocCreated}
                        <button
                            type="button"
                            class="b3-button b3-button--outline ft__primary"
                            style="border-radius: var(--lv-r-pill, 9999px);"
                            onclick={() => void (async () => {
                                if (await canLeave.requestClose()) {
                                    briefingExportOpen = false;
                                    onOpenPersonDoc?.(briefingDocCreated!.docId);
                                }
                            })()}
                        >
                            <ExternalLink size={14} strokeWidth={1.6} style="margin-right: 4px;" />
                            {text("briefingDocOpen", "")}
                        </button>
                    {:else}
                        <button
                            type="button"
                            class="b3-button b3-button--outline"
                            style="border-radius: var(--lv-r-pill, 9999px);"
                            onclick={handleCreateBriefingDoc}
                            disabled={briefingDocBusy}
                        >
                            <span class="fn__flex" style="align-items: center; gap: 4px;">
                                <FileText size={14} strokeWidth={1.6} />
                                {briefingDocBusy ? text("briefingDocCreating", "") : text("briefingDocCreateBtn", "")}
                            </span>
                        </button>
                    {/if}
                {/if}
                <button class="b3-button b3-button--primary" style="border-radius: var(--lv-r-pill, 9999px);" onclick={copyBriefing} disabled={briefingCopying}>
                    {#if briefingCopied}
                        <Check size={14} strokeWidth={1.6} /> {text("c3_personDetailFullBriefCopied", "已复制简报全文 ✓")}
                    {:else}
                        <Copy size={14} strokeWidth={1.6} /> {text("c3_personDetailCopyFullBrief", "复制简报全文")}
                    {/if}
                </button>
                <button class="b3-button b3-button--text" style="border-radius: var(--lv-r-pill, 9999px);" onclick={downloadBriefing}>{text("c3_personDetailDownloadMd", "下载 .md")}</button>
            </div>
            <p class="ft__smaller ft__on-surface">{text("c3_personDetailPreviewMatchesTheDownloadedFileContainsOnlyLocal", "预览与下载内容一致；仅含本地记录的事实，交往次数不代表关系亲疏。")}</p>
        </div>
    </LvctDialog>
{/if}

{#if cardModalOpen}
    <LvctDialog title={`视觉名片海报 · ${current.name}`} wide beforeClose={() => Promise.resolve(true)} onClose={() => (cardModalOpen = false)}>
        <LazyContactsLowFreq
            name="business-card"
            loadingTitle="正在加载视觉名片…"
            props={{
                person: current,
                orgAndTitle: activeOrgDisplay || profileText(current.profile, "work"),
                region: personRegion.city ? `${personRegion.province ? `${personRegion.province} ` : ''}${personRegion.city}` : personRegion.province || "",
                stageLabel: lifecycleRecord ? getStageMeta(lifecycleRecord.currentStage).shortLabel : undefined,
                onClose: () => (cardModalOpen = false),
                i18n,
            }}
        />
    </LvctDialog>
{/if}

{#if cardViewerOpen && businessCardUrl}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
        class="lvct-card-viewer-modal"
        style={`z-index: ${viewerZIndex()}`}
        onpointerdown={(e) => { cardViewerMaskPointerDownTarget = e.target; }}
        onpointerup={() => { setTimeout(() => { cardViewerMaskPointerDownTarget = null; }, 0); }}
        onpointercancel={() => { cardViewerMaskPointerDownTarget = null; }}
        onclick={(e) => {
            const target = cardViewerMaskPointerDownTarget;
            cardViewerMaskPointerDownTarget = null;
            if (e.target === e.currentTarget && (target === null || target === e.currentTarget)) cardViewerOpen = false;
        }}
    >
        <div class="lvct-card-viewer-dialog" onclick={(e) => e.stopPropagation()}>
            <div class="lvct-card-viewer-header">
                <div class="fn__flex" style="align-items: center; gap: 8px;">
                    <CreditCard size={16} />
                    <span style="font-weight: 600;">{text("c3_personDetailP0PhysicalBusinessCard", "{p0} 的实体纸质名片", { p0: current.name })}</span>
                </div>
                <div class="fn__flex" style="align-items: center; gap: 6px;">
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        onclick={() => cardFileInput?.click()}
                    >
                        {text("c3_personDetailReplaceCard", "更换名片")}
                    </button>
                    <button
                        type="button"
                        class="b3-button b3-button--text b3-button--small lvct-card-viewer__close-btn"
                        aria-label="关闭查看器"
                        onclick={() => (cardViewerOpen = false)}
                        title="关闭查看器"
                    >
                        ✕
                    </button>
                </div>
            </div>
            <div class="lvct-card-viewer-body">
                <img src={resolveAvatarUrl(businessCardUrl)} alt={`${current.name} 的实体名片`} class="lvct-card-viewer-img" />
            </div>
        </div>
    </div>
{/if}
