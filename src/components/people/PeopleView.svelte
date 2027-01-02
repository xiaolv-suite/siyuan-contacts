<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    /** 联系人视图：未过滤名册渐进读取，搜索与筛选共用本地投影；详情弹窗由 Workbench 统一承载 */
    import { queryBlocksMeta } from "../../api/sql-coalescer";
    import { readMediaAttributesFromIal } from "../../domain/media-reference";
    import { mergeContactDocMeta, parseContactTimestamp, shouldPersistManualSortChange, sortPeopleList, type ContactDocMetaPatch } from "../../domain/sort-modes";
    import { PeoplePreferenceSync } from "../../domain/preferences-concurrency";
    import { lvNotify } from "../../libs/lv-notice-kit";
    import { batchUpdateContacts, createContact, createContactListProjection, listContactPage, PAGE_SIZE, removeContacts, updateContactFields } from "../../services/contacts";
    import { newLightweightAffiliationId } from "../../domain/lightweight-org";
    import { savePersonLightweightOrgs } from "../../services/lightweight-org";
    import { searchDocuments } from "../../api/blocks";
    import type { ContactPage } from "../../services/contacts";
    import { findMatchedKinshipMembers, matchesContactName, splitContactSearchResults } from "../../domain/contact-search";
    import { GROUP_CLEAR_OPTION, GROUP_KEEP_OPTION } from "../../domain/contact-group";
    import { profileText, allContactOrgDisplay } from "../../domain/people-profiles";
    import { maskPhone, maskWechat } from "../../domain/privacy-mask";
    import { onDestroy, tick, untrack } from "svelte";
    // DL2 阶段3：空态吉祥物（mascot 偏好门控，关闭回退线性图标）
    import { lvMascot } from "../../libs/ui/mascots";
    import { resolveEffectiveMotion } from "../../libs/lv-ui-prefs";
    import { exportVcfText } from "../../services/vcard";
    import { formatBirthdayDisplay } from "../../domain/occasions";
    import GroupField from "./GroupField.svelte";
    import { emptyDraft, type ContactDraft, type ContactSummary } from "../../domain/person";
    import type { WritableContactField } from "../../domain/contact-write.ts";
    import type { ContactsSettings } from "../../domain/model";
    import { DEFAULT_VIEW_PREFERENCES, normalizeTableColumns, PEOPLE_TABLE_COLUMNS, isPersonStarred, togglePersonStarred } from "../../domain/preferences";
    import type { PeopleSortMode, PeopleTableColumn, ViewPreferences } from "../../domain/preferences";
    import { applyPeopleFilters, EMPTY_PEOPLE_FILTER, isExtraFilterActive, matchTags } from "../../domain/people-filters";
    import type { PeopleFilterState } from "../../domain/people-filters";
    import { DUPLICATE_PAIRS_LIMIT, findDuplicatePairs, filterIgnoredDuplicatePairs, duplicatePairKey } from "../../domain/duplicate-check";
    import type { DuplicatePair } from "../../domain/duplicate-check";
    import { addIgnoredDuplicatePair, clearIgnoredDuplicatePairs, loadDuplicateIgnoredPairKeys } from "../../shared/duplicate-ignore";
    import type { PersonCadence } from "../../domain/cadence";
    import { findSavedViewByName, missingTags, normalizeSavedViews, SAVED_VIEWS_LIMIT } from "../../domain/saved-views";
    import type { SavedView, SavedViewQuery } from "../../domain/saved-views";
    import { attachPopover } from "../../libs/popover";
    import PersonCard from "./PersonCard.svelte";
    import LvctDialog from "../LvctDialog.svelte";
    import LazyContactsLowFreq from "../LazyContactsLowFreq.svelte";
    import { PROFILE_GAPS } from "../../domain/people-filters";
    import ViewState from "../ViewState.svelte";
    import { useCloseGuard } from "../close-guard";
    import { emitDataChanged } from "../../libs/data-events";
    import { LayoutGrid, List, FolderInput, ContactRound, UserPlus, ExternalLink, Columns3, SlidersHorizontal, Bookmark, Pencil, Trash2, Calendar, Compass, Network, Star, Zap, Layers, FileSpreadsheet, Copy, Check, Sparkles, Clock, Map as MapIcon, Building2 } from "@lucide/svelte";
    import OfflineContactsMapLoader from "./OfflineContactsMapLoader.svelte";
    import { computeRelationshipHealth } from "../../domain/cadence.ts";
    import { toLocalDateKey } from "../../domain/date-key.ts";
    import { resolveBatchTrashTargets } from "../../domain/trash.ts";
    import { acquireModalBodyClass } from "../../shared/modal-host";
    import { buildDraftFromQuickInput } from "../../domain/quick-fill.ts";
    import { translateText } from "../../domain/translation";
    import { isAbortError } from "../../shared/async";
    import { confirmDialog, promptDialog } from "../../libs/confirm-dialog";
    import { getFocusableElements } from "../../shared/focusable-elements";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { isEncryptedNotebookError } from "../../services/encrypted-notebook";
    import type { ContactExtendedDraft } from "../../domain/contact-create";
    import { buildVirtualRows, estimateVirtualHeight, virtualRowAtOffset, virtualRowRange } from "../../domain/virtual-list";
    import { createDebouncer } from "../../domain/debounce";
    import { groupPeopleByAlphabet, getPersonNameInitial, ALPHABET_LETTERS } from "../../domain/pinyin.ts";
    import { extractNormalizedRegion, extractCityFromTag } from "../../domain/region";
    import { collectOccupationUsage } from "../../domain/occupations";
    import { LIFECYCLE_STAGES, type RelationshipStageKey } from "../../domain/lifecycle-stage.ts";
    import { isUnorganizedPerson } from "../../domain/unorganized-tidy.ts";
    import { exportContactsToCsv, exportContactsToMarkdownTable } from "../../domain/csv-contacts.ts";
    import { copyPlainText } from "../../shared/clipboard.ts";
    import { swipeDismiss } from "../../shared/swipe-dismiss.ts";
    import PeopleDropHint from "./PeopleDropHint.svelte";
    import { dismissPeopleDropHint, initialPeopleDropHintState, peopleDropHintEnd, peopleDropHintEnter, peopleDropHintLeave, type PeopleDropHintState } from "../../domain/people-drop-hint.ts";

    let {
        settings,
        i18n,
        preferences,
        loadRecentInteractions,
        revision,
        initialSort,
        focusIds = [],
        focusLabel = "",
        focusResetSeq = 0,
        externalSearch = "",
        onExternalSearchCleared,
        onExternalSearchChange,
        createRequested = 0,
        cleanupRequested = 0,
        cleanupKind = "tidy",
        importRequested = 0,
        vcardRequested = 0,
        occasionRequested = 0,
        regionExplorerRequested = 0,
        regionExplorerInitialCity = "",
        onClearFocus,
        onOpenDetail,
        activePersonId = "",
        onOrderChange,
        onGroupsChange,
        onOpenPersonDoc,
        onOpenGraphPerson,
        onOpenOrgs,
        onLoadOrgCandidates,
        onCreateOrganization,
        onAddOrgMembership,
        onCreateSelfProfile,
        onLoadSelfCandidates,
        onCreateOccasion,
        onExecuteMerge,
        onCreateBatchFlashcardsDoc,
        onLoadLifecycleStages,
        onBatchUpdateLifecycleStages,
        onLoadCadences,
        onBatchUpdateCadences,
        onListTrash,
        onRemoveContactToTrash,
        onRemoveContactsToTrash,
        onRestoreContactFromTrash,
        onEmptyTrash,
        onListOccasions,
        onDeleteOccasion,
        onLoadPreMeetingDossiers,
        onPreviewSelfIdentityChange,
        onApplySelfIdentityChange,
        onValidateExtended,
        onSaveExtended,
        onSaveLocations,
        onLoadChannels,
        onSaveChannels,
        onPreferencesChange,
        demoContactsSeeded = false,
        onSeedDemoContacts,
        onClearDemoContacts,
        isMobile = false,
    }: {
        settings: ContactsSettings;
        i18n?: Readonly<Record<string, string>>;
        preferences: ViewPreferences;
        loadRecentInteractions: () => Promise<Record<string, { occurredAt: number; localDate: string; count?: number }>>;
        revision: number;
        initialSort: PeopleSortMode;
        focusIds?: readonly string[];
        focusLabel?: string;
        focusResetSeq?: number;
        externalSearch?: string;
        /** 首页搜索下推到联系人页后，清除条件时同步清空上游搜索框。 */
        onExternalSearchCleared?: () => void;
        /** 联系人页直接修改关键词时同步更新首页搜索框。 */
        onExternalSearchChange?: (value: string) => void;
        createRequested?: number;
        /** Wave D1：设置「整理与去重」一点直达计数器与目标抽屉。 */
        cleanupRequested?: number;
        cleanupKind?: "tidy" | "duplicates";
        /** 首页快速开始入口请求打开文档收编弹窗。 */
        importRequested?: number;
        /** 首页快速开始入口请求打开 vCard 弹窗。 */
        vcardRequested?: number;
        /** 首页活动记录入口请求直接打开新建活动弹窗。 */
        occasionRequested?: number;
        /** 城市档案条请求直接打开城市人脉与行程助手弹窗。 */
        regionExplorerRequested?: number;
        regionExplorerInitialCity?: string;
        onClearFocus?: () => void;
        onOpenDetail: (person: ContactSummary, initialTab?: "overview" | "activity" | "records" | "relations") => void;
        activePersonId?: string;
        onOrderChange?: (people: ContactSummary[]) => void;
        /** 完整名册的分组候选；不随当前搜索结果缩小。 */
        onGroupsChange?: (groups: string[]) => void;
        onOpenPersonDoc?: (docId: string) => void;
        onOpenGraphPerson?: (docId: string) => void;
        onOpenOrgs?: () => void;
        onLoadOrgCandidates?: () => Promise<ReadonlyArray<{ docId: string; name: string; archived?: boolean }>>;
        onCreateOrganization?: (initialName?: string) => void | { docId: string; name: string } | Promise<void | { docId: string; name: string }>;
        /** B13.3：批量将已选联系人登记为目标组织的当前成员。 */
        onAddOrgMembership?: (personDocId: string, orgDocId: string, extra?: { status?: "active" | "former"; affiliationKind?: "family" | "work" | "education" | "unspecified" }) => Promise<unknown>;
        onCreateSelfProfile?: () => Promise<import("../../domain/self-identity").SelfIdentity | null>;
        onLoadSelfCandidates?: () => Promise<ContactSummary[]>;
        onPreviewSelfIdentityChange?: (personItemId: string) => Promise<import("../../domain/self-identity").SelfIdentityChangePreview>;
        onApplySelfIdentityChange?: (preview: import("../../domain/self-identity").SelfIdentityChangePreview) => Promise<import("../../domain/self-identity").SelfIdentity | null>;
        onValidateExtended?: (details: ContactExtendedDraft) => Promise<void>;
        onSaveExtended?: (person: ContactSummary, details: ContactExtendedDraft) => Promise<void>;
        /** 保存联系人结构化地址/地图主位置星标 */
        onSaveLocations?: (docId: string, locations: import("../../domain/china-regions").ContactLocations) => Promise<void>;
        /** 地图补充详细地址时读写地址渠道 */
        onLoadChannels?: (docId: string) => Promise<import("../../domain/person-channels").ContactChannel[]>;
        onSaveChannels?: (docId: string, channels: import("../../domain/person-channels").ContactChannel[]) => Promise<void>;
        onPreferencesChange: (preferences: ViewPreferences, baseline?: ViewPreferences) => Promise<ViewPreferences>;
        onCreateOccasion?: (input: import("../../services/occasions").CreateOccasionInput) => Promise<void>;
        onExecuteMerge?: (plan: import("../../domain/duplicate-merge").ContactMergePlan) => Promise<unknown>;
        /** 批量联系人常识复习闪卡制作回调（可选） */
        onCreateBatchFlashcardsDoc?: (people: readonly ContactSummary[], options?: { deckName?: string; batchTitle?: string }) => Promise<{ docId: string; hpath: string; count: number } | null>;
        /** E-41：批量获取全量联系人交往阶段映射表（可选） */
        onLoadLifecycleStages?: () => Promise<Record<string, RelationshipStageKey>>;
        /** E-60：批量为多位联系人更新交往生命周期阶段（可选） */
        onBatchUpdateLifecycleStages?: (
            personDocIds: readonly string[],
            stage: RelationshipStageKey,
            dateStr?: string,
            note?: string,
        ) => Promise<{ updatedCount: number; currentStages: Record<string, RelationshipStageKey> }>;
        /** E-59：批量获取全量联系人节奏配置表（可选） */
        onLoadCadences?: () => Promise<Record<string, import("../../domain/cadence").PersonCadence>>;
        /** Wave D1：批量设置联系节奏（7/14/30/90 天或暂停；null 恢复跟随全局）。 */
        onBatchUpdateCadences?: (personDocIds: readonly string[], cadence: PersonCadence | null) => Promise<{ updatedCount: number; failedCount: number; errors?: string[] }>;
        onListTrash?: () => Promise<import("../../domain/trash").TrashContactEntry[]>;
        onRemoveContactToTrash?: (person: ContactSummary, options?: { mode?: "roster-only" | "archive-document" }) => Promise<void>;
        onRemoveContactsToTrash?: (people: readonly ContactSummary[], options?: { mode?: "roster-only" | "archive-document" }) => Promise<number>;
        onRestoreContactFromTrash?: (entryId: string, options?: import("../../services/trash").RestoreTrashOptions) => Promise<{ docId: string; itemId: string; name: string; warnings?: string[]; cancelled?: boolean; mergedIntoDocId?: string }>;
        onEmptyTrash?: () => Promise<void>;
        onListOccasions?: () => Promise<import("../../domain/occasion-cluster").OccasionEntity[]>;
        onDeleteOccasion?: (occasionId: string) => Promise<void>;
        onLoadPreMeetingDossiers?: () => Promise<import("../../domain/pre-meeting-hub").ContactPreMeetingDossier[]>;
        /** B09-1：移动端工具栏收纳（常驻搜索/视图切换/新建，其余收进底部弹层） */
        demoContactsSeeded?: boolean;
        onSeedDemoContacts?: () => Promise<string | null>;
        onClearDemoContacts?: () => Promise<string[] | void>;
        isMobile?: boolean;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) => translateText(i18n, key, fallback, values));
    const batchBusyLabel = $derived(text("batchBusyTip", ""));

    let people: ContactSummary[] = $state([]);
    let loading: boolean = $state(true);
    let refreshQueued = $state(false);
    let peopleElement: HTMLDivElement | undefined = $state();
    type ContactFocusResult = "restored" | "cancelled" | "missing";
    let focusRequest: { itemId: string; previousActive: Element | null; resolve: (result: ContactFocusResult) => void } | null = $state(null);

    export function cancelContactFocus(): void {
        focusRequest?.resolve("cancelled");
        focusRequest = null;
    }

    /** 详情关闭时按稳定行 ID 返回；刷新或渐进读取期间保留请求，避免聚焦已卸载的旧卡片。 */
    export function focusContact(itemId: string): Promise<ContactFocusResult> {
        cancelContactFocus();
        if (!peopleAlive) return Promise.resolve("cancelled");
        return new Promise((resolve) => { focusRequest = { itemId, previousActive: document.activeElement, resolve }; });
    }
    let errorText: string = $state("");
