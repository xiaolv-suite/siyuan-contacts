/**
 * 共享 domain/api/services/libs/component 分包（Wave 4 · 参照 lv-cards `src/chunks/libs.ts`）：
 * - 确定性 IIFE（0 require），由 `chunk-loader.ts` 在任意功能分包之前自动先行加载；
 * - 统一承载被 ≥2 个功能分包（relation-graph / offline-map / settings / data-io / hub）复用的
 *   domain/api/services/data/libs 模块及共享 Svelte 子组件，经 `window.__lvContactsLibs` 暴露；
 * - 核心有状态单例（china-regions / i18n-runtime / lv-lunar / close-guard / api/client 等）
 *   进一步外置到主包 `window.__lvContactsShared`，确保全插件仅保留单一实例；
 * - 按键合并注册到 `__lvContactsLibs` 与 `__lvChunks["siyuan-contacts:libs"]`，严禁整表覆盖。
 */
import { ATTRIBUTE_VIEW_BATCH_SIZE as _apiAv_0, bindDocsAsRows as _apiAv_1, mapBoundDocIds as _apiAv_2, renderView as _apiAv_3, setCell as _apiAv_4 } from "../api/av.ts";
import { VCARD_REQUEST_ATTR as _apiBlocks_0, appendBlockMd as _apiBlocks_1, deleteBlock as _apiBlocks_2, diaryZoneKernelPost as _apiBlocks_3, documentExists as _apiBlocks_4, fetchDocMarkdown as _apiBlocks_5, findBlockIdByCustomAttr as _apiBlocks_6, findDailyNoteDocument as _apiBlocks_7, findDocumentByHPath as _apiBlocks_8, flushBlockIndex as _apiBlocks_9, getBlockAttrs as _apiBlocks_10, insertBlockAfterMd as _apiBlocks_11, markedBlockContent as _apiBlocks_12, normalizeLuteComparableMarkdown as _apiBlocks_13, readDocumentLocation as _apiBlocks_14, readMarkedBlocks as _apiBlocks_15, readMarkedBlocksByRoots as _apiBlocks_16, readNotebookDocument as _apiBlocks_17, readPersonNoteBlocks as _apiBlocks_18, readPersonNoteSourceBlock as _apiBlocks_19, setBlockAttrs as _apiBlocks_20, updateBlockMd as _apiBlocks_21, upsertMarkedBlock as _apiBlocks_22, upsertPersonNoteBlock as _apiBlocks_23 } from "../api/blocks.ts";
import { fetchLocalMapAssetJson as _apiMapAsset_0 } from "../api/map-asset.ts";
import { queryBlockIal as _apiSqlCoalescer_0, sqlCoalescer as _apiSqlCoalescer_1 } from "../api/sql-coalescer.ts";
import _componentsDashboardReviewReportDialog from "../components/dashboard/ReviewReportDialog.svelte";
import _componentsLvctDialog from "../components/LvctDialog.svelte";
import _componentsOrgOrganizationProfileEditor from "../components/org/OrganizationProfileEditor.svelte";
import _componentsOrgOrgMembershipResult from "../components/org/OrgMembershipResult.svelte";
import _componentsPeopleAmapAddressAssist from "../components/people/AmapAddressAssist.svelte";
import _componentsPeopleGroupField from "../components/people/GroupField.svelte";
import _componentsPeoplePersonPicker from "../components/people/PersonPicker.svelte";
import _componentsPeopleRegionPicker from "../components/people/RegionPicker.svelte";
import _componentsStatusNotice from "../components/StatusNotice.svelte";
import _componentsViewState from "../components/ViewState.svelte";
import { clearAmapWebServiceKey as _dataAmapKeyStorage_0, readAmapWebServiceKey as _dataAmapKeyStorage_1, writeAmapWebServiceKey as _dataAmapKeyStorage_2 } from "../data/amap-key-storage.ts";
import { ANNIVERSARIES_STORAGE_KEY as _dataAnniversaries_0, loadAnniversaryStore as _dataAnniversaries_1, loadAnniversaryStoreStrict as _dataAnniversaries_2, mergeAnniversariesStore as _dataAnniversaries_3 } from "../data/anniversaries.ts";
import { CADENCE_STORAGE_KEY as _dataCadences_0, loadCadenceMap as _dataCadences_1, loadCadenceMapStrict as _dataCadences_2, mergeCadenceMap as _dataCadences_3 } from "../data/cadences.ts";
import { EXCHANGE_STORAGE_KEY as _dataExchanges_0, createExchangeRecord as _dataExchanges_1, listPersonExchangeRecords as _dataExchanges_2, loadExchangeStore as _dataExchanges_3, mergeExchangeStore as _dataExchanges_4, setExchangeStatus as _dataExchanges_5, updateExchangeRecord as _dataExchanges_6 } from "../data/exchanges.ts";
import { FOLLOW_UP_STORAGE_KEY as _dataFollowups_0, createFollowUpRecord as _dataFollowups_1, loadFollowUpStoreStrict as _dataFollowups_2, mergeFollowUpStore as _dataFollowups_3, readFollowUpStoreStrictInLock as _dataFollowups_4, updateFollowUpRecord as _dataFollowups_5 } from "../data/followups.ts";
import { GIFT_IDEAS_STORAGE_KEY as _dataGiftIdeas_0, loadGiftIdeaStore as _dataGiftIdeas_1, loadGiftIdeaStoreStrict as _dataGiftIdeas_2, mergeGiftIdeasStore as _dataGiftIdeas_3 } from "../data/gift-ideas.ts";
import { INTERACTION_STORAGE_KEY as _dataInteractions_0, appendInteractionBatch as _dataInteractions_1, deleteInteraction as _dataInteractions_2, loadInteractionStore as _dataInteractions_3, loadInteractionStoreStrict as _dataInteractions_4, removeInteractionsByExternalRef as _dataInteractions_5 } from "../data/interactions.ts";
import { ITINERARIES_STORAGE_KEY as _dataItineraries_0, loadItinerariesStore as _dataItineraries_1, loadItinerariesStoreStrict as _dataItineraries_2, mergeItinerariesStore as _dataItineraries_3 } from "../data/itineraries.ts";
import { PERSON_KINSHIP_STORAGE_KEY as _dataKinship_0, loadKinshipStoreStrict as _dataKinship_1, mergeKinshipStore as _dataKinship_2 } from "../data/kinship.ts";
import { PERSON_LIFECYCLE_STORAGE_KEY as _dataLifecycleStage_0, loadLifecycleStore as _dataLifecycleStage_1, loadLifecycleStoreStrict as _dataLifecycleStage_2, mergeLifecycleStore as _dataLifecycleStage_3 } from "../data/lifecycle-stage.ts";
import { OCCASIONS_STORAGE_KEY as _dataOccasions_0, listOccasionEntities as _dataOccasions_1, loadOccasionStoreStrict as _dataOccasions_2, mergeOccasionsStore as _dataOccasions_3, removeOccasionEntity as _dataOccasions_4, saveOccasionEntity as _dataOccasions_5, updateOccasionEntity as _dataOccasions_6 } from "../data/occasions.ts";
import { ORG_MEMBERSHIP_STORAGE_KEY as _dataOrgMembership_0, addOrgMembership as _dataOrgMembership_1, loadOrgMembershipStore as _dataOrgMembership_2, mergeOrgMembershipStore as _dataOrgMembership_3, moveOrgMembership as _dataOrgMembership_4, removeOrgMembership as _dataOrgMembership_5, replaceOrgMembership as _dataOrgMembership_6, updateOrgMembership as _dataOrgMembership_7, withOrgMemberWriteLock as _dataOrgMembership_8 } from "../data/org-membership.ts";
import { ORGANIZATION_PROFILES_STORAGE_KEY as _dataOrganizationProfiles_0, OrganizationProfileConflictError as _dataOrganizationProfiles_1, loadOrganizationProfile as _dataOrganizationProfiles_2, loadOrganizationProfiles as _dataOrganizationProfiles_3, saveOrganizationProfile as _dataOrganizationProfiles_4 } from "../data/organization-profiles.ts";
import { PERSON_ALIAS_STORAGE_KEY as _dataPersonAliases_0, loadPersonAliasStore as _dataPersonAliases_1, mergePersonAliasStore as _dataPersonAliases_2 } from "../data/person-aliases.ts";
import { PERSON_ORIGIN_STORAGE_KEY as _dataPersonOrigins_0, loadPersonOriginStoreStrict as _dataPersonOrigins_1, mergePersonOriginStore as _dataPersonOrigins_2 } from "../data/person-origins.ts";
import { RELATIONSHIP_LABEL_STORAGE_KEY as _dataPersonRelationshipLabels_0, loadRelationshipLabelStore as _dataPersonRelationshipLabels_1, mergeRelationshipLabelStore as _dataPersonRelationshipLabels_2 } from "../data/person-relationship-labels.ts";
import { PERSON_SCRATCHPAD_STORAGE_KEY as _dataPersonScratchpad_0, loadScratchpadStore as _dataPersonScratchpad_1, loadScratchpadStoreStrict as _dataPersonScratchpad_2, mergeScratchpadsStore as _dataPersonScratchpad_3 } from "../data/person-scratchpad.ts";
import { PERSON_PROJECTS_STORAGE_KEY as _dataProjects_0, loadPersonProjectsStore as _dataProjects_1, loadPersonProjectsStoreStrict as _dataProjects_2, mergePersonProjectsStore as _dataProjects_3 } from "../data/projects.ts";
import { PERSON_PROMISES_STORAGE_KEY as _dataPromises_0, loadPromisesStore as _dataPromises_1, loadPromisesStoreStrict as _dataPromises_2, mergePromisesStore as _dataPromises_3 } from "../data/promises.ts";
import { REGISTRY_STORAGE_KEY as _dataRegistry_0, loadRegistry as _dataRegistry_1, loadRegistryStrict as _dataRegistry_2, mergeRegistryEntries as _dataRegistry_3 } from "../data/registry.ts";
import { REMINDER_DISMISSALS_STORAGE_KEY as _dataReminderDismissals_0, loadReminderDismissals as _dataReminderDismissals_1, loadReminderDismissalsStrict as _dataReminderDismissals_2, mergeReminderDismissals as _dataReminderDismissals_3 } from "../data/reminder-dismissals.ts";
import { SECTION_HASHES_STORAGE_KEY as _dataSectionHashes_0, clearManagedSectionHash as _dataSectionHashes_1, getManagedSectionHash as _dataSectionHashes_2, loadManagedSectionHashes as _dataSectionHashes_3, mergeManagedSectionHashes as _dataSectionHashes_4, restoreManagedSectionHashes as _dataSectionHashes_5 } from "../data/section-hashes.ts";
import { SELF_IDENTITY_STORAGE_KEY as _dataSelfIdentity_0, loadSelfIdentity as _dataSelfIdentity_1, mergeSelfIdentity as _dataSelfIdentity_2 } from "../data/self-identity.ts";
import { PERSON_SOCIAL_PREFERENCES_STORAGE_KEY as _dataSocialPreferences_0, loadSocialPreferencesStore as _dataSocialPreferences_1, loadSocialPreferencesStoreStrict as _dataSocialPreferences_2, mergeSocialPreferencesStore as _dataSocialPreferences_3 } from "../data/social-preferences.ts";
import { loadJson as _dataStorage_0, loadJsonStrict as _dataStorage_1, saveJsonVerified as _dataStorage_2, withStoreLock as _dataStorage_3 } from "../data/storage.ts";
import { TOPICS_STORAGE_KEY as _dataTopics_0, loadTopicsStore as _dataTopics_1, loadTopicsStoreStrict as _dataTopics_2, mergeTopicsStore as _dataTopics_3 } from "../data/topics.ts";
import { AI_CANDIDATE_FIELDS as _domainAiExtract_0, PROFILE_FIELDS as _domainAiExtract_1, buildExtractionPrompt as _domainAiExtract_2, parseExtraction as _domainAiExtract_3 } from "../domain/ai-extract.ts";
import { normalizeAliasKey as _domainAliasCore_0 } from "../domain/alias-core.ts";
import { addressEditBoundToResident as _domainAmapSearch_0, applyAmapTipToLocation as _domainAmapSearch_1, buildNavigationContactLocation as _domainAmapSearch_2, channelPreciseCoords as _domainAmapSearch_3, clearPreciseCoordsOnManualEdit as _domainAmapSearch_4, residentCoordsNeedClearOnAddressEdit as _domainAmapSearch_5, withoutPreciseCoords as _domainAmapSearch_6 } from "../domain/amap-search.ts";
import { buildAmapAddressSearchUri as _domainAmapUri_0, buildAmapLaunchPlan as _domainAmapUri_1, normalizeAmapAddressKeyword as _domainAmapUri_2, openConfirmedAmapAddress as _domainAmapUri_3 } from "../domain/amap-uri.ts";
import { ANNIVERSARY_CATEGORY_LABELS as _domainAnniversaries_0, nextAnniversary as _domainAnniversaries_1, normalizeAnniversaryStoreForWrite as _domainAnniversaries_2 } from "../domain/anniversaries.ts";
import { BirthDateCodec as _domainBirthDateCodec_0 } from "../domain/birth-date-codec.ts";
import { computeRelationshipHealth as _domainCadence_0, heatLevelColorClass as _domainCadence_1, isPersonDocId as _domainCadence_2, normalizeCadenceMapForWrite as _domainCadence_3 } from "../domain/cadence.ts";
import { resolveContactsChunkVersion as _domainChunkVersion_0 } from "../domain/chunk-version.ts";
import { extractCityOrganizations as _domainCityTopic_0 } from "../domain/city-topic.ts";
import { buildContactSearchKeywords as _domainContactSearch_0, matchesContactQuery as _domainContactSearch_1, matchesTextWithPinyin as _domainContactSearch_2 } from "../domain/contact-search.ts";
import { buildContactWritePlan as _domainContactWrite_0, changedContactWriteFields as _domainContactWrite_1, summarizeContactWriteResults as _domainContactWrite_2 } from "../domain/contact-write.ts";
import { isValidDateKey as _domainDateKey_0, toLocalDateKey as _domainDateKey_1 } from "../domain/date-key.ts";
import { duplicatePairKey as _domainDuplicateCheck_0, filterIgnoredDuplicatePairs as _domainDuplicateCheck_1, findDuplicatePairs as _domainDuplicateCheck_2, normalizeEmailKey as _domainDuplicateCheck_3, normalizePhoneKey as _domainDuplicateCheck_4 } from "../domain/duplicate-check.ts";
import { normalizeExchangeStoreForWrite as _domainExchanges_0, parseExchangeStore as _domainExchanges_1 } from "../domain/exchanges.ts";
import { fieldSpec as _domainFields_0, isSemanticallyMatchingColumn as _domainFields_1 } from "../domain/fields.ts";
import { FOLLOW_UP_STORE_VERSION as _domainFollowups_0, isFollowUpRequestId as _domainFollowups_1, isValidDateKey as _domainFollowups_2, normalizeFollowUpStoreForWrite as _domainFollowups_3, snoozedDueDate as _domainFollowups_4 } from "../domain/followups.ts";
import { BLOCK_ID_REGEX as _domainFormat_0, TRASH_ARCHIVE_FOLDER_TITLE as _domainFormat_1, documentHPath as _domainFormat_2, escapeLinkLabel as _domainFormat_3, escapeMarkdown as _domainFormat_4, parentDocId as _domainFormat_5, parentDocumentPath as _domainFormat_6, qualifyContactsSubHPath as _domainFormat_7, trashArchiveFolderHPath as _domainFormat_8 } from "../domain/format.ts";
import { normalizeGiftIdeaStoreForWrite as _domainGiftIdeas_0 } from "../domain/gift-ideas.ts";
import { draftImportMappings as _domainImport_0, importAnchor as _domainImport_1, normalizeImportTags as _domainImport_2, quickFillDefaultIndexes as _domainImport_3, resolveImportFields as _domainImport_4, snapshotCompletionPeople as _domainImport_5, snapshotImportQueue as _domainImport_6 } from "../domain/import.ts";
import { DEFAULT_TEMPLATES as _domainInteractionTemplates_0, TEMPLATES_LIMIT as _domainInteractionTemplates_1, TEMPLATE_PLACEHOLDERS as _domainInteractionTemplates_2, getDefaultTemplates as _domainInteractionTemplates_3, insertPlaceholderToContent as _domainInteractionTemplates_4, newTemplateId as _domainInteractionTemplates_5, normalizeTemplates as _domainInteractionTemplates_6, normalizeTemplatesForWrite as _domainInteractionTemplates_7, resolveTemplateType as _domainInteractionTemplates_8 } from "../domain/interaction-templates.ts";
import { INTERACTION_DIRECTION_LABELS as _domainInteractions_0, INTERACTION_TYPES as _domainInteractions_1, INTERACTION_TYPE_LABELS as _domainInteractions_2, interactionTypeLabel as _domainInteractions_3, normalizeInteractionStore as _domainInteractions_4, normalizeInteractionStoreForWrite as _domainInteractions_5, occasionKey as _domainInteractions_6, supportsInteractionDirection as _domainInteractions_7, toLocalDateKey as _domainInteractions_8 } from "../domain/interactions.ts";
import { normalizeItineraryStoreForWrite as _domainItineraries_0 } from "../domain/itineraries.ts";
import { normalizeKinshipStoreForWrite as _domainKinship_0 } from "../domain/kinship.ts";
import { LIFECYCLE_STAGES as _domainLifecycleStage_0, normalizeLifecycleStoreForWrite as _domainLifecycleStage_1 } from "../domain/lifecycle-stage.ts";
import { LIGHTWEIGHT_ORGS_ATTR as _domainLightweightOrg_0, MAX_LIGHTWEIGHT_ORGS as _domainLightweightOrg_1, buildOrgComboCandidates as _domainLightweightOrg_2, newLightweightAffiliationId as _domainLightweightOrg_3, normalizeLightweightAffiliations as _domainLightweightOrg_4, parseLightweightOrgsAttr as _domainLightweightOrg_5, serializeLightweightOrgsAttr as _domainLightweightOrg_6 } from "../domain/lightweight-org.ts";
import { isManagedAssetPath as _domainMediaReference_0, readMediaAttributesFromIal as _domainMediaReference_1 } from "../domain/media-reference.ts";
import { MigrationWriteUnknownError as _domainMigrationRecords_0 } from "../domain/migration-records.ts";
import { SETTINGS_STORAGE_KEY as _domainModel_0, normalizeSettings as _domainModel_1 } from "../domain/model.ts";
import { OCCASION_TYPE_LABELS as _domainOccasionCluster_0, buildOccasionMemoMarkdown as _domainOccasionCluster_1, deriveOccasionInteractionEvents as _domainOccasionCluster_2, filterOccasions as _domainOccasionCluster_3, newOccasionId as _domainOccasionCluster_4, normalizeOccasionStoreForWrite as _domainOccasionCluster_5, validateOccasion as _domainOccasionCluster_6 } from "../domain/occasion-cluster.ts";
import { formatBirthdayDisplay as _domainOccasions_0 } from "../domain/occasions.ts";
import { MAX_OCCUPATIONS as _domainOccupations_0, OCCUPATIONS_ATTR as _domainOccupations_1, OCCUPATION_KINDS as _domainOccupations_2, OCCUPATION_LEVELS as _domainOccupations_3, formatOccupationsText as _domainOccupations_4, lookupDictionaryKind as _domainOccupations_5, normalizePersonOccupations as _domainOccupations_6, occupationKey as _domainOccupations_7, occupationKindLabel as _domainOccupations_8, occupationLevelLabel as _domainOccupations_9, parseOccupationQuickInput as _domainOccupations_10, parseOccupationsAttr as _domainOccupations_11, rankOccupationSuggestions as _domainOccupations_12, serializeOccupationsAttr as _domainOccupations_13, validatePersonOccupations as _domainOccupations_14 } from "../domain/occupations.ts";
import { collectAffectedMembershipDocIds as _domainOrgMembership_0, isOrgAffiliationKind as _domainOrgMembership_1, isValidMembershipPeriod as _domainOrgMembership_2, isValidOrgMembershipNote as _domainOrgMembership_3, isValidOrgStatusLabel as _domainOrgMembership_4, normalizeOrgMembershipStoreForWrite as _domainOrgMembership_5, orgMembershipStatusLabel as _domainOrgMembership_6, pageOrgMemberships as _domainOrgMembership_7, sortOrgMemberships as _domainOrgMembership_8 } from "../domain/org-membership.ts";
import { organizationIalAttributes as _domainOrganizationOperations_0 } from "../domain/organization-operations.ts";
import { normalizeOrganizationProfileDraft as _domainOrganizationProfile_0, validateOrganizationProfile as _domainOrganizationProfile_1 } from "../domain/organization-profile.ts";
import { filterOrganizations as _domainOrganizationScan_0, organizationOptionLabel as _domainOrganizationScan_1 } from "../domain/organization-scan.ts";
import { primaryContactOrgDisplay as _domainPeopleProfiles_0, profileText as _domainPeopleProfiles_1 } from "../domain/people-profiles.ts";
import { parsePersonAliasStore as _domainPersonAliases_0 } from "../domain/person-aliases.ts";
import { newChannelId as _domainPersonChannels_0, normalizeChannels as _domainPersonChannels_1, phoneValuesFromChannels as _domainPersonChannels_2, splitPhoneInput as _domainPersonChannels_3, upsertAddressChannel as _domainPersonChannels_4, upsertAddressChannelMatching as _domainPersonChannels_5, upsertPhoneChannels as _domainPersonChannels_6 } from "../domain/person-channels.ts";
import { MAX_PERSON_FIELDS_ITEMS as _domainPersonFields_0, MAX_PERSON_FIELD_LABEL_LENGTH as _domainPersonFields_1, MAX_PERSON_FIELD_VALUE_LENGTH as _domainPersonFields_2, filterPersonFields as _domainPersonFields_3, normalizePersonFields as _domainPersonFields_4, personFieldsKey as _domainPersonFields_5 } from "../domain/person-fields.ts";
import { MAX_PERSON_NOTE_LENGTH as _domainPersonNote_0, PERSON_NOTE_ATTR as _domainPersonNote_1, PERSON_NOTE_DETACHED_ATTR as _domainPersonNote_2, normalizeLegacyPersonNoteSnapshot as _domainPersonNote_3, normalizePersonNote as _domainPersonNote_4, parsePersonNoteBlock as _domainPersonNote_5 } from "../domain/person-note.ts";
import { normalizePersonOriginStoreForWrite as _domainPersonOrigin_0 } from "../domain/person-origin.ts";
import { parsePersonRelationshipLabelStore as _domainPersonRelationshipLabels_0 } from "../domain/person-relationship-labels.ts";
import { normalizeScratchpadStoreForWrite as _domainPersonScratchpad_0 } from "../domain/person-scratchpad.ts";
import { LUNAR_BIRTHDAY_ATTR as _domainPerson_0, birthdayToMs as _domainPerson_1, emptyDraft as _domainPerson_2, formatLunarBirthdayAttr as _domainPerson_3, validateDraft as _domainPerson_4 } from "../domain/person.ts";
import { getPinyinInitials as _domainPinyin_0 } from "../domain/pinyin.ts";
import { filterPreMeetingDossiers as _domainPreMeetingHub_0, formatPreMeetingRedlineSummary as _domainPreMeetingHub_1 } from "../domain/pre-meeting-hub.ts";
import { BRAND_AVATAR_IMAGE_MAX_LENGTH as _domainPreferences_0, DEFAULT_VIEW_PREFERENCES as _domainPreferences_1, THEME_SCHEMES as _domainPreferences_2, VIEW_PREFERENCES_STORAGE_KEY as _domainPreferences_3, VIEW_PREFERENCES_VERSION as _domainPreferences_4, isValidBrandAvatarImage as _domainPreferences_5, isValidPreferenceDays as _domainPreferences_6, normalizeViewPreferences as _domainPreferences_7, normalizeViewPreferencesForWrite as _domainPreferences_8 } from "../domain/preferences.ts";
import { normalizePersonProjectsStoreForWrite as _domainProjects_0 } from "../domain/projects.ts";
import { normalizePromisesStoreForWrite as _domainPromises_0 } from "../domain/promises.ts";
import { extractCityFromAddress as _domainRegion_0, extractLocationsFromPerson as _domainRegion_1, extractNormalizedRegion as _domainRegion_2, filterContactsByRegion as _domainRegion_3, findNearbyOrSameProvinceCities as _domainRegion_4, generateTripPlanMarkdown as _domainRegion_5, groupContactsByRegion as _domainRegion_6 } from "../domain/region.ts";
import { normalizeRegistryStoreForWrite as _domainRegistry_0 } from "../domain/registry.ts";
import { RELATION_CLOSENESS_LEVELS as _domainRelationMeta_0, RELATION_EDGE_TYPES as _domainRelationMeta_1, RELATION_META_STORAGE_KEY as _domainRelationMeta_2, RELATION_META_STORE_VERSION as _domainRelationMeta_3, RELATION_NOTE_MAX_LENGTH as _domainRelationMeta_4, normalizeRelationEdgeMeta as _domainRelationMeta_5, normalizeRelationEdgeMetaStore as _domainRelationMeta_6, normalizeRelationEdgeMetaStoreForWrite as _domainRelationMeta_7, relationClosenessLabel as _domainRelationMeta_8, relationEdgeKey as _domainRelationMeta_9, relationEdgeTypeLabel as _domainRelationMeta_10, upsertRelationEdgeMeta as _domainRelationMeta_11 } from "../domain/relation-meta.ts";
import { isAnniversaryDismissed as _domainReminderDismissals_0, normalizeDismissalStoreForWrite as _domainReminderDismissals_1, reminderDismissalKey as _domainReminderDismissals_2 } from "../domain/reminder-dismissals.ts";
import { rosterFromRender as _domainRoster_0 } from "../domain/roster.ts";
import { parseSelfIdentity as _domainSelfIdentity_0 } from "../domain/self-identity.ts";
import { sha256Hex as _domainSha256_0 } from "../domain/sha256.ts";
import { normalizeSocialPreferencesStoreForWrite as _domainSocialPreferences_0 } from "../domain/social-preferences.ts";
import { StoreIntegrityError as _domainStoreIntegrity_0, parseStoreRecords as _domainStoreIntegrity_1 } from "../domain/store-integrity.ts";
import { inferPersonaTags as _domainTagInference_0 } from "../domain/tag-inference.ts";
import { parseTopicStore as _domainTopics_0 } from "../domain/topics.ts";
import { TrashRestoreLocationPersistError as _domainTrash_0, addTrashEntries as _domainTrash_1, createTrashEntry as _domainTrash_2, daysUntilTrashExpiration as _domainTrash_3, filterTrashEntries as _domainTrash_4, normalizeTrashStore as _domainTrash_5, normalizeTrashStoreForWrite as _domainTrash_6, pruneExpiredTrash as _domainTrash_7, removeTrashEntry as _domainTrash_8, resolveTrashDocumentLocation as _domainTrash_9 } from "../domain/trash.ts";
import { buildTidyPlan as _domainUnorganizedTidy_0, isUnorganizedPerson as _domainUnorganizedTidy_1 } from "../domain/unorganized-tidy.ts";
import { VCARD_RAW_EXT_ATTR as _domainVcard_0, buildVCardContactFromSummary as _domainVcard_1, parseVcfForImport as _domainVcard_2, serializeVcf as _domainVcard_3, serializeVcfRawExtAttr as _domainVcard_4 } from "../domain/vcard.ts";
import { confirmDialog as _libsConfirmDialog_0 } from "../libs/confirm-dialog.ts";
import { isImeComposing as _libsCoreLvIme_0 } from "../libs/core/lv-ime.ts";
import { registerDialogEscapeScope as _libsDialogEscapeScope_0 } from "../libs/dialog-escape-scope.ts";
import { LvAiPolicyBlockedError as _libsLvAiGate_0, assertLvAiChannelAllowed as _libsLvAiGate_1, isLvPluginSharedKeyAllowed as _libsLvAiGate_2, resolveLvAiDestinationLabel as _libsLvAiGate_3 } from "../libs/lv-ai-gate.ts";
import { resolveLvAssetBase as _libsLvAssetBase_0 } from "../libs/lv-asset-base.ts";
import { getWorkspaceWriteBanner as _libsLvEncryptedNotebook_0, isEncryptedNotebookError as _libsLvEncryptedNotebook_1 } from "../libs/lv-encrypted-notebook.ts";
import { attachPopover as _libsPopover_0 } from "../libs/popover.ts";
import { createTripItineraryDoc as _servicesCityTopic_0, syncCityTopicDocument as _servicesCityTopic_1 } from "../services/city-topic.ts";
import { ContactCreationError as _servicesContacts_0, ContactNameAmbiguityError as _servicesContacts_1, assertContactWriteReady as _servicesContacts_2, createContact as _servicesContacts_3, listContacts as _servicesContacts_4, listImportNotebooks as _servicesContacts_5, previewContactCreation as _servicesContacts_6, removeContact as _servicesContacts_7, removeContacts as _servicesContacts_8, retryContactFields as _servicesContacts_9, updateContactFields as _servicesContacts_10, writeDraftCells as _servicesContacts_11 } from "../services/contacts.ts";
import { ALIASES_SECTION_ATTR as _servicesDocSection_0, ANNIVERSARIES_SECTION_ATTR as _servicesDocSection_1, CADENCE_SECTION_ATTR as _servicesDocSection_2, EXCHANGES_SECTION_ATTR as _servicesDocSection_3, GIFT_IDEAS_SECTION_ATTR as _servicesDocSection_4, ITINERARIES_SECTION_ATTR as _servicesDocSection_5, LIFECYCLE_STAGE_SECTION_ATTR as _servicesDocSection_6, PROFILE_SECTION_ATTR as _servicesDocSection_7, PROJECTS_SECTION_ATTR as _servicesDocSection_8, PROMISES_SECTION_ATTR as _servicesDocSection_9, REGISTRY_SECTION_ATTR as _servicesDocSection_10, RELATIONSHIP_LABELS_SECTION_ATTR as _servicesDocSection_11, REMINDER_DISMISSALS_SECTION_ATTR as _servicesDocSection_12, RelatedProjectionUnknownError as _servicesDocSection_13, SCRATCHPAD_SECTION_ATTR as _servicesDocSection_14, SOCIAL_PREFERENCES_SECTION_ATTR as _servicesDocSection_15, TOPICS_SECTION_ATTR as _servicesDocSection_16, channelsSectionMarkdown as _servicesDocSection_17, computeManagedSectionHash as _servicesDocSection_18, lightweightOrgsSectionMarkdown as _servicesDocSection_19, loadChannelsFromDoc as _servicesDocSection_20, loadLightweightOrgsFromDoc as _servicesDocSection_21, loadPersonFactsFromDoc as _servicesDocSection_22, resolveRelated as _servicesDocSection_23, syncAliasesDocSection as _servicesDocSection_24, syncAnniversariesDocSection as _servicesDocSection_25, syncCadenceDocSection as _servicesDocSection_26, syncChannelsDocSection as _servicesDocSection_27, syncExchangesDocSection as _servicesDocSection_28, syncFullPersonDocument as _servicesDocSection_29, syncGiftIdeasDocSection as _servicesDocSection_30, syncItinerariesDocSection as _servicesDocSection_31, syncLifecycleStageDocSection as _servicesDocSection_32, syncLightweightOrgsDocSection as _servicesDocSection_33, syncPersonProfileDocSection as _servicesDocSection_34, syncProjectsDocSection as _servicesDocSection_35, syncPromisesDocSection as _servicesDocSection_36, syncRegistryDocSection as _servicesDocSection_37, syncRelatedSection as _servicesDocSection_38, syncRelationshipLabelsDocSection as _servicesDocSection_39, syncReminderDismissalsDocSection as _servicesDocSection_40, syncScratchpadDocSection as _servicesDocSection_41, syncSocialPreferencesDocSection as _servicesDocSection_42, syncTopicsDocSection as _servicesDocSection_43, updatePersonFacts as _servicesDocSection_44 } from "../services/doc-section.ts";
import { syncFollowUpTasksToDoc as _servicesFollowupSync_0 } from "../services/followup-sync.ts";
import { discoverAllImportCandidates as _servicesImportScan_0, scanImportCandidates as _servicesImportScan_1 } from "../services/import-scan.ts";
import { HOST_DOC_TITLE as _servicesInit_0 } from "../services/init.ts";
import { isManagedAssetAvailable as _servicesMediaResources_0 } from "../services/media-resources.ts";
import { loadOccupationDictionary as _servicesOccupationDictionaryLoader_0 } from "../services/occupation-dictionary-loader.ts";
import { scanOrganizations as _servicesOrg_0, syncPersonOrgLinksSection as _servicesOrg_1 } from "../services/org.ts";
import { capturePeopleProfileLifetime as _servicesPeopleProfiles_0, enrichContactProfiles as _servicesPeopleProfiles_1, verifyRelationshipLabelReferences as _servicesPeopleProfiles_2 } from "../services/people-profiles.ts";
import { PersonCreationUnknownError as _servicesPersonDocument_0, ensurePersonRequestDocument as _servicesPersonDocument_1 } from "../services/person-document.ts";
import { loadPersonFields as _servicesPersonFields_0, savePersonFields as _servicesPersonFields_1 } from "../services/person-fields.ts";
import { getRoster as _servicesRoster_0, invalidateRoster as _servicesRoster_1 } from "../services/roster.ts";
import { AsyncOperationError as _sharedAsync_0 } from "../shared/async.ts";
import { resolveAvatarUrl as _sharedAvatarProcessor_0 } from "../shared/avatar-processor.ts";
import { copyPlainText as _sharedClipboard_0 } from "../shared/clipboard.ts";
import { requestErrorMessage as _sharedErrorPresenter_0 } from "../shared/error-presenter.ts";
import { getFocusableElements as _sharedFocusableElements_0 } from "../shared/focusable-elements.ts";
import { acquireModalBodyClass as _sharedModalHost_0, attachDialogRootClass as _sharedModalHost_1 } from "../shared/modal-host.ts";
import { CONTACTS_SHARED_LIBS_GLOBAL } from "../libs/contacts-shared-manifest.ts";