let demoSeedBusy = $state(false);
let demoClearBusy = $state(false);
let demoActionError = $state("");
    let searchText: string = $state("");
    let searchInput: string = $state("");
    let relatedExpanded: boolean = $state(false);
    $effect(() => {
        void searchText;
        relatedExpanded = false;
    });
    const searchDebouncer = createDebouncer<string>({
        waitMs: 200,
        onCommit: (val) => {
            searchText = val;
            visibleCount = PAGE_SIZE;
            onExternalSearchChange?.(val);
        },
    });
    function handleSearchInput(val: string): void {
        searchInput = val;
        if (!val.trim()) {
            searchDebouncer.cancel();
            searchText = "";
            visibleCount = PAGE_SIZE;
            onExternalSearchChange?.("");
        } else {
            searchDebouncer.schedule(val);
        }
    }
    export function clearSearchForFocus(): void {
        searchDebouncer.cancel();
        searchInput = "";
        searchText = "";
        activeLetterFilter = "";
        visibleCount = defaultPageSize;
        onExternalSearchCleared?.();
    }

    let lastHandledFocusResetSeq = untrack(() => focusResetSeq);
    $effect(() => {
        if (focusResetSeq !== lastHandledFocusResetSeq) {
            lastHandledFocusResetSeq = focusResetSeq;
            clearSearchForFocus();
        }
    });

    let selectedPeopleCache: Record<string, ContactSummary> = $state({});
    let lastHandledCleanupRequested = 0;
    let pendingCleanupDuplicates = $state(false);
    $effect(() => {
        if (cleanupRequested > 0 && cleanupRequested !== lastHandledCleanupRequested) {
            lastHandledCleanupRequested = cleanupRequested;
            if (cleanupKind === "tidy") {
                tidyDrawerOpen = true;
            } else {
                pendingCleanupDuplicates = true;
                dupOpen = true;
            }
        }
    });
    $effect(() => {
        if (!pendingCleanupDuplicates) return;
        if (loading) return;
        if (duplicatePairs.length === 1) {
            mergeTarget = duplicatePairs[0];
            dupOpen = false;
            pendingCleanupDuplicates = false;
        } else {
            dupOpen = true;
            pendingCleanupDuplicates = false;
        }
    });
    $effect(() => {
        searchInput = externalSearch;
        searchText = externalSearch;
        searchDebouncer.cancel();
    });
    $effect(() => { if (createRequested > 0) adding = true; });
    $effect(() => { if (importRequested > 0) importing = true; });
    $effect(() => { if (vcardRequested > 0) vcarding = true; });
    $effect(() => { if (occasionRequested > 0) occasioning = true; });
    $effect(() => {
        if (regionExplorerRequested > 0) {
            regionInitialMode = "map";
            regionExploring = true;
        }
    });
    let groupFilter: string = $state("");
    let tagFilter: string[] = $state([]);
    let occupationInput: string = $state("");
    // svelte-ignore state_referenced_locally
    let extraFilter: PeopleFilterState = $state({ ...EMPTY_PEOPLE_FILTER });
    let moreOpen = $state(false);
    // svelte-ignore state_referenced_locally
    let localViews: SavedView[] = $state(normalizeSavedViews(preferences.savedViews));
    let viewsOpen = $state(false);
    let viewsMenuWrap: HTMLElement | null = $state(null);
    let viewsMenuPanel: HTMLElement | null = $state(null);
    let moreMenuWrap: HTMLElement | null = $state(null);
    let moreMenuPanel: HTMLElement | null = $state(null);
    let colMenuWrap: HTMLElement | null = $state(null);
    let colMenuPanel: HTMLElement | null = $state(null);
    let toolsOpen = $state(false);
    let toolsMenuWrap: HTMLElement | null = $state(null);
    let toolsMenuPanel: HTMLElement | null = $state(null);
    let currentViewId = $state("");
    let activeViewName = $state("");
    let viewHint = $state("");
    let dupOpen = $state(false);
    let mergeTarget: DuplicatePair | null = $state(null);
    let mergeWizardLazyRef: { requestClose?: () => Promise<boolean> } | undefined = $state();
    type MergeReceipt = { primaryName: string; secondaryName: string; migratedSummary: string; warnings: string[]; pair: DuplicatePair | null };
    let mergeReceipt = $state<MergeReceipt | null>(null);
    const MERGE_MIGRATED_LABEL_KEYS: Record<string, string> = {
        interactions: "wb2_migrated_interactions", followUps: "wb2_migrated_followUps", topics: "wb2_migrated_topics", giftIdeas: "wb2_migrated_giftIdeas",
        exchanges: "wb2_migrated_exchanges", memberships: "wb2_migrated_memberships", anniversaries: "wb2_migrated_anniversaries", promises: "wb2_migrated_promises",
        kinships: "wb2_migrated_kinships", preferences: "wb2_migrated_preferences", scratchpads: "wb2_migrated_scratchpads", itineraries: "wb2_migrated_itineraries",
        projects: "wb2_migrated_projects", cadences: "wb2_migrated_cadences", lifecycle: "wb2_migrated_lifecycle", aliases: "wb2_migrated_aliases",
        origins: "wb2_migrated_origins", relationshipLabels: "wb2_migrated_relationshipLabels", occasions: "wb2_migrated_occasions", channels: "wb2_migrated_channels",
        locations: "wb2_migrated_locations", facts: "wb2_migrated_facts", personFields: "wb2_migrated_personFields", occupations: "wb2_migrated_occupations",
        avatar: "wb2_migrated_avatar", businessCard: "wb2_migrated_businessCard", lightweightOrgs: "wb2_migrated_lightweightOrgs", personNote: "wb2_migrated_personNote",
        relationMeta: "wb2_migrated_relationMeta", reminderDismissals: "wb2_migrated_reminderDismissals", registry: "wb2_migrated_registry",
    };
    function formatMergeMigrated(migrated: Record<string, number> | null | undefined): string {
        if (!migrated) return text("wb2_mergeReceiptNoMigrated", "基础资料已合并，未产生额外关联迁移。");
        const parts = Object.entries(migrated)
            .filter(([, count]) => Number(count) > 0)
            .map(([key, count]) => `${MERGE_MIGRATED_LABEL_KEYS[key] ? text(MERGE_MIGRATED_LABEL_KEYS[key], key) : key} ${count}`);
        return parts.length > 0
            ? text("wb2_mergeReceiptMigrated", "已迁移：{items}", { items: parts.join(text("c3_listSeparator", "、")) })
            : text("wb2_mergeReceiptNoMigrated", "基础资料已合并，未产生额外关联迁移。");
    }
    let occasioning = $state(false);
    let occasionsHubOpen = $state(false);
    let trashDrawerOpen = $state(false);
    let regionExploring = $state(false);
    let regionInitialMode = $state<"map" | "list">("map");
    let cardDensity: "comfortable" | "compact" = $state("comfortable");
    let activeLetterFilter = $state("");
    let narrowDrawerOpen = $state(false);
    const defaultPageSize = $derived(isMobile ? 50 : PAGE_SIZE);

    function selectLetterFilter(letter: string): void {
        activeLetterFilter = activeLetterFilter === letter ? "" : letter;
        visibleCount = defaultPageSize;
        if (peopleListElement) {
            peopleListElement.scrollTop = 0;
            updateVirtualViewport();
        }
    }

    function clearLetterFilter(): void {
        activeLetterFilter = "";
        visibleCount = defaultPageSize;
        if (peopleListElement) {
            peopleListElement.scrollTop = 0;
            updateVirtualViewport();
        }
    }
    let filterStarredOnly = $state(false);
    let dropHintState = $state<PeopleDropHintState>(initialPeopleDropHintState());
    let addPersonInitial = $state<ContactDraft | undefined>(undefined);
    let addPersonLazyRef: { requestClose?: () => Promise<boolean> } | undefined = $state();
    let lifecycleStages: Record<string, RelationshipStageKey> = $state({});
    let cadences: Record<string, import("../../domain/cadence").PersonCadence> = $state({});
    let lifecycleLoadGen = 0;
    let cadenceLoadGen = 0;

    $effect(() => {
        void revision;
        if (!onLoadLifecycleStages) return;
        const gen = ++lifecycleLoadGen;
        void onLoadLifecycleStages().then((res) => {
            if (!peopleAlive || gen !== lifecycleLoadGen) return;
            if (res) lifecycleStages = res;
        }).catch(() => {});
    });

    $effect(() => {
        void revision;
        if (!onLoadCadences) return;
        const gen = ++cadenceLoadGen;
        void onLoadCadences().then((res) => {
            if (!peopleAlive || gen !== cadenceLoadGen) return;
            if (res) cadences = res;
        }).catch(() => {});
    });

    const starredCount = $derived(people.filter((p) => isPersonStarred(preferences, p.docId)).length);
    const overduePeopleCount = $derived.by(() => {
        if (recentState !== "ready") return 0;
        let count = 0;
        for (const p of people) {
            const cadence = cadences[p.docId];
            if (cadence?.paused) continue;
            const last = recent[p.docId];
            const health = computeRelationshipHealth({
                cadenceDays: cadence?.days ?? preferences.staleThresholdDays ?? 30,
                lastInteractionTime: last?.occurredAt,
                paused: cadence?.paused,
            });
            if (health.overdue || health.level === "cold" || health.level === "unknown") {
                count += 1;
            }
        }
        return count;
    });
    let tidyDrawerOpen = $state(false);
    const unorganizedCount = $derived(people.filter(isUnorganizedPerson).length);

    async function handleToggleStarred(docId: string) {
        if (onPreferencesChange) {
            const next = togglePersonStarred(preferences, docId);
            await onPreferencesChange(next);
        }
    }
    let searchInputElement: HTMLInputElement | undefined = $state();
    let keyboardSelectedId: string = $state("");

    async function handleSeedDemoContacts(): Promise<void> {
        if (!onSeedDemoContacts || demoSeedBusy) return;
        demoSeedBusy = true;
        demoActionError = "";
        try {
            const firstDocId = await onSeedDemoContacts();
            await refresh();
            if (firstDocId && onOpenGraphPerson) onOpenGraphPerson(firstDocId);
        } catch (error) {
            demoActionError = text("demoPeopleSeedFailed", "创建虚拟人脉失败：{error}", { error: error instanceof Error ? error.message : String(error) });
        } finally {
            demoSeedBusy = false;
        }
    }

    async function handleClearDemoContacts(): Promise<void> {
        if (!onClearDemoContacts || demoClearBusy) return;
        demoClearBusy = true;
        demoActionError = "";
        try {
            const warnings = await onClearDemoContacts();
            await refresh();
            if (Array.isArray(warnings) && warnings.length > 0) {
                demoActionError = text("demoPeopleClearPartial", "已解除虚拟人脉显示，但部分文档清理未完成：{details}", { details: warnings.join("；") });
            }
        } catch (error) {
            demoActionError = text("demoPeopleClearFailed", "清除虚拟人脉失败：{error}", { error: error instanceof Error ? error.message : String(error) });
        } finally {
            demoClearBusy = false;
        }
    }

    function openAddWithName(name: string) {
        const text = name.trim();
        if (!text) {
            addPersonInitial = emptyDraft();
            adding = true;
            return;
        }
        const quickDraft = buildDraftFromQuickInput(text);
        addPersonInitial = {
            ...emptyDraft(),
            name: quickDraft.name,
            phone: quickDraft.phone,
            email: quickDraft.email,
            wechat: quickDraft.wechat,
            website: quickDraft.website,
            birthday: quickDraft.birthday,
            group: quickDraft.group,
            tags: quickDraft.tags,
        };
        adding = true;
    }

    let ignoredDuplicatePairKeys = $state<string[]>(loadDuplicateIgnoredPairKeys());
    const allDuplicatePairs: DuplicatePair[] = $derived(findDuplicatePairs(people));
    const duplicatePairs: DuplicatePair[] = $derived(filterIgnoredDuplicatePairs(allDuplicatePairs, ignoredDuplicatePairKeys));
    const duplicatePairsCapped = $derived(allDuplicatePairs.length >= DUPLICATE_PAIRS_LIMIT);

    function ignoreDuplicatePair(pair: DuplicatePair): void {
        ignoredDuplicatePairKeys = addIgnoredDuplicatePair(ignoredDuplicatePairKeys, pair);
    }

    function restoreIgnoredDuplicatePairs(): void {
        ignoredDuplicatePairKeys = clearIgnoredDuplicatePairs();
    }
    // svelte-ignore state_referenced_locally
    let sortMode: PeopleSortMode = $state(initialSort);
    let recent: Record<string, { occurredAt: number; localDate: string; count?: number }> = $state({});
    let recentGeneration = 0;
    let recentError = $state("");
    let recentState = $state<"loading" | "ready" | "error">("loading");
    const recentFilterRequested = $derived(Boolean(extraFilter.recentFrom || extraFilter.recentTo || extraFilter.neverContacted));
    const recentFiltersPaused = $derived(recentFilterRequested && recentState !== "ready");
    // svelte-ignore state_referenced_locally
    let viewMode: "cards" | "table" | "map" = $state(preferences.peopleView === "table" ? "table" : "cards");
    // svelte-ignore state_referenced_locally
    let tableColumns: PeopleTableColumn[] = $state(normalizeTableColumns(preferences.tableColumns));
    // 连续切换期间父层 props 可能仍是旧 revision；本地意图作为下一次操作的基线，
    // 等持久化响应回来后再由 preferences effect 对齐，避免“切回原值”被旧快照吞掉。
    // svelte-ignore state_referenced_locally
    const prefSync = new PeoplePreferenceSync(preferences);
    // svelte-ignore state_referenced_locally
    let pinStarredFirst: boolean = $state(Boolean(preferences.pinStarredFirst));
    let pendingSettledSeq = $state(0);
    let prefError = $state("");
    let colMenuOpen = $state(false);
    const lastDaysAgoByDocId = $derived.by(() => {
        const map = new Map<string, number>();
        const nowMs = Date.now();
        for (const [docId, rec] of Object.entries(recent)) {
            if (rec?.occurredAt) {
                map.set(docId, Math.max(0, Math.floor((nowMs - rec.occurredAt) / 86400000)));
            }
        }
        return map;
    });
    const columnLabels: Record<PeopleTableColumn, { labelKey: string; fallback: string }> = {
        group: { labelKey: "peopleGroup", fallback: "分组" },
        phone: { labelKey: "peoplePhone", fallback: "电话" },
        wechat: { labelKey: "peopleWechat", fallback: "微信" },
        birthday: { labelKey: "peopleBirthday", fallback: "生日" },
        recent: { labelKey: "peopleRecent", fallback: "最近互动" },
        tags: { labelKey: "peopleTags", fallback: "标签" },
        org: { labelKey: "peopleColumnOrg", fallback: "单位" },
        school: { labelKey: "peopleColumnSchool", fallback: "学校" },
        relationship: { labelKey: "peopleColumnRelationship", fallback: "与我的关系" },
    };
    const columnLabel = (key: PeopleTableColumn) => text(columnLabels[key].labelKey, columnLabels[key].fallback);

    // 外部偏好更新（设置页保存/恢复默认）时同步本地显示
    $effect(() => {
        const { confirmed, pinToApply, viewModeToApply, hasFailedPatch } = prefSync.receiveConfirmed(preferences);
        tableColumns = normalizeTableColumns(confirmed.tableColumns);
        if (pinToApply !== null) pinStarredFirst = pinToApply;
        if (viewModeToApply !== null && viewMode !== "map") {
            viewMode = viewModeToApply;
        }
        if (!hasFailedPatch && !prefSync.hasPendingSort() && !prefSync.hasPendingPin() && !prefSync.hasPendingViewMode() && prefError) {
            prefError = "";
        }
    });

    // svelte-ignore state_referenced_locally
    let appliedInitialSort: PeopleSortMode = $state(initialSort);
    // 设置页修改“联系人默认排序”后，已打开的联系人页也应立即跟随。
    // 已应用的保存视图或首页深链排序拥有更具体的意图，保留它们直到用户清除。
    $effect(() => {
        void pendingSettledSeq;
        const nextSort = initialSort;
        if (nextSort === appliedInitialSort) return;
        if (prefSync.hasPendingSort()) return;
        appliedInitialSort = nextSort;
        if (currentViewId || focusLabel) return;
        sortMode = nextSort;
    });

    async function persistStagedPreference(staged: { request: number; next: ViewPreferences; baseline: ViewPreferences }): Promise<boolean> {
        prefError = "";
        try {
            const saved = await onPreferencesChange(staged.next, staged.baseline);
            prefSync.settleSuccess(staged.request, saved);
            return true;
        } catch (error) {
            prefSync.settleFailure(staged.request, staged.next);
            prefError = prefSync.hasFailedPatch() ? requestErrorMessage(error) : "";
            return false;
        } finally {
            pendingSettledSeq += 1;
        }
    }

    function handleSortSelectChange(nextSort: PeopleSortMode) {
        sortMode = nextSort;
        visibleCount = PAGE_SIZE;
        if (shouldPersistManualSortChange({
            nextSort,
            currentDefaultSort: prefSync.getIntent().peopleSort,
            hasDeepLinkOverride: Boolean(focusLabel),
        })) {
            const staged = prefSync.stagePatch({ peopleSort: nextSort });
            void persistStagedPreference(staged);
        }
    }

    function togglePinStarredFirst() {
        const next = !pinStarredFirst;
        pinStarredFirst = next;
        const staged = prefSync.stagePatch({ pinStarredFirst: next });
        void persistStagedPreference(staged);
    }

    function setViewMode(mode: "cards" | "table" | "map") {
        if (viewMode === mode) return;
        viewMode = mode;
        virtualScrollTop = 0;
        if (peopleListElement) peopleListElement.scrollTop = 0;
        if (mode === "map") return;
        const staged = prefSync.stagePatch({ peopleView: mode === "table" ? "table" : "card" });
        void persistStagedPreference(staged);
    }

    function toggleColumn(key: PeopleTableColumn, visible: boolean) {
        const next = visible
            ? [...tableColumns, key]
            : tableColumns.filter((column) => column !== key);
        tableColumns = normalizeTableColumns(next);
        const staged = prefSync.stagePatch({ tableColumns: [...tableColumns] });
        void persistStagedPreference(staged);
    }

    function moveColumn(key: PeopleTableColumn, offset: -1 | 1) {
        const index = tableColumns.indexOf(key);
        const target = index + offset;
        if (index < 0 || target < 0 || target >= tableColumns.length) return;
        const next = [...tableColumns];
        next.splice(index, 1);
        next.splice(target, 0, key);
        tableColumns = next;
        const staged = prefSync.stagePatch({ tableColumns: [...tableColumns] });
        void persistStagedPreference(staged);
    }

    function resetDisplayPreferences() {
        viewMode = "cards";
        tableColumns = [...DEFAULT_VIEW_PREFERENCES.tableColumns];
        colMenuOpen = false;
        const staged = prefSync.stagePatch({
            peopleView: DEFAULT_VIEW_PREFERENCES.peopleView,
            tableColumns: [...DEFAULT_VIEW_PREFERENCES.tableColumns],
        });
        void persistStagedPreference(staged);
    }

    // 列设置浮层：fixed 定位原语（B02）——absolute 面板会被滚动祖先裁剪，宿主菜单同样用 fixed
    $effect(() => {
        const wrap = colMenuWrap;
        const panel = colMenuPanel;
        if (!colMenuOpen || !wrap || !panel) return;
        // 移动端软键盘会触发 resize/scroll；列设置内虽然没有文本框，
        // 但它可能与筛选抽屉共存，统一保持浮层并重新定位，避免视口变化误关闭。
        return attachPopover(panel, wrap, () => (colMenuOpen = false), isMobile ? {
            closeOnScroll: false,
            closeOnResize: false,
        } : undefined);
    });
    let adding: boolean = $state(false);
    let importing: boolean = $state(false);
    let vcarding: boolean = $state(false);
    // C03 串行补录：对当前筛选列表逐个补缺失字段
    let completing: boolean = $state(false);
    let completionPeople: ContactSummary[] = $state([]);
    // B09-1：移动端「筛选与整理」底部弹层
    let mobileSheetOpen: boolean = $state(false);
    let mobileSheetTrigger: HTMLButtonElement | null = $state(null);
    let mobileSheetCloseButton: HTMLButtonElement | null = $state(null);
    let mobileSheetPanel: HTMLDivElement | null = $state(null);
    const mobileSheetTitleId = "lvct-people-mobile-tools-title";

    function focusableMobileSheetElements(): HTMLElement[] {
        return mobileSheetPanel ? getFocusableElements(mobileSheetPanel) : [];
    }

    function openMobileSheet() {
        mobileSheetOpen = true;
        void tick().then(() => mobileSheetCloseButton?.focus());
    }

    function closeMobileSheet(restoreFocus = true) {
        mobileSheetOpen = false;
        if (restoreFocus) void tick().then(() => mobileSheetTrigger?.focus());
    }

    function handleMobileSheetKeydown(event: KeyboardEvent) {
        if (isImeComposing(event)) return;
        if (event.key === "Escape") {
            // 更多筛选、视图和列设置是挂在底部弹层里的独立浮层。
            // 先让最内层浮层的全局处理器收起自身，避免一次 Esc 把外层也带走。
            if (document.querySelector(".lvct-people__moremenu, .lvct-people__viewsmenu, .lvct-people__colmenu")) return;
            event.preventDefault();
            closeMobileSheet();
            return;
        }
        if (event.key !== "Tab") return;
        const items = focusableMobileSheetElements();
        if (items.length === 0) {
            event.preventDefault();
            mobileSheetPanel?.focus();
            return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        if (!mobileSheetPanel?.contains(document.activeElement)) {
            event.preventDefault();
            first.focus();
        } else if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }
    let batchOpen: boolean = $state(false);
    let batchBusy: boolean = $state(false);
    let exportingSelected: boolean = $state(false);
    let batchError: string = $state("");
    let batchGroup: string = $state(GROUP_KEEP_OPTION);
    let batchGroupValid = $state(true);
    let batchTagsText: string = $state("");
    let batchFailedFieldsByItem: Record<string, readonly WritableContactField[]> = $state({});
    let batchTargets: ContactSummary[] = $state([]);
    let batchFromFiltered = $state(false);
    let batchNeedsRecent = $state(false);
    let batchConfirmed = $state(false);
    const batchScopePending = $derived(batchFromFiltered && !batchConfirmed && filteredScopePending(batchNeedsRecent));
    let batchAnchor = $state("");
    let batchHiddenCount = $state(0);
    let includeHidden = $state(false);
    let batchResult = $state("");
    let batchResultElement: HTMLElement | undefined = $state();
    let batchStageModalOpen = $state(false);
    let batchCadenceOpen = $state(false);
    let batchCadenceBusy = $state(false);
    let batchCadenceChoice = $state<"7" | "14" | "30" | "90" | "pause" | "clear">("30");
    let batchCadenceError = $state("");
    let batchOrgOpen = $state(false);
    let batchOrgBusy = $state(false);
    let batchOrgLoading = $state(false);
    let batchOrgError = $state("");
    let batchOrgResult = $state("");
    let batchOrgCandidates: Array<{ docId: string; name: string; archived?: boolean }> = $state([]);
    let batchOrgDocId = $state("");
    let batchOrgFailed: Array<{ person: ContactSummary; message: string }> = $state([]);
    let batchOrgTargets: ContactSummary[] = $state([]);
    let batchOrgFromFiltered = $state(false);
    let batchOrgNeedsRecent = $state(false);
    let batchOrgScopeLabel = $state("");
    let batchOrgAnchor = $state("");
    let batchOrgHiddenCount = $state(0);
    let batchOrgIncludeHidden = $state(false);
    let batchOrgIntent: { docId: string; name: string } | null = $state(null);
    const batchOrgScopePending = $derived(batchOrgFromFiltered && !batchOrgIntent && filteredScopePending(batchOrgNeedsRecent));
    let batchOrgDirectoryVerified = $state(false);
    let batchOrgReadGeneration = 0;
    const batchOrgTargetAvailable = $derived(batchOrgDirectoryVerified
        && batchOrgCandidates.some((candidate) => candidate.docId === (batchOrgIntent?.docId ?? batchOrgDocId) && !candidate.archived));
    let batchOrgResultElement: HTMLElement | undefined = $state();
    let peopleAlive = true;
    let rosterAbortController: AbortController | undefined;
    let tablePrivacyRevealedIds = $state<Record<string, boolean>>({});
    const tablePrivacyTimers = new Map<string, ReturnType<typeof setTimeout>>();

    /** 表格隐私盾：点击某行脱敏单元格，仅该行临时显形 5 秒 */
    function revealTablePrivacy(event: Event, docId: string): void {
        event.stopPropagation();
        tablePrivacyRevealedIds = { ...tablePrivacyRevealedIds, [docId]: true };
        const previous = tablePrivacyTimers.get(docId);
        if (previous) clearTimeout(previous);
        tablePrivacyTimers.set(docId, setTimeout(() => {
            const next = { ...tablePrivacyRevealedIds };
            delete next[docId];
            tablePrivacyRevealedIds = next;
            tablePrivacyTimers.delete(docId);
        }, 5000));
    }

    onDestroy(() => {
        peopleAlive = false;
        for (const timer of tablePrivacyTimers.values()) clearTimeout(timer);
        tablePrivacyTimers.clear();
        searchDebouncer.dispose();
        cancelContactFocus();
        refreshGeneration += 1;
        recentGeneration += 1;
        rosterLoadGeneration += 1;
        rosterAbortController?.abort();
        rosterAbortController = undefined;
        cardResizeObserver?.disconnect();
        cardResizeObserver = undefined;
        observedCards.clear();
        if (copiedMdTableTimer) clearTimeout(copiedMdTableTimer);
    });
    const guardedClose = useCloseGuard({
        busy: () => batchBusy || batchCadenceBusy || exportingSelected,
        dirty: () => batchOpen && (batchGroup !== GROUP_KEEP_OPTION || !!batchTagsText.trim()),
        changes: () => [text("guardBatchDraft", "")],
    });
    function closeBatch() {
        void guardedClose(() => {
            batchOpen = false;
            batchGroup = GROUP_KEEP_OPTION;
            batchGroupValid = true;
            batchTagsText = "";
        });
    }
    let selectedIds: string[] = $state([]);
    let selectedScope = $state<"manual" | "page" | "filtered">("manual");
    let selectedFilteredNeedsRecent = $state(false);
    const pendingScopeMessage = "筛选范围待核实；原名单已保留。请等名册与相关资料读取成功后再继续，或取消后手工明确选择联系人。";
    function filteredScopePending(needsRecent: boolean): boolean {
        return !rosterComplete || queryProjectionIncomplete || needsRecent && recentState !== "ready";
    }
    let batchScopeLabel = $state("");
    const selectionScopeLabel = $derived(selectedScope === "page" ? "当前页" : selectedScope === "filtered" ? "全部筛选" : "手动选中");
    // svelte-ignore state_referenced_locally
    let visibleCount: number = $state(isMobile ? 50 : PAGE_SIZE);
    let rosterTotal: number = $state(0);
    let rosterPage: number = $state(0);
    let rosterHasMore: boolean = $state(false);
    let rosterLoadingMore: boolean = $state(false);
    // 首页数据到达后仍可能在后台读取后续页；返回详情焦点必须等待整轮刷新
    // 完成，否则旧排序中的入口会过早被判定为已恢复，迟到的新排序无法再展开目标页。
    let rosterRefreshing: boolean = $state(false);
    let rosterLoadError: string = $state("");
    let rosterLoadGeneration = 0;
    let rosterVerified = $state(false);
    let rosterPageSize = PAGE_SIZE;
    let rosterTotalKnown = false;
    let rosterProjection: ReturnType<typeof createContactListProjection> | undefined;
    const AUTO_ROSTER_PAGE_LIMIT = 10;
    const rosterComplete = $derived(rosterVerified && !loading && !refreshQueued && !rosterRefreshing
        && !rosterHasMore && !rosterLoadError && !errorText);
    const queryProjectionIncomplete = $derived(people.some((person) =>
        (!!searchText.trim() && (person.aliasProfile?.state === "unknown"
            || person.profile?.affiliations.state === "unknown" || person.profile?.relationship.state === "unknown"))
        || (!!(extraFilter.workQuery?.trim() || extraFilter.educationQuery?.trim()) && person.profile?.affiliations.state === "unknown")
        || (!!extraFilter.relationshipLabel?.trim() && person.profile?.relationship.state === "unknown")));
    const selectionScopePending = $derived(selectedScope === "filtered" && filteredScopePending(selectedFilteredNeedsRecent));
    const allFilteredScopeReady = $derived(rosterComplete && !queryProjectionIncomplete && !recentFiltersPaused);


    /**
     * 长联系人列表只保留视口附近的 DOM。600 条以内继续使用原有完整渲染，
     * 避免小列表引入滚动估算；超过阈值后，数据仍完整保留在内存中，选择、
     * 筛选和批量操作的语义不变，只减少离屏卡片/行的挂载数量。
     */
    const VIRTUAL_LIST_THRESHOLD = 600;
    const VIRTUAL_OVERSCAN_ROWS = 3;
    const CARD_ROW_ESTIMATE = 202;
    const TABLE_ROW_ESTIMATE = 48;
    const VIRTUAL_ROW_GAP = 12;
    let peopleListElement: HTMLDivElement | null = $state(null);
    let virtualScrollTop = $state(0);
    let virtualViewportHeight = $state(0);
    let virtualViewportWidth = $state(0);
    let virtualFrame: number | undefined;
    let cardMeasureRevision = $state(0);
    const cardMeasurements = new Map<string, { width: number; height: number }>();
    let cardResizeObserver: ResizeObserver | undefined;
    const observedCards = new Set<HTMLElement>();

    function updateVirtualViewport(): void {
        if (!peopleListElement) return;
        const element = peopleListElement;
        if (virtualFrame !== undefined) return;
        virtualFrame = requestAnimationFrame(() => {
            virtualFrame = undefined;
            if (!element.isConnected) return;
            if (element !== peopleListElement) return;
            const active = document.activeElement;
            const focusedItem = active instanceof HTMLElement ? active.closest<HTMLElement>("[data-person-item-id]") : null;
            if (focusedItem && element.contains(focusedItem) && visible.length > VIRTUAL_LIST_THRESHOLD) {
                const index = letterFiltered.findIndex((person) => person.itemId === focusedItem.dataset.personItemId);
                const height = element.clientHeight;
                const range = currentVirtualRange(element.scrollTop, height);
                const start = range.start * virtualColumnCount;
                const end = Math.min(visible.length, range.end * virtualColumnCount);
                if (index >= 0 && (index < start || index >= end)) element.focus({ preventScroll: true });
            }
            virtualScrollTop = element.scrollTop;
            virtualViewportHeight = element.clientHeight;
            virtualViewportWidth = element.clientWidth;
        });
    }

    function handlePeopleListScroll(): void {
        updateVirtualViewport();
    }

    $effect(() => {
        const element = peopleListElement;
        if (!element) return;
        updateVirtualViewport();
        element.addEventListener("scroll", handlePeopleListScroll, { passive: true });
        const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(updateVirtualViewport);
        observer?.observe(element);
        return () => {
            element.removeEventListener("scroll", handlePeopleListScroll);
            observer?.disconnect();
            if (virtualFrame !== undefined) {
                cancelAnimationFrame(virtualFrame);
                virtualFrame = undefined;
            }
        };
    });

    const groups = $derived.by(() => {
        const set = new Set<string>();
        for (const person of people) {
            if (person.group) set.add(person.group);
        }
        return [...set].sort();
    });
    $effect(() => { onGroupsChange?.([...groups]); });
    const tags = $derived([...new Set(people.flatMap((person) => person.tags))].sort((a, b) => a.localeCompare(b, "zh-CN")));
    const occupationUsage = $derived(collectOccupationUsage(people));
    const TAG_PREVIEW_LIMIT = 10;
    let tagsExpanded = $state(false);
    const previewTags = $derived.by(() => {
        if (tags.length <= TAG_PREVIEW_LIMIT || tagsExpanded) return tags;
        const base = tags.slice(0, TAG_PREVIEW_LIMIT);
        const activeExtras = tagFilter.filter((t) => tags.includes(t) && !base.includes(t));
        return [...base, ...activeExtras];
    });
    const groupedTags = $derived.by(() => {
        const regionTags: string[] = [];
        const roleDomainTags: string[] = [];
        const interestTags: string[] = [];
        const roleDomainRegex = /总监|经理|合伙人|顾问|律师|博导|教授|校友|室友|至亲|主理|投资|创投|架构|算法|生态|开发|大咖|维护|体验|增长|基础设施|科研|合规/;
        for (const tag of tags) {
            if (extractCityFromTag(tag)) {
                regionTags.push(tag);
            } else if (roleDomainRegex.test(tag)) {
                roleDomainTags.push(tag);
            } else {
                interestTags.push(tag);
            }
        }
        const groupsList: Array<{ key: string; label: string; items: string[] }> = [];
        if (regionTags.length > 0) groupsList.push({ key: "region", label: "📍 城市地区", items: regionTags });
        if (roleDomainTags.length > 0) groupsList.push({ key: "role", label: "💼 身份与领域", items: roleDomainTags });
        if (interestTags.length > 0) groupsList.push({ key: "interest", label: "✨ 兴趣与特征", items: interestTags });
        return groupsList;
    });

    const searchSplit = $derived(splitContactSearchResults(people, searchText, groupFilter));
    const relatedOnlyNeighbors = $derived(searchSplit.relatedOnly);
    // 名册区域筛选 → 地图聚焦闭环：常住/地区模式聚焦该城并回到智能视角；籍贯模式聚焦该城并切到籍贯视角。
    const mapFocusCity = $derived(extraFilter.region?.trim() ?? "");
    const mapFocusPerspective = $derived<"smart" | "hometown">(extraFilter.regionMode === "hometown" ? "hometown" : "smart");
    const filtered = $derived.by(() => {
        const focus = new Set(focusIds);
        const isOrgFocus = focusLabel.startsWith("组织 · ");
        const orgFocusName = isOrgFocus ? focusLabel.slice(5).trim().toLowerCase() : "";
        const isCityFocus = focusLabel.startsWith("城市 · ");
        const targetCity = isCityFocus ? focusLabel.slice(5).trim().toLowerCase() : "";
        const isNameFocus = focusLabel.startsWith("最常联系 · ") || focusLabel.startsWith("图谱定位 · ");
        const targetName = isNameFocus ? focusLabel.slice(focusLabel.indexOf(" · ") + 3).trim().toLowerCase() : "";
        const result = searchSplit.direct
            .filter((person) => {
                if (!focusLabel) return true;
                if (focus.has(person.itemId)) return true;
                if (isOrgFocus && orgFocusName) {
                    const lwMatch = Boolean(person.lightweightOrgs?.some((o) => o.company.toLowerCase().includes(orgFocusName)));
                    if (lwMatch) return true;
                    if (!person.profile || person.profile.affiliations.state !== "known") return false;
                    const affs = person.profile.affiliations.value;
                    const allAffs = [...(affs.family ?? []), ...(affs.work ?? []), ...(affs.education ?? []), ...(affs.unspecified ?? [])];
                    return allAffs.some((a) => (a.orgName || "").toLowerCase().includes(orgFocusName));
                }
                if (isCityFocus && targetCity) {
                    const reg = extractNormalizedRegion(person);
                    if (targetCity === "未填写" || targetCity === "未知") {
                        return !reg.city || reg.city === "未知" || reg.city === "未填写";
                    }
                    return (reg.city && reg.city.toLowerCase().includes(targetCity)) ||
                           (reg.province && reg.province.toLowerCase().includes(targetCity));
                }
                if (isNameFocus && targetName) {
                    return person.name.toLowerCase() === targetName;
                }
                return false;
            })
            .filter((person) => !filterStarredOnly || isPersonStarred(preferences, person.docId))
            .filter((person) => matchTags(person, tagFilter, extraFilter.tagMatch));
        // 最近互动尚未核实时，不能把空快照解释成“从未联系”；暂时暂停受影响条件，
        // 保留联系人列表和其它筛选，待用户重试成功后再恢复条件。
        const recentSafeFilter = recentState !== "ready"
            ? { ...extraFilter, recentFrom: "", recentTo: "", neverContacted: false, heatLevel: "" as const }
            : extraFilter;
        const final = applyPeopleFilters(result, recentState !== "ready" ? {} : recent, recentSafeFilter, lifecycleStages, cadences, { defaultCadenceDays: preferences.staleThresholdDays });
        const sorted = sortPeopleList(final, {
            sortMode,
            recent,
            recentReady: recentState === "ready",
            cadences,
            defaultCadenceDays: preferences.staleThresholdDays,
            starredDocIds: preferences.starredDocIds,
            pinStarredFirst,
        });
        if (!searchText.trim()) return sorted;
        const nameHits: ContactSummary[] = [];
        const otherHits: ContactSummary[] = [];
        for (const p of sorted) (matchesContactName(p, searchText) ? nameHits : otherHits).push(p);
        return [...nameHits, ...otherHits];
    });
    const alphabetData = $derived(groupPeopleByAlphabet(people));
    const letterFiltered = $derived(activeLetterFilter ? filtered.filter((person) => getPersonNameInitial(person.name) === activeLetterFilter) : filtered);
    const visible = $derived(letterFiltered.slice(0, visibleCount));
    const virtualized = $derived(visible.length > VIRTUAL_LIST_THRESHOLD);
    const virtualRowSize = $derived(viewMode === "table" ? TABLE_ROW_ESTIMATE : CARD_ROW_ESTIMATE);
    const virtualColumnCount = $derived(viewMode === "table"
        ? 1
        : Math.max(1, Math.floor((virtualViewportWidth + VIRTUAL_ROW_GAP) / (270 + VIRTUAL_ROW_GAP))));
    const virtualCardWidth = $derived(virtualColumnCount > 0
        ? Math.max(0, (virtualViewportWidth - VIRTUAL_ROW_GAP * (virtualColumnCount - 1)) / virtualColumnCount)
        : 0);
    const virtualCardEstimate = $derived.by(() => {
        cardMeasureRevision;
        const measuredRows: number[] = [];
        if (virtualCardWidth > 0) {
            for (let start = 0; start < visible.length; start += virtualColumnCount) {
                let rowHeight = 0;
                let complete = true;
                for (const person of visible.slice(start, start + virtualColumnCount)) {
                    const measurement = cardMeasurements.get(person.itemId);
                    if (!measurement || Math.abs(measurement.width - virtualCardWidth) >= 2) {
                        complete = false;
                        break;
                    }
                    rowHeight = Math.max(rowHeight, measurement.height);
                }
                if (complete) measuredRows.push(rowHeight);
            }
        }
        // Estimate with complete row maxima, so desktop multi-column rows and the
        // mobile single-column layout both track their own measured content density.
        return Math.max(120, Math.min(420, estimateVirtualHeight(measuredRows, CARD_ROW_ESTIMATE)));
    });
    const cardVirtualRows = $derived.by(() => {
        cardMeasureRevision;
        return buildVirtualRows(visible, virtualColumnCount, (person) => person.itemId,
            (itemId) => {
                const measurement = cardMeasurements.get(itemId);
                return measurement && virtualCardWidth > 0 && Math.abs(measurement.width - virtualCardWidth) < 2
                    ? measurement.height : undefined;
            }, virtualCardEstimate, VIRTUAL_ROW_GAP);
    });
    const tableVirtualRows = $derived.by(() => buildVirtualRows(visible, 1, (person) => person.itemId,
        () => TABLE_ROW_ESTIMATE, TABLE_ROW_ESTIMATE, 0));
    const virtualRows = $derived(viewMode === "cards" ? cardVirtualRows : tableVirtualRows);
    const currentVirtualRange = (scrollTop: number, viewportHeight: number) => virtualized
        ? virtualRowRange(virtualRows.offsets, scrollTop, viewportHeight, VIRTUAL_OVERSCAN_ROWS, virtualRowSize * 4)
        : { start: 0, end: virtualRows.rows.length };
    const virtualStartRow = $derived(virtualized ? currentVirtualRange(virtualScrollTop, virtualViewportHeight).start : 0);
    const virtualEndRow = $derived(virtualized ? currentVirtualRange(virtualScrollTop, virtualViewportHeight).end : 0);
    const virtualStartIndex = $derived(virtualized ? virtualStartRow * virtualColumnCount : 0);
    const virtualEndIndex = $derived(virtualized ? Math.min(visible.length, virtualEndRow * virtualColumnCount) : visible.length);
    const renderedVisible = $derived(virtualized ? visible.slice(virtualStartIndex, virtualEndIndex) : visible);
    const virtualTopSpacer = $derived(virtualized
        ? Math.max(0, (virtualRows.offsets[virtualStartRow] ?? 0) - (viewMode === "cards" && virtualStartRow > 0 ? VIRTUAL_ROW_GAP : 0))
        : 0);
    const virtualBottomSpacer = $derived(virtualized
        ? Math.max(0, virtualRows.totalHeight - (virtualRows.offsets[virtualEndRow] ?? virtualRows.totalHeight)
            - (viewMode === "cards" && virtualEndRow < virtualRows.rows.length ? VIRTUAL_ROW_GAP : 0))
        : 0);

    function readCardMeasurement(element: Element): { id: string; width: number; height: number } | null {
        if (!(element instanceof HTMLElement)) return null;
        const id = element.dataset.personItemId;
        if (!id || !element.isConnected) return null;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 ? { id, width: rect.width, height: rect.height } : null;
    }

    function applyCardMeasurements(entries: readonly Pick<ResizeObserverEntry, "target">[]): void {
        const element = peopleListElement;
        if (!element || viewMode !== "cards" || !virtualized) return;
        const prior = cardVirtualRows;
        const anchorScrollTop = element.scrollTop;
        const wasAtBottom = element.scrollTop + element.clientHeight >= element.scrollHeight - 2;
        const priorAnchorRow = virtualRowAtOffset(prior.offsets, element.scrollTop);
        const anchorId = prior.rows[priorAnchorRow]?.items[0]?.itemId;
        const offsetInAnchor = element.scrollTop - (prior.offsets[priorAnchorRow] ?? 0);
        let changed = false;
        for (const entry of entries) {
            const measurement = readCardMeasurement(entry.target);
            if (!measurement) continue;
            const old = cardMeasurements.get(measurement.id);
            if (!old || Math.abs(old.width - measurement.width) >= 1 || Math.abs(old.height - measurement.height) >= 1) {
                cardMeasurements.set(measurement.id, { width: measurement.width, height: measurement.height });
                changed = true;
            }
        }
        if (!changed) return;
        cardMeasureRevision += 1;
        // Keep the same stable row at the same intra-row offset when measured rows above
        // the viewport change the spacer height (long wrapped profile text is common here).
        if (anchorId) {
            void tick().then(() => requestAnimationFrame(() => {
                if (element !== peopleListElement || !element.isConnected) return;
                // A user may scroll before this measurement batch reaches the next frame.
                // Never let a stale anchor move their newer position.
                if (Math.abs(element.scrollTop - anchorScrollTop) > 1) return;
                if (wasAtBottom) {
                    // Measurements of the final rows can grow the scroll height. Preserve
                    // the user's intent to stay at the end instead of leaving the viewport
                    // stranded above the last contacts.
                    element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
                    updateVirtualViewport();
                    return;
                }
                const row = cardVirtualRows.rows.findIndex((candidate) => candidate.items.some((person) => person.itemId === anchorId));
                if (row < 0) return;
                element.scrollTop = Math.max(0, (cardVirtualRows.offsets[row] ?? 0) + offsetInAnchor);
                updateVirtualViewport();
            }));
        }
    }

    // Observe only the rendered cards. The observer follows the list container lifetime;
    // the diff below avoids recreating it on every scroll-window update.
    $effect(() => {
        const element = peopleListElement;
        if (!element || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver((entries) => applyCardMeasurements(entries));
        cardResizeObserver = observer;
        return () => {
            observer.disconnect();
            if (cardResizeObserver === observer) cardResizeObserver = undefined;
            observedCards.clear();
        };
    });

    $effect(() => {
        renderedVisible;
        const element = peopleListElement;
        const observer = cardResizeObserver;
        if (!element || !observer) return;
        const cards = viewMode === "cards" && virtualized
            ? [...element.querySelectorAll<HTMLElement>(".lvct-person-card[data-person-item-id]")]
            : [];
        const current = new Set(cards);
        for (const previous of observedCards) {
            if (!current.has(previous)) {
                observer.unobserve(previous);
                observedCards.delete(previous);
            }
        }
        for (const card of cards) {
            if (observedCards.has(card)) continue;
            observedCards.add(card);
            observer.observe(card);
        }
    });

    $effect(() => {
        const currentIds = new Set(people.map((person) => person.itemId));
        let changed = false;
        for (const id of cardMeasurements.keys()) {
            if (!currentIds.has(id)) {
                cardMeasurements.delete(id);
                changed = true;
            }
        }
        if (changed) cardMeasureRevision += 1;
    });

    let previousFilterSignature = "";
    $effect(() => {
        const signature = JSON.stringify([searchText, groupFilter, tagFilter, extraFilter, focusIds, focusLabel, sortMode, pinStarredFirst, currentViewId]);
        if (previousFilterSignature && signature !== previousFilterSignature) {
            if (peopleListElement) peopleListElement.scrollTop = 0;
            virtualScrollTop = 0;
        }
        previousFilterSignature = signature;
    });

    let previousColumnCount = 0;
    $effect(() => {
        const columns = virtualColumnCount;
        if (previousColumnCount > 0 && columns !== previousColumnCount) {
            if (peopleListElement) peopleListElement.scrollTop = 0;
            virtualScrollTop = 0;
        }
        previousColumnCount = columns;
    });
    $effect(() => { onOrderChange?.(filtered); });

    $effect(() => {
        const request = focusRequest;
        if (!request || refreshQueued || loading || rosterRefreshing || !peopleElement) return;
        // 这些依赖在名册、筛选或视图变化提交后重新查找当前入口。
        visible;
        viewMode;
        const active = document.activeElement;
        if (active instanceof HTMLElement && active.isConnected && active !== document.body && active !== request.previousActive) {
            // 等待读取时用户已聚焦其他控件或新窗口，保留其新的操作位置。
            focusRequest = null;
            request.resolve("cancelled");
            return;
        }
        const index = letterFiltered.findIndex((person) => person.itemId === request.itemId);
        if (index >= visibleCount) {
            // 编辑或互动可能改变排序位置，先展示新的所在页，再恢复该入口。
            visibleCount = index + 1;
            return;
        }
        if (virtualized && (index < virtualStartIndex || index >= virtualEndIndex)) {
            const targetRow = Math.floor(index / virtualColumnCount);
            if (peopleListElement) {
                peopleListElement.scrollTop = viewMode === "cards"
                    ? cardVirtualRows.offsets[targetRow] ?? 0
                    : targetRow * virtualRowSize;
                virtualScrollTop = peopleListElement.scrollTop;
            }
            return;
        }
        const target = peopleElement.querySelector<HTMLElement>(`[data-person-item-id="${CSS.escape(request.itemId)}"]`);
        if (!target && rosterLoadingMore) return;
        focusRequest = null;
        target?.focus({ preventScroll: true });
        request.resolve(target && document.activeElement === target ? "restored" : "missing");
    });

    // 生效条件行（F03）：搜索/分组/标签与更多筛选的可视化，可单项清除
    let expandAllConditions = $state(false);
    type ConditionChip = { key: string; label: string };
    const conditionChips: ConditionChip[] = $derived.by(() => {
        const chips: ConditionChip[] = [];
        if (focusLabel.trim()) chips.push({ key: "focus", label: focusLabel.trim() });
        if (searchText.trim()) chips.push({ key: "search", label: `搜索「${searchText.trim()}」` });
        if (groupFilter) chips.push({ key: "group", label: `分组：${groupFilter}` });
        if (tagFilter.length > 0) chips.push({ key: "tags", label: `标签${extraFilter.tagMatch === "any" ? "（任一）" : ""}：${tagFilter.join(" / ")}` });
        if ((extraFilter.occupation?.length ?? 0) > 0) chips.push({ key: "occupation", label: `职业/技能${extraFilter.occupationMatch === "any" ? "（任一）" : ""}：${(extraFilter.occupation ?? []).join(" / ")}` });
        if (extraFilter.recentFrom || extraFilter.recentTo) chips.push({ key: "recentRange", label: `最近互动 ${extraFilter.recentFrom || "早期"} ~ ${extraFilter.recentTo || "至今"}${recentFiltersPaused ? "（已暂停）" : ""}` });
        if (extraFilter.neverContacted) chips.push({ key: "neverContacted", label: `从未联系${recentFiltersPaused ? "（已暂停）" : ""}` });
        if (extraFilter.profileGap) chips.push({ key: "profileGap", label: `资料：${PROFILE_GAPS.find((gap) => gap.key === extraFilter.profileGap)?.label ?? extraFilter.profileGap}` });
        if (extraFilter.workQuery?.trim()) chips.push({ key: "workQuery", label: `工作单位：${extraFilter.workQuery.trim()}` });
        if (extraFilter.educationQuery?.trim()) chips.push({ key: "educationQuery", label: `学校：${extraFilter.educationQuery.trim()}` });
        if (extraFilter.relationshipLabel?.trim()) chips.push({ key: "relationshipLabel", label: `与我的关系：${extraFilter.relationshipLabel.trim()}` });
        if (extraFilter.region?.trim()) chips.push({ key: "region", label: `${extraFilter.regionMode === "hometown" ? "籍贯/老家" : "地区/城市"}：${extraFilter.region.trim()}` });
        if (extraFilter.lifecycleStage) {
            const sMeta = LIFECYCLE_STAGES.find((s) => s.key === extraFilter.lifecycleStage);
            chips.push({ key: "lifecycleStage", label: `阶段：${sMeta ? `${sMeta.icon} ${sMeta.shortLabel}` : extraFilter.lifecycleStage}` });
        }
        if (extraFilter.heatLevel) {
            const hLabels: Record<string, string> = {
                hot: "🔥 温热",
                warm: "🍃 常温",
                cool: "🌬️ 微凉",
                cold: "❄️ 渐冻",
                unknown: "⚪ 从未联系",
                paused: "⏸️ 已暂停",
                overdue: "⌛ 待问候/逾期",
                cooling: "❄️ 渐冷人脉",
            };
            chips.push({ key: "heatLevel", label: `温度：${hLabels[extraFilter.heatLevel] || extraFilter.heatLevel}` });
        }
        return chips;
    });

    function clearCondition(key: string) {
        if (key === "focus") {
            onClearFocus?.();
            return;
        }
        if (key === "search") {
            searchInput = "";
            searchText = "";
            searchDebouncer.cancel();
            onExternalSearchCleared?.();
        }
        else if (key === "group") groupFilter = "";
        else if (key === "tags") tagFilter = [];
        else if (key === "occupation") extraFilter = { ...extraFilter, occupation: [], occupationMatch: "all" };
        else if (key === "recentRange") extraFilter = { ...extraFilter, recentFrom: "", recentTo: "" };
        else if (key === "neverContacted") extraFilter = { ...extraFilter, neverContacted: false };
        else if (key === "profileGap") extraFilter = { ...extraFilter, profileGap: "" };
        else if (key === "region") extraFilter = { ...extraFilter, region: "", regionMode: undefined };
        else if (["workQuery", "educationQuery", "relationshipLabel", "lifecycleStage", "heatLevel"].includes(key)) extraFilter = { ...extraFilter, [key]: "" };
        visibleCount = PAGE_SIZE;
    }

    function clearAllConditions() {
        searchInput = "";
        searchText = "";
        searchDebouncer.cancel();
        onExternalSearchCleared?.();
        groupFilter = "";
        tagFilter = [];
        activeLetterFilter = "";
        filterStarredOnly = false;
        extraFilter = { ...EMPTY_PEOPLE_FILTER };
        sortMode = initialSort;
        currentViewId = "";
        activeViewName = "";
        viewHint = "";
        visibleCount = PAGE_SIZE;
        onClearFocus?.();
    }

    /** E2：已保存视图芯片选中时直接显示 × 退出，离开视图并恢复默认列表条件。 */
    function exitSavedView() {
        searchInput = "";
        searchText = "";
        searchDebouncer.cancel();
        onExternalSearchCleared?.();
        groupFilter = "";
        tagFilter = [];
        activeLetterFilter = "";
        filterStarredOnly = false;
        extraFilter = { ...EMPTY_PEOPLE_FILTER };
        sortMode = initialSort;
        currentViewId = "";
        activeViewName = "";
        viewHint = "";
        visibleCount = PAGE_SIZE;
    }

    // 更多筛选浮层：fixed 定位原语（B02）——absolute 面板会被滚动祖先裁剪，宿主菜单同样用 fixed
    $effect(() => {
        const wrap = moreMenuWrap;
        const panel = moreMenuPanel;
        if (!moreOpen || !wrap || !panel) return;
        // 更多筛选包含文本和日期输入，移动端输入法打开时不能销毁当前草稿。
        return attachPopover(panel, wrap, () => (moreOpen = false), isMobile ? {
            closeOnScroll: false,
            closeOnResize: false,
        } : undefined);
    });

    // 视图浮层：fixed 定位原语（B02）——absolute 面板会被滚动祖先裁剪，宿主菜单同样用 fixed
    $effect(() => {
        const wrap = viewsMenuWrap;
        const panel = viewsMenuPanel;
        if (!viewsOpen || !wrap || !panel) return;
        // 视图菜单在移动筛选抽屉内复用，和其它移动浮层保持一致的视口变化行为。
        return attachPopover(panel, wrap, () => (viewsOpen = false), isMobile ? {
            closeOnScroll: false,
            closeOnResize: false,
        } : undefined);
    });

    $effect(() => {
        const wrap = toolsMenuWrap;
        const panel = toolsMenuPanel;
        if (!toolsOpen || !wrap || !panel) return;
        return attachPopover(panel, wrap, () => (toolsOpen = false));
    });

    // 外部偏好更新时同步本地视图列表
    $effect(() => {
        localViews = normalizeSavedViews(preferences.savedViews);
    });

    function currentQuery(): SavedViewQuery {
        return {
            search: searchText,
            group: groupFilter,
            tags: [...tagFilter],
            tagMatch: extraFilter.tagMatch,
            recentFrom: extraFilter.recentFrom,
            recentTo: extraFilter.recentTo,
            neverContacted: extraFilter.neverContacted,
            profileGap: extraFilter.profileGap,
            sort: sortMode,
            ...(extraFilter.workQuery?.trim() ? { workQuery: extraFilter.workQuery.trim() } : {}),
            ...(extraFilter.educationQuery?.trim() ? { educationQuery: extraFilter.educationQuery.trim() } : {}),
		            ...(extraFilter.relationshipLabel?.trim() ? { relationshipLabel: extraFilter.relationshipLabel.trim() } : {}),
		            ...(extraFilter.region?.trim() ? { region: extraFilter.region.trim() } : {}),
		            ...(extraFilter.occupation?.length ? { occupation: [...extraFilter.occupation], occupationMatch: extraFilter.occupationMatch ?? "all" as const } : {}),
		            ...(extraFilter.lifecycleStage ? { lifecycleStage: extraFilter.lifecycleStage } : {}),
		            ...(extraFilter.heatLevel ? { heatLevel: extraFilter.heatLevel } : {}),
		        };
		    }

		    // 条件漂移检测：当前条件与激活视图的规则不一致时，取消视图标记（人物变化时规则自动重新求值）
		    $effect(() => {
		        if (!currentViewId) return;
		        const view = localViews.find((item) => item.id === currentViewId);
		        if (!view) {
		            currentViewId = "";
		            activeViewName = "";
		            return;
		        }
		        if (JSON.stringify(currentQuery()) !== JSON.stringify(view.query)) {
		            currentViewId = "";
		            activeViewName = "";
		        }
		    });

		    function applyQueryToState(query: SavedViewQuery) {
		        searchInput = query.search;
		        searchText = query.search;
		        searchDebouncer.cancel();
		        groupFilter = query.group;
		        tagFilter = [...query.tags];
		        extraFilter = { ...extraFilter, tagMatch: query.tagMatch, recentFrom: query.recentFrom, recentTo: query.recentTo, neverContacted: query.neverContacted,
		            profileGap: query.profileGap ?? "",
		            workQuery: query.workQuery ?? "", educationQuery: query.educationQuery ?? "", relationshipLabel: query.relationshipLabel ?? "",
		            region: query.region ?? "", occupation: [...(query.occupation ?? [])], occupationMatch: query.occupationMatch ?? "all", lifecycleStage: query.lifecycleStage ?? "", heatLevel: query.heatLevel ?? "" };
        sortMode = query.sort;
        visibleCount = PAGE_SIZE;
    }

    function applySavedView(view: SavedView) {
        viewsOpen = false;
        currentViewId = view.id;
        activeViewName = view.name;
        applyQueryToState(view.query);
        const missing = missingTags(view.query, tags);
        viewHint = missing.length > 0 ? `视图「${view.name}」中的标签已失效：${missing.join("、")}（其余条件照常生效）` : "";
    }

    async function persistViews(next: SavedView[]) {
        const staged = prefSync.stagePatch({ savedViews: next });
        return persistStagedPreference(staged);
    }

    async function saveCurrentAsView() {
        const name = (await promptDialog({
            title: "保存视图",
            message: "视图名称（保存当前的搜索、分组、标签、更多筛选与排序）：",
            placeholder: "视图名称",
            confirmLabel: "保存",
        }) ?? "").trim();
        if (!name) {
            viewsOpen = false;
            return;
        }
        const existing = findSavedViewByName(localViews, name);
        if (!existing && localViews.length >= SAVED_VIEWS_LIMIT) {
            viewHint = `最多保存 ${SAVED_VIEWS_LIMIT} 个视图；请覆盖已有同名视图，或删除一个后再新增。`;
            return;
        }
        if (existing) {
            const confirmed = await confirmDialog({
                title: "覆盖已有视图",
                message: `已存在同名视图「${name}」，覆盖它吗？`,
                confirmLabel: "覆盖",
                cancelLabel: "取消",
            });
            if (!confirmed) return;
        }
        const nextView: SavedView = {
            id: existing?.id ?? `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            name,
            query: currentQuery(),
        };
        const nextViews = existing
            ? localViews.map((view) => (view.id === existing.id ? nextView : view))
            : [...localViews, nextView];
        if (!(await persistViews(nextViews))) return;
        localViews = normalizeSavedViews(nextViews);
        currentViewId = nextView.id;
        activeViewName = nextView.name;
        viewHint = "";
        viewsOpen = false;
    }

    async function renameSavedView(view: SavedView) {
        const name = (await promptDialog({
            title: "重命名视图",
            message: "请输入新的视图名称：",
            defaultValue: view.name,
            confirmLabel: "重命名",
        }) ?? "").trim();
        if (!name || name === view.name) return;
        const duplicate = findSavedViewByName(localViews, name);
        if (duplicate && duplicate.id !== view.id) {
            viewHint = `已存在同名视图「${name}」，请换一个名称`;
            return;
        }
        const nextViews = localViews.map((item) => (item.id === view.id ? { ...item, name } : item));
        if (!(await persistViews(nextViews))) return;
        localViews = normalizeSavedViews(nextViews);
        if (currentViewId === view.id) activeViewName = name;
    }

    async function deleteSavedView(view: SavedView) {
        const confirmed = await confirmDialog({
            title: "删除已保存视图",
            message: `删除视图「${view.name}」？只删除这条保存的规则，不改联系人与当前列表。`,
            confirmLabel: "删除",
            cancelLabel: "取消",
            danger: true,
        });
        if (!confirmed) return;
        const nextViews = localViews.filter((item) => item.id !== view.id);
        if (!(await persistViews(nextViews))) return;
        localViews = normalizeSavedViews(nextViews);
        if (currentViewId === view.id) {
            currentViewId = "";
            activeViewName = "";
        }
    }

    // 附加筛选变化时重置分页，避免停留在过大的页
    $effect(() => {
        void extraFilter.tagMatch;
        void extraFilter.recentFrom;
        void extraFilter.recentTo;
        void extraFilter.neverContacted;
        void extraFilter.region;
        visibleCount = PAGE_SIZE;
    });
    /*
     * 选择状态会同时驱动卡片、表格和批量工具栏。此前这些位置都用
     * Array.includes/Array.some 做线性查找，联系人较多时一次筛选会产生
     * O(n²) 的重复扫描。派生 Set 后每个查找均为 O(1)，且只在对应数组
     * 变化时重建，保持 Svelte 的响应式更新语义。
     */
    const selectedIdSet = $derived(new Set(selectedIds));
    const filteredIdSet = $derived(new Set(filtered.map((person) => person.itemId)));
    const selectedPeople = $derived(selectedIds.map((itemId) => selectedPeopleCache[itemId]).filter((person): person is ContactSummary => Boolean(person)));
    const hiddenSelectionCount = $derived(selectedPeople.filter((person) => !filteredIdSet.has(person.itemId)).length);
    const allVisibleSelected = $derived(visible.length > 0 && visible.every((person) => selectedIdSet.has(person.itemId)));
    const someVisibleSelected = $derived(visible.some((person) => selectedIdSet.has(person.itemId)) && !allVisibleSelected);
    let visibleSelectionToggle: HTMLInputElement | undefined = $state();
    $effect(() => {
        /* Native checkboxes expose partial selection through the DOM property only. */
        if (visibleSelectionToggle) visibleSelectionToggle.indeterminate = someVisibleSelected;
    });

    /* 每轮名册及扩展资料只读一次；关键词变化仅重算同一份本地投影。 */
    let refreshGeneration = 0;

    function verifyRosterPage(next: ContactPage, requestedPage: number, requestedSize: number, existing: readonly ContactSummary[]): void {
        if (next.page !== requestedPage || !Number.isSafeInteger(next.pageSize) || next.pageSize < 1
            || (requestedPage === 1 ? next.pageSize > requestedSize : next.pageSize !== requestedSize)) {
            throw new Error("联系人分页页码或页大小不一致，请重新加载名册");
        }
        if (next.people.length > next.pageSize || (next.people.length === 0 && next.hasMore)) {
            throw new Error("联系人分页返回空页或行数矛盾，已停止继续读取");
        }
        if (requestedPage > 1 && next.totalKnown && rosterTotalKnown && next.total !== rosterTotal) {
            throw new Error("读取期间联系人总数已变化，请重新加载完整名册");
        }
        const itemIds = new Set(existing.map((person) => person.itemId));
        const docIds = new Set(existing.map((person) => person.docId));
        for (const person of next.people) {
            if (!person.itemId.trim() || !person.docId.trim()) throw new Error("联系人缺少稳定行或文档身份，已停止继续读取");
            if (itemIds.has(person.itemId) || docIds.has(person.docId)) {
                throw new Error("联系人分页出现重复行或文档身份「" + person.name + "」，已停止继续读取以避免重复展示");
            }
            itemIds.add(person.itemId);
            docIds.add(person.docId);
        }
        const loaded = existing.length + next.people.length;
        if (next.totalKnown && (loaded > next.total || (!next.hasMore && loaded !== next.total))) {
            throw new Error("联系人分页尚未完整核实（已读取 " + loaded + "/" + next.total + " 人），请重新加载名册");
        }
    }

    let rosterDocMetaMap = new Map<string, ContactDocMetaPatch>();

    async function enrichPageDocMeta(
        contacts: readonly ContactSummary[],
        expectedRefreshGen: number,
        expectedRosterGen: number,
        roundMetaMap: Map<string, ContactDocMetaPatch>,
    ) {
        const missing = contacts.filter((c) => c.docId && (!c.avatar || c.updatedAt === undefined));
        if (missing.length === 0) return;
        const docIds = missing.map((c) => c.docId);
        try {
            const metaMap = await queryBlocksMeta(docIds);
            if (!peopleAlive || expectedRefreshGen !== refreshGeneration || expectedRosterGen !== rosterLoadGeneration) return;
            const patchMap = new Map<string, ContactDocMetaPatch>();
            for (const [id, rec] of metaMap) {
                const patch: ContactDocMetaPatch = {};
                if (rec.ial) {
                    try {
                        const attrs = readMediaAttributesFromIal(rec.ial);
                        const av = attrs["custom-lvct-avatar"] || attrs["icon"];
                        if (av) patch.avatar = av;
                    } catch {}
                }
                const upd = parseContactTimestamp(rec.updated);
                if (upd !== undefined) patch.updatedAt = upd;
                const cre = parseContactTimestamp(rec.created);
                if (cre !== undefined) patch.createdAt = cre;
                if (patch.avatar !== undefined || patch.updatedAt !== undefined || patch.createdAt !== undefined) {
                    patchMap.set(id, patch);
                    roundMetaMap.set(id, patch);
                }
            }
            if (patchMap.size > 0 && peopleAlive && expectedRefreshGen === refreshGeneration && expectedRosterGen === rosterLoadGeneration) {
                people = mergeContactDocMeta(people, patchMap);
            }
        } catch {}
    }

    async function refresh() {
        const request = ++refreshGeneration;
        const roundMetaMap = new Map<string, ContactDocMetaPatch>();
        rosterDocMetaMap = roundMetaMap;
        rosterAbortController?.abort();
        const abortController = new AbortController();
        rosterAbortController = abortController;
        const project = createContactListProjection();
        rosterProjection = project;
        rosterVerified = false;
        rosterRefreshing = true;
        rosterLoadGeneration += 1;
        const pageGeneration = rosterLoadGeneration;
        // 刷新保留旧内容供查看，完整性门禁在新一轮读取完成前保持关闭。
        loading = people.length === 0;
        errorText = "";
        rosterLoadError = "";
        rosterLoadingMore = false;
        rosterPage = 0;
        rosterPageSize = PAGE_SIZE;
        rosterTotal = 0;
        rosterTotalKnown = false;
        rosterHasMore = false;
        try {
            const next = await listContactPage(settings, 1, PAGE_SIZE, "", { signal: abortController.signal, project });
            if (request !== refreshGeneration || pageGeneration !== rosterLoadGeneration || !peopleAlive || abortController.signal.aborted) return;
            verifyRosterPage(next, 1, PAGE_SIZE, []);
            people = mergeContactDocMeta(next.people, roundMetaMap);
            void enrichPageDocMeta(next.people, request, pageGeneration, roundMetaMap);
            selectedPeopleCache = { ...selectedPeopleCache, ...Object.fromEntries(people.map((person) => [person.itemId, person])) };
            rosterPage = next.page;
            rosterPageSize = next.pageSize;
            rosterTotal = next.total;
            rosterTotalKnown = next.totalKnown;
            rosterHasMore = next.hasMore;
            loading = false;
            void loadRemainingRosterPages(request, pageGeneration, abortController, project, 1, roundMetaMap);
        } catch (error) {
            if (request !== refreshGeneration || pageGeneration !== rosterLoadGeneration || !peopleAlive) return;
            if (!isAbortError(error)) errorText = requestErrorMessage(error);
            loading = false;
            rosterRefreshing = false;
        } finally {
            if (rosterAbortController === abortController && !rosterLoadingMore) rosterAbortController = undefined;
        }
    }

    async function loadRemainingRosterPages(
        request: number,
        expectedGeneration = rosterLoadGeneration,
        abortController = rosterAbortController ?? new AbortController(),
        project = rosterProjection ?? createContactListProjection(),
        pagesRead = 0,
        roundMetaMap = rosterDocMetaMap,
    ) {
        if (expectedGeneration !== rosterLoadGeneration) return;
        rosterLoadingMore = true;
        rosterLoadError = "";
        try {
            while (rosterHasMore && pagesRead < AUTO_ROSTER_PAGE_LIMIT && request === refreshGeneration
                && expectedGeneration === rosterLoadGeneration && peopleAlive) {
                const requestedPage = rosterPage + 1;
                const next = await listContactPage(settings, requestedPage, rosterPageSize, "", { signal: abortController.signal, project });
                if (request !== refreshGeneration || expectedGeneration !== rosterLoadGeneration || !peopleAlive || abortController.signal.aborted) return;
                verifyRosterPage(next, requestedPage, rosterPageSize, people);
                people = mergeContactDocMeta([...people, ...next.people], roundMetaMap);
                void enrichPageDocMeta(next.people, request, expectedGeneration, roundMetaMap);
                selectedPeopleCache = { ...selectedPeopleCache, ...Object.fromEntries(next.people.map((person) => [person.itemId, person])) };
                rosterPage = next.page;
                rosterTotal = Math.max(rosterTotal, next.total);
                rosterTotalKnown = rosterTotalKnown && next.totalKnown;
                rosterHasMore = next.hasMore;
                pagesRead += 1;
            }
            if (!rosterHasMore && request === refreshGeneration && expectedGeneration === rosterLoadGeneration && peopleAlive) {
                // 同页未包含本人不能说明本人无效；完整唯一名册统一核实参照，复用已读快照而不新增IO。
                const projected = await project(people);
                if (request !== refreshGeneration || expectedGeneration !== rosterLoadGeneration || !peopleAlive || abortController.signal.aborted) return;
                people = mergeContactDocMeta(projected, roundMetaMap, people);
                const completeIds = new Set(people.map((person) => person.itemId));
                selectedIds = selectedIds.filter((itemId) => completeIds.has(itemId));
                selectedPeopleCache = Object.fromEntries(people.map((person) => [person.itemId, person]));
                rosterVerified = true;
            }
        } catch (error) {
            if (request === refreshGeneration && expectedGeneration === rosterLoadGeneration && peopleAlive && !isAbortError(error)) {
                rosterLoadError = requestErrorMessage(error);
            }
        } finally {
            if (expectedGeneration === rosterLoadGeneration) {
                rosterLoadingMore = false;
                rosterRefreshing = false;
                if (rosterAbortController === abortController) rosterAbortController = undefined;
            }
        }
    }

    function stopRosterLoading() {
        rosterLoadGeneration += 1;
        rosterAbortController?.abort();
        rosterAbortController = undefined;
        rosterLoadingMore = false;
        rosterRefreshing = false;
    }

    function resumeRosterLoading() {
        if (rosterLoadingMore) return;
        if (!rosterHasMore) { if (rosterLoadError) void refresh(); return; }
        const abortController = new AbortController();
        rosterAbortController = abortController;
        rosterRefreshing = true;
        void loadRemainingRosterPages(refreshGeneration, ++rosterLoadGeneration, abortController);
    }

    $effect(() => {
        revision;
        settings.avId;
        settings.dbBlockId;
        settings.fieldMap;
        stopRosterLoading();
        refreshQueued = true;
        const timer = window.setTimeout(() => { refreshQueued = false; void refresh(); }, 0);
        return () => window.clearTimeout(timer);
    });

    async function reloadRecentInteractions(): Promise<void> {
        const request = ++recentGeneration;
        recentState = "loading";
        try {
            const value = await loadRecentInteractions();
            if (request !== recentGeneration) return;
            recent = value;
            recentError = "";
            recentState = "ready";
        } catch (error) {
            if (request !== recentGeneration) return;
            recentError = requestErrorMessage(error);
            recentState = "error";
            if (sortMode === "recent" || sortMode === "frequency" || sortMode === "stale") sortMode = "name";
        }
    }

    $effect(() => {
        revision;
        /* FUNC-01.7-a 请求代际：recent 读取无共享缓存去重，须自行挡乱序响应 */
        void reloadRecentInteractions();
    });

    function toggleTag(tag: string) {
        const next = tagFilter.includes(tag) ? tagFilter.filter((item) => item !== tag) : [...tagFilter, tag];
        tagFilter = next;
        if (next.length < 2 && extraFilter.tagMatch !== "all") {
            extraFilter = { ...extraFilter, tagMatch: "all" };
        }
        visibleCount = PAGE_SIZE;
    }

    function toggleOccupationFilter(name: string) {
        const current = extraFilter.occupation ?? [];
        const next = current.includes(name) ? current.filter((item) => item !== name) : [...current, name];
        extraFilter = { ...extraFilter, occupation: next, ...(next.length < 2 && extraFilter.occupationMatch !== "all" ? { occupationMatch: "all" as const } : {}) };
        visibleCount = PAGE_SIZE;
    }

    function addOccupationToken(raw: string) {
        const token = raw.trim().slice(0, 30);
        if (!token) return;
        const current = extraFilter.occupation ?? [];
        if (!current.includes(token)) extraFilter = { ...extraFilter, occupation: [...current, token] };
        occupationInput = "";
        visibleCount = PAGE_SIZE;
    }

    function toggleSelected(itemId: string, selected: boolean) {
        selectedScope = "manual";
        const person = people.find((item) => item.itemId === itemId);
        if (selected && person) selectedPeopleCache = { ...selectedPeopleCache, [itemId]: person };
        if (selected) {
            if (selectedIdSet.has(itemId)) return;
            selectedIds = [...selectedIds, itemId];
        } else {
            if (!selectedIdSet.has(itemId)) return;
            selectedIds = selectedIds.filter((id) => id !== itemId);
        }
    }

    function toggleAllVisible(selected: boolean) {
        selectedScope = "manual";
        if (selected) {
            selectedPeopleCache = { ...selectedPeopleCache, ...Object.fromEntries(visible.map((person) => [person.itemId, person])) };
            const toAdd = visible.map((person) => person.itemId).filter((id) => !selectedIdSet.has(id));
            if (toAdd.length === 0) return;
            selectedIds = [...selectedIds, ...toAdd];
        } else {
            const visibleIds = new Set(visible.map((person) => person.itemId));
            selectedIds = selectedIds.filter((id) => !visibleIds.has(id));
        }
    }

    function parseTags(value: string): string[] {
        return [...new Set(value.split(/[，,、\s]+/).map((tag) => tag.trim()).filter((tag) => tag.length > 0))];
    }

    function selectAllFiltered(): void {
        if (batchBusy || batchOrgBusy || exportingSelected || !allFilteredScopeReady) return;
        selectedPeopleCache = { ...selectedPeopleCache, ...Object.fromEntries(filtered.map((person) => [person.itemId, person])) };
        selectedIds = filtered.map((person) => person.itemId);
        selectedScope = "filtered";
        selectedFilteredNeedsRecent = recentFilterRequested;
    }

    function selectVisibleScope(): void {
        if (batchBusy || batchOrgBusy || exportingSelected) return;
        selectedPeopleCache = { ...selectedPeopleCache, ...Object.fromEntries(visible.map((person) => [person.itemId, person])) };
        selectedIds = visible.map((person) => person.itemId);
        selectedScope = "page";
    }

    function openBatch(): void {
        if (batchBusy || batchOrgBusy || exportingSelected) return;
        if (selectionScopePending) { batchError = pendingScopeMessage; return; }
        batchTargets = selectedPeople.map((person) => ({ ...person, tags: [...person.tags] }));
        batchFromFiltered = selectedScope === "filtered";
        batchNeedsRecent = selectedFilteredNeedsRecent;
        batchConfirmed = false;
        batchScopeLabel = selectionScopeLabel;
        batchAnchor = JSON.stringify([settings.avId, settings.dbBlockId, settings.fieldMap]);
        batchHiddenCount = hiddenSelectionCount;
        includeHidden = false;
        batchGroup = GROUP_KEEP_OPTION;
        batchGroupValid = true;
        batchTagsText = "";
        batchError = "";
        batchFailedFieldsByItem = {};
        batchOpen = true;
    }

    function openBatchCadence(): void {
        if (batchBusy || batchCadenceBusy || batchOrgBusy || exportingSelected || selectedIds.length === 0) return;
        batchCadenceError = "";
        batchCadenceChoice = "30";
        batchCadenceOpen = true;
    }

    async function applyBatchCadence(): Promise<void> {
        if (!onBatchUpdateCadences || batchCadenceBusy || selectedIds.length === 0) return;
        const docs = selectedPeople.map((person) => person.docId).filter(Boolean);
        if (docs.length === 0) {
            batchCadenceError = text("wd1_batchCadenceNoTarget", "当前选中联系人缺少可用的文档 ID");
            return;
        }
        const cadence: PersonCadence | null = batchCadenceChoice === "clear"
            ? null
            : batchCadenceChoice === "pause"
                ? { days: 30, paused: true }
                : { days: Number(batchCadenceChoice), paused: false };
        batchCadenceBusy = true;
        batchCadenceError = "";
        try {
            const result = await onBatchUpdateCadences(docs, cadence);
            if (!peopleAlive) return;
            batchCadenceOpen = false;
            batchResult = result.failedCount > 0
                ? text("wd1_batchCadencePartial", "批量联系节奏：成功 {success} 人，失败 {failed} 人", { success: result.updatedCount, failed: result.failedCount })
                : text("wd1_batchCadenceDone", "批量联系节奏已更新：{count} 人", { count: result.updatedCount });
            if (result.failedCount > 0 && result.errors?.length) batchCadenceError = result.errors.slice(0, 3).join("；");
            emitDataChanged({ topics: ["people"], docIds: docs });
            await tick();
            batchResultElement?.focus();
        } catch (error) {
            if (peopleAlive) batchCadenceError = requestErrorMessage(error);
        } finally {
            if (peopleAlive) batchCadenceBusy = false;
        }
    }

    async function openBatchOrganization(): Promise<void> {
        if (batchOrgOpen || batchBusy || batchOrgBusy || exportingSelected || selectedIds.length === 0) return;
        if (selectionScopePending) { batchError = pendingScopeMessage; return; }
        batchOrgTargets = selectedPeople.map((person) => ({ ...person, tags: [...person.tags] }));
        batchOrgFromFiltered = selectedScope === "filtered";
        batchOrgNeedsRecent = selectedFilteredNeedsRecent;
        batchOrgScopeLabel = selectionScopeLabel;
        batchOrgAnchor = JSON.stringify([settings.avId, settings.dbBlockId, settings.fieldMap]);
        batchOrgHiddenCount = hiddenSelectionCount;
        batchOrgIncludeHidden = false;
        batchOrgError = "";
        batchOrgResult = "";
        batchOrgFailed = [];
        batchOrgDocId = "";
        batchOrgIntent = null;
        batchOrgCandidates = [];
        batchOrgDirectoryVerified = false;
        batchOrgLoading = false;
        batchOrgOpen = true;
        await reloadBatchOrganizations(true);
    }

    function closeBatchOrganization(): void {
        if (batchOrgBusy) return;
        batchOrgOpen = false;
        batchOrgReadGeneration += 1;
        batchOrgLoading = false;
    }

    async function reloadBatchOrganizations(selectInitial = false): Promise<void> {
        if (!peopleAlive || !batchOrgOpen || batchOrgBusy || batchOrgLoading) return;
        const request = ++batchOrgReadGeneration;
        batchOrgDirectoryVerified = false;
        batchOrgError = "";
        if (!onLoadOrgCandidates) {
            batchOrgError = "当前入口未提供组织目录，请从组织页面打开后重试。";
            return;
        }
        batchOrgLoading = true;
        try {
            const candidates = await onLoadOrgCandidates();
            if (!peopleAlive || !batchOrgOpen || request !== batchOrgReadGeneration) return;
            batchOrgCandidates = candidates
                .map((candidate) => ({ docId: candidate.docId.trim(), name: candidate.name.trim(), archived: candidate.archived }))
                .filter((candidate) => candidate.docId && candidate.name)
                .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"));
            const uniqueIds = new Set(batchOrgCandidates.map((candidate) => candidate.docId));
            if (uniqueIds.size !== batchOrgCandidates.length) throw new Error("组织目录包含重复文档身份，目标尚未核实，请重新读取。");
            batchOrgDirectoryVerified = true;
            const first = batchOrgCandidates.find((candidate) => !candidate.archived);
            if (selectInitial && !batchOrgDocId) batchOrgDocId = first?.docId ?? "";
            const targetId = batchOrgIntent?.docId ?? batchOrgDocId;
            if (targetId && !batchOrgCandidates.some((candidate) => candidate.docId === targetId && !candidate.archived)) {
                batchOrgError = "原目标组织已归档或已失效，本批次与失败项已保留；请恢复并重新核实原组织，或取消后重新建立批次。";
            } else if (!first) batchOrgError = batchOrgCandidates.length > 0 ? "当前只有已归档组织，无法登记当前成员。请先恢复组织或新建组织。" : "还没有可加入的组织，请先新建组织。";
        } catch (error) {
            if (peopleAlive && batchOrgOpen && request === batchOrgReadGeneration) {
                batchOrgDirectoryVerified = false;
                batchOrgError = requestErrorMessage(error);
            }
        } finally {
            if (peopleAlive && request === batchOrgReadGeneration) batchOrgLoading = false;
        }
    }

    function changeBatchOrganization(event: Event): void {
        const selector = event.currentTarget as HTMLSelectElement;
        if (batchOrgIntent) { selector.value = batchOrgIntent.docId; return; }
        if (batchOrgBusy || batchOrgLoading || !batchOrgDirectoryVerified) { selector.value = batchOrgDocId; return; }
        batchOrgDocId = selector.value;
        batchOrgError = "";
    }

    async function createBatchOrganization(): Promise<void> {
        if (!onCreateOrganization || batchOrgBusy || batchOrgLoading || batchOrgIntent) return;
        const request = ++batchOrgReadGeneration;
        batchOrgLoading = true;
        batchOrgError = "";
        try {
            const created = await onCreateOrganization();
            if (!peopleAlive || !batchOrgOpen || request !== batchOrgReadGeneration) return;
            // Refresh only the directory. The contact queue and any earlier
            // choice remain owned by this open batch rather than the roster.
            batchOrgLoading = false;
            const reload = reloadBatchOrganizations();
            const reloadRequest = batchOrgReadGeneration;
            await reload;
            if (!peopleAlive || !batchOrgOpen || reloadRequest !== batchOrgReadGeneration || !created || batchOrgIntent) return;
            batchOrgDocId = created.docId;
            if (!batchOrgCandidates.some((org) => org.docId === created.docId && !org.archived)) {
                batchOrgError = "新建组织尚未在目录中核实，请重新读取组织后再加入。";
            }
        } catch (error) {
            if (peopleAlive && batchOrgOpen && request === batchOrgReadGeneration) batchOrgError = requestErrorMessage(error);
        } finally { if (peopleAlive && request === batchOrgReadGeneration) batchOrgLoading = false; }
    }

    async function runBatchOrganization(): Promise<void> {
        if (!peopleAlive || !batchOrgOpen || batchOrgBusy || batchOrgLoading) return;
        if (batchOrgScopePending) { batchOrgError = pendingScopeMessage; return; }
        if (!batchOrgDirectoryVerified) { batchOrgError = "组织目录尚未核实，请重新读取后再继续原批次。"; return; }
        if (!batchOrgDocId) { batchOrgError = "请选择一个未归档组织。"; return; }
        if (batchOrgIntent && batchOrgDocId !== batchOrgIntent.docId) { batchOrgError = "本批次已固定原目标组织，请取消后重新建立其他组织的批次。"; return; }
        if (batchOrgHiddenCount > 0 && !batchOrgIncludeHidden) { batchOrgError = "请确认包含筛选外的已选联系人，或取消后重新选择范围。"; return; }
        if (batchOrgAnchor !== JSON.stringify([settings.avId, settings.dbBlockId, settings.fieldMap])) { batchOrgError = "数据库锚点已变化，请取消后重新核对目标。"; return; }
        const organization = batchOrgCandidates.find((candidate) => candidate.docId === (batchOrgIntent?.docId ?? batchOrgDocId));
        if (!organization || organization.archived) { batchOrgError = "原目标组织已归档或已失效，本批次已保留，请重新读取并核实原组织。"; return; }
        if (!onAddOrgMembership) { batchOrgError = "当前入口未提供组织成员写入服务，请从工作台重新打开。"; return; }
        // An attempted call may already have written before it rejects. Keep
        // that target immutable even when every receipt is initially unknown.
        batchOrgIntent ??= { docId: organization.docId, name: organization.name };
        const intent = { ...batchOrgIntent };
        batchOrgBusy = true;
        batchOrgError = "";
        batchOrgResult = "";
        const retryingFailed = batchOrgFailed.length > 0;
        const targetPeople = retryingFailed ? batchOrgFailed.map((entry) => entry.person) : batchOrgTargets;
        batchOrgFailed = [];
        let succeeded = 0;
        try {
            for (const person of targetPeople) {
                try {
                    await onAddOrgMembership(person.docId, intent.docId, { status: "active" });
                    succeeded += 1;
                } catch (error) {
                    batchOrgFailed = [...batchOrgFailed, { person, message: requestErrorMessage(error) }];
                }
            }
            if (!peopleAlive) return;
            if (batchOrgFailed.length > 0) {
                batchOrgResult = `已加入 ${succeeded} 人，${batchOrgFailed.length} 人失败；失败项可重试。`;
                batchOrgError = batchOrgFailed.map((entry) => `${entry.person.name}：${entry.message}`).join("；");
                await tick();
                batchOrgResultElement?.focus();
            } else {
                batchOrgResult = retryingFailed
                    ? `已重试并将剩余 ${succeeded} 人加入「${organization.name}」，本批次全部完成。`
                    : `已将 ${succeeded} 人加入「${organization.name}」。`;
                batchOrgOpen = false;
                selectedIds = [];
                await refresh();
                await tick();
                batchResult = batchOrgResult;
                batchResultElement?.focus();
            }
        } catch (error) {
            if (!peopleAlive) return;
            batchOrgError = requestErrorMessage(error);
            await tick();
            batchOrgResultElement?.focus();
        } finally {
            if (peopleAlive) batchOrgBusy = false;
        }
    }

    async function runBatchUpdate(onlyFailed = false) {
        if (batchBusy) return;
        if (batchScopePending) { batchError = pendingScopeMessage; return; }
        if (!batchGroupValid) { batchError = text("groupCustomEmpty", ""); return; }
        if (batchHiddenCount > 0 && !includeHidden) { batchError = "请确认包含筛选外的已选联系人，或取消后重新选择范围"; return; }
        if (batchAnchor !== JSON.stringify([settings.avId, settings.dbBlockId, settings.fieldMap])) { batchError = "数据库锚点已变化，请取消后重新核对目标"; return; }
        const tagsToAdd = parseTags(batchTagsText);
        const group = batchGroup === GROUP_KEEP_OPTION ? undefined : batchGroup === GROUP_CLEAR_OPTION ? "" : batchGroup;
        if (group === undefined && tagsToAdd.length === 0) {
            batchError = "请选择要修改的分组，或输入至少一个要添加的标签";
            return;
        }
        const targetPeople = onlyFailed
            ? batchTargets.filter((person) => (batchFailedFieldsByItem[person.itemId]?.length ?? 0) > 0)
            : batchTargets;
        if (targetPeople.length === 0) {
            batchError = "没有可重试的失败字段";
            return;
        }
        batchConfirmed = true;
        batchBusy = true;
        batchError = "";
        const verifyBeforeWrite = Object.keys(batchFailedFieldsByItem).length > 0;
        if (!onlyFailed) batchFailedFieldsByItem = {};
        try {
            const results = await batchUpdateContacts(settings, targetPeople.map((person) => ({
                itemId: person.itemId,
                expected: { itemId: person.itemId, docId: person.docId, group: person.group },
                ...(group !== undefined ? { group } : {}),
                ...(tagsToAdd.length > 0 ? { tagsToAdd } : {}),
            })), onlyFailed ? { onlyFieldsByItem: batchFailedFieldsByItem } : { verifyBeforeWrite });
            await refresh();
            emitDataChanged({ topics: ["people"] });
            if (!peopleAlive) return;
            const failedResults = results.filter((result) => result.report.unresolved.length > 0);
            if (failedResults.length > 0) {
                batchFailedFieldsByItem = Object.fromEntries(failedResults.map((result) => [
                    result.itemId,
                    result.report.unresolved.map((failure) => failure.field),
                ]));
                batchError = `部分字段写入失败：${failedResults.map((result) => {
                    const person = targetPeople.find((item) => item.itemId === result.itemId);
                    const details = result.report.unresolved.map((failure) => `${failure.label}（${failure.message}）`).join("、");
                    return `${person?.name ?? result.itemId}：${details}`;
                }).join("；")}`;
                await tick();
                if (peopleAlive) batchResultElement?.focus();
                return;
            }
            batchOpen = false;
            batchGroup = GROUP_KEEP_OPTION;
            batchGroupValid = true;
            batchTagsText = "";
            batchFailedFieldsByItem = {};
            selectedIds = [];
            batchResult = `批量修改已核实：${targetPeople.length} 人，字段逐项核实完成`;
            await tick();
            if (peopleAlive) batchResultElement?.focus();
        } catch (error) {
            if (!peopleAlive) return;
            batchError = requestErrorMessage(error);
            await tick();
            if (peopleAlive) batchResultElement?.focus();
        } finally {
            if (peopleAlive) batchBusy = false;
        }
    }

    let batchFlashcardsBusy: boolean = $state(false);
    let batchFlashcardsDocInfo = $state<{ docId: string; hpath: string; count: number } | null>(null);

    async function handleBatchFlashcards(): Promise<void> {
        if (!onCreateBatchFlashcardsDoc || batchBusy || batchOrgBusy || batchFlashcardsBusy || selectedIds.length === 0) return;
        if (selectionScopePending) { batchError = pendingScopeMessage; return; }
        if (hiddenSelectionCount > 0 && !(await confirmDialog({ message: text("batchConfirmFlashcardsHidden", "", { total: selectedPeople.length, hidden: hiddenSelectionCount }) }))) return;

        batchFlashcardsBusy = true;
        batchError = "";
        try {
            const groupName = groupFilter ? `${groupFilter}组` : "";
            const title = groupName ? `${groupName}（${selectedPeople.length} 人）` : `选中（${selectedPeople.length} 人）`;
            const res = await onCreateBatchFlashcardsDoc(selectedPeople, {
                batchTitle: title,
                deckName: "人脉记忆",
            });
            if (peopleAlive) {
                if (res) {
                    batchFlashcardsDocInfo = res;
                    batchResult = `已成功为 ${selectedPeople.length} 位联系人生成 ${res.count} 张复习闪卡`;
                } else {
                    batchError = text("peopleBatchFlashcardsFailed", "");
                }
            }
        } catch (error) {
            if (peopleAlive) {
                batchError = isEncryptedNotebookError(error)
                    ? text("encryptedNotebookBlocked", "", { name: error.notebookName })
                    : requestErrorMessage(error);
            }
        } finally {
            if (peopleAlive) batchFlashcardsBusy = false;
        }
    }

    async function exportSelected() {
        if (batchBusy || batchOrgBusy || exportingSelected || selectedIds.length === 0) return;
        if (selectionScopePending) { batchError = pendingScopeMessage; return; }
        if (hiddenSelectionCount > 0 && !(await confirmDialog({ message: text("batchConfirmExportHidden", "", { total: selectedPeople.length, hidden: hiddenSelectionCount }) }))) return;
        exportingSelected = true;
        try {
            const text = await exportVcfText(settings, selectedIds);
            if (!text) return;
            const stamp = toLocalDateKey(new Date()).replaceAll("-", "");
            const blob = new Blob([text], { type: "text/vcard;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `小驴人脉_选中_${stamp}.vcf`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 0);
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            exportingSelected = false;
        }
    }

    let copiedMdTable = $state(false);
    let copiedMdTableTimer: ReturnType<typeof setTimeout> | null = null;

    async function exportSelectedCsv() {
        if (batchBusy || batchOrgBusy || exportingSelected || selectedIds.length === 0) return;
        if (selectionScopePending) { batchError = pendingScopeMessage; return; }
        if (hiddenSelectionCount > 0 && !(await confirmDialog({ message: text("batchConfirmExportHidden", "", { total: selectedPeople.length, hidden: hiddenSelectionCount }) }))) return;
        try {
            const csvText = exportContactsToCsv(selectedPeople);
            const stamp = toLocalDateKey(new Date()).replaceAll("-", "");
            const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `小驴人脉_名册_${stamp}.csv`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 0);
        } catch (error) {
            errorText = requestErrorMessage(error);
        }
    }

    async function copySelectedMarkdownTable() {
        if (batchBusy || batchOrgBusy || exportingSelected || selectedIds.length === 0) return;
        if (selectionScopePending) { batchError = pendingScopeMessage; return; }
        try {
            const md = exportContactsToMarkdownTable(selectedPeople, activeViewName || "人脉花名册");
            await copyPlainText(md);
            copiedMdTable = true;
            if (copiedMdTableTimer) clearTimeout(copiedMdTableTimer);
            copiedMdTableTimer = setTimeout(() => { copiedMdTable = false; }, 2000);
        } catch (error) {
            errorText = requestErrorMessage(error);
        }
    }

    let removeDialogOpen: boolean = $state(false);
    let removeTargets: ContactSummary[] = $state([]);
    let removeArchiveDocument: boolean = $state(false);
    let removeDialogError: string = $state("");

    function removeSelected() {
        if (batchBusy || batchOrgBusy || exportingSelected || selectedIds.length === 0) return;
        if (selectionScopePending) { batchError = pendingScopeMessage; return; }
        const resolution = resolveBatchTrashTargets(
            selectedIds,
            (itemId) => selectedPeopleCache[itemId] || people.find((p) => p.itemId === itemId),
        );
        if (!resolution.ok) {
            batchError = resolution.error ?? "存在未在当前名册快照中解析到的联系人，已拒绝批量移除（未解绑任何联系人）。";
            return;
        }
        const targets = resolution.targets;
        if (targets.some((p) => p.isSelf)) {
            batchError = "本人档案不可删除或移入回收站，请先取消勾选本人档案。";
            return;
        }
        removeTargets = targets;
        removeArchiveDocument = false;
        removeDialogError = "";
        removeDialogOpen = true;
    }

    function closeRemoveDialog() {
        if (batchBusy) return;
        removeDialogOpen = false;
        removeTargets = [];
        removeArchiveDocument = false;
        removeDialogError = "";
    }

    async function executeRemoveSelected() {
        if (batchBusy || removeTargets.length === 0) return;
        const targets = removeTargets;
        const mode = removeArchiveDocument ? "archive-document" as const : "roster-only" as const;
        batchBusy = true;
        batchError = "";
        removeDialogError = "";
        try {
            if (onRemoveContactsToTrash) {
                await onRemoveContactsToTrash(targets, { mode });
            } else if (onRemoveContactToTrash) {
                for (const person of targets) {
                    await onRemoveContactToTrash(person, { mode });
                }
            } else {
                await removeContacts(settings, targets.map((p) => p.itemId));
            }
            selectedIds = [];
            removeDialogOpen = false;
            removeTargets = [];
            await refresh();
            emitDataChanged({ topics: ["people"], docIds: targets.map((p) => p.docId).filter(Boolean) });
        } catch (error) {
            removeDialogError = requestErrorMessage(error);
        } finally {
            batchBusy = false;
        }
    }

    function handleGlobalKeydown(event: KeyboardEvent) {
        if (typeof document !== "undefined" && document.querySelector(".lvct-dialog-mask, .lvct-confirm-dialog-root, .lvct-closeguard, .lvct-card-viewer-modal, [role=dialog][aria-modal=true], .lvct-sheet--open")) {
            return;
        }
        if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
            event.preventDefault();
            const input = searchInputElement ?? peopleElement?.querySelector<HTMLInputElement>(".lvct-people__mobile-search");
            input?.focus();
            input?.select();
            return;
        }
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement || (active as HTMLElement | null)?.isContentEditable) {
            return;
        }
        if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            const input = searchInputElement ?? peopleElement?.querySelector<HTMLInputElement>(".lvct-people__mobile-search");
            input?.focus();
            input?.select();
            return;
        }
        if (viewMode !== "map" && visible.length > 0) {
            const currentId = (keyboardSelectedId && visible.some((p) => p.itemId === keyboardSelectedId))
                ? keyboardSelectedId
                : activePersonId;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const idx = currentId ? visible.findIndex((p) => p.itemId === currentId) : -1;
                const nextIdx = event.key === "ArrowDown"
                    ? (idx < 0 ? 0 : Math.min(visible.length - 1, idx + 1))
                    : (idx < 0 ? visible.length - 1 : Math.max(0, idx - 1));
                const target = visible[nextIdx];
                if (target) {
                    keyboardSelectedId = target.itemId;
                    const rowEl = peopleListElement?.querySelector<HTMLElement>(`[data-person-item-id="${target.itemId}"]`);
                    rowEl?.scrollIntoView?.({ block: "nearest" });
                }
                return;
            }
            if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
                if (active instanceof HTMLButtonElement || active instanceof HTMLAnchorElement) {
                    return;
                }
                const target = currentId ? visible.find((p) => p.itemId === currentId) : undefined;
                if (target) {
                    event.preventDefault();
                    onOpenDetail(target);
                }
            }
        }
    }

    function mobileSheetModalHost(_node: HTMLElement) {
        const release = acquireModalBodyClass();
        return {
            destroy() {
                release();
            },
        };
    }
</script>

<svelte:window
    onkeydown={handleGlobalKeydown}
    ondragend={() => (dropHintState = peopleDropHintEnd(dropHintState))}
    onblur={() => (dropHintState = peopleDropHintEnd(dropHintState))}
/>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
    class="lvct-people"
    class:lvct-people--dragover={dropHintState.visible}
    class:lvct-people--drawer-open={narrowDrawerOpen}
    bind:this={peopleElement}
    ondragenter={(e) => { e.preventDefault(); dropHintState = peopleDropHintEnter(dropHintState); }}
    ondragover={(e) => { e.preventDefault(); }}
    ondragleave={() => { dropHintState = peopleDropHintLeave(dropHintState); }}
    ondrop={(e) => {
        e.preventDefault();
        dropHintState = peopleDropHintEnd(dropHintState);
        const text = e.dataTransfer?.getData("text/plain")?.trim();
        if (text) {
            openAddWithName(text);
        }
    }}
>
    {#if dropHintState.visible}
        <PeopleDropHint {i18n} onDismiss={() => (dropHintState = dismissPeopleDropHint(dropHintState))} />
    {/if}
    {#if mergeReceipt}
        <div class="lvct-people__merge-receipt" role="status" aria-live="polite" style="margin: 8px 0; padding: 10px 14px; border-radius: var(--lvct-r-card, 16px); border: 1px solid var(--lvct-border-subtle); background: var(--lvct-bg-surface); display: flex; flex-direction: column; gap: 6px;">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <b>{mergeReceipt.warnings.length > 0 ? text("wb2_mergeReceiptWarnTitle", "合并已完成，但有告警") : text("wb2_mergeReceiptDoneTitle", "合并已完成")}</b>
                <span class="ft__smaller ft__on-surface">{mergeReceipt.primaryName} ← {mergeReceipt.secondaryName}</span>
            </div>
            <p class="ft__smaller" style="margin:0;">{mergeReceipt.migratedSummary}</p>
            {#if mergeReceipt.warnings.length > 0}
                <ul class="ft__smaller lvct-text-danger" style="margin:0; padding-left:18px;">
                    {#each mergeReceipt.warnings as warning, i (warning + ":" + i)}
                        <li>{warning}</li>
                    {/each}
                </ul>
            {/if}
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="b3-button b3-button--outline b3-button--small" style="min-height:44px;" onclick={() => (mergeReceipt = null)}>{text("wb2_mergeReceiptKnow", "知道了")}</button>
                {#if mergeReceipt.warnings.length > 0 && mergeReceipt.pair}
                    <button type="button" class="b3-button b3-button--text b3-button--small" style="min-height:44px;" onclick={() => { const pair = mergeReceipt?.pair ?? null; mergeReceipt = null; if (pair) mergeTarget = pair; }}>{text("wb2_mergeReceiptRetryLater", "稍后重试")}</button>
                {/if}
            </div>
        </div>
    {/if}
    <!-- B09-1：工具栏控件 snippet 化——桌面原位渲染；移动端收进「筛选与整理」底部弹层（互斥渲染，popover 单挂载） -->
    {#snippet sortControls()}
        <span class="lvct-people__sort-group">
            <select
                class="b3-select lvct-people__sort-select"
                value={sortMode}
                aria-label={text("peopleSortLabel", "")}
                title={text("peopleSortLabel", "")}
                onchange={(event) => handleSortSelectChange((event.currentTarget as HTMLSelectElement).value as PeopleSortMode)}
            >
                <option value="name">{text("peopleSortName", "")}</option>
                <option value="group">{text("peopleSortGroup", "")}</option>
                <option value="birthday">{text("peopleSortBirthday", "")}</option>
                <option value="recent" disabled={recentState !== "ready"}>{recentState === "error" ? text("peopleSortRecentError", "") : recentState === "loading" ? text("peopleSortRecentLoading", "") : text("peopleSortRecent", "")}</option>
                <option value="frequency" disabled={recentState !== "ready"}>{recentState === "error" ? text("peopleSortFrequencyError", "") : recentState === "loading" ? text("peopleSortFrequencyLoading", "") : text("peopleSortFrequency", "")}</option>
                <option value="created">{text("peopleSortCreated", "")}</option>
                <option value="updated">{text("peopleSortUpdated", "")}</option>
                <option value="stale" disabled={recentState !== "ready"}>{recentState === "error" ? text("peopleSortStaleError", "") : recentState === "loading" ? text("peopleSortStaleLoading", "") : text("peopleSortStale", "")}</option>
            </select>
            <button
                type="button"
                class="b3-button b3-button--outline lvct-people__pin-starred-btn"
                class:lvct-people__pin-starred-btn--active={pinStarredFirst}
                aria-pressed={pinStarredFirst}
                title={text("peoplePinStarredTip", "")}
                onclick={togglePinStarredFirst}
            >
                <Star size={14} strokeWidth={1.6} fill={pinStarredFirst ? "currentColor" : "none"} />
                <span>{text("peoplePinStarred", "")}</span>
            </button>
        </span>
    {/snippet}
    {#snippet viewMenuControl()}
        <span id="lvct-people-viewsmenu" bind:this={viewsMenuWrap} style="position:relative; display:inline-flex">
            <button class="b3-button b3-button--outline" aria-label={text("peopleViews", "")} aria-expanded={viewsOpen} aria-controls={viewsOpen ? "lvct-people-viewsmenu-panel" : undefined} onclick={() => (viewsOpen = !viewsOpen)}>
                <Bookmark size={16} strokeWidth={1.6} />{activeViewName ? `${text("peopleViews", "")}：${activeViewName}` : text("peopleViews", "")}
            </button>
            {#if viewsOpen}
                <!-- Saved views expose independent apply, rename and delete actions;
                     keep native button semantics inside a labelled group. -->
                <div id="lvct-people-viewsmenu-panel" class="lvct-people__moremenu lvct-people__viewsmenu" bind:this={viewsMenuPanel} role="group" aria-label={text("peopleSavedViewsLabel", "")}>
                    {#if localViews.length === 0}
                        <p class="lvct-people__viewsmenu-empty">{text("peopleSavedViewsEmpty", "")}</p>
                    {/if}
                    {#each localViews as view (view.id)}
                        <div class="lvct-people__viewsmenu-item">
                            <button type="button" class="lvct-people__viewsmenu-apply" title={text("peopleSavedViewApplyTitle", "", { name: view.name })} onclick={() => applySavedView(view)}>{view.name}</button>
                            <span class="lvct-people__colmenu-actions">
                                <button type="button" aria-label={text("peopleSavedViewRenameAria", "", { name: view.name })} onclick={() => renameSavedView(view)}><Pencil size={14} strokeWidth={1.6} /></button>
                                <button type="button" aria-label={text("peopleSavedViewDeleteAria", "", { name: view.name })} onclick={() => deleteSavedView(view)}><Trash2 size={14} strokeWidth={1.6} /></button>
                            </span>
                        </div>
                    {/each}
                    <div class="lvct-people__colmenu-footer">
                        <button type="button" class="b3-button b3-button--text" onclick={saveCurrentAsView}>{text("peopleSavedViewSave", "")}</button>
                    </div>
                </div>
            {/if}
        </span>
    {/snippet}
    {#snippet savedViewsQuickBlock()}
        {#if localViews.length > 0}
            <div class="lvct-people__savedviews lvct-people__savedviews--quick" role="group" aria-label={text("peopleSavedViewsLabel", "")}>
                {#each localViews.slice(0, 5) as view (view.id)}
                    <button
                        type="button"
                        class="lvct-people__savedview b3-chip font-size-11"
                        class:lvct-people__savedview--active={currentViewId === view.id}
                        aria-pressed={currentViewId === view.id}
                        aria-label={currentViewId === view.id ? text("we2_exitViewAria", "退出已保存视图「{name}」", { name: view.name }) : text("peopleSavedViewApplyTitle", "", { name: view.name })}
                        style="min-height: 44px;"
                        title={currentViewId === view.id ? text("we2_exitViewTip", "点击退出视图并恢复默认筛选") : text("peopleSavedViewApplyTitle", "", { name: view.name })}
                        onclick={() => (currentViewId === view.id ? exitSavedView() : applySavedView(view))}
                    >
                        <span>{view.name}</span>
                        {#if currentViewId === view.id}<span class="lvct-people__savedview-close" aria-hidden="true">×</span>{/if}
                    </button>
                {/each}
                <button
                    type="button"
                    class="b3-button b3-button--text b3-button--small lvct-people__savedviews-manage"
                    style="min-height: 44px;"
                    onclick={() => {
                        viewsOpen = true;
                        if (isMobile) openMobileSheet();
                        else narrowDrawerOpen = true;
                    }}
                >
                    {text("wd1_manageViews", "管理视图")}
                </button>
            </div>
        {/if}
    {/snippet}
    {#snippet filterControls()}
        <select
            class="b3-select"
            bind:value={groupFilter}
            aria-label={text("peopleGroupLabel", "")}
            title={text("peopleGroupLabel", "")}
            onchange={() => (visibleCount = PAGE_SIZE)}
        >
            <option value="">{text("peopleAllGroups", "")}</option>
            {#each groups as group (group)}
                <option value={group}>{group}</option>
            {/each}
        </select>
        <span id="lvct-people-moremenu" bind:this={moreMenuWrap} style="position:relative; display:inline-flex">
            <button
                class="b3-button b3-button--outline"
                aria-expanded={moreOpen}
                aria-controls={moreOpen ? "lvct-people-moremenu-panel" : undefined}
                onclick={() => (moreOpen = !moreOpen)}
            >
                <SlidersHorizontal size={16} strokeWidth={1.6} />{text("peopleMoreFilters", "")}{isExtraFilterActive(extraFilter) || tagFilter.length > 0 ? " ·" : ""}
            </button>
            {#if moreOpen}
                {@const advCount = ((extraFilter.occupation?.length ?? 0) > 0 ? 1 : 0) + (extraFilter.recentFrom || extraFilter.recentTo ? 1 : 0) + (extraFilter.workQuery?.trim() ? 1 : 0) + (extraFilter.educationQuery?.trim() ? 1 : 0) + (extraFilter.relationshipLabel?.trim() ? 1 : 0) + (extraFilter.lifecycleStage ? 1 : 0) + (extraFilter.profileGap ? 1 : 0) + (extraFilter.heatLevel && !["overdue", "hot", "cooling"].includes(extraFilter.heatLevel) ? 1 : 0)}
                <div id="lvct-people-moremenu-panel" class="lvct-people__moremenu lvct-people__moremenu--wide" bind:this={moreMenuPanel} role="group" aria-label="筛选条件">
                    <p class="lvct-people__menu-title">{text("c3_peopleViewFilters", "筛选条件")}</p>
                    <div class="lvct-form__item">
                        <div class="lvct-people__moremenu-sec-head">
                            <span>{text("c3_peopleViewFilterByTag", "按标签筛选")}</span>
                            {#if tagFilter.length > 0}
                                <button type="button" class="lvct-people__filter-clear" onclick={() => { tagFilter = []; if (extraFilter.tagMatch !== "all") extraFilter = { ...extraFilter, tagMatch: "all" }; visibleCount = PAGE_SIZE; }}>{text("c3_peopleViewClearP0", "清空 ({p0})", { p0: tagFilter.length })}</button>
                            {/if}
                        </div>
                        {#if tags.length > 0}
                            <div class="lvct-people__moremenu-tags" role="group" aria-label="按标签筛选">
                                {#each tags as tag (tag)}
                                    <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={tagFilter.includes(tag)} aria-pressed={tagFilter.includes(tag)} onclick={() => toggleTag(tag)}>{tag}</button>
                                {/each}
                            </div>
                            {#if tagFilter.length >= 2}
                                <div class="lvct-people__moremenu-match" role="group" aria-label="标签匹配方式">
                                    <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={extraFilter.tagMatch === "all"} aria-pressed={extraFilter.tagMatch === "all"} onclick={() => { extraFilter = { ...extraFilter, tagMatch: "all" }; visibleCount = PAGE_SIZE; }}>{text("c3_peopleViewMatchAll", "同时满足全部")}</button>
                                    <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={extraFilter.tagMatch === "any"} aria-pressed={extraFilter.tagMatch === "any"} onclick={() => { extraFilter = { ...extraFilter, tagMatch: "any" }; visibleCount = PAGE_SIZE; }}>{text("c3_peopleViewMatchAny", "满足任一")}</button>
                                </div>
                            {/if}
                        {:else}
                            <p class="lvct-people__menu-hint">{text("c3_peopleViewNoTagsHaveBeenAddedToContactsYet", "还没有给联系人打标签，可在人物详情页随时添加")}</p>
                        {/if}
                    </div>
                    <div class="lvct-form__item">
                        <div class="lvct-people__moremenu-sec-head">
                            <span>{text("c3_peopleViewFilterByOccupationSkill", "按职业／技能筛选")}</span>
                            {#if (extraFilter.occupation?.length ?? 0) > 0}
                                <button type="button" class="lvct-people__filter-clear" onclick={() => { extraFilter = { ...extraFilter, occupation: [], occupationMatch: "all" }; visibleCount = PAGE_SIZE; }}>{text("c3_peopleViewClearP0", "清空 ({p0})", { p0: (extraFilter.occupation ?? []).length })}</button>
                            {/if}
                        </div>
                        {#if occupationUsage.length > 0}
                            <div class="lvct-people__moremenu-tags" role="group" aria-label="按职业／技能筛选">
                                {#each occupationUsage.slice(0, 40) as occ (occ.kind + ":" + occ.name)}
                                    <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={(extraFilter.occupation ?? []).includes(occ.name)} aria-pressed={(extraFilter.occupation ?? []).includes(occ.name)} onclick={() => toggleOccupationFilter(occ.name)}>{occ.name} ({occ.count})</button>
                                {/each}
                            </div>
                        {:else}
                            <p class="lvct-people__menu-hint">{text("c3_peopleViewNoOccupationSkillSpecialtiesHaveBeenFilledIn", "还没有给联系人填写职业／技能专长，可在人物详情页随时添加")}</p>
                        {/if}
                        {#if (extraFilter.occupation ?? []).some((token) => !occupationUsage.some((u) => u.name === token))}
                            <div class="lvct-people__moremenu-tags" role="group" aria-label="已输入的职业／技能条件">
                                {#each (extraFilter.occupation ?? []).filter((token) => !occupationUsage.some((u) => u.name === token)) as token (token)}
                                    <button type="button" class="lvct-people__filter lvct-people__filter--active" aria-pressed="true" title="点击移除" onclick={() => toggleOccupationFilter(token)}>{token} ×</button>
                                {/each}
                            </div>
                        {/if}
                        <label class="lvct-form__item">{text("c3_peopleViewFilterOccupationSkill", "筛选职业／技能")}<input class="b3-text-field" type="text" maxlength="30" placeholder="输入职业或技能后回车添加，如：电工" value={occupationInput} oninput={(event) => (occupationInput = event.currentTarget.value)} onkeydown={(event) => { if (event.key === "Enter" && !isImeComposing(event)) { event.preventDefault(); addOccupationToken(occupationInput); } }} /></label>
                        {#if (extraFilter.occupation?.length ?? 0) >= 2}
                            <div class="lvct-people__moremenu-match" role="group" aria-label="职业／技能匹配方式">
                                <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={(extraFilter.occupationMatch ?? "all") === "all"} aria-pressed={(extraFilter.occupationMatch ?? "all") === "all"} onclick={() => { extraFilter = { ...extraFilter, occupationMatch: "all" }; visibleCount = PAGE_SIZE; }}>{text("c3_peopleViewMatchAll", "同时满足全部")}</button>
                                <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={extraFilter.occupationMatch === "any"} aria-pressed={extraFilter.occupationMatch === "any"} onclick={() => { extraFilter = { ...extraFilter, occupationMatch: "any" }; visibleCount = PAGE_SIZE; }}>{text("c3_peopleViewMatchAny", "满足任一")}</button>
                            </div>
                        {/if}
                    </div>
                    <div class="lvct-form__item">
                        <span>{text("peopleFilterRelationStatusLabel", "")}</span>
                        <div class="lvct-people__moremenu-tags" role="group" aria-label={text("peopleFilterRelationStatusLabel", "")}>
                            <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={!extraFilter.heatLevel && !extraFilter.neverContacted} onclick={() => { extraFilter = { ...extraFilter, heatLevel: "", neverContacted: false }; visibleCount = PAGE_SIZE; }}>{text("peopleFilterAll", "")}</button>
                            <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={extraFilter.heatLevel === "overdue" && !extraFilter.neverContacted} disabled={recentState !== "ready"} title={recentState !== "ready" ? text("peopleFilterRecentUnavailable", "") : undefined} onclick={() => { extraFilter = { ...extraFilter, heatLevel: "overdue", neverContacted: false }; visibleCount = PAGE_SIZE; }}>{text("peopleFilterPendingContact", "")}</button>
                            <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={extraFilter.heatLevel === "hot" && !extraFilter.neverContacted} disabled={recentState !== "ready"} title={recentState !== "ready" ? text("peopleFilterRecentUnavailable", "") : undefined} onclick={() => { extraFilter = { ...extraFilter, heatLevel: "hot", neverContacted: false }; visibleCount = PAGE_SIZE; }}>{text("peopleFilterHot", "")}</button>
                            <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={extraFilter.heatLevel === "cooling" && !extraFilter.neverContacted} disabled={recentState !== "ready"} title={recentState !== "ready" ? text("peopleFilterRecentUnavailable", "") : undefined} onclick={() => { extraFilter = { ...extraFilter, heatLevel: "cooling", neverContacted: false }; visibleCount = PAGE_SIZE; }}>{text("peopleFilterCooling", "")}</button>
                            <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={extraFilter.neverContacted} disabled={recentState !== "ready"} onclick={() => { extraFilter = { ...extraFilter, heatLevel: "", neverContacted: !extraFilter.neverContacted }; visibleCount = PAGE_SIZE; }}>{text("peopleFilterNever", "")}</button>
                        </div>
                    </div>
                    <label class="lvct-form__item">{text("peopleFilterRegionLabel", "")}<input class="b3-text-field" type="text" maxlength="80" placeholder={text("peopleFilterRegionPlaceholder", "")} value={extraFilter.region ?? ""} oninput={(event) => { extraFilter = { ...extraFilter, region: event.currentTarget.value }; visibleCount = PAGE_SIZE; }} /></label>
                    <details class="lvct-people__moremenu-fold" open={advCount > 0}>
                        <summary class="lvct-people__moremenu-fold-sum">
                            <span>{text("c3_peopleViewMoreExactFiltersP0", "更多精确条件{p0}", { p0: advCount > 0 ? ` (${advCount})` : "" })}</span>
                            <span aria-hidden="true">▾</span>
                        </summary>
                        <div class="lvct-people__moremenu-fold-body">
                            <div class="lvct-form__item">
                                <span>{text("c3_peopleViewLastInteractionDate", "最近互动日期")}</span>
                                <div style="display:flex; gap:6px; align-items:center">
                                    <input type="date" class="b3-text-field fn__block" bind:value={extraFilter.recentFrom} disabled={recentState !== "ready"} aria-label="最近互动起始日期" />
                                    <span>~</span>
                                    <input type="date" class="b3-text-field fn__block" bind:value={extraFilter.recentTo} disabled={recentState !== "ready"} aria-label="最近互动截止日期" />
                                </div>
                            </div>
                            <label class="lvct-form__item">{text("orgAffiliationWork", "工作单位")}<input class="b3-text-field" type="text" maxlength="200" value={extraFilter.workQuery ?? ""} oninput={(event) => { extraFilter = { ...extraFilter, workQuery: event.currentTarget.value }; visibleCount = PAGE_SIZE; }} /></label>
                            <label class="lvct-form__item">{text("orgAffiliationEducation", "学校")}<input class="b3-text-field" type="text" maxlength="200" value={extraFilter.educationQuery ?? ""} oninput={(event) => { extraFilter = { ...extraFilter, educationQuery: event.currentTarget.value }; visibleCount = PAGE_SIZE; }} /></label>
                            <label class="lvct-form__item">{text("c3_peopleViewRelationshipToMe", "与我的关系称谓")}<input class="b3-text-field" type="text" maxlength="80" value={extraFilter.relationshipLabel ?? ""} oninput={(event) => { extraFilter = { ...extraFilter, relationshipLabel: event.currentTarget.value }; visibleCount = PAGE_SIZE; }} /></label>
                            <label class="lvct-form__item">
                                <span>{text("peopleFilterStage", "")}</span>
                                <select
                                    class="b3-select fn__block"
                                    value={extraFilter.lifecycleStage ?? ""}
                                    onchange={(event) => {
                                        extraFilter = { ...extraFilter, lifecycleStage: (event.currentTarget.value as RelationshipStageKey | "") };
                                        visibleCount = PAGE_SIZE;
                                    }}
                                >
                                    <option value="">{text("peopleFilterStageAll", "")}</option>
                                    {#each LIFECYCLE_STAGES as s (s.key)}
                                        <option value={s.key}>{s.icon} {s.label}</option>
                                    {/each}
                                </select>
                            </label>
                            <label class="lvct-form__item">
                                <span>{text("peopleFilterHeat", "")}</span>
                                <select
                                    class="b3-select fn__block"
                                    value={extraFilter.heatLevel ?? ""}
                                    disabled={recentState !== "ready"}
                                    title={recentState !== "ready" ? "最近互动读取中或读取失败，暂不能按温度筛选" : undefined}
                                    onchange={(event) => {
                                        extraFilter = { ...extraFilter, heatLevel: (event.currentTarget.value as import("../../domain/cadence").RelationshipHeatLevel | "") };
                                        visibleCount = PAGE_SIZE;
                                    }}
                                >
                                    <option value="">{text("peopleFilterHeatAll", "")}</option>
                                    <option value="overdue">{text("peopleFilterOverdueOption", "")}</option>
                                    <option value="cooling">{text("c3_peopleViewCoolingNeedsReconnecting", "❄️ 渐冷（需破冰重联）")}</option>
                                    <option value="hot">{text("c3_peopleViewWarmInTouchRecently", "🔥 温热（近期常联系）")}</option>
                                    <option value="warm">{text("c3_peopleViewRoomTempGoodStanding", "🍃 常温（状态良好）")}</option>
                                    <option value="cool">{text("c3_peopleViewABitCoolSlightlyOverdue", "🌬️ 微凉（轻度逾期）")}</option>
                                    <option value="cold">{text("c3_peopleViewFreezingDeeplyDistant", "❄️ 渐冻（深度疏远）")}</option>
                                    <option value="unknown">{text("c3_peopleViewNeverContacted", "⚪ 从未联系")}</option>
                                    <option value="paused">{text("c3_peopleViewRemindersPaused", "⏸️ 已暂停提醒")}</option>
                                </select>
                            </label>
                            <div class="lvct-form__item">
                                <span>{text("c3_peopleViewCompleteMissingFields", "资料缺项补全")}</span>
                                {#each PROFILE_GAPS as gap (gap.key)}
                                    <label class="lvct-people__moremenu-row">
                                        <input
                                            type="radio"
                                            name="lvct-profile-gap"
                                            checked={extraFilter.profileGap === gap.key}
                                            onchange={() => (extraFilter = { ...extraFilter, profileGap: extraFilter.profileGap === gap.key ? "" : gap.key })}
                                        />
                                        <span>{gap.label}</span>
                                    </label>
                                {/each}
                                {#if extraFilter.profileGap}
                                    <button
                                        type="button"
                                        class="b3-button b3-button--outline"
                                        style="margin-top:6px"
                                        disabled={!allFilteredScopeReady || filtered.length === 0}
                                        onclick={() => { if (!allFilteredScopeReady) return; if (isMobile) closeMobileSheet(false); completionPeople = filtered.map((person) => ({ ...person, tags: [...person.tags] })); completing = true; }}
                                    >{text("c3_peopleViewFillInOneByOneP0", "逐个补录（{p0}）", { p0: filtered.length })}</button>
                                {/if}
                            </div>
                        </div>
                    </details>
                    <div class="lvct-people__moremenu-footer">
                        <button type="button" class="b3-button b3-button--text" onclick={() => clearAllConditions()}>{text("c3_peopleViewResetFilters", "重置筛选")}</button>
                    </div>
                </div>
            {/if}
        </span>
    {/snippet}
    {#snippet actionControls()}
        <button class="b3-button b3-button--outline" onclick={() => { toolsOpen = false; if (isMobile) closeMobileSheet(false); dupOpen = true; }}>
            {text("peopleCleanup", "")}{duplicatePairs.length > 0 ? ` ·${duplicatePairs.length}${duplicatePairsCapped ? "（上限）" : ""}` : ""}
        </button>
        <button
            class="b3-button b3-button--outline lvct-people__tidy-btn"
            onclick={() => { toolsOpen = false; if (isMobile) closeMobileSheet(false); tidyDrawerOpen = true; }}
            title={text("peopleTidyTitle", "")}
        >
            <Sparkles size={16} strokeWidth={1.6} />{text("peopleTidy", "")}{unorganizedCount > 0 ? ` ·${unorganizedCount}` : ""}
        </button>
        <button class="b3-button b3-button--outline" onclick={() => { toolsOpen = false; if (isMobile) closeMobileSheet(false); importing = true; }}><FolderInput size={16} strokeWidth={1.6} />{text("peopleImportDocs", "")}</button>
        <button class="b3-button b3-button--outline" onclick={() => { toolsOpen = false; if (isMobile) closeMobileSheet(false); vcarding = true; }}><ContactRound size={16} strokeWidth={1.6} />{text("peopleVcard", "")}</button>
        <button class="b3-button b3-button--outline" onclick={() => { toolsOpen = false; if (isMobile) closeMobileSheet(false); regionInitialMode = "map"; regionExploring = true; }}><Compass size={16} strokeWidth={1.6} />{text("peopleRegionExplorer", "")}</button>
        {#if onListTrash}
            <button class="b3-button b3-button--outline lvct-people__trash-btn" onclick={() => { toolsOpen = false; if (isMobile) closeMobileSheet(false); trashDrawerOpen = true; }} title={text("peopleTrashBtnTip", "")}><Trash2 size={16} strokeWidth={1.6} />{text("peopleTrashBtn", "")}</button>
        {/if}
    {/snippet}
    <div class="lvct-people__toolbar lvct-people__control-surface fn__flex">
        {#if isMobile}
            <div class="lvct-people__mobile-bar fn__flex" style="width: 100%; align-items: center; gap: 6px;">
                <input
                    class="b3-text-field fn__flex-1 lvct-people__mobile-search"
                    type="search"
                    aria-label={text("peopleMobileSearchPlaceholder", "")}
                    placeholder={text("peopleMobileSearchPlaceholder", "")}
                    value={searchInput}
                    oninput={(event) => handleSearchInput((event.currentTarget as HTMLInputElement).value)}
                    onkeydown={(event) => {
                        if (isImeComposing(event)) return;
                        if (event.key === "Enter" && filtered.length === 1 && searchInput.trim()) {
                            event.preventDefault();
                            onOpenDetail(filtered[0]);
                        } else if (event.key === "Enter" && filtered.length === 0 && searchInput.trim()) {
                            event.preventDefault();
                            openAddWithName(searchInput.trim());
                        }
                    }}
                />
                <button
                    class="b3-button b3-button--outline lvct-people__mobile-filter-btn"
                    class:lvct-people__mobile-filter-btn--active={mobileSheetOpen || conditionChips.length > 0 || activeLetterFilter !== "" || isExtraFilterActive(extraFilter)}
                    aria-label={text("peopleMobileTools", "")}
                    aria-expanded={mobileSheetOpen}
                    aria-controls={mobileSheetOpen ? "lvct-people-mobile-tools-sheet" : undefined}
                    bind:this={mobileSheetTrigger}
                    onclick={openMobileSheet}
                >
                    <SlidersHorizontal size={15} strokeWidth={1.6} />
                    <span aria-hidden="true">{text("peopleFilterShort", "")}{conditionChips.length + (activeLetterFilter ? 1 : 0) > 0 ? `(${conditionChips.length + (activeLetterFilter ? 1 : 0)})` : ""}{isExtraFilterActive(extraFilter) || duplicatePairs.length > 0 ? " ·" : ""} ▾</span>
                    <span class="lvct-sr-only">{text("peopleMobileTools", "")}</span>
                </button>
                <button
                    type="button"
                    class="b3-button b3-button--outline lvct-people__mobile-occasions-btn"
                    aria-haspopup="dialog"
                    aria-label={text("peopleOccasionsHubAria", "")}
                    title={text("peopleOccasionsHubTip", "")}
                    onclick={() => { closeMobileSheet(false); occasionsHubOpen = true; }}
                >
                    <Calendar size={15} strokeWidth={1.6} />
                    <span aria-hidden="true">{text("peopleOccasionShort", "")}</span>
                </button>
                <button class="b3-button b3-button--primary lvct-people__create lvct-people__mobile-create-btn" onclick={() => (adding = true)} aria-label={text("peopleCreate", "")}><UserPlus size={15} strokeWidth={1.6} />{text("peopleCreate", "")}</button>
            </div>
        {:else}
            <!-- 桌面端搜索输入框：order -1 独占第一行，固定高度拒绝纵向拉伸 -->
            <input
                bind:this={searchInputElement}
                class="b3-text-field lvct-people__desktop-search"
                type="search"
                aria-label={text("peopleSearchPlaceholder", "")}
                placeholder={text("peopleSearchPlaceholder", "")}
                title="支持搜索姓名、别名、单位、部门、职位、学校、分组、标签、电话、微信、邮箱、地区、关系称谓及拼音简拼（空格分隔多词）"
                value={searchInput}
                oninput={(event) => handleSearchInput((event.currentTarget as HTMLInputElement).value)}
                onkeydown={(event) => {
                    if (isImeComposing(event)) return;
                    if (event.key === "Escape") {
                        if (searchInput) {
                            event.preventDefault();
                            handleSearchInput("");
                        } else {
                            (event.currentTarget as HTMLInputElement).blur();
                        }
                    } else if (event.key === "Enter" && filtered.length === 1 && searchInput.trim()) {
                        event.preventDefault();
                        onOpenDetail(filtered[0]);
                    } else if (event.key === "Enter" && filtered.length === 0 && searchInput.trim()) {
                        event.preventDefault();
                        openAddWithName(searchInput.trim());
                    }
                }}
            />

            {#if searchInput.trim() && (searchInput.includes(" ") || searchInput.includes("#") || searchInput.includes("@") || /(?:\+?86)?1\d{10}/.test(searchInput))}
                <button
                    type="button"
                    class="b3-button b3-button--small b3-button--primary lvct-people__quick-cardhop-btn"
                    style="white-space: nowrap; display: inline-flex; align-items: center; gap: 4px;"
                    title="将当前输入按自然语言快速解析为姓名、电话、邮箱、标签等字段并新建"
                    onclick={() => openAddWithName(searchInput.trim())}
                >
                    <Zap size={13} strokeWidth={1.6} /> {text("c3_peopleViewQuickAddContact", "快捷建档")}
                </button>
            {/if}

            {@render sortControls()}

            <span class="lvct-people__viewtoggle">
                <span class="lvct-seg" role="group" aria-label="切换卡片/表格/地图" title="切换卡片/表格/地图">
                    <button
                        type="button"
                        class="lvct-seg__item"
                        class:lvct-seg__item--active={viewMode === "cards"}
                        aria-pressed={viewMode === "cards"}
                        onclick={() => setViewMode("cards")}
                    ><LayoutGrid size={14} strokeWidth={1.6} />{text("peopleCards", "")}</button>
                    <button
                        type="button"
                        class="lvct-seg__item"
                        class:lvct-seg__item--active={viewMode === "table"}
                        aria-pressed={viewMode === "table"}
                        onclick={() => setViewMode("table")}
                    ><List size={14} strokeWidth={1.6} />{text("peopleTable", "")}</button>
                    <button
                        type="button"
                        class="lvct-seg__item"
                        class:lvct-seg__item--active={viewMode === "map"}
                        aria-pressed={viewMode === "map"}
                        onclick={() => setViewMode("map")}
                    ><MapIcon size={14} strokeWidth={1.6} />{text("peopleMap", "")}</button>
                </span>
                {#if viewMode === "table"}
                    <span id="lvct-people-colmenu" bind:this={colMenuWrap} style="position:relative; display:inline-flex">
                        <button
                            class="b3-button b3-button--outline"
                            aria-expanded={colMenuOpen}
                            aria-controls={colMenuOpen ? "lvct-people-colmenu-panel" : undefined}
                            aria-label="表格列设置"
                            title="表格列设置"
                            onclick={() => (colMenuOpen = !colMenuOpen)}
                        ><Columns3 size={16} strokeWidth={1.6} />{text("peopleColumnSettings", "")}</button>
                        {#if colMenuOpen}
                            <div id="lvct-people-colmenu-panel" class="lvct-people__colmenu" bind:this={colMenuPanel} role="group" aria-label="表格列显隐与顺序">
                                <p class="lvct-people__menu-title">{text("c3_peopleViewVisibleFields", "显示字段")}</p>
                                <p class="lvct-people__menu-hint">{text("c3_peopleViewReorderingOnlyAffectsTheCurrentTable", "拖动顺序只影响当前表格。")}</p>
                                <label class="lvct-people__colmenu-row" title="姓名列固定显示">
                                    <input type="checkbox" checked disabled />
                                    <span>{text("peopleName", "")}</span>
                                    <small>{text("c3_peopleViewPin", "固定")}</small>
                                </label>
                                {#each PEOPLE_TABLE_COLUMNS as key (key)}
                                    <div class="lvct-people__colmenu-row">
                                        <input
                                            type="checkbox"
                                            aria-label={`显示${columnLabel(key)}列`}
                                            checked={tableColumns.includes(key)}
                                            onchange={(event) => toggleColumn(key, (event.currentTarget as HTMLInputElement).checked)}
                                        />
                                        <span>{columnLabel(key)}</span>
                                        <span class="lvct-people__colmenu-actions">
                                            <button type="button" aria-label={`上移${columnLabel(key)}列`} title={tableColumns.indexOf(key) <= 0 ? "已经是第一列" : undefined} disabled={tableColumns.indexOf(key) <= 0} onclick={() => moveColumn(key, -1)}>↑</button>
                                            <button type="button" aria-label={`下移${columnLabel(key)}列`} title={tableColumns.indexOf(key) < 0 || tableColumns.indexOf(key) >= tableColumns.length - 1 ? "已经是最后一列" : undefined} disabled={tableColumns.indexOf(key) < 0 || tableColumns.indexOf(key) >= tableColumns.length - 1} onclick={() => moveColumn(key, 1)}>↓</button>
                                        </span>
                                    </div>
                                {/each}
                                <div class="lvct-people__colmenu-footer">
                                    <button type="button" class="b3-button b3-button--text" onclick={resetDisplayPreferences}>{text("c3_settingsViewRestoreDefaultDisplay", "恢复默认显示")}</button>
                                </div>
                            </div>
                        {/if}
                    </span>
                {/if}
            </span>

            <button
                type="button"
                class="b3-button b3-button--outline lvct-people__narrow-filter-btn lvct-people__filter-toggle-btn"
                class:lvct-people__narrow-filter-btn--active={narrowDrawerOpen || conditionChips.length > 0 || activeLetterFilter !== "" || isExtraFilterActive(extraFilter)}
                aria-expanded={narrowDrawerOpen}
                onclick={() => (narrowDrawerOpen = !narrowDrawerOpen)}
            >
                <SlidersHorizontal size={15} strokeWidth={1.6} />
                <span>{text("c3_peopleViewFilterP0", "筛选{p0} ▾", { p0: conditionChips.length + (activeLetterFilter ? 1 : 0) > 0 ? text("c3_peopleViewParenthesizedCount", "({p0})", { p0: conditionChips.length + (activeLetterFilter ? 1 : 0) }) : "" })}</span>
            </button>
            <button
                type="button"
                class="b3-button b3-button--outline lvct-people__occasions-btn"
                aria-haspopup="dialog"
                title={text("peopleOccasionsHubTip", "")}
                onclick={() => { toolsOpen = false; occasionsHubOpen = true; }}
            >
                <Calendar size={16} strokeWidth={1.6} />{text("peopleOccasion", "")}
            </button>
            <button class="b3-button b3-button--primary lvct-people__create" onclick={() => (adding = true)}><UserPlus size={16} strokeWidth={1.6} />{text("peopleCreate", "")}</button>
            <details class="lvct-people__tools-fold" bind:open={toolsOpen} bind:this={toolsMenuWrap}>
                <summary class="b3-button b3-button--outline lvct-people__tools-trigger">
                    <SlidersHorizontal size={15} strokeWidth={1.6} />{text("peopleToolsMenu", "")}{duplicatePairs.length + unorganizedCount > 0 ? ` ·${duplicatePairs.length + unorganizedCount}` : ""}
                </summary>
                <div class="lvct-people__moremenu lvct-people__tools-popover" bind:this={toolsMenuPanel} role="group" aria-label="整理与导入工具">
                    {@render actionControls()}
                </div>
            </details>
        {/if}
    </div>

    {#if isMobile}
        {@render savedViewsQuickBlock()}
    {/if}

    <!-- 手机端人脉子视图切换条：卡片 / 表格 / 地图 / 组织 -->
    {#if isMobile}
        <div class="lvct-people__mobile-subnav" role="tablist" aria-label={text("peopleMobileSubnavAria", "")}>
            <button type="button" role="tab" class="lvct-people__group-tab" class:lvct-people__group-tab--active={viewMode === "cards"} aria-selected={viewMode === "cards"} onclick={() => setViewMode("cards")}>
                <LayoutGrid size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("peopleCards", "")}
            </button>
            <button type="button" role="tab" class="lvct-people__group-tab" class:lvct-people__group-tab--active={viewMode === "table"} aria-selected={viewMode === "table"} onclick={() => setViewMode("table")}>
                <List size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("peopleTable", "")}
            </button>
            <button type="button" role="tab" class="lvct-people__group-tab" class:lvct-people__group-tab--active={viewMode === "map"} aria-selected={viewMode === "map"} onclick={() => setViewMode("map")}>
                <MapIcon size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("peopleMap", "")}
            </button>
            {#if onOpenOrgs}
                <button type="button" role="tab" aria-selected="false" class="lvct-people__group-tab" onclick={() => onOpenOrgs?.()}>
                    <Building2 size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("peopleMobileOrgs", "")}
                </button>
            {/if}
        </div>
    {/if}

    <!-- 常用分组快捷切换胶囊栏 + 卡片密度开关 -->
    {#if !isMobile && (groups.length > 0 || people.length > 0 || starredCount > 0 || viewMode === "cards" || localViews.length > 0)}
        <div class="lvct-people__subbar">
            {@render savedViewsQuickBlock()}
            {#if groups.length > 0 || people.length > 0 || starredCount > 0}
                <div class="lvct-people__group-tabs" role="tablist" aria-label="快捷分组">
                    {#if starredCount > 0}
                        <button
                            type="button"
                            role="tab"
                            aria-selected={filterStarredOnly}
                            class="lvct-people__group-tab lvct-people__group-tab--starred"
                            class:lvct-people__group-tab--active={filterStarredOnly}
                            onclick={() => { filterStarredOnly = !filterStarredOnly; visibleCount = PAGE_SIZE; }}
                            title={text("starredOnlyTip", "")}
                        ><Star size={12} strokeWidth={1.6} class="lvct-icon-inline" fill={filterStarredOnly ? "currentColor" : "none"} />{text("starredGroupTab", "", { n: starredCount })}</button>
                    {/if}
                    {#if overduePeopleCount > 0}
                        <button
                            type="button"
                            role="tab"
                            aria-selected={extraFilter.heatLevel === "overdue"}
                            class="lvct-people__group-tab lvct-people__group-tab--overdue"
                            class:lvct-people__group-tab--active={extraFilter.heatLevel === "overdue"}
                            onclick={() => {
                                extraFilter = {
                                    ...extraFilter,
                                    heatLevel: extraFilter.heatLevel === "overdue" ? "" : "overdue",
                                };
                                filterStarredOnly = false;
                                visibleCount = PAGE_SIZE;
                            }}
                            title={text("overdueHeatTip", "")}
                        ><Clock size={12} strokeWidth={1.6} class="lvct-icon-inline" />{text("overdueGroupTab", "", { n: overduePeopleCount })}</button>
                    {/if}
                    <button
                        type="button"
                        role="tab"
                        aria-selected={groupFilter === "" && !filterStarredOnly && extraFilter.heatLevel !== "overdue"}
                        class="lvct-people__group-tab"
                        class:lvct-people__group-tab--active={groupFilter === "" && !filterStarredOnly && extraFilter.heatLevel !== "overdue"}
                        onclick={() => { groupFilter = ""; filterStarredOnly = false; if (extraFilter.heatLevel === "overdue") extraFilter = { ...extraFilter, heatLevel: "" }; visibleCount = PAGE_SIZE; }}
                    >{text("allGroupTab", "", { n: people.length })}</button>
                    {#each groups as g (g)}
                        {@const count = people.filter((p) => p.group === g).length}
                        <button
                            type="button"
                            role="tab"
                            aria-selected={groupFilter === g && !filterStarredOnly}
                            class="lvct-people__group-tab"
                            class:lvct-people__group-tab--active={groupFilter === g && !filterStarredOnly}
                            onclick={() => { groupFilter = groupFilter === g ? "" : g; filterStarredOnly = false; visibleCount = PAGE_SIZE; }}
                        >{g} ({count})</button>
                    {/each}
                </div>
            {/if}
            {#if viewMode === "cards"}
                <span class="lvct-seg lvct-people__density-seg" role="group" aria-label="卡片密度" title="卡片密度">
                    <button
                        type="button"
                        class="lvct-seg__item"
                        class:lvct-seg__item--active={cardDensity === "comfortable"}
                        aria-pressed={cardDensity === "comfortable"}
                        onclick={() => (cardDensity = "comfortable")}
                        title="详细卡片视图"
                    >{text("c3_peopleViewDetailed", "详细")}</button>
                    <button
                        type="button"
                        class="lvct-seg__item"
                        class:lvct-seg__item--active={cardDensity === "compact"}
                        aria-pressed={cardDensity === "compact"}
                        onclick={() => (cardDensity = "compact")}
                        title="紧凑卡片视图：一屏浏览更多联系人"
                    >{text("c3_peopleViewCompact", "紧凑")}</button>
                </span>
            {/if}
        </div>
    {/if}

    {#snippet alphabetBarBlock()}
        {#if people.length > 8}
            <div class="lvct-people__alphabet-bar" class:lvct-people__alphabet-bar--compact={people.length > 60} role="navigation" aria-label={text("alphabetBarAria", "")}>
                <button
                    type="button"
                    class="lvct-people__alphabet-btn lvct-people__alphabet-btn--all"
                    class:lvct-people__alphabet-btn--active={activeLetterFilter === ""}
                    onclick={clearLetterFilter}
                    title={text("alphabetAllTip", "")}
                >A-Z</button>
                {#each ALPHABET_LETTERS as letter (letter)}
                    {@const hasItems = alphabetData.activeLetters.has(letter)}
                    <button
                        type="button"
                        class="lvct-people__alphabet-btn"
                        class:lvct-people__alphabet-btn--active={activeLetterFilter === letter}
                        disabled={!hasItems}
                        onclick={() => selectLetterFilter(letter)}
                        title={hasItems ? text("alphabetFilterTip", "", { letter }) : text("alphabetFilterEmptyTip", "", { letter })}
                    >{letter}</button>
                {/each}
                {#if alphabetData.activeLetters.has("#")}
                    <button
                        type="button"
                        class="lvct-people__alphabet-btn"
                        class:lvct-people__alphabet-btn--active={activeLetterFilter === "#"}
                        onclick={() => selectLetterFilter("#")}
                        title={text("alphabetOtherTip", "")}
                    >#</button>
                {/if}
            </div>
        {/if}
    {/snippet}

    {#snippet tagFiltersBlock()}
        {#if tags.length > 0}
            <div class="lvct-people__filters" class:lvct-people__filters--grouped={tagsExpanded && tags.length > TAG_PREVIEW_LIMIT} aria-label="标签筛选">
                {#if !tagsExpanded || tags.length <= TAG_PREVIEW_LIMIT}
                    <span class="ft__smaller ft__on-surface">{text("peopleTags", "")}</span>
                    {#each previewTags as tag (tag)}
                        <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={tagFilter.includes(tag)} aria-pressed={tagFilter.includes(tag)} onclick={() => toggleTag(tag)}>{tag}</button>
                    {/each}
                    {#if tags.length > TAG_PREVIEW_LIMIT}
                        <button
                            type="button"
                            class="lvct-people__filter lvct-people__filter-toggle"
                            onclick={() => (tagsExpanded = true)}
                            title="展开全部标签并按维度分组查看"
                        >
                            {text("c3_peopleViewP0TagsExpandByGroup", "+{p0} 个标签 · 分组展开 ▾", { p0: tags.length - previewTags.length })}
                        </button>
                    {/if}
                    {#if tagFilter.length > 0}
                        <button type="button" class="lvct-people__filter-clear" onclick={() => { tagFilter = []; visibleCount = PAGE_SIZE; }}>{text("graphClearFilters", "清除筛选")}</button>
                    {/if}
                {:else}
                    <div class="lvct-people__tag-groups">
                        <div class="lvct-people__tag-groups-head">
                            <span class="ft__smaller ft__on-surface"><b>{text("peopleTags", "标签")}</b>{text("c3_peopleViewP0Total", "（共 {p0} 个）", { p0: tags.length })}</span>
                            <div class="fn__flex" style="gap: 8px; align-items: center;">
                                {#if tagFilter.length > 0}
                                    <button type="button" class="lvct-people__filter-clear" onclick={() => { tagFilter = []; visibleCount = PAGE_SIZE; }}>{text("c3_peopleViewClearFiltersP0", "清除筛选 ({p0})", { p0: tagFilter.length })}</button>
                                {/if}
                                <button type="button" class="lvct-people__filter lvct-people__filter-toggle" onclick={() => (tagsExpanded = false)}>{text("c3_peopleViewCollapseTags", "收起标签 ▴")}</button>
                            </div>
                        </div>
                        {#each groupedTags as grp (grp.key)}
                            <div class="lvct-people__tag-group-row">
                                <span class="lvct-people__tag-group-label">{grp.label}</span>
                                <div class="lvct-people__tag-group-items">
                                    {#each grp.items as tag (tag)}
                                        <button type="button" class="lvct-people__filter" class:lvct-people__filter--active={tagFilter.includes(tag)} aria-pressed={tagFilter.includes(tag)} onclick={() => toggleTag(tag)}>{tag}</button>
                                    {/each}
                                </div>
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>
        {/if}
    {/snippet}

    <!-- 拼音首字母 A-Z、已保存视图与标签筛选：按需展开于筛选抽屉中，保持默认顶栏清爽 2 层 -->
    {#if !isMobile && narrowDrawerOpen}
        <div class="lvct-people__filter-drawer" role="region" aria-label="展开筛选与视图选项">
            <div class="lvct-people__filter-drawer-row">
                {@render viewMenuControl()}
                {@render filterControls()}
            </div>
            {@render alphabetBarBlock()}
            {@render tagFiltersBlock()}
        </div>
    {/if}
    {#if isMobile && mobileSheetOpen}
        <div class="lvct-dialog-mask" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closeMobileSheet(); }}></div>
        <div
            id="lvct-people-mobile-tools-sheet"
            class="lvct-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={mobileSheetTitleId}
            tabindex="-1"
            bind:this={mobileSheetPanel}
            use:mobileSheetModalHost
            use:swipeDismiss={{ onDismiss: () => closeMobileSheet(), enabled: isMobile }}
            onkeydown={handleMobileSheetKeydown}
        >
            <div class="lvct-sheet__handle" aria-hidden="true"></div>
            <div class="lvct-sheet__bar">
                <b id={mobileSheetTitleId}>{text("peopleMobileTools", "")}</b>
                <button type="button" class="b3-button b3-button--text" bind:this={mobileSheetCloseButton} onclick={() => closeMobileSheet()}>{text("dashCollapse", "")}</button>
            </div>
            <div class="lvct-sheet__body">
                {@render sortControls()}
                {@render viewMenuControl()}
                {@render filterControls()}
                <div class="lvct-people__sheet-viewmode">
                    <span class="lvct-seg" role="group" aria-label="切换卡片/表格/地图">
                        <button type="button" class="lvct-seg__item" class:lvct-seg__item--active={viewMode === "cards"} aria-pressed={viewMode === "cards"} onclick={() => setViewMode("cards")}><LayoutGrid size={14} strokeWidth={1.6} />{text("peopleCards", "")}</button>
                        <button type="button" class="lvct-seg__item" class:lvct-seg__item--active={viewMode === "table"} aria-pressed={viewMode === "table"} onclick={() => setViewMode("table")}><List size={14} strokeWidth={1.6} />{text("peopleTable", "")}</button>
                        <button type="button" class="lvct-seg__item" class:lvct-seg__item--active={viewMode === "map"} aria-pressed={viewMode === "map"} onclick={() => { setViewMode("map"); closeMobileSheet(false); }}><MapIcon size={14} strokeWidth={1.6} />{text("peopleMap", "")}</button>
                    </span>
                    {#if viewMode === "cards"}
                        <span class="lvct-seg" role="group" aria-label="卡片密度">
                            <button type="button" class="lvct-seg__item" class:lvct-seg__item--active={cardDensity === "comfortable"} aria-pressed={cardDensity === "comfortable"} onclick={() => (cardDensity = "comfortable")}>{text("c3_peopleViewDetailed", "详细")}</button>
                            <button type="button" class="lvct-seg__item" class:lvct-seg__item--active={cardDensity === "compact"} aria-pressed={cardDensity === "compact"} onclick={() => (cardDensity = "compact")}>{text("c3_peopleViewCompact", "紧凑")}</button>
                        </span>
                    {/if}
                </div>
                {@render alphabetBarBlock()}
                {@render tagFiltersBlock()}
                {@render actionControls()}
                <button class="b3-button b3-button--outline" onclick={() => { closeMobileSheet(false); adding = true; }}><UserPlus size={16} strokeWidth={1.6} />{text("peopleCreate", "")}</button>
            </div>
        </div>
    {/if}
    {#if recentState === "loading"}
        <p role="status" aria-live="polite">{text("c3_peopleViewLoadingRecentInteractionsInteractionDatesAndNeve", "正在读取最近互动，尚未核实互动日期和从未联系状态。{p0}", { p0: recentFiltersPaused ? text("c3_peopleViewPausedRecentFilters", "相关条件已暂停，当前展示其余条件下的联系人，筛选范围待核实。") : text("c3_peopleViewRecentStatusPending", "互动状态核实后再显示最近互动。") })}</p>
    {:else if recentState === "error"}
        <div class="lvct-form__error" role="alert">
            {text("c3_peopleViewFailedToLoadRecentInteractionsP0DateRanges", "最近互动读取失败：{p0}；日期范围、从未联系和按最近互动/久未联系排序暂时不可用。若此前使用该排序，当前已切回按姓名排序；读取恢复后可重新选择。{p1}", { p0: recentError, p1: recentFiltersPaused ? text("c3_peopleViewPausedRecentFiltersStrict", "相关条件已暂停，当前展示其余条件下的联系人，筛选范围待核实；不能按此范围全选或提交未确认批次。") : text("c3_peopleViewRecentStatusUnverified", "互动状态尚未核实。") })}
            <button type="button" class="b3-button b3-button--outline" disabled={loading} title={loading ? "联系人仍在读取中" : undefined} onclick={() => void reloadRecentInteractions()}>{text("c3_peopleViewRetryRecentInteractions", "重试最近互动")}</button>
        </div>
    {/if}
    {#if people.some((person) => person.aliasProfile?.state === "unknown")}
        <p role="status">{text("c3_peopleViewAliasReadingIsNotVerifiedYetYouCan", "别名读取尚未核实，可按姓名查找；未把失败解释为无别名。")}</p>
        <button class="b3-button b3-button--text" disabled={loading} title={loading ? "联系人仍在读取中" : undefined} onclick={() => void refresh()}>{text("c3_peopleViewReloadAliases", "重新读取别名")}</button>
    {/if}
    {#if people.some((person) => person.profile?.affiliations.state === "unknown" || person.profile?.relationship.state === "unknown")}
        <p role="status">{text("c3_peopleViewSomeOrganizationOrRelationshipDataIsNotVerified", "部分组织或称谓资料尚未核实。原有联系人仍可查看；相关筛选仅使用已核实的值。")}</p>
        <button class="b3-button b3-button--text" disabled={loading} title={loading ? "联系人仍在读取中" : undefined} onclick={() => void refresh()}>{text("c3_peopleViewReloadTheThreeFields", "重新读取三项资料")}</button>
    {/if}
    {#if prefError}
        <div class="lvct-form__error" role="alert">
            {text("c3_peopleViewFailedToSaveDisplayPreferencesP0", "显示偏好保存失败：{p0}", { p0: prefError })}
            <button type="button" class="b3-button b3-button--outline" onclick={() => void persistStagedPreference(prefSync.stageRetry())}>{text("c3_peopleViewRetrySavingDisplayPreferences", "重试保存显示偏好")}</button>
        </div>
    {/if}

    {#if viewHint}<div class="lvct-people__viewhint" role="status">{viewHint}</div>{/if}

    {#if conditionChips.length > 0 && (!currentViewId || recentFiltersPaused)}
        {@const visibleConditions = (conditionChips.length <= 4 || expandAllConditions) ? conditionChips : conditionChips.slice(0, 3)}
        <div class="lvct-people__conditions" aria-label={recentFiltersPaused ? "筛选条件（含已暂停条件）" : "生效筛选条件"}>
            <span class="ft__smaller ft__on-surface">{recentFiltersPaused ? "筛选条件（含已暂停）：" : "生效条件："}</span>
            {#each visibleConditions as chip (chip.key)}
                <button type="button" class="lvct-people__condition" title="点击清除该条件" onclick={() => clearCondition(chip.key)}>
                    {chip.label} ×
                </button>
            {/each}
            {#if conditionChips.length > 4 && !expandAllConditions}
                <button
                    type="button"
                    class="b3-chip font-size-11 lvct-people__condition-more"
                    style="padding: 1px 7px; cursor: pointer;"
                    onclick={() => (expandAllConditions = true)}
                    title="展开其余生效筛选条件"
                >{text("c3_peopleViewP0Items", "+{p0} 项 ▾", { p0: conditionChips.length - 3 })}</button>
            {:else if conditionChips.length > 4 && expandAllConditions}
                <button
                    type="button"
                    class="b3-chip font-size-11 lvct-people__condition-more"
                    style="padding: 1px 7px; cursor: pointer;"
                    onclick={() => (expandAllConditions = false)}
                    title="收起多余生效筛选条件"
                >{text("c3_peopleViewCollapse", "收起 ▴")}</button>
            {/if}
            <span class="ft__smaller ft__on-surface">{recentFiltersPaused ? `· 已显示 ${filtered.length} 人，筛选范围待核实` : `· 共 ${filtered.length} 人`}</span>
            <span style="flex:1"></span>
            <button type="button" class="lvct-people__filter-clear" onclick={clearAllConditions}>{text("peopleClearAll", "")}</button>
        </div>
    {/if}

    {#if selectedIds.length > 0}
        <div class="lvct-people__batchbar" role="toolbar" aria-label={text("batchBarAria", "")}>
            <b>{text("batchSelectedCount", "", { n: selectedIds.length })}</b>
            <span>{selectionScopeLabel}；{text("batchHiddenCount", "", { n: hiddenSelectionCount })}</span>
            <button class="b3-button b3-button--outline" onclick={openBatch} disabled={batchBusy || batchOrgBusy || exportingSelected || selectionScopePending} title={selectionScopePending ? pendingScopeMessage : batchBusy || batchOrgBusy || exportingSelected ? batchBusyLabel : undefined}>{text("batchEdit", "")}</button>
            <button class="b3-button b3-button--outline" onclick={() => void openBatchOrganization()} disabled={batchBusy || batchOrgBusy || exportingSelected || selectionScopePending} title={selectionScopePending ? pendingScopeMessage : batchBusy || batchOrgBusy || exportingSelected ? batchBusyLabel : undefined}>{text("batchJoinOrg", "")}</button>
            {#if onBatchUpdateLifecycleStages}
                <button
                    class="b3-button b3-button--outline lvct-people__batch-stage-btn"
                    onclick={() => (batchStageModalOpen = true)}
                    disabled={batchBusy || batchOrgBusy || exportingSelected || selectionScopePending}
                    title={selectionScopePending ? pendingScopeMessage : batchBusy || batchOrgBusy || exportingSelected ? batchBusyLabel : undefined}
                >
                    {text("peopleBatchStage", "")}
                </button>
            {/if}
            {#if onBatchUpdateCadences}
                <button
                    class="b3-button b3-button--outline lvct-people__batch-cadence-btn"
                    onclick={openBatchCadence}
                    disabled={batchBusy || batchCadenceBusy || batchOrgBusy || exportingSelected || selectionScopePending}
                    title={selectionScopePending ? pendingScopeMessage : batchBusy || batchCadenceBusy || batchOrgBusy || exportingSelected ? batchBusyLabel : undefined}
                >
                    {text("wd1_batchCadenceBtn", "批量设节奏")}
                </button>
            {/if}
            {#if onOpenGraphPerson}
                <button
                    class="b3-button b3-button--outline"
                    onclick={() => {
                        const target = people.find((p) => selectedIdSet.has(p.itemId));
                        if (target) onOpenGraphPerson?.(target.docId);
                    }}
                    disabled={batchBusy || batchOrgBusy || exportingSelected || selectionScopePending}
                    title={text("peopleBatchViewInGraphTip", "")}
                ><Network size={14} strokeWidth={1.6} /> {text("peopleBatchViewInGraph", "")}</button>
            {/if}
            <button class="b3-button b3-button--outline" onclick={exportSelected} disabled={batchBusy || batchOrgBusy || exportingSelected || batchFlashcardsBusy || selectionScopePending} title={selectionScopePending ? pendingScopeMessage : batchBusy || batchOrgBusy || exportingSelected ? batchBusyLabel : undefined}>{text("batchExportVcard", "")}</button>
            <button
                class="b3-button b3-button--outline lvct-people__batch-csv-btn"
                onclick={exportSelectedCsv}
                disabled={batchBusy || batchOrgBusy || exportingSelected || selectionScopePending}
                title={text("peopleBatchCsvTitle", "")}
            >
                <FileSpreadsheet size={14} strokeWidth={1.6} class="lvct-icon-inline" /> {text("peopleBatchCsv", "")}
            </button>
            <button
                class="b3-button b3-button--outline lvct-people__batch-md-btn"
                onclick={copySelectedMarkdownTable}
                disabled={batchBusy || batchOrgBusy || exportingSelected || selectionScopePending}
                title={text("peopleBatchMdTitle", "")}
            >
                {#if copiedMdTable}
                    <Check size={14} strokeWidth={1.6} class="lvct-icon-inline ft__primary" />
                    <span class="ft__primary">{text("copied", "")}</span>
                {:else}
                    <Copy size={14} strokeWidth={1.6} class="lvct-icon-inline" /> {text("peopleBatchMdTable", "")}
                {/if}
            </button>
            {#if onCreateBatchFlashcardsDoc}
                <button
                    class="b3-button b3-button--outline lvct-people__batch-flashcards-btn"
                    onclick={handleBatchFlashcards}
                    disabled={batchBusy || batchOrgBusy || exportingSelected || batchFlashcardsBusy || selectionScopePending}
                    title={text("peopleBatchFlashcardsTitle", "")}
                >
                    <Layers size={14} strokeWidth={1.6} class="lvct-icon-inline" /> {batchFlashcardsBusy ? text("peopleBatchFlashcardsBusy", "") : text("peopleBatchFlashcards", "")}
                </button>
            {/if}
            {#if batchFlashcardsDocInfo}
                <button
                    type="button"
                    class="b3-button b3-button--text b3-button--small"
                    style="color: var(--lvct-accent-text); text-decoration: underline; padding: 0 4px;"
                    onclick={() => {
                        onOpenPersonDoc?.(batchFlashcardsDocInfo!.docId);
                    }}
                >
                    {text("openFlashcardsDocBtn", "")}
                </button>
            {/if}
            <button class="b3-button b3-button--cancel lvct-people__remove" onclick={removeSelected} disabled={batchBusy || batchOrgBusy || exportingSelected || batchFlashcardsBusy || selectionScopePending} title={selectionScopePending ? pendingScopeMessage : batchBusy || batchOrgBusy || exportingSelected ? batchBusyLabel : undefined}>{text("batchRemoveFromContacts", "")}</button>
            <button class="b3-button b3-button--text" disabled={batchBusy || batchOrgBusy || exportingSelected || visible.length === 0} onclick={selectVisibleScope}>{text("batchSelectVisible", "", { n: visible.length })}</button>
            <button class="b3-button b3-button--text" disabled={batchBusy || batchOrgBusy || exportingSelected || !allFilteredScopeReady || filtered.length === 0} onclick={selectAllFiltered}>{text("batchSelectFiltered", "", { n: filtered.length })}</button>
            <button class="b3-button b3-button--text" onclick={() => (selectedIds = [])} disabled={batchBusy || batchOrgBusy || exportingSelected} title={batchBusy || batchOrgBusy || exportingSelected ? batchBusyLabel : undefined}>{text("batchCancelSelection", "")}</button>
            {#if selectionScopePending}<span role="status">{pendingScopeMessage}</span>{/if}
        </div>
    {/if}

    {#snippet rosterProgress()}
        <div class="lvct-people__progress" role="status" aria-live="polite">
            {text("c3_peopleViewLoadedP0P1People", "已加载 {p0} / {p1} 人", { p0: people.length, p1: rosterTotal })}
            {#if rosterLoadingMore}
                {text("c3_peopleViewLoadingMoreContacts", "· 正在读取后续联系人")}
                <button type="button" class="b3-button b3-button--text" onclick={stopRosterLoading}>{text("peopleEmptyStopLoading", "停止继续读取")}</button>
            {:else if rosterLoadError}
                {text("c3_peopleViewFailedToLoadMoreP0", "· 后续读取失败：{p0}", { p0: rosterLoadError })}
                <button type="button" class="b3-button b3-button--text" onclick={resumeRosterLoading}>{text("c3_peopleViewRetryLoadingMore", "重试后续读取")}</button>
            {:else if rosterHasMore}
                {text("c3_peopleViewNotFullyLoadedYetThisPassAutoLoads", "· 尚未读取完，本段最多自动读取 {p0} 页", { p0: AUTO_ROSTER_PAGE_LIMIT })}
                <button type="button" class="b3-button b3-button--text" onclick={resumeRosterLoading}>{text("peopleEmptyResumeLoading", "继续读取")}</button>
            {:else if queryProjectionIncomplete}
                {text("c3_peopleViewSearchDataIsNotVerifiedYetShowingKnown", "· 搜索资料尚未核实，当前仅为已知结果")}
            {:else if recentFiltersPaused}
                {text("c3_peopleViewRecentInteractionFilterScopePendingVerification", "· 最近互动筛选范围待核实")}
            {:else if !rosterComplete}
                {text("c3_peopleViewVerifyingFullRoster", "· 正在核实完整名册")}
            {/if}
        </div>
    {/snippet}
    {#if !loading && !errorText && filtered.length > 0 && (rosterLoadingMore || rosterLoadError || rosterHasMore || queryProjectionIncomplete || recentFiltersPaused || !rosterComplete)}
        <div class="lvct-people__list-context">
            {@render rosterProgress()}
        </div>
    {/if}
    {#if batchResult}<p role="status" tabindex="-1" bind:this={batchResultElement}>{batchResult}</p>{/if}
    {#if batchError && !batchOpen}
        <div class="lvct-form__error" role="alert">{text("c3_peopleViewBatchOperationFailedP0", "批量操作失败：{p0}", { p0: batchError })}</div>
    {/if}

    {#if focusLabel}
        {@const isOrgFocus = focusLabel.startsWith("组织 · ")}
        {@const isOccasionFocus = focusLabel.startsWith("群体活动") || focusLabel.includes("Occasion")}
        {@const isSameCityFocus = focusLabel.startsWith("同城人脉 · ")}
        {@const isSameHometownFocus = focusLabel.startsWith("同乡人脉 · ")}
        {@const isCityFocus = isSameCityFocus || focusLabel.startsWith("城市 · ") || focusLabel.includes("城市")}
        <div class="lvct-people__focusbar">
            <span>{isOrgFocus ? text("focusFromOrg", "来自组织") : isOccasionFocus ? text("focusFromOccasion", "来自活动") : isSameCityFocus ? text("focusSameCity", "同城筛选") : isSameHometownFocus ? text("focusSameHometown", "同乡筛选") : isCityFocus ? text("focusFromCity", "来自城市") : text("focusFromDashboard", "来自首页")}{text("c3_peopleViewP0P1People", "：{p0}（{p1} 人）", { p0: focusLabel, p1: filtered.length })}</span>
            <button type="button" onclick={onClearFocus}>{isOrgFocus ? text("focusClearOrg", "清除组织筛选") : isOccasionFocus ? text("focusClearOccasion", "清除活动筛选") : isSameCityFocus ? text("focusClearSameCity", "清除同城筛选") : isSameHometownFocus ? text("focusClearSameHometown", "清除同乡筛选") : isCityFocus ? text("focusClearCity", "清除城市筛选") : text("focusClearDashboard", "清除首页筛选")}</button>
        </div>
    {/if}

    {#if demoContactsSeeded || demoSeedBusy || demoClearBusy || demoActionError}
        <div class="lvct-people__demo-banner" role="status">
            <span>
                {demoClearBusy
                    ? text("demoPeopleClearing", "正在清除虚拟人脉…")
                    : demoSeedBusy
                        ? text("demoPeopleSeeding", "正在创建虚拟人脉…")
                        : demoContactsSeeded
                            ? text("demoPeopleSeeded", "已创建 3 位虚拟人脉用于体验，可随时一键清除。")
                            : ""}
            </span>
            {#if demoActionError}<span class="lvct-people__demo-error" role="alert">{demoActionError}</span>{/if}
            {#if demoContactsSeeded}
                <button type="button" class="b3-button b3-button--outline" data-testid="sandbox-clear-people" disabled={demoClearBusy || demoSeedBusy} onclick={() => void handleClearDemoContacts()}>
                    {demoClearBusy ? text("demoPeopleClearing", "正在清除虚拟人脉…") : text("demoPeopleClear", "一键清除虚拟人脉")}
                </button>
            {/if}
        </div>
    {/if}

    {#if errorText}
        <div class="lvct-form__error" role="alert">
            <p>{text("c3_peopleViewFailedToLoadContactsP0", "联系人加载失败：{p0}", { p0: errorText })}</p>
            <button type="button" class="b3-button b3-button--outline" disabled={loading} onclick={() => void refresh()}>{text("peopleReload", "")}</button>
        </div>
    {:else if loading && (people.length === 0 || filtered.length === 0)}
        <div class="lvct-people__skeleton" aria-busy="true" aria-label="联系人加载中">
            {#each Array(6) as _, index (index)}
                <div class="lvct-people__skeleton-card">
                    <span class="lvct-skeleton lvct-skeleton--avatar"></span>
                    <span class="lvct-skeleton lvct-skeleton--name"></span>
                    <span class="lvct-skeleton lvct-skeleton--meta"></span>
                </div>
            {/each}
        </div>
    {:else if rosterLoadError && filtered.length === 0}
        <div class="lvct-empty" role="alert">
            <div class="lvct-empty__icon" aria-hidden="true"><ContactRound size={24} strokeWidth={1.8}/></div>
            <b>{text("peopleEmptyRosterMoreTitle", "联系人读取未完成")}</b>
            <p>{text("c3_peopleViewLoadedP0PeopleFailedToLoadMoreContacts", "已读取 {p0} 人，后续联系人读取失败：{p1}", { p0: people.length, p1: rosterLoadError })}</p>
            <div class="lvct-empty__actions">
                <button type="button" class="b3-button b3-button--outline" disabled={rosterLoadingMore} onclick={resumeRosterLoading}>{text("c3_peopleViewRetryLoadingMore", "重试后续读取")}</button>
            </div>
        </div>
    {:else if recentFiltersPaused && filtered.length === 0}
        <div class="lvct-empty" role="status">
            <div class="lvct-empty__icon" aria-hidden="true"><ContactRound size={24} strokeWidth={1.8}/></div>
            <b>{text("c3_peopleViewRecentInteractionFilterScopePendingVerification2", "最近互动筛选范围待核实")}</b>
            <p>{text("c3_peopleViewNoVerifiableMatchingResultsRightNowLastInteracti", "当前没有可核实的命中结果；最近互动日期或从未联系状态尚未读取完成，不能判断筛选范围是否为空。")}</p>
        </div>
    {:else if filtered.length === 0}
        <div class="lvct-empty">
            <div class="lvct-empty__icon" aria-hidden="true">
                {#if people.length === 0 && rosterTotal === 0 && rosterComplete && resolveEffectiveMotion().mascot}
                    {@html lvMascot("wave", { class: "lvct-empty__mascot" })}
                {:else}
                    <ContactRound size={24} strokeWidth={1.8}/>
                {/if}
            </div>
            <b>{people.length === 0 && rosterTotal === 0 && rosterComplete ? text("peopleEmptyNoContactsTitle", "") : rosterHasMore ? text("peopleEmptyRosterMoreTitle", "") : queryProjectionIncomplete ? text("peopleEmptyProjectionIncompleteTitle", "") : !rosterComplete ? text("peopleEmptyRosterIncompleteTitle", "") : text("peopleEmptyFilteredTitle", "")}</b>
            <p>{people.length === 0 && rosterTotal === 0 && rosterComplete ? text("peopleEmptyNoContactsDesc", "") : rosterHasMore ? text("peopleEmptyRosterMoreDesc", "", { loaded: people.length, total: rosterTotal }) : queryProjectionIncomplete ? text("peopleEmptyProjectionIncompleteDesc", "") : !rosterComplete ? text("peopleEmptyRosterIncompleteDesc", "") : text("peopleEmptyFilteredDesc", "")}</p>
            {#if people.length === 0 && rosterTotal === 0}
                <div class="lvct-empty__actions">
                    <button class="b3-button b3-button--text" onclick={() => (adding = true)}>＋ {text("peopleCreate", "")}</button>
                    <button class="b3-button b3-button--outline" onclick={() => (importing = true)}>{text("peopleEmptyCollectDocs", "")}</button>
                    <button class="b3-button b3-button--outline" onclick={() => (vcarding = true)}>{text("peopleEmptyImportVcard", "")}</button>
                    {#if onSeedDemoContacts}
                        <button class="b3-button b3-button--outline" data-testid="sandbox-enter-people" title={text("sandboxEnterHint", "30 秒可逆体验沙盒：仅创建示例数据，可随时在顶栏一键清空且零残留")} disabled={demoSeedBusy || demoClearBusy} onclick={() => void handleSeedDemoContacts()}>
                            <Sparkles size={15} strokeWidth={1.6} /> {demoSeedBusy ? text("demoPeopleSeeding", "正在创建虚拟人脉…") : text("demoPeopleSeed", "一键体验 3 位虚拟人脉")}
                        </button>
                    {/if}
                </div>
            {:else if rosterHasMore}
                <div class="lvct-empty__actions">
                    {#if rosterLoadingMore}
                        <button class="b3-button b3-button--outline" onclick={stopRosterLoading}>{text("peopleEmptyStopLoading", "")}</button>
                    {:else}
                        <button class="b3-button b3-button--outline" onclick={resumeRosterLoading}>{text("peopleEmptyResumeLoading", "")}</button>
                    {/if}
                </div>
            {:else}
                <div class="lvct-empty__actions">
                    {#if searchText.trim()}
                        <button class="b3-button b3-button--primary" onclick={() => openAddWithName(searchText.trim())}>
                            <UserPlus size={15} strokeWidth={1.6} /> {text("peopleEmptyQuickCreate", "", { name: searchText.trim() })}
                        </button>
                    {/if}
                    <button class="b3-button b3-button--outline" onclick={clearAllConditions}>{text("peopleEmptyClearFilters", "")}</button>
                </div>
            {/if}
        </div>
    {:else if viewMode === "map"}
        <OfflineContactsMapLoader
            contacts={filtered}
            {groups}
            {lastDaysAgoByDocId}
            notebookId={settings.notebookId}
            {settings}
            initialCity={mapFocusCity}
            initialPerspective={mapFocusPerspective}
            {isMobile}
            {i18n}
            {onSaveLocations}
            {onLoadChannels}
            {onSaveChannels}
            amapEnabled={preferences.amapAddressSearchEnabled}
            onShowCityList={() => { regionInitialMode = "list"; regionExploring = true; }}
            onOpenDetail={(person) => onOpenDetail(person)}
            onOpenDoc={onOpenPersonDoc}
            onFilterCity={(city, perspective) => {
                extraFilter = {
                    ...extraFilter,
                    region: city,
                    regionMode: perspective === "hometown" ? "hometown" : "resident",
                };
                setViewMode("cards");
            }}
        />
    {:else if viewMode === "cards"}
        <div class="lvct-people__cards" class:lvct-people__cards--compact={cardDensity === "compact"} bind:this={peopleListElement} tabindex="-1" aria-label="联系人列表">
            {#if virtualized && virtualTopSpacer > 0}<div class="lvct-people__virtual-spacer" style={`height:${virtualTopSpacer}px`} aria-hidden="true"></div>{/if}
            {#each renderedVisible as person (person.itemId)}
                <PersonCard
                    {i18n}
                    {person}
                    {isMobile}
                    compact={cardDensity === "compact"}
                    cardFields={preferences.cardFields}
                    privacyShield={Boolean(preferences.privacyShieldEnabled)}
                    starred={isPersonStarred(preferences, person.docId)}
                    onToggleStarred={() => void handleToggleStarred(person.docId)}
                    {onOpenGraphPerson}
                    selected={selectedIdSet.has(person.itemId)}
                    active={activePersonId === person.itemId || keyboardSelectedId === person.itemId}
                    recent={recent[person.docId]}
                    recentUnknown={recentState !== "ready"}
                    {onOpenPersonDoc}
                    onToggleSelected={(selected) => toggleSelected(person.itemId, selected)}
                    onOpen={onOpenDetail}
                    onOpenActivity={(p) => onOpenDetail(p, "activity")}
                    kinshipHits={searchText.trim() ? findMatchedKinshipMembers(person, searchText) : []}
                />
            {/each}
            {#if virtualized && virtualBottomSpacer > 0}<div class="lvct-people__virtual-spacer" style={`height:${virtualBottomSpacer}px`} aria-hidden="true"></div>{/if}
        </div>
    {:else}
        {#if isMobile}<p class="lvct-people__scroll-hint">{text("c3_peopleViewSwipeLeftOrRightToSeeMoreFields", "左右滑动查看更多字段")}</p>{/if}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -- keyboard users need to focus the horizontal scroll region -->
        <div class="lvct-people__table-wrap" bind:this={peopleListElement} role="region" tabindex="0" aria-label="联系人表格，可左右滚动查看更多字段">
            <table class="b3-table">
                <thead>
                    <tr>
                        <th class="lvct-people__select-cell">
                            <input
                                type="checkbox"
                                bind:this={visibleSelectionToggle}
                                aria-label={allVisibleSelected ? text("deselectVisibleContacts", "") : text("selectVisibleContacts", "")}
                                aria-checked={someVisibleSelected ? "mixed" : allVisibleSelected ? "true" : "false"}
                                checked={allVisibleSelected}
                                onchange={(event) => toggleAllVisible((event.currentTarget as HTMLInputElement).checked)}
                            />
                        </th>
                        <th>{text("peopleName", "")}</th>
                        {#each tableColumns as column (column)}<th>{columnLabel(column)}</th>{/each}
                    </tr>
                </thead>
                <tbody>
                    {#if virtualized}<tr class="lvct-people__virtual-row" aria-hidden="true"><td colspan={tableColumns.length + 2} style={`height:${virtualTopSpacer}px`}></td></tr>{/if}
                    {#each renderedVisible as person (person.itemId)}
                        {@const tableKinshipHits = searchText.trim() ? findMatchedKinshipMembers(person, searchText) : []}
                        <tr tabindex="-1" class:lvct-people__row--active={activePersonId === person.itemId || keyboardSelectedId === person.itemId} data-person-item-id={person.itemId}
                            onclick={(event) => { event.currentTarget.focus({ preventScroll: true }); onOpenDetail(person); }}>
                            <td class="lvct-people__select-cell">
                                <input
                                    type="checkbox"
                                    aria-label={`选择 ${person.name}`}
                                    checked={selectedIdSet.has(person.itemId)}
                                    onclick={(event) => event.stopPropagation()}
                                    onchange={(event) => toggleSelected(person.itemId, (event.currentTarget as HTMLInputElement).checked)}
                                />
                            </td>
                            <td class="lvct-people__name-cell">
                                <button type="button" class="lvct-people__name-btn" aria-label={`查看 ${person.name} 的详情`} onclick={(event) => { event.stopPropagation(); onOpenDetail(person); }}>
                                    <b>{person.name}</b>
                                </button>
                                {#if tableKinshipHits.length > 0}
                                    <span class="lvct-person-card__kinship-hit" title={`亲属关联命中：${tableKinshipHits.map((k) => (k.relationLabel ? `${k.name}（${k.relationLabel}）` : k.name)).join("、")}`}>
                                        {text("c3_peopleViewFamilyLinksP0", "亲属关联：{p0}", { p0: tableKinshipHits.map((k) => (k.relationLabel ? text("c3_peopleViewNameWithRelation", "{p0}（{p1}）", { p0: k.name, p1: k.relationLabel }) : k.name)).join(text("c3_listSeparator", "、")) })}
                                    </span>
                                {/if}
                                {#if onOpenGraphPerson}<button type="button" class="lvct-people__open-doc" title={`在关系图谱中查看 ${person.name}`} aria-label={`在关系图谱中查看 ${person.name}`} onclick={(event) => { event.stopPropagation(); onOpenGraphPerson?.(person.docId); }}><Network size={16} strokeWidth={1.6} /></button>{/if}
                                {#if onOpenPersonDoc}<button type="button" class="lvct-people__open-doc" title={`打开 ${person.name} 的文档`} aria-label={`打开 ${person.name} 的文档`} onclick={(event) => { event.stopPropagation(); onOpenPersonDoc(person.docId); }}><ExternalLink size={16} strokeWidth={1.6} /></button>{/if}
                            </td>
                            {#each tableColumns as column (column)}
                                <td>
                                    {#if column === "group"}{person.group || "—"}
                                    {:else if column === "phone"}
                                        {#if preferences.privacyShieldEnabled && !tablePrivacyRevealedIds[person.docId]}
                                            <button type="button" class="lvct-people__privacy-reveal" title="隐私盾已开启，点击显形 5 秒" onclick={(event) => revealTablePrivacy(event, person.docId)}>{maskPhone(person.phone) || "—"}</button>
                                        {:else}{person.phone || "—"}{/if}
                                    {:else if column === "wechat"}
                                        {#if preferences.privacyShieldEnabled && !tablePrivacyRevealedIds[person.docId]}
                                            <button type="button" class="lvct-people__privacy-reveal" title="隐私盾已开启，点击显形 5 秒" onclick={(event) => revealTablePrivacy(event, person.docId)}>{maskWechat(person.wechat) || "—"}</button>
                                        {:else}{person.wechat || "—"}{/if}
                                    {:else if column === "birthday"}{person.birthday ? formatBirthdayDisplay(person.birthday, person.isLunar, Boolean(person.lunarLeap)) : "—"}
                                    {:else if column === "recent"}{recentState !== "ready" ? "待核实" : recent[person.docId]?.localDate ?? "—"}
                                    {:else if column === "org"}{allContactOrgDisplay(person, "work") || profileText(person.profile, "work")}
                                    {:else if column === "school"}{allContactOrgDisplay(person, "education") || profileText(person.profile, "education")}
                                    {:else if column === "relationship"}{profileText(person.profile, "relationship")}
                                    {:else}{person.tags.join(" · ") || "—"}{/if}
                                </td>
                            {/each}
                        </tr>
                    {/each}
                    {#if virtualized}<tr class="lvct-people__virtual-row" aria-hidden="true"><td colspan={tableColumns.length + 2} style={`height:${virtualBottomSpacer}px`}></td></tr>{/if}
                </tbody>
            </table>
        </div>
    {/if}

    {#if filtered.length > visibleCount}
        <button class="b3-button b3-button--outline lvct-people__more" onclick={() => (visibleCount += defaultPageSize)}>
            {text("c3_peopleViewLoadMoreShowingP0P1", "加载更多（已显示 {p0} / {p1}）", { p0: visible.length, p1: filtered.length })}
        </button>
    {/if}

    {#if searchText.trim() && relatedOnlyNeighbors.length > 0 && viewMode !== "map" && !activeLetterFilter}
        <div class="lvct-people__related-fold">
            <button type="button" class="b3-button b3-button--text lvct-people__related-toggle" aria-expanded={relatedExpanded} onclick={() => (relatedExpanded = !relatedExpanded)}>
                {relatedExpanded ? "收起关联联系人" : `另有 ${relatedOnlyNeighbors.length} 位与搜索结果相关联的人（点击展开）`}
            </button>
            {#if relatedExpanded}
                <div class="lvct-people__related-list">
                    {#each relatedOnlyNeighbors as item (item.person.itemId)}
                        <button type="button" class="lvct-people__related-chip" onclick={() => onOpenDetail(item.person)}>
                            <b>{item.person.name}</b>
                            <span>{text("c3_peopleViewLinkedViaP0", "关联：{p0}", { p0: item.viaNames.join(text("c3_listSeparator", "、")) })}</span>
                        </button>
                    {/each}
                </div>
            {/if}
        </div>
    {/if}

    {#if adding}
        <LvctDialog title="新建联系人" initialFocusSelector="#lvct-contact-name" beforeClose={() => addPersonLazyRef?.requestClose?.() ?? Promise.resolve(true)} onClose={() => { adding = false; addPersonInitial = undefined; }}>
            <LazyContactsLowFreq
                bind:this={addPersonLazyRef}
                name="add-person"
                loadingTitle="正在加载新建联系人…"
                props={{
                    settings,
                    i18n,
                    initial: addPersonInitial,
                    availableGroups: groups,
                    people,
                    onCreated: (person: ContactSummary, opts?: { openDetail?: boolean }) => {
                        void refresh();
                        addPersonInitial = undefined;
                        if (opts?.openDetail) {
                            adding = false;
                            onOpenDetail(person, "records");
                        } else {
                            lvNotify.capsule({
                                source: text("tabTitle", ""),
                                message: text("contactCreatedToast", "", { name: person.name }),
                                level: "success",
                                duration: 4500,
                                action: {
                                    label: text("viewDetailAction", ""),
                                    onClick: () => onOpenDetail(person, "records"),
                                },
                            });
                        }
                    },
                    onLoadOrgCandidates,
                    onCreateOrganization,
                    onCreateSelfProfile,
                    onLoadSelfCandidates,
                    onPreviewSelfIdentityChange,
                    onApplySelfIdentityChange,
                    onValidateExtended,
                    onSaveExtended,
                    amapEnabled: preferences.amapAddressSearchEnabled,
                    onClose: () => { adding = false; addPersonInitial = undefined; },
                }}
            />
        </LvctDialog>
    {/if}

    {#if importing}
        <LvctDialog title="导入已有文档为联系人" wide onClose={() => (importing = false)}>
            <LazyContactsLowFreq
                name="import-dialog"
                loadingTitle="正在加载导入联系人…"
                props={{
                    i18n,
                    settings,
                    availableGroups: groups,
                    onImported: (count: number) => {
                        if (count > 0) refresh();
                    },
                    onClose: () => (importing = false),
                }}
            />
        </LvctDialog>
    {/if}

    {#if removeDialogOpen}
        <LvctDialog
            title={`移除联系人 · ${removeTargets.length} 人`}
            beforeClose={() => Promise.resolve(!batchBusy)}
            onClose={closeRemoveDialog}
        >
            <div class="lvct-form" style="padding: 12px 4px; display: flex; flex-direction: column; gap: 14px;">
                <p style="margin: 0; line-height: 1.6;">
                    {text("c3_peopleViewP0P1WillBeRemovedFromTheContacts", "将从人脉名册移除「{p0}{p1}」，共 {p2} 人{p3}。", { p0: removeTargets.slice(0, 5).map((person) => person.name).join(text("c3_listSeparator", "、")), p1: removeTargets.length > 5 ? text("c3_peopleViewAndP0MorePeople", " 等 {p0} 人", { p0: removeTargets.length }) : "", p2: removeTargets.length, p3: hiddenSelectionCount > 0 ? text("c3_peopleViewIncludingP0OutsideFilter", "（含筛选外 {p0} 人）", { p0: hiddenSelectionCount }) : "" })}
                </p>
                <p class="ft__smaller ft__on-surface" style="margin: 0; line-height: 1.6;">
                    {text("c3_peopleViewTheFullProfileAndRelationshipSnapshotWillBe", "完整资料与关系快照会保存到插件的人脉回收站，30 天内可一键恢复。默认不会移动或删除原人物文档，文档仍留在原位置；互动记录也会保留。")}
                </p>
                {#if onRemoveContactsToTrash}
                    <label style="display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border: 1px solid var(--b3-border-color); border-radius: 6px; cursor: pointer;">
                        <input type="checkbox" bind:checked={removeArchiveDocument} disabled={batchBusy} style="margin-top: 2px;" />
                        <span>
                            <span style="font-weight: 600;">{text("detailRemoveArchiveToggle", "同时把人物文档移动到「已删除人脉」")}</span>
                            <span class="ft__smaller ft__on-surface" style="display: block; margin-top: 4px; line-height: 1.6;">
                                {text("detailRemoveArchiveHint", "仅改变文档文件夹位置，不删除正文与关系；恢复联系人时会自动移回原位置。30 天回收站快照只保存资料与关系，和人物文档本身相互独立。")}
                            </span>
                        </span>
                    </label>
                {/if}
                {#if removeDialogError}
                    <div class="lvct-form__error" role="alert">{removeDialogError}</div>
                {/if}
                <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 4px;">
                    <button class="b3-button b3-button--cancel" onclick={closeRemoveDialog} disabled={batchBusy}>{text("cancel", "")}</button>
                    <button class="b3-button b3-button--error" onclick={() => void executeRemoveSelected()} disabled={batchBusy}>
                        {batchBusy ? "移除中…" : removeArchiveDocument ? "移动文档并移除" : "仅从名册移除"}
                    </button>
                </div>
            </div>
        </LvctDialog>
    {/if}

    {#if vcarding}
        <LvctDialog title="通讯录批量导入/导出（Excel/CSV/vCard）" wide onClose={() => (vcarding = false)}>
            <LazyContactsLowFreq
                name="vcard"
                loadingTitle="正在加载通讯录导入导出…"
                props={{
                    settings,
                    i18n,
                    filteredPeople: filtered,
                    selectedPeople,
                    hasActiveFilter: conditionChips.length > 0,
                    onImported: (count: number) => {
                        if (count > 0) refresh();
                    },
                    onClose: () => (vcarding = false),
                }}
            />
        </LvctDialog>
    {/if}

    {#if batchOpen}
        <LvctDialog title={`批量编辑 · ${batchTargets.length} 人`} onClose={() => { batchOpen = false; batchGroup = GROUP_KEEP_OPTION; batchGroupValid = true; batchTagsText = ""; }}>
            <div class="lvct-form">
                <p>{text("c3_peopleViewLockedInP1PeopleForP0IncludingP2", "已固定{p0}的 {p1} 人，包含筛选外 {p2} 人。筛选和后台刷新不会增加或替换本次目标。", { p0: batchScopeLabel, p1: batchTargets.length, p2: batchHiddenCount })}</p>
                {#if batchScopePending}<p role="status">{pendingScopeMessage}</p>{/if}
                {#if batchHiddenCount > 0}<label><input type="checkbox" bind:checked={includeHidden} disabled={batchBusy} />{text("c3_peopleViewConfirmIncludingP0PeopleOutsideTheFilter", "确认包含筛选外 {p0} 人", { p0: batchHiddenCount })}</label>{/if}
                <details><summary>{text("c3_peopleViewReviewTargetDocuments", "核对目标文档")}</summary>{#each batchTargets as person (person.itemId)}<p>{person.name} · {person.docId} · {person.itemId}</p>{/each}</details>
                <p class="ft__smaller ft__on-surface">{text("c3_peopleViewGroupsOverwriteTheSelectedContactsCurrentValuesT", "分组会覆盖所选联系人当前值；标签会追加到现有标签并自动去重。")}</p>
                <GroupField {i18n} value={batchGroup} onValueChange={(value) => (batchGroup = value)} onValidityChange={(valid) => (batchGroupValid = valid)} label={text("batchGroupLabel", "")} ungroupedLabel={text("formUngrouped", "")} availableGroups={groups} allowKeep allowClear allowUngrouped={false} disabled={batchBusy} />
                <label class="lvct-form__item">
                    <span>{text("c3_peopleViewAppendTagsSpaceCommaSeparated", "追加标签（空格/逗号分隔）")}</span>
                    <input class="b3-text-field fn__block" type="text" bind:value={batchTagsText} placeholder="重点 客户" disabled={batchBusy} />
                </label>
                {#if !batchBusy && !batchGroupValid}
                    <p class="lvct-people__batch-hint" role="status">{text("c3_peopleViewSelectAValidGroupOrFixTheCustom", "请选择有效的分组，或修正自定义分组名称后再应用。")}</p>
                {:else if !batchBusy && batchHiddenCount > 0 && !includeHidden}
                    <p class="lvct-people__batch-hint" role="status">{text("c3_peopleViewThisSelectionIncludesContactsOutsideTheFilterChe", "本次选择包含筛选外联系人；勾选上方确认后才能应用批量修改。")}</p>
                {/if}
                {#if batchError}<div class="lvct-form__error" role="alert" tabindex="-1" bind:this={batchResultElement}>{batchError}</div>{/if}
                {#if Object.keys(batchFailedFieldsByItem).length > 0}
                    <div class="ft__smaller ft__on-surface">{text("c3_peopleViewP0PeopleHaveFailedFieldsYouCanRetry", "已有 {p0} 人存在失败字段，可只重试这些字段。", { p0: Object.keys(batchFailedFieldsByItem).length })}</div>
                {/if}
                <div class="lvct-form__actions">
                    <button class="b3-button b3-button--cancel" onclick={closeBatch} disabled={batchBusy}>{text("cancel", "")}</button>
                    {#if Object.keys(batchFailedFieldsByItem).length > 0}
                        <button class="b3-button b3-button--outline" onclick={() => runBatchUpdate(true)} disabled={batchBusy || !batchGroupValid || batchScopePending} title={batchScopePending ? pendingScopeMessage : !batchGroupValid ? "请选择有效的分组后再重试" : undefined}>{batchBusy ? "重试中…" : text("formRetryFailed", "")}</button>
                    {/if}
                    <button class="b3-button b3-button--text" onclick={() => runBatchUpdate()} disabled={batchBusy || !batchGroupValid || batchScopePending || batchHiddenCount > 0 && !includeHidden} title={batchScopePending ? pendingScopeMessage : batchBusy ? "批量修改保存中" : !batchGroupValid ? "请选择有效的分组后再应用" : batchHiddenCount > 0 && !includeHidden ? "请先确认包含筛选外联系人" : undefined}>{batchBusy ? "保存中…" : "应用到所选联系人"}</button>
                </div>
            </div>
        </LvctDialog>
    {/if}

    {#if batchOrgOpen}
        <LvctDialog title={`批量加入组织 · ${batchOrgTargets.length} 人`} onClose={closeBatchOrganization}>
            <div class="lvct-form">
                <p>{text("c3_peopleViewLockedInP1PeopleForP0IncludingP22", "已固定{p0}的 {p1} 人，包含筛选外 {p2} 人。将为每人登记一条“在职/当前”组织关系；已有同组织当前关系会由服务层幂等核实，不会重复创建。", { p0: batchOrgScopeLabel, p1: batchOrgTargets.length, p2: batchOrgHiddenCount })}</p>
                {#if batchOrgScopePending}<p role="status">{pendingScopeMessage}</p>{/if}
                {#if batchOrgHiddenCount > 0}
                    <label><input type="checkbox" bind:checked={batchOrgIncludeHidden} disabled={batchOrgBusy || Boolean(batchOrgIntent)} />{text("c3_peopleViewConfirmIncludingP0PeopleOutsideTheFilter", "确认包含筛选外 {p0} 人", { p0: batchOrgHiddenCount })}</label>
                {/if}
                <details><summary>{text("c3_peopleViewReviewTargetContacts", "核对目标联系人")}</summary>{#each batchOrgTargets as person (person.itemId)}<p>{person.name} · {person.docId} · {person.itemId}</p>{/each}</details>
                {#if batchOrgIntent}<p role="status">{text("c3_peopleViewThisBatchIsLockedToOrganizationP0P1", "本批次已固定组织「{p0}」 · {p1}。重新读取保留原联系人与失败项；改为其他组织请取消后重新建立批次。", { p0: batchOrgIntent.name, p1: batchOrgIntent.docId })}</p>{/if}
                {#if batchOrgLoading}
                    <p class="lvct-people__batch-hint" role="status" aria-live="polite">{text("c3_peopleViewLoadingOrganizations", "正在读取组织列表…")}</p>
                {:else if batchOrgCandidates.length > 0 || batchOrgDocId}
                    <label class="lvct-form__item">
                        <span>{text("c3_peopleViewTargetOrganization", "目标组织")}</span>
                        <select class="b3-select" value={batchOrgDocId} onchange={changeBatchOrganization} disabled={batchOrgBusy || Boolean(batchOrgIntent) || !batchOrgDirectoryVerified}>
                            <option value="">{text("c3_peopleViewSelectAnOrganization", "请选择组织")}</option>
                            {#if batchOrgDocId && !batchOrgCandidates.some((organization) => organization.docId === batchOrgDocId)}<option value={batchOrgDocId} disabled>{batchOrgIntent?.name ?? "原目标组织"}{text("c3_peopleViewUnverifiedP0", "（待核实） · {p0}", { p0: batchOrgDocId })}</option>{/if}
                            {#each batchOrgCandidates as organization (organization.docId)}
                                <option value={organization.docId} disabled={organization.archived}>{organization.name}{batchOrgCandidates.filter((candidate) => candidate.name === organization.name).length > 1 ? ` · ${organization.docId}` : ""}{organization.archived ? "（已归档）" : ""}</option>
                            {/each}
                        </select>
                    </label>
                {:else}
                    <ViewState compact icon="＋" title="还没有组织" description="先新建一个组织，再为选中的联系人登记成员关系。" />
                {/if}
                {#if batchOrgError}<div class="lvct-form__error" role="alert" tabindex="-1" bind:this={batchOrgResultElement}>{batchOrgError}</div>{/if}
                {#if batchOrgResult}<p role="status" tabindex="-1" bind:this={batchOrgResultElement}>{batchOrgResult}</p>{/if}
                {#if batchOrgFailed.length > 0}
                    <details open>
                        <summary>{text("c3_peopleViewFailureDetailsP0People", "失败明细（{p0} 人）", { p0: batchOrgFailed.length })}</summary>
                        {#each batchOrgFailed as entry (entry.person.itemId)}<p>{entry.person.name}：{entry.message}</p>{/each}
                    </details>
                {/if}
                <div class="lvct-form__actions">
                    <button class="b3-button b3-button--cancel" onclick={closeBatchOrganization} disabled={batchOrgBusy}>{text("cancel", "")}</button>
                    {#if onCreateOrganization}
                        <button class="b3-button b3-button--outline" onclick={() => void createBatchOrganization()} disabled={batchOrgBusy || batchOrgLoading || Boolean(batchOrgIntent)} title={batchOrgIntent ? "本批次已固定原组织，改目标请取消后重新建立批次" : undefined}>{text("orgCreate", "")}</button>
                    {/if}
                    {#if onLoadOrgCandidates}
                        <button class="b3-button b3-button--outline" onclick={() => void reloadBatchOrganizations()} disabled={batchOrgBusy || batchOrgLoading}>{text("c3_peopleViewReloadOrganizations", "重新读取组织")}</button>
                    {/if}
                    <button class="b3-button" onclick={() => void runBatchOrganization()} disabled={batchOrgBusy || batchOrgLoading || batchOrgScopePending || !batchOrgTargetAvailable || batchOrgHiddenCount > 0 && !batchOrgIncludeHidden} title={batchOrgScopePending ? pendingScopeMessage : undefined}>
                        {batchOrgBusy ? "加入中…" : batchOrgFailed.length > 0 ? "重试失败项" : "加入所选组织"}
                    </button>
                </div>
            </div>
        </LvctDialog>
    {/if}

    {#if dupOpen}
        <LvctDialog title={`重复候选 · ${duplicatePairs.length} 组`} wide beforeClose={() => Promise.resolve(true)} onClose={() => (dupOpen = false)}>
            <div class="lvct-form">
                <p class="ft__smaller ft__on-surface">
                    {text("c3_peopleViewMatchRulesPhoneNumbersAreComparedAsDigits", "匹配规则：电话去格式后纯数字比较（不猜测补全国家码）、邮箱忽略大小写、姓名同名。 同名不等同同人；查看候选零写入，是否合并由你手动编辑决定。")}
                </p>
                {#if duplicatePairsCapped}
                    <p class="ft__smaller lvct-text-danger" role="status">{text("c3_peopleViewResultsHaveReachedTheDisplayLimitOfP0", "结果已达到 {p0} 组展示上限，可能还有更多；请先用姓名、电话或邮箱搜索缩小名册范围，再重新打开整理。", { p0: DUPLICATE_PAIRS_LIMIT })}</p>
                {/if}
                {#if ignoredDuplicatePairKeys.length > 0}
                    <div class="fn__flex" style="align-items: center; gap: 8px; flex-wrap: wrap;">
                        <span class="ft__smaller ft__on-surface">{text("wd1_dupIgnoredCount", "已忽略 {n} 组「非同一人」", { n: ignoredDuplicatePairKeys.length })}</span>
                        <button type="button" class="b3-button b3-button--text b3-button--small" style="min-height: 44px;" onclick={restoreIgnoredDuplicatePairs}>{text("wd1_dupRestoreIgnored", "恢复已忽略候选")}</button>
                    </div>
                {/if}
                {#if duplicatePairs.length === 0}
                    <ViewState compact icon="✓" title="没有发现疑似重复" description="当前名册没有按规则命中的候选组合。" />
                {:else}
                    {#each duplicatePairs as pair (duplicatePairKey(pair.a, pair.b))}
                        <div class="lvct-dup__pair">
                            <div class="lvct-dup__reasons">
                                <span class="lvct-chip {pair.strength === 'strong' ? 'lvct-chip--error' : 'lvct-chip--group'}">{pair.strength === "strong" ? text("wd1_dupStrong", "强命中") : text("wd1_dupReview", "同名待核")}</span>
                                {#each pair.reasons as reason (reason.kind)}
                                    <span class="lvct-chip lvct-chip--group">{reason.label}</span>
                                {/each}
                            </div>
                            <div class="lvct-dup__side">
                                <b>{pair.a.name}</b>
                                <small>{pair.a.phone || "—"} · {pair.a.email || "—"} · {pair.a.wechat || "—"} · {pair.a.group || "无分组"}</small>
                                <button class="b3-button b3-button--outline" style="min-height: 44px;" onclick={() => { dupOpen = false; onOpenDetail(pair.a); }}>{text("c3_peopleViewViewP0", "查看 {p0}", { p0: pair.a.name })}</button>
                            </div>
                            <div class="lvct-dup__side">
                                <b>{pair.b.name}</b>
                                <small>{pair.b.phone || "—"} · {pair.b.email || "—"} · {pair.b.wechat || "—"} · {pair.b.group || "无分组"}</small>
                                <button class="b3-button b3-button--outline" style="min-height: 44px;" onclick={() => { dupOpen = false; onOpenDetail(pair.b); }}>{text("c3_peopleViewViewP0", "查看 {p0}", { p0: pair.b.name })}</button>
                            </div>
                            <div class="lvct-dup__actions">
                                <button class="b3-button b3-button--primary" style="min-height: 44px;" onclick={() => (mergeTarget = pair)}>{text("c3_peopleViewMergeThisPair", "合并此对")}</button>
                                <button class="b3-button b3-button--text" style="min-height: 44px;" onclick={() => ignoreDuplicatePair(pair)}>{text("wd1_dupNotSamePerson", "非同一人")}</button>
                            </div>
                        </div>
                    {/each}
                {/if}
            </div>
        </LvctDialog>
    {/if}

    {#if batchCadenceOpen}
        <LvctDialog title={text("wd1_batchCadenceTitle", "批量设置联系节奏")} beforeClose={() => Promise.resolve(!batchCadenceBusy)} onClose={() => { if (!batchCadenceBusy) batchCadenceOpen = false; }}>
            <div class="lvct-form">
                <p class="ft__smaller ft__on-surface">
                    {text("wd1_batchCadenceDesc", "为选中的 {n} 位联系人统一设置联系节奏；暂停仅关闭久未联系提醒，不删除互动历史。", { n: selectedIds.length })}
                </p>
                <div class="fn__flex" role="radiogroup" aria-label={text("wd1_batchCadenceChoiceAria", "选择联系节奏")} style="gap: 8px; flex-wrap: wrap;">
                    {#each [{ key: "7", label: text("wd1_batchCadence7", "每 7 天") }, { key: "14", label: text("wd1_batchCadence14", "每 14 天") }, { key: "30", label: text("wd1_batchCadence30", "每 30 天") }, { key: "90", label: text("wd1_batchCadence90", "每 90 天") }, { key: "pause", label: text("wd1_batchCadencePause", "暂停提醒") }, { key: "clear", label: text("wd1_batchCadenceClear", "恢复跟随全局") }] as option (option.key)}
                        <button type="button" class="b3-chip font-size-11" style="min-height: 44px;" class:b3-chip--primary={batchCadenceChoice === option.key} role="radio" aria-checked={batchCadenceChoice === option.key} disabled={batchCadenceBusy} onclick={() => (batchCadenceChoice = option.key as "7" | "14" | "30" | "90" | "pause" | "clear")}>{option.label}</button>
                    {/each}
                </div>
                {#if batchCadenceError}<p class="lvct-form__error" role="alert" style="margin: 0;">{batchCadenceError}</p>{/if}
                <div class="fn__flex" style="gap: 8px; justify-content: flex-end; flex-wrap: wrap;">
                    <button type="button" class="b3-button b3-button--cancel" style="min-height: 44px;" disabled={batchCadenceBusy} onclick={() => (batchCadenceOpen = false)}>{text("commonCancel", "取消")}</button>
                    <button type="button" class="b3-button b3-button--primary" style="min-height: 44px;" disabled={batchCadenceBusy} onclick={() => void applyBatchCadence()}>{batchCadenceBusy ? text("commonSaving", "保存中…") : text("wd1_batchCadenceApply", "应用到所选联系人")}</button>
                </div>
            </div>
        </LvctDialog>
    {/if}

    {#if completing}
        <LvctDialog title="逐个补录资料" wide onClose={() => (completing = false)}>
            <LazyContactsLowFreq
                name="profile-completion"
                loadingTitle="正在加载逐个补录资料…"
                props={{
                    i18n,
                    settings,
                    people: completionPeople,
                    scopeLabel: "全部筛选",
                    onSaved: () => refresh(),
                    onClose: () => {
                        completing = false;
                        refresh();
                    },
                }}
            />
        </LvctDialog>
    {/if}

    {#if mergeTarget}
        <LvctDialog title={`合并联系人 · ${mergeTarget.a.name} ↔ ${mergeTarget.b.name}`} wide beforeClose={() => mergeWizardLazyRef?.requestClose?.() ?? Promise.resolve(true)} onClose={() => (mergeTarget = null)}>
            <LazyContactsLowFreq
                bind:this={mergeWizardLazyRef}
                name="contact-merge-wizard"
                loadingTitle="正在加载合并联系人向导…"
                props={{
                    i18n,
                    primary: mergeTarget.a,
                    secondary: mergeTarget.b,
                    onConfirm: async ({ primaryDocId, removedSecondaryDocId, plan, priorMigrated }: { primaryDocId: string; removedSecondaryDocId: string; plan: any; priorMigrated?: Record<string, number> }) => {
                        if (plan.primary.docId !== primaryDocId || plan.secondary.docId !== removedSecondaryDocId) {
                            throw new Error("合并主次对象校验不一致，已中止合并");
                        }
                        const pair = mergeTarget;
                        const result = onExecuteMerge ? await onExecuteMerge(plan) : null;
                        const resultMigrated = result && typeof result === "object" && "migrated" in result
                            ? (result as { migrated?: Record<string, number> }).migrated
                            : null;
                        // 重试合并成功后，把此前失败尝试已完成的迁移计数并入最终回执，避免丢计数。
                        const migrated: Record<string, number> = { ...(priorMigrated ?? {}) };
                        for (const [key, value] of Object.entries(resultMigrated ?? {})) {
                            if (typeof value === "number" && Number.isFinite(value) && value !== 0) {
                                migrated[key] = (migrated[key] ?? 0) + value;
                            }
                        }
                        const warnings = result && typeof result === "object" && Array.isArray((result as { warnings?: unknown }).warnings)
                            ? ((result as { warnings: string[] }).warnings)
                            : [];
                        mergeReceipt = {
                            primaryName: plan.primary.name,
                            secondaryName: plan.secondary.name,
                            migratedSummary: formatMergeMigrated(Object.keys(migrated).length > 0 ? migrated : null),
                            warnings,
                            pair,
                        };
                        mergeTarget = null;
                        // 合并成功后自动关闭「重复候选」弹窗，避免仍打开的候选列表遮住完成回执卡。
                        dupOpen = false;
                        refresh();
                    },
                    onClose: () => (mergeTarget = null),
                }}
            />
        </LvctDialog>
    {/if}

    {#if occasioning}
        <LvctDialog title={text("occDialogTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (occasioning = false)}>
            <LazyContactsLowFreq
                name="occasion"
                loadingTitle="正在加载活动记录…"
                props={{
                    i18n,
                    people,
                    recentDocIds: Object.keys(recent),
                    onSearchDocuments: searchDocuments,
                    onListOccasions: onListOccasions,
                    onCreateContact: async (name: string, options?: { group?: string; phone?: string; org?: string; allowSameName?: boolean }) => {
                        let created = await createContact(
                            settings,
                            {
                                ...emptyDraft(),
                                name,
                                group: options?.group?.trim() ?? "",
                                phone: options?.phone?.trim() ?? "",
                            },
                            { allowSameName: options?.allowSameName === true },
                        );
                        const org = options?.org?.trim() ?? "";
                        if (org) {
                            try {
                                const lightweightOrgs = await savePersonLightweightOrgs(undefined, settings, created.docId, [{
                                    id: newLightweightAffiliationId(),
                                    company: org,
                                    kind: "work",
                                }]);
                                created = { ...created, lightweightOrgs };
                            } catch (error) {
                                // 联系人已经建档；单位写入失败时保留联系人，后续可在资料中补齐，避免重复新建。
                                console.warn("[LvContacts] 新建联系人的单位/岗位写入未完成", error);
                            }
                        }
                        await refresh();
                        return created;
                    },
                    onSave: async (input: any) => {
                        if (onCreateOccasion) {
                            await onCreateOccasion(input);
                        }
                        refresh();
                    },
                    onClose: () => (occasioning = false),
                }}
            />
        </LvctDialog>
    {/if}

    {#if regionExploring}
        <LvctDialog title={text("regionExplorerTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (regionExploring = false)}>
            <LazyContactsLowFreq
                name="region-explorer"
                loadingTitle="正在加载城市人脉…"
                props={{
                    contacts: people,
                    notebookId: settings.notebookId,
                    settings,
                    isMobile,
                    initialCity: regionExplorerInitialCity,
                    initialMode: regionInitialMode,
                    onSaveLocations,
                    onLoadChannels,
                    onSaveChannels,
                    amapEnabled: preferences.amapAddressSearchEnabled,
                    onLoadPreMeetingDossiers,
                    onOpenDetail: (person: ContactSummary) => {
                        regionExploring = false;
                        onOpenDetail(person);
                    },
                    i18n,
                    onApplyRegionFilter: (region: string) => {
                        extraFilter = { ...extraFilter, region, regionMode: "resident" };
                        visibleCount = PAGE_SIZE;
                    },
                    onOpenDoc: (docId: string) => {
                        regionExploring = false;
                        onOpenPersonDoc?.(docId);
                    },
                    onClose: () => (regionExploring = false),
                }}
            />
        </LvctDialog>
    {/if}

    {#if batchStageModalOpen}
        <LvctDialog title={text("batchStageTitle", "")} beforeClose={() => Promise.resolve(true)} onClose={() => (batchStageModalOpen = false)}>
            <LazyContactsLowFreq
                name="batch-lifecycle-stage"
                loadingTitle="正在加载批量阶段设置…"
                props={{
                    selectedPeopleCount: selectedIds.length,
                    onConfirm: async (stage: any, note?: string) => {
                        const targetPeople = selectedIds
                            .map((itemId) => selectedPeopleCache[itemId] || people.find((p) => p.itemId === itemId))
                            .filter((p): p is ContactSummary => Boolean(p));
                        const docIds = targetPeople.map((p) => p.docId);
                        if (onBatchUpdateLifecycleStages && docIds.length > 0) {
                            const res = await onBatchUpdateLifecycleStages(docIds, stage, undefined, note);
                            if (res?.currentStages) {
                                lifecycleStages = { ...lifecycleStages, ...res.currentStages };
                            }
                            emitDataChanged({ topics: ["people"], docIds });
                        }
                    },
                    onClose: () => (batchStageModalOpen = false),
                    i18n,
                }}
            />
        </LvctDialog>
    {/if}

    {#if tidyDrawerOpen}
        <LvctDialog title={text("tidyDrawerTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (tidyDrawerOpen = false)}>
            <LazyContactsLowFreq
                name="tidy-drawer"
                loadingTitle="正在加载整理工具…"
                props={{
                    people,
                    availableGroups: groups,
                    onSaveBatch: async (updates: any[]) => {
                        const failures: string[] = [];
                        const touchedDocIds: string[] = [];
                        for (const u of updates) {
                            const target = people.find((p) => p.itemId === u.itemId);
                            if (target) {
                                const draft = {
                                    ...target,
                                    group: u.group !== undefined ? u.group : target.group,
                                    tags: u.tags !== undefined ? u.tags : target.tags,
                                };
                                const onlyFields: ("group" | "tags")[] = [];
                                if (u.group !== undefined) onlyFields.push("group");
                                if (u.tags !== undefined) onlyFields.push("tags");
                                if (onlyFields.length === 0) continue;
                                const report = await updateContactFields(settings, u.itemId, draft, { onlyFields });
                                if (!report.complete) {
                                    failures.push(`${target.name}（${report.unresolved.map((f) => `${f.label}：${f.message}`).join("、")}）`);
                                } else if (target.docId) {
                                    touchedDocIds.push(target.docId);
                                }
                            }
                        }
                        await refresh();
                        emitDataChanged({ topics: ["people"], docIds: touchedDocIds });
                        if (failures.length > 0) {
                            throw new Error(`部分联系人未能完成保存：${failures.join("；")}`);
                        }
                    },
                    onClose: () => (tidyDrawerOpen = false),
                    i18n,
                }}
            />
        </LvctDialog>
    {/if}

    {#if trashDrawerOpen}
        <LvctDialog title={text("peopleTrashDialogTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (trashDrawerOpen = false)}>
            <LazyContactsLowFreq
                name="trash-drawer"
                loadingTitle="正在加载回收站…"
                props={{
                    onListTrash,
                    onRestoreContact: onRestoreContactFromTrash,
                    existingPeople: people,
                    isMobile,
                    onEmptyTrash,
                    onOpenPerson: (docId: string) => {
                        const person = people.find((p) => p.docId === docId);
                        if (person) {
                            trashDrawerOpen = false;
                            onOpenDetail(person);
                        }
                    },
                    onClose: () => (trashDrawerOpen = false),
                    onRestored: () => {
                        void refresh();
                    },
                    i18n,
                }}
            />
        </LvctDialog>
    {/if}

    {#if occasionsHubOpen}
        <LvctDialog title={text("occasionsHubDialogTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (occasionsHubOpen = false)}>
            <LazyContactsLowFreq
                name="occasions-hub"
                loadingTitle="正在加载人情活动…"
                props={{
                    people,
                    onListOccasions,
                    onDeleteOccasion,
                    onOpenOccasionDialog: () => {
                        occasionsHubOpen = false;
                        occasioning = true;
                    },
                    onOpenPerson: (docId: string) => {
                        occasionsHubOpen = false;
                        const person = people.find((p) => p.docId === docId);
                        if (person) onOpenDetail(person);
                    },
                    onOpenPeople: (filter: { memberDocIds?: readonly string[]; label?: string }) => {
                        occasionsHubOpen = false;
                        if (filter.memberDocIds) {
                            const docSet = new Set(filter.memberDocIds);
                            focusIds = people.filter((p) => docSet.has(p.docId)).map((p) => p.itemId);
                            focusLabel = filter.label ?? text("occasionAttendeesFallback", "");
                            visibleCount = PAGE_SIZE;
                        }
                    },
                    onOpenDoc: (docId: string) => {
                        occasionsHubOpen = false;
                        onOpenPersonDoc?.(docId);
                    },
                    onClose: () => (occasionsHubOpen = false),
                    i18n,
                }}
            />
        </LvctDialog>
    {/if}
</div>