type LibsRegistry = Record<string, unknown>;

const registry: LibsRegistry = {
    apiAv: { ATTRIBUTE_VIEW_BATCH_SIZE: _apiAv_0, bindDocsAsRows: _apiAv_1, mapBoundDocIds: _apiAv_2, renderView: _apiAv_3, setCell: _apiAv_4 },
    apiBlocks: { VCARD_REQUEST_ATTR: _apiBlocks_0, appendBlockMd: _apiBlocks_1, deleteBlock: _apiBlocks_2, diaryZoneKernelPost: _apiBlocks_3, documentExists: _apiBlocks_4, fetchDocMarkdown: _apiBlocks_5, findBlockIdByCustomAttr: _apiBlocks_6, findDailyNoteDocument: _apiBlocks_7, findDocumentByHPath: _apiBlocks_8, flushBlockIndex: _apiBlocks_9, getBlockAttrs: _apiBlocks_10, insertBlockAfterMd: _apiBlocks_11, markedBlockContent: _apiBlocks_12, normalizeLuteComparableMarkdown: _apiBlocks_13, readDocumentLocation: _apiBlocks_14, readMarkedBlocks: _apiBlocks_15, readMarkedBlocksByRoots: _apiBlocks_16, readNotebookDocument: _apiBlocks_17, readPersonNoteBlocks: _apiBlocks_18, readPersonNoteSourceBlock: _apiBlocks_19, setBlockAttrs: _apiBlocks_20, updateBlockMd: _apiBlocks_21, upsertMarkedBlock: _apiBlocks_22, upsertPersonNoteBlock: _apiBlocks_23 },
    apiMapAsset: { fetchLocalMapAssetJson: _apiMapAsset_0 },
    apiSqlCoalescer: { queryBlockIal: _apiSqlCoalescer_0, sqlCoalescer: _apiSqlCoalescer_1 },
    componentsDashboardReviewReportDialog: _componentsDashboardReviewReportDialog,
    componentsLvctDialog: _componentsLvctDialog,
    componentsOrgOrganizationProfileEditor: _componentsOrgOrganizationProfileEditor,
    componentsOrgOrgMembershipResult: _componentsOrgOrgMembershipResult,
    componentsPeopleAmapAddressAssist: _componentsPeopleAmapAddressAssist,
    componentsPeopleGroupField: _componentsPeopleGroupField,
    componentsPeoplePersonPicker: _componentsPeoplePersonPicker,
    componentsPeopleRegionPicker: _componentsPeopleRegionPicker,
    componentsStatusNotice: _componentsStatusNotice,
    componentsViewState: _componentsViewState,
    dataAmapKeyStorage: { clearAmapWebServiceKey: _dataAmapKeyStorage_0, readAmapWebServiceKey: _dataAmapKeyStorage_1, writeAmapWebServiceKey: _dataAmapKeyStorage_2 },
    dataAnniversaries: { ANNIVERSARIES_STORAGE_KEY: _dataAnniversaries_0, loadAnniversaryStore: _dataAnniversaries_1, loadAnniversaryStoreStrict: _dataAnniversaries_2, mergeAnniversariesStore: _dataAnniversaries_3 },
    dataCadences: { CADENCE_STORAGE_KEY: _dataCadences_0, loadCadenceMap: _dataCadences_1, loadCadenceMapStrict: _dataCadences_2, mergeCadenceMap: _dataCadences_3 },
    dataExchanges: { EXCHANGE_STORAGE_KEY: _dataExchanges_0, createExchangeRecord: _dataExchanges_1, listPersonExchangeRecords: _dataExchanges_2, loadExchangeStore: _dataExchanges_3, mergeExchangeStore: _dataExchanges_4, setExchangeStatus: _dataExchanges_5, updateExchangeRecord: _dataExchanges_6 },
    dataFollowups: { FOLLOW_UP_STORAGE_KEY: _dataFollowups_0, createFollowUpRecord: _dataFollowups_1, loadFollowUpStoreStrict: _dataFollowups_2, mergeFollowUpStore: _dataFollowups_3, readFollowUpStoreStrictInLock: _dataFollowups_4, updateFollowUpRecord: _dataFollowups_5 },
    dataGiftIdeas: { GIFT_IDEAS_STORAGE_KEY: _dataGiftIdeas_0, loadGiftIdeaStore: _dataGiftIdeas_1, loadGiftIdeaStoreStrict: _dataGiftIdeas_2, mergeGiftIdeasStore: _dataGiftIdeas_3 },
    dataInteractions: { INTERACTION_STORAGE_KEY: _dataInteractions_0, appendInteractionBatch: _dataInteractions_1, deleteInteraction: _dataInteractions_2, loadInteractionStore: _dataInteractions_3, loadInteractionStoreStrict: _dataInteractions_4, removeInteractionsByExternalRef: _dataInteractions_5 },
    dataItineraries: { ITINERARIES_STORAGE_KEY: _dataItineraries_0, loadItinerariesStore: _dataItineraries_1, loadItinerariesStoreStrict: _dataItineraries_2, mergeItinerariesStore: _dataItineraries_3 },
    dataKinship: { PERSON_KINSHIP_STORAGE_KEY: _dataKinship_0, loadKinshipStoreStrict: _dataKinship_1, mergeKinshipStore: _dataKinship_2 },
    dataLifecycleStage: { PERSON_LIFECYCLE_STORAGE_KEY: _dataLifecycleStage_0, loadLifecycleStore: _dataLifecycleStage_1, loadLifecycleStoreStrict: _dataLifecycleStage_2, mergeLifecycleStore: _dataLifecycleStage_3 },
    dataOccasions: { OCCASIONS_STORAGE_KEY: _dataOccasions_0, listOccasionEntities: _dataOccasions_1, loadOccasionStoreStrict: _dataOccasions_2, mergeOccasionsStore: _dataOccasions_3, removeOccasionEntity: _dataOccasions_4, saveOccasionEntity: _dataOccasions_5, updateOccasionEntity: _dataOccasions_6 },
    dataOrgMembership: { ORG_MEMBERSHIP_STORAGE_KEY: _dataOrgMembership_0, addOrgMembership: _dataOrgMembership_1, loadOrgMembershipStore: _dataOrgMembership_2, mergeOrgMembershipStore: _dataOrgMembership_3, moveOrgMembership: _dataOrgMembership_4, removeOrgMembership: _dataOrgMembership_5, replaceOrgMembership: _dataOrgMembership_6, updateOrgMembership: _dataOrgMembership_7, withOrgMemberWriteLock: _dataOrgMembership_8 },
    dataOrganizationProfiles: { ORGANIZATION_PROFILES_STORAGE_KEY: _dataOrganizationProfiles_0, OrganizationProfileConflictError: _dataOrganizationProfiles_1, loadOrganizationProfile: _dataOrganizationProfiles_2, loadOrganizationProfiles: _dataOrganizationProfiles_3, saveOrganizationProfile: _dataOrganizationProfiles_4 },
    dataPersonAliases: { PERSON_ALIAS_STORAGE_KEY: _dataPersonAliases_0, loadPersonAliasStore: _dataPersonAliases_1, mergePersonAliasStore: _dataPersonAliases_2 },
    dataPersonOrigins: { PERSON_ORIGIN_STORAGE_KEY: _dataPersonOrigins_0, loadPersonOriginStoreStrict: _dataPersonOrigins_1, mergePersonOriginStore: _dataPersonOrigins_2 },
    dataPersonRelationshipLabels: { RELATIONSHIP_LABEL_STORAGE_KEY: _dataPersonRelationshipLabels_0, loadRelationshipLabelStore: _dataPersonRelationshipLabels_1, mergeRelationshipLabelStore: _dataPersonRelationshipLabels_2 },
    dataPersonScratchpad: { PERSON_SCRATCHPAD_STORAGE_KEY: _dataPersonScratchpad_0, loadScratchpadStore: _dataPersonScratchpad_1, loadScratchpadStoreStrict: _dataPersonScratchpad_2, mergeScratchpadsStore: _dataPersonScratchpad_3 },
    dataProjects: { PERSON_PROJECTS_STORAGE_KEY: _dataProjects_0, loadPersonProjectsStore: _dataProjects_1, loadPersonProjectsStoreStrict: _dataProjects_2, mergePersonProjectsStore: _dataProjects_3 },
    dataPromises: { PERSON_PROMISES_STORAGE_KEY: _dataPromises_0, loadPromisesStore: _dataPromises_1, loadPromisesStoreStrict: _dataPromises_2, mergePromisesStore: _dataPromises_3 },
    dataRegistry: { REGISTRY_STORAGE_KEY: _dataRegistry_0, loadRegistry: _dataRegistry_1, loadRegistryStrict: _dataRegistry_2, mergeRegistryEntries: _dataRegistry_3 },
    dataReminderDismissals: { REMINDER_DISMISSALS_STORAGE_KEY: _dataReminderDismissals_0, loadReminderDismissals: _dataReminderDismissals_1, loadReminderDismissalsStrict: _dataReminderDismissals_2, mergeReminderDismissals: _dataReminderDismissals_3 },
    dataSectionHashes: { SECTION_HASHES_STORAGE_KEY: _dataSectionHashes_0, clearManagedSectionHash: _dataSectionHashes_1, getManagedSectionHash: _dataSectionHashes_2, loadManagedSectionHashes: _dataSectionHashes_3, mergeManagedSectionHashes: _dataSectionHashes_4, restoreManagedSectionHashes: _dataSectionHashes_5 },
    dataSelfIdentity: { SELF_IDENTITY_STORAGE_KEY: _dataSelfIdentity_0, loadSelfIdentity: _dataSelfIdentity_1, mergeSelfIdentity: _dataSelfIdentity_2 },
    dataSocialPreferences: { PERSON_SOCIAL_PREFERENCES_STORAGE_KEY: _dataSocialPreferences_0, loadSocialPreferencesStore: _dataSocialPreferences_1, loadSocialPreferencesStoreStrict: _dataSocialPreferences_2, mergeSocialPreferencesStore: _dataSocialPreferences_3 },
    dataStorage: { loadJson: _dataStorage_0, loadJsonStrict: _dataStorage_1, saveJsonVerified: _dataStorage_2, withStoreLock: _dataStorage_3 },
    dataTopics: { TOPICS_STORAGE_KEY: _dataTopics_0, loadTopicsStore: _dataTopics_1, loadTopicsStoreStrict: _dataTopics_2, mergeTopicsStore: _dataTopics_3 },
    domainAiExtract: { AI_CANDIDATE_FIELDS: _domainAiExtract_0, PROFILE_FIELDS: _domainAiExtract_1, buildExtractionPrompt: _domainAiExtract_2, parseExtraction: _domainAiExtract_3 },
    domainAliasCore: { normalizeAliasKey: _domainAliasCore_0 },
    domainAmapSearch: { addressEditBoundToResident: _domainAmapSearch_0, applyAmapTipToLocation: _domainAmapSearch_1, buildNavigationContactLocation: _domainAmapSearch_2, channelPreciseCoords: _domainAmapSearch_3, clearPreciseCoordsOnManualEdit: _domainAmapSearch_4, residentCoordsNeedClearOnAddressEdit: _domainAmapSearch_5, withoutPreciseCoords: _domainAmapSearch_6 },
    domainAmapUri: { buildAmapAddressSearchUri: _domainAmapUri_0, buildAmapLaunchPlan: _domainAmapUri_1, normalizeAmapAddressKeyword: _domainAmapUri_2, openConfirmedAmapAddress: _domainAmapUri_3 },
    domainAnniversaries: { ANNIVERSARY_CATEGORY_LABELS: _domainAnniversaries_0, nextAnniversary: _domainAnniversaries_1, normalizeAnniversaryStoreForWrite: _domainAnniversaries_2 },
    domainBirthDateCodec: { BirthDateCodec: _domainBirthDateCodec_0 },
    domainCadence: { computeRelationshipHealth: _domainCadence_0, heatLevelColorClass: _domainCadence_1, isPersonDocId: _domainCadence_2, normalizeCadenceMapForWrite: _domainCadence_3 },
    domainChunkVersion: { resolveContactsChunkVersion: _domainChunkVersion_0 },
    domainCityTopic: { extractCityOrganizations: _domainCityTopic_0 },
    domainContactSearch: { buildContactSearchKeywords: _domainContactSearch_0, matchesContactQuery: _domainContactSearch_1, matchesTextWithPinyin: _domainContactSearch_2 },
    domainContactWrite: { buildContactWritePlan: _domainContactWrite_0, changedContactWriteFields: _domainContactWrite_1, summarizeContactWriteResults: _domainContactWrite_2 },
    domainDateKey: { isValidDateKey: _domainDateKey_0, toLocalDateKey: _domainDateKey_1 },
    domainDuplicateCheck: { duplicatePairKey: _domainDuplicateCheck_0, filterIgnoredDuplicatePairs: _domainDuplicateCheck_1, findDuplicatePairs: _domainDuplicateCheck_2, normalizeEmailKey: _domainDuplicateCheck_3, normalizePhoneKey: _domainDuplicateCheck_4 },
    domainExchanges: { normalizeExchangeStoreForWrite: _domainExchanges_0, parseExchangeStore: _domainExchanges_1 },
    domainFields: { fieldSpec: _domainFields_0, isSemanticallyMatchingColumn: _domainFields_1 },
    domainFollowups: { FOLLOW_UP_STORE_VERSION: _domainFollowups_0, isFollowUpRequestId: _domainFollowups_1, isValidDateKey: _domainFollowups_2, normalizeFollowUpStoreForWrite: _domainFollowups_3, snoozedDueDate: _domainFollowups_4 },
    domainFormat: { BLOCK_ID_REGEX: _domainFormat_0, TRASH_ARCHIVE_FOLDER_TITLE: _domainFormat_1, documentHPath: _domainFormat_2, escapeLinkLabel: _domainFormat_3, escapeMarkdown: _domainFormat_4, parentDocId: _domainFormat_5, parentDocumentPath: _domainFormat_6, qualifyContactsSubHPath: _domainFormat_7, trashArchiveFolderHPath: _domainFormat_8 },
    domainGiftIdeas: { normalizeGiftIdeaStoreForWrite: _domainGiftIdeas_0 },
    domainImport: { draftImportMappings: _domainImport_0, importAnchor: _domainImport_1, normalizeImportTags: _domainImport_2, quickFillDefaultIndexes: _domainImport_3, resolveImportFields: _domainImport_4, snapshotCompletionPeople: _domainImport_5, snapshotImportQueue: _domainImport_6 },
    domainInteractionTemplates: { DEFAULT_TEMPLATES: _domainInteractionTemplates_0, TEMPLATES_LIMIT: _domainInteractionTemplates_1, TEMPLATE_PLACEHOLDERS: _domainInteractionTemplates_2, getDefaultTemplates: _domainInteractionTemplates_3, insertPlaceholderToContent: _domainInteractionTemplates_4, newTemplateId: _domainInteractionTemplates_5, normalizeTemplates: _domainInteractionTemplates_6, normalizeTemplatesForWrite: _domainInteractionTemplates_7, resolveTemplateType: _domainInteractionTemplates_8 },
    domainInteractions: { INTERACTION_DIRECTION_LABELS: _domainInteractions_0, INTERACTION_TYPES: _domainInteractions_1, INTERACTION_TYPE_LABELS: _domainInteractions_2, interactionTypeLabel: _domainInteractions_3, normalizeInteractionStore: _domainInteractions_4, normalizeInteractionStoreForWrite: _domainInteractions_5, occasionKey: _domainInteractions_6, supportsInteractionDirection: _domainInteractions_7, toLocalDateKey: _domainInteractions_8 },
    domainItineraries: { normalizeItineraryStoreForWrite: _domainItineraries_0 },
    domainKinship: { normalizeKinshipStoreForWrite: _domainKinship_0 },
    domainLifecycleStage: { LIFECYCLE_STAGES: _domainLifecycleStage_0, normalizeLifecycleStoreForWrite: _domainLifecycleStage_1 },
    domainLightweightOrg: { LIGHTWEIGHT_ORGS_ATTR: _domainLightweightOrg_0, MAX_LIGHTWEIGHT_ORGS: _domainLightweightOrg_1, buildOrgComboCandidates: _domainLightweightOrg_2, newLightweightAffiliationId: _domainLightweightOrg_3, normalizeLightweightAffiliations: _domainLightweightOrg_4, parseLightweightOrgsAttr: _domainLightweightOrg_5, serializeLightweightOrgsAttr: _domainLightweightOrg_6 },
    domainMediaReference: { isManagedAssetPath: _domainMediaReference_0, readMediaAttributesFromIal: _domainMediaReference_1 },
    domainMigrationRecords: { MigrationWriteUnknownError: _domainMigrationRecords_0 },
    domainModel: { SETTINGS_STORAGE_KEY: _domainModel_0, normalizeSettings: _domainModel_1 },
    domainOccasionCluster: { OCCASION_TYPE_LABELS: _domainOccasionCluster_0, buildOccasionMemoMarkdown: _domainOccasionCluster_1, deriveOccasionInteractionEvents: _domainOccasionCluster_2, filterOccasions: _domainOccasionCluster_3, newOccasionId: _domainOccasionCluster_4, normalizeOccasionStoreForWrite: _domainOccasionCluster_5, validateOccasion: _domainOccasionCluster_6 },
    domainOccasions: { formatBirthdayDisplay: _domainOccasions_0 },
    domainOccupations: { MAX_OCCUPATIONS: _domainOccupations_0, OCCUPATIONS_ATTR: _domainOccupations_1, OCCUPATION_KINDS: _domainOccupations_2, OCCUPATION_LEVELS: _domainOccupations_3, formatOccupationsText: _domainOccupations_4, lookupDictionaryKind: _domainOccupations_5, normalizePersonOccupations: _domainOccupations_6, occupationKey: _domainOccupations_7, occupationKindLabel: _domainOccupations_8, occupationLevelLabel: _domainOccupations_9, parseOccupationQuickInput: _domainOccupations_10, parseOccupationsAttr: _domainOccupations_11, rankOccupationSuggestions: _domainOccupations_12, serializeOccupationsAttr: _domainOccupations_13, validatePersonOccupations: _domainOccupations_14 },
    domainOrgMembership: { collectAffectedMembershipDocIds: _domainOrgMembership_0, isOrgAffiliationKind: _domainOrgMembership_1, isValidMembershipPeriod: _domainOrgMembership_2, isValidOrgMembershipNote: _domainOrgMembership_3, isValidOrgStatusLabel: _domainOrgMembership_4, normalizeOrgMembershipStoreForWrite: _domainOrgMembership_5, orgMembershipStatusLabel: _domainOrgMembership_6, pageOrgMemberships: _domainOrgMembership_7, sortOrgMemberships: _domainOrgMembership_8 },
    domainOrganizationOperations: { organizationIalAttributes: _domainOrganizationOperations_0 },
    domainOrganizationProfile: { normalizeOrganizationProfileDraft: _domainOrganizationProfile_0, validateOrganizationProfile: _domainOrganizationProfile_1 },
    domainOrganizationScan: { filterOrganizations: _domainOrganizationScan_0, organizationOptionLabel: _domainOrganizationScan_1 },
    domainPeopleProfiles: { primaryContactOrgDisplay: _domainPeopleProfiles_0, profileText: _domainPeopleProfiles_1 },
    domainPersonAliases: { parsePersonAliasStore: _domainPersonAliases_0 },
    domainPersonChannels: { newChannelId: _domainPersonChannels_0, normalizeChannels: _domainPersonChannels_1, phoneValuesFromChannels: _domainPersonChannels_2, splitPhoneInput: _domainPersonChannels_3, upsertAddressChannel: _domainPersonChannels_4, upsertAddressChannelMatching: _domainPersonChannels_5, upsertPhoneChannels: _domainPersonChannels_6 },
    domainPersonFields: { MAX_PERSON_FIELDS_ITEMS: _domainPersonFields_0, MAX_PERSON_FIELD_LABEL_LENGTH: _domainPersonFields_1, MAX_PERSON_FIELD_VALUE_LENGTH: _domainPersonFields_2, filterPersonFields: _domainPersonFields_3, normalizePersonFields: _domainPersonFields_4, personFieldsKey: _domainPersonFields_5 },
    domainPersonNote: { MAX_PERSON_NOTE_LENGTH: _domainPersonNote_0, PERSON_NOTE_ATTR: _domainPersonNote_1, PERSON_NOTE_DETACHED_ATTR: _domainPersonNote_2, normalizeLegacyPersonNoteSnapshot: _domainPersonNote_3, normalizePersonNote: _domainPersonNote_4, parsePersonNoteBlock: _domainPersonNote_5 },
    domainPersonOrigin: { normalizePersonOriginStoreForWrite: _domainPersonOrigin_0 },
    domainPersonRelationshipLabels: { parsePersonRelationshipLabelStore: _domainPersonRelationshipLabels_0 },
    domainPersonScratchpad: { normalizeScratchpadStoreForWrite: _domainPersonScratchpad_0 },
    domainPerson: { LUNAR_BIRTHDAY_ATTR: _domainPerson_0, birthdayToMs: _domainPerson_1, emptyDraft: _domainPerson_2, formatLunarBirthdayAttr: _domainPerson_3, validateDraft: _domainPerson_4 },
    domainPinyin: { getPinyinInitials: _domainPinyin_0 },
    domainPreMeetingHub: { filterPreMeetingDossiers: _domainPreMeetingHub_0, formatPreMeetingRedlineSummary: _domainPreMeetingHub_1 },
    domainPreferences: { BRAND_AVATAR_IMAGE_MAX_LENGTH: _domainPreferences_0, DEFAULT_VIEW_PREFERENCES: _domainPreferences_1, THEME_SCHEMES: _domainPreferences_2, VIEW_PREFERENCES_STORAGE_KEY: _domainPreferences_3, VIEW_PREFERENCES_VERSION: _domainPreferences_4, isValidBrandAvatarImage: _domainPreferences_5, isValidPreferenceDays: _domainPreferences_6, normalizeViewPreferences: _domainPreferences_7, normalizeViewPreferencesForWrite: _domainPreferences_8 },
    domainProjects: { normalizePersonProjectsStoreForWrite: _domainProjects_0 },
    domainPromises: { normalizePromisesStoreForWrite: _domainPromises_0 },
    domainRegion: { extractCityFromAddress: _domainRegion_0, extractLocationsFromPerson: _domainRegion_1, extractNormalizedRegion: _domainRegion_2, filterContactsByRegion: _domainRegion_3, findNearbyOrSameProvinceCities: _domainRegion_4, generateTripPlanMarkdown: _domainRegion_5, groupContactsByRegion: _domainRegion_6 },
    domainRegistry: { normalizeRegistryStoreForWrite: _domainRegistry_0 },
    domainRelationMeta: { RELATION_CLOSENESS_LEVELS: _domainRelationMeta_0, RELATION_EDGE_TYPES: _domainRelationMeta_1, RELATION_META_STORAGE_KEY: _domainRelationMeta_2, RELATION_META_STORE_VERSION: _domainRelationMeta_3, RELATION_NOTE_MAX_LENGTH: _domainRelationMeta_4, normalizeRelationEdgeMeta: _domainRelationMeta_5, normalizeRelationEdgeMetaStore: _domainRelationMeta_6, normalizeRelationEdgeMetaStoreForWrite: _domainRelationMeta_7, relationClosenessLabel: _domainRelationMeta_8, relationEdgeKey: _domainRelationMeta_9, relationEdgeTypeLabel: _domainRelationMeta_10, upsertRelationEdgeMeta: _domainRelationMeta_11 },
    domainReminderDismissals: { isAnniversaryDismissed: _domainReminderDismissals_0, normalizeDismissalStoreForWrite: _domainReminderDismissals_1, reminderDismissalKey: _domainReminderDismissals_2 },
    domainRoster: { rosterFromRender: _domainRoster_0 },
    domainSelfIdentity: { parseSelfIdentity: _domainSelfIdentity_0 },
    domainSha256: { sha256Hex: _domainSha256_0 },
    domainSocialPreferences: { normalizeSocialPreferencesStoreForWrite: _domainSocialPreferences_0 },
    domainStoreIntegrity: { StoreIntegrityError: _domainStoreIntegrity_0, parseStoreRecords: _domainStoreIntegrity_1 },
    domainTagInference: { inferPersonaTags: _domainTagInference_0 },
    domainTopics: { parseTopicStore: _domainTopics_0 },
    domainTrash: { TrashRestoreLocationPersistError: _domainTrash_0, addTrashEntries: _domainTrash_1, createTrashEntry: _domainTrash_2, daysUntilTrashExpiration: _domainTrash_3, filterTrashEntries: _domainTrash_4, normalizeTrashStore: _domainTrash_5, normalizeTrashStoreForWrite: _domainTrash_6, pruneExpiredTrash: _domainTrash_7, removeTrashEntry: _domainTrash_8, resolveTrashDocumentLocation: _domainTrash_9 },
    domainUnorganizedTidy: { buildTidyPlan: _domainUnorganizedTidy_0, isUnorganizedPerson: _domainUnorganizedTidy_1 },
    domainVcard: { VCARD_RAW_EXT_ATTR: _domainVcard_0, buildVCardContactFromSummary: _domainVcard_1, parseVcfForImport: _domainVcard_2, serializeVcf: _domainVcard_3, serializeVcfRawExtAttr: _domainVcard_4 },
    libsConfirmDialog: { confirmDialog: _libsConfirmDialog_0 },
    libsCoreLvIme: { isImeComposing: _libsCoreLvIme_0 },
    libsDialogEscapeScope: { registerDialogEscapeScope: _libsDialogEscapeScope_0 },
    libsLvAiGate: { LvAiPolicyBlockedError: _libsLvAiGate_0, assertLvAiChannelAllowed: _libsLvAiGate_1, isLvPluginSharedKeyAllowed: _libsLvAiGate_2, resolveLvAiDestinationLabel: _libsLvAiGate_3 },
    libsLvAssetBase: { resolveLvAssetBase: _libsLvAssetBase_0 },
    libsLvEncryptedNotebook: { getWorkspaceWriteBanner: _libsLvEncryptedNotebook_0, isEncryptedNotebookError: _libsLvEncryptedNotebook_1 },
    libsPopover: { attachPopover: _libsPopover_0 },
    servicesCityTopic: { createTripItineraryDoc: _servicesCityTopic_0, syncCityTopicDocument: _servicesCityTopic_1 },
    servicesContacts: { ContactCreationError: _servicesContacts_0, ContactNameAmbiguityError: _servicesContacts_1, assertContactWriteReady: _servicesContacts_2, createContact: _servicesContacts_3, listContacts: _servicesContacts_4, listImportNotebooks: _servicesContacts_5, previewContactCreation: _servicesContacts_6, removeContact: _servicesContacts_7, removeContacts: _servicesContacts_8, retryContactFields: _servicesContacts_9, updateContactFields: _servicesContacts_10, writeDraftCells: _servicesContacts_11 },
    servicesDocSection: { ALIASES_SECTION_ATTR: _servicesDocSection_0, ANNIVERSARIES_SECTION_ATTR: _servicesDocSection_1, CADENCE_SECTION_ATTR: _servicesDocSection_2, EXCHANGES_SECTION_ATTR: _servicesDocSection_3, GIFT_IDEAS_SECTION_ATTR: _servicesDocSection_4, ITINERARIES_SECTION_ATTR: _servicesDocSection_5, LIFECYCLE_STAGE_SECTION_ATTR: _servicesDocSection_6, PROFILE_SECTION_ATTR: _servicesDocSection_7, PROJECTS_SECTION_ATTR: _servicesDocSection_8, PROMISES_SECTION_ATTR: _servicesDocSection_9, REGISTRY_SECTION_ATTR: _servicesDocSection_10, RELATIONSHIP_LABELS_SECTION_ATTR: _servicesDocSection_11, REMINDER_DISMISSALS_SECTION_ATTR: _servicesDocSection_12, RelatedProjectionUnknownError: _servicesDocSection_13, SCRATCHPAD_SECTION_ATTR: _servicesDocSection_14, SOCIAL_PREFERENCES_SECTION_ATTR: _servicesDocSection_15, TOPICS_SECTION_ATTR: _servicesDocSection_16, channelsSectionMarkdown: _servicesDocSection_17, computeManagedSectionHash: _servicesDocSection_18, lightweightOrgsSectionMarkdown: _servicesDocSection_19, loadChannelsFromDoc: _servicesDocSection_20, loadLightweightOrgsFromDoc: _servicesDocSection_21, loadPersonFactsFromDoc: _servicesDocSection_22, resolveRelated: _servicesDocSection_23, syncAliasesDocSection: _servicesDocSection_24, syncAnniversariesDocSection: _servicesDocSection_25, syncCadenceDocSection: _servicesDocSection_26, syncChannelsDocSection: _servicesDocSection_27, syncExchangesDocSection: _servicesDocSection_28, syncFullPersonDocument: _servicesDocSection_29, syncGiftIdeasDocSection: _servicesDocSection_30, syncItinerariesDocSection: _servicesDocSection_31, syncLifecycleStageDocSection: _servicesDocSection_32, syncLightweightOrgsDocSection: _servicesDocSection_33, syncPersonProfileDocSection: _servicesDocSection_34, syncProjectsDocSection: _servicesDocSection_35, syncPromisesDocSection: _servicesDocSection_36, syncRegistryDocSection: _servicesDocSection_37, syncRelatedSection: _servicesDocSection_38, syncRelationshipLabelsDocSection: _servicesDocSection_39, syncReminderDismissalsDocSection: _servicesDocSection_40, syncScratchpadDocSection: _servicesDocSection_41, syncSocialPreferencesDocSection: _servicesDocSection_42, syncTopicsDocSection: _servicesDocSection_43, updatePersonFacts: _servicesDocSection_44 },
    servicesFollowupSync: { syncFollowUpTasksToDoc: _servicesFollowupSync_0 },
    servicesImportScan: { discoverAllImportCandidates: _servicesImportScan_0, scanImportCandidates: _servicesImportScan_1 },
    servicesInit: { HOST_DOC_TITLE: _servicesInit_0 },
    servicesMediaResources: { isManagedAssetAvailable: _servicesMediaResources_0 },
    servicesOccupationDictionaryLoader: { loadOccupationDictionary: _servicesOccupationDictionaryLoader_0 },
    servicesOrg: { scanOrganizations: _servicesOrg_0, syncPersonOrgLinksSection: _servicesOrg_1 },
    servicesPeopleProfiles: { capturePeopleProfileLifetime: _servicesPeopleProfiles_0, enrichContactProfiles: _servicesPeopleProfiles_1, verifyRelationshipLabelReferences: _servicesPeopleProfiles_2 },
    servicesPersonDocument: { PersonCreationUnknownError: _servicesPersonDocument_0, ensurePersonRequestDocument: _servicesPersonDocument_1 },
    servicesPersonFields: { loadPersonFields: _servicesPersonFields_0, savePersonFields: _servicesPersonFields_1 },
    servicesRoster: { getRoster: _servicesRoster_0, invalidateRoster: _servicesRoster_1 },
    sharedAsync: { AsyncOperationError: _sharedAsync_0 },
    sharedAvatarProcessor: { resolveAvatarUrl: _sharedAvatarProcessor_0 },
    sharedClipboard: { copyPlainText: _sharedClipboard_0 },
    sharedErrorPresenter: { requestErrorMessage: _sharedErrorPresenter_0 },
    sharedFocusableElements: { getFocusableElements: _sharedFocusableElements_0 },
    sharedModalHost: { acquireModalBodyClass: _sharedModalHost_0, attachDialogRootClass: _sharedModalHost_1 },
};

const w = (typeof window !== "undefined" ? window : globalThis) as unknown as {
    [CONTACTS_SHARED_LIBS_GLOBAL]?: LibsRegistry;
    __lvChunks?: Record<string, unknown>;
};
const g = globalThis as unknown as {
    [CONTACTS_SHARED_LIBS_GLOBAL]?: LibsRegistry;
    __lvChunks?: Record<string, unknown>;
};

const merged: LibsRegistry = {
    ...(w[CONTACTS_SHARED_LIBS_GLOBAL] ?? g[CONTACTS_SHARED_LIBS_GLOBAL] ?? {}),
    ...registry,
};
w[CONTACTS_SHARED_LIBS_GLOBAL] = merged;
g[CONTACTS_SHARED_LIBS_GLOBAL] = merged;

const prevChunks = w.__lvChunks ?? g.__lvChunks ?? {};
const nextChunks = {
    ...prevChunks,
    "siyuan-contacts:libs": {
        shared: Object.keys(registry),
    },
};
w.__lvChunks = nextChunks;
g.__lvChunks = nextChunks;
