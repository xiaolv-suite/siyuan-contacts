<script lang="ts">
    import { isImeComposing } from "../libs/core/lv-ime";
    import { requestErrorMessage } from "../shared/error-presenter";
    import type { ContactsPluginFacade } from "../types";
    import type { ContactsSettings } from "../domain/model";
import type { ViewPreferences } from "../domain/preferences";
    import type { InteractionImportSummary } from "../domain/interaction-backup";
    import { useCloseGuard } from "./close-guard";
    import StatusNotice from "./StatusNotice.svelte";
    import { SlidersHorizontal, Database, Bell, Sparkles, Plug, Info, RotateCcw, Check, ShieldCheck, RefreshCw, History, Search, X } from "@lucide/svelte";
    import { translateText } from "../domain/translation";
    import { searchSettings, type SettingsSearchHit, type SettingsSearchSectionId as SectionId } from "../domain/settings-search";
    import { BRAND_AVATAR_IMAGE_MAX_LENGTH, DEFAULT_VIEW_PREFERENCES, isValidBrandAvatarImage, isValidPreferenceDays, normalizeViewPreferences, THEME_SCHEMES } from "../domain/preferences";
    import { rebasePreferenceDraft } from "../domain/preferences-concurrency";
    import { savePreferenceChanges } from "../services/preferences";
    import { onDestroy, onMount, untrack, tick } from "svelte";
    import { clearAmapWebServiceKey, readAmapWebServiceKey, writeAmapWebServiceKey } from "../data/amap-key-storage";
    import pluginManifest from "../../plugin.json";
    import type { FieldMapPatch, FieldRebuildPreview, SettingsRebindPreview, SettingsAnchorPatch, SettingsHealth } from "../services/settings-health";
    import type { AnchorCandidate, AnchorScanResult } from "../services/init";
    import type { ExportSummary } from "../services/export-center";
    import type { InteractionImportDiff } from "../domain/interaction-backup";
    import type { HealthAuditReport } from "../domain/health-audit";
    import type { HealthAuditReportWithCoverage, StorageAuditCheck, SystemAuditCheck } from "../services/health-audit";
    import ReviewReportDialog from "./dashboard/ReviewReportDialog.svelte";
    import type { AnyReminderDismissal } from "../domain/reminder-dismissals";
    import type { TrashContactEntry } from "../domain/trash";
    import { daysUntilTrashExpiration } from "../domain/trash";
    import type { MergeUndoSummary } from "../domain/merge-snapshot";
    import { isUnorganizedPerson } from "../domain/unorganized-tidy";
    import { filterIgnoredDuplicatePairs, findDuplicatePairs } from "../domain/duplicate-check";
    import { loadDuplicateIgnoredPairKeys } from "../shared/duplicate-ignore";
    import { confirmDialog } from "../libs/confirm-dialog";
    import { emitDataChanged, subscribeDataChanged } from "../libs/data-events";
    import type { SelfIdentityChangePreview } from "../domain/self-identity";
    import OrgProjectionRepair from "./org/OrgProjectionRepair.svelte";
    import CityRepairPanel from "./people/CityRepairPanel.svelte";
    import PersonPicker from "./people/PersonPicker.svelte";
    import { buildContactSearchKeywords } from "../domain/contact-search";
    import type { MigrationImportResult } from "../services/migration-bundle";
    import type {
        OneDocMigrationDryRun,
        OneDocMigrationResult,
        OneDocMigrationRollbackResult,
    } from "../domain/one-doc-migration";
    import {
        previewOneDocMigration,
        executeOneDocMigration,
        rollbackOneDocMigration,
    } from "../services/one-doc-migration";
    import type { Plugin } from "siyuan";
import { isSemanticallyMatchingColumn, fieldSpec } from "../domain/fields.ts";
import { toLocalDateKey } from "../domain/date-key.ts";
import { lvEcosystem, lvSnapshotVault, getLvEcosystemToggles } from "../libs/lv-notice-kit";
import { isLvPluginSharedKeyAllowed } from "../libs/lv-ai-gate";
import { getWorkspaceWriteBanner } from "../libs/lv-encrypted-notebook";
import { contactEncryptedNotebooks } from "../services/encrypted-notebook";
import { isKernel38WriteCompatibilityMode } from "../api/client";
import { detectCheckinBridge } from "../bridge/checkin";
import type { ContactsVaultStatus } from "../services/snapshot-vault";
import type { InteractionDocRebuildPreview } from "../services/interaction-doc-rebuild";
import { attachDialogRootClass } from "../shared/modal-host";
import type { PendingManagedSection } from "../data/section-review";
import type { ManagedSectionReviewAction, ManagedSectionReviewResult } from "../services/managed-section-review";

    let {
        facade,
        i18n,
        settings,
        preferences,
        onSettingsUpdated,
        onPreferencesUpdated,
        onBack,
        onInteractionsUpdated = () => {},
        onOpenPeople,
        onOpenPeopleCleanup,
        onOpenDoc,
        initialSection,
        reviewRequest = 0,
    }: {
        facade: ContactsPluginFacade;
        i18n?: Readonly<Record<string, string>>;
        settings: ContactsSettings;
        preferences: ViewPreferences;
        onSettingsUpdated: (settings: ContactsSettings) => void;
        onPreferencesUpdated: (preferences: ViewPreferences) => void;
        onBack: () => void;
        onInteractionsUpdated?: () => void;
        /** C03：体检「查看」跳转联系人页（按人物 itemIds 聚焦筛选） */
        onOpenPeople?: (focus: { itemIds?: readonly string[]; memberDocIds?: readonly string[]; label: string }) => void;
        /** Wave D1：整理与去重一点直达——跨页跳转并直接拉起 TidyDrawer / 重复合并向导 */
        onOpenPeopleCleanup?: (kind: "tidy" | "duplicates", focus: { itemIds: readonly string[]; label: string }) => void;
        onOpenDoc?: (docId: string) => void;
        /** P-01：从通知卡/工作台事件进入时直接定位到数据分区并展开受控区块复核面板 */
        initialSection?: "general" | "data" | "reminder" | "ai" | "bridge" | "about";
        reviewRequest?: number;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) => translateText(i18n, key, fallback, values));
    /** 首页原「工作空间 / 小驴打卡联动」两张卡移入设置：这里常驻展示连接状态与同步说明 */
    const bridge = detectCheckinBridge();
    const bridgeStateText = $derived.by(() => {
        if (bridge.state === "ready") return text("dashBridgeReady", "已连接（协议 v{n}）", { n: bridge.protocol ?? "?" });
        if (bridge.state === "pending") return text("dashBridgePending", "检测到旧版打卡（协议 v{n}）", { n: bridge.protocol ?? "?" });
        if (bridge.state === "failed") return text("dashBridgeFailed", "探测异常");
        return text("dashBridgeMissing", "未检测到小驴打卡");
    });
    const bridgeSummary = $derived.by(() => {
        if (bridge.state === "ready") {
            return preferences.syncOccasionsToCheckin
                ? text("settingsBridgeReadyOn", "生日/纪念日自动同步已开启；可在纪念日中心「同步与提醒」调整。")
                : text("settingsBridgeReadyOff", "生日/纪念日自动同步未开启（新装默认）；可在纪念日中心「同步与提醒」开启。");
        }
        if (bridge.state === "pending") return text("settingsBridgePendingDesc", "检测到旧版小驴打卡，升级后可同步生日与纪念日。");
        if (bridge.state === "failed") return text("settingsBridgeFailedDesc", "联动探测异常，不影响联系人数据；可稍后重试或重启思源。");
        return text("dashBridgeMissingDesc", "安装小驴打卡后，生日可同步为打卡事项提醒。");
    });
    /** 迁移服务需要真实插件存储能力；正式以 Plugin 类型收口，缺能力时整块隐藏。 */
    const migrationHost = $derived.by((): Plugin | null => {
        const candidate = facade as unknown as Partial<Plugin>;
        return typeof candidate.loadData === "function" && typeof candidate.saveData === "function"
            ? candidate as Plugin
            : null;
    });
    const notebookWriteBanner = $derived.by(() => getWorkspaceWriteBanner({
        notebookName: contactEncryptedNotebooks.encryptedNotebookName(settings.notebookId),
        action: "联系人文档写入",
    }));

    const sections: readonly { id: SectionId; label: string }[] = $derived([
        { id: "general", label: text("settingsGeneral", "通用") },
        { id: "data", label: text("settingsData", "数据与字段") },
        { id: "reminder", label: text("settingsReminder", "提醒") },
        { id: "ai", label: text("settingsAiPrivacy", "AI 与隐私") },
        { id: "bridge", label: text("settingsBridge", "服务桥") },
        { id: "about", label: text("settingsAbout", "关于") },
    ]);

    let activeSection: SectionId = $state(untrack(() => initialSection ?? "general"));
    let rootElement = $state<HTMLElement | null>(null);
    let searchInput = $state<HTMLInputElement | null>(null);
    let searchQuery = $state("");
    let searchHitTimer: ReturnType<typeof setTimeout> | null = null;
    const searchActive = $derived(searchQuery.trim().length > 0);
    const searchResults = $derived(searchActive ? searchSettings((key) => text(key, ""), searchQuery) : []);

    function sectionLabel(section: SectionId): string {
        return sections.find((item) => item.id === section)?.label ?? "";
    }

    function clearSearchHit(): void {
        if (searchHitTimer) {
            clearTimeout(searchHitTimer);
            searchHitTimer = null;
        }
        rootElement?.querySelectorAll<HTMLElement>('[data-settings-search-hit="true"]').forEach((target) => target.removeAttribute("data-settings-search-hit"));
    }

    function handleSearchInput(): void {
        clearSearchHit();
    }

    function focusSearch(): void {
        if (auditBusy || orgProjectionBusy) return;
        searchInput?.focus();
        searchInput?.select();
    }

    function clearSearch(refocus = true): void {
        searchQuery = "";
        clearSearchHit();
        if (refocus) searchInput?.focus();
    }

    function switchSectionFromNav(next: SectionId): void {
        if (searchQuery) clearSearch(false);
        switchSection(next);
    }

    function handleSearchKeydown(event: KeyboardEvent): void {
        if (isImeComposing(event)) return;
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (searchQuery) {
                clearSearch(true);
            } else {
                searchInput?.blur();
                rootElement?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
            }
            return;
        }
        if (event.key === "Enter") {
            if (searchResults.length > 0) {
                event.preventDefault();
                void openSearchResult(searchResults[0]);
            }
            return;
        }
        if (event.key === "ArrowDown" && searchResults.length > 0) {
            event.preventDefault();
            focusSearchResult(0);
        }
    }

    function focusSearchResult(index: number): void {
        void tick().then(() => {
            const items = rootElement?.querySelectorAll<HTMLButtonElement>("[data-settings-search-result]");
            if (!items?.length) return;
            items[Math.max(0, Math.min(index, items.length - 1))]?.focus();
        });
    }

    function handleSearchResultKeydown(event: KeyboardEvent, index: number): void {
        if (isImeComposing(event)) return;
        if (event.key === "ArrowDown") {
            event.preventDefault();
            focusSearchResult((index + 1) % Math.max(1, searchResults.length));
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            if (index <= 0) searchInput?.focus();
            else focusSearchResult(index - 1);
        } else if (event.key === "Home") {
            event.preventDefault();
            focusSearchResult(0);
        } else if (event.key === "End") {
            event.preventDefault();
            focusSearchResult(searchResults.length - 1);
        } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            clearSearch(true);
        }
    }

    async function openSearchResult(result: SettingsSearchHit): Promise<void> {
        if (result.entry.section !== activeSection && (auditBusy || orgProjectionBusy)) return;
        clearSearchHit();
        searchQuery = "";
        if (result.entry.section !== activeSection) switchSection(result.entry.section);
        await tick();
        const findTargets = (id: string) => Array.from(rootElement?.querySelectorAll<HTMLElement>(`[data-settings-search-id="${id}"]`) ?? []);
        let targets = findTargets(result.entry.id);
        if (targets.length === 0 && result.entry.fallbackId) targets = findTargets(result.entry.fallbackId);
        if (targets.length === 0) return;
        const ownerDetails = targets[0].closest("details");
        if (ownerDetails && !ownerDetails.open) ownerDetails.open = true;
        targets.forEach((target) => target.setAttribute("data-settings-search-hit", "true"));
        searchHitTimer = setTimeout(() => {
            searchHitTimer = null;
            targets.forEach((target) => target.removeAttribute("data-settings-search-hit"));
        }, 1800);
        const reduceMotion = typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
        targets[0].scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
        const focusableSelector = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])';
        const focusTarget = targets
            .flatMap((target) => Array.from(target.querySelectorAll<HTMLElement>(focusableSelector)))
            .find((element) => element.getClientRects().length > 0);
        if (focusTarget) {
            focusTarget.focus({ preventScroll: true });
        } else {
            targets[0].setAttribute("tabindex", "-1");
            targets[0].focus({ preventScroll: true });
        }
    }

    function handleSearchWindowKeydown(event: KeyboardEvent): void {
        if (event.defaultPrevented || isImeComposing(event) || event.repeat) return;
        if (document.querySelector(".lvct-closeguard, .lvct-confirm-dialog, [role='alertdialog']")) return;
        if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
            event.preventDefault();
            event.stopPropagation();
            focusSearch();
            return;
        }
        const target = event.target as HTMLElement | null;
        const typingInField = Boolean(target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable));
        if (event.key === "/" && !typingInField && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            event.stopPropagation();
            focusSearch();
            return;
        }
        if (event.key === "Escape" && searchQuery) {
            event.preventDefault();
            event.stopPropagation();
            clearSearch(true);
        }
    }

    onMount(() => {
        window.addEventListener("keydown", handleSearchWindowKeydown);
        return () => window.removeEventListener("keydown", handleSearchWindowKeydown);
    });

    onDestroy(() => {
        if (searchHitTimer) {
            clearTimeout(searchHitTimer);
            searchHitTimer = null;
        }
    });

    // ---- P-01 受控区块批量复核 ----
    let managedReviewItems = $state<PendingManagedSection[]>([]);
    let managedReviewLoading = $state(false);
    let managedReviewBusy = $state(false);
    let managedReviewOpen = $state(false);
    let managedReviewError = $state("");
    let managedReviewMessage = $state("");
    let managedReviewFeedback = $state<ManagedSectionReviewResult[]>([]);
    let appliedReviewRequest = 0;

    async function refreshManagedSectionReview(): Promise<void> {
        if (!facade.listManagedSectionReview) return;
        managedReviewLoading = true;
        managedReviewError = "";
        try {
            const items = await facade.listManagedSectionReview();
            if (selfAlive) managedReviewItems = items;
        } catch (error) {
            if (selfAlive) managedReviewError = requestErrorMessage(error);
        } finally {
            if (selfAlive) managedReviewLoading = false;
        }
    }

    async function runManagedSectionReview(items: readonly PendingManagedSection[], action: ManagedSectionReviewAction): Promise<void> {
        if (managedReviewBusy || items.length === 0) return;
        managedReviewBusy = true;
        managedReviewError = "";
        managedReviewMessage = "";
        try {
            let results: ManagedSectionReviewResult[] = [];
            if (facade.batchResolveManagedSections) {
                results = await facade.batchResolveManagedSections(items, action);
            } else if (facade.resolveManagedSectionReview) {
                for (const item of items) {
                    results.push(await facade.resolveManagedSectionReview(item, action));
                }
            } else {
                throw new Error("当前版本未提供受控区块复核能力");
            }
            if (!selfAlive) return;
            managedReviewFeedback = results;
            const succeeded = results.filter((result) => result.ok).length;
            managedReviewMessage = `复核完成：成功 ${succeeded} 项，失败 ${results.length - succeeded} 项（逐项结果见下方）。`;
            await refreshManagedSectionReview();
            emitDataChanged({ topics: ["people"] });
        } catch (error) {
            if (selfAlive) managedReviewError = requestErrorMessage(error);
        } finally {
            if (selfAlive) managedReviewBusy = false;
        }
    }

    $effect(() => {
        if (reviewRequest > appliedReviewRequest) {
            appliedReviewRequest = reviewRequest;
            activeSection = "data";
            managedReviewOpen = true;
            void refreshManagedSectionReview();
        }
    });

    function switchSection(next: SectionId): void {
        if (activeSection === next) return;
        if (auditBusy || orgProjectionBusy) return;
        activeSection = next;
    }

    function openSyncRemindersCard(): void {
        if (typeof facade.openSyncReminders === "function") {
            facade.openSyncReminders();
        } else {
            preferencesMessage = "请在纪念日中心打开「同步与提醒」";
        }
    }

    function handleNavKeydown(event: KeyboardEvent) {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") return;
        if (auditBusy || orgProjectionBusy) return;
        event.preventDefault();
        const index = sections.findIndex((s) => s.id === activeSection);
        if (index === -1) return;
        const next = event.key === "Home" ? 0
            : event.key === "End" ? sections.length - 1
            : event.key === "ArrowDown" || event.key === "ArrowRight"
                ? (index + 1) % sections.length
                : (index - 1 + sections.length) % sections.length;
        if (searchQuery) clearSearch(false);
        activeSection = sections[next].id;
        const nav = event.currentTarget as HTMLElement;
        nav.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    }
    let health: SettingsHealth | null = $state(null);

    /* B11.3/B11.5：本人档案状态与显式改绑入口（通用分区） */
    let selfIdentity: import("../domain/self-identity").SelfIdentity | null = $state(null);
    let identityLoading = $state(true);
    let selfDesignateTarget = $state("");
    let selfBusy = $state(false);
    let selfMessage = $state("");
    let selfMessageError = $state(false);
    let selfReadError = $state("");
    let selfPreview: SelfIdentityChangePreview | null = $state(null);
    let selfAlive = true;
    let selfReadRequest = 0;
    let selfPreviewElement: HTMLElement | undefined = $state();
    onDestroy(() => { selfAlive = false; selfReadRequest += 1; });
    let selfRoster: import("../domain/person").ContactSummary[] = $state([]);
    const selfDisplayName = $derived.by(() => {
        const identity = selfIdentity;
        if (!identity) return "";
        const person = selfRoster.find((item) => item.docId === identity.selfDocId);
        return person ? person.name : identity.selfDocId;
    });
    const designationCandidates = $derived(
        selfRoster.filter((person) => !selfIdentity || person.docId !== selfIdentity.selfDocId || person.itemId !== selfIdentity.selfItemId),
    );
    const designationPickerItems = $derived(designationCandidates.map((person) => ({
        id: person.itemId,
        label: person.name,
        hint: [person.group, person.phone || person.email, ...person.tags].filter(Boolean).join(" · ") || undefined,
        docId: person.docId,
        itemId: person.itemId,
        keywords: buildContactSearchKeywords(person),
        person,
    })));
    const selfDesignateTargetAvailable = $derived(
        designationPickerItems.some((item) => item.id === selfDesignateTarget),
    );

    async function refreshSelfSection() {
        if (typeof facade.loadSelfIdentity !== "function") {
            identityLoading = false;
            return;
        }
        identityLoading = true;
        const request = ++selfReadRequest;
        try {
            const [identity, roster] = await Promise.all([
                facade.loadSelfIdentity(), typeof facade.listContacts === "function" ? facade.listContacts() : Promise.resolve([]),
            ]);
            if (!selfAlive || request !== selfReadRequest) return;
            selfIdentity = identity;
            selfRoster = roster;
            if (selfDesignateTarget && !roster.some((person) =>
                person.itemId === selfDesignateTarget
                && (!identity || person.docId !== identity.selfDocId || person.itemId !== identity.selfItemId))) {
                selfDesignateTarget = "";
            }
            selfReadError = "";
        } catch (error) {
            if (selfAlive && request === selfReadRequest) selfReadError = requestErrorMessage(error);
        } finally {
            if (selfAlive && request === selfReadRequest) identityLoading = false;
        }
    }
    $effect(() => { void refreshSelfSection(); });
    const unsubscribeSelfChanges = subscribeDataChanged(() => {
        selfReadRequest += 1;
        if (!selfBusy) void refreshSelfSection();
    });
    onDestroy(unsubscribeSelfChanges);

    async function createSelf() {
        if (selfBusy || identityLoading || selfReadError || typeof facade.createSelfProfile !== "function") return;
        selfBusy = true;
        selfMessage = "";
        selfMessageError = false;
        try {
            const identity = await facade.createSelfProfile();
            if (!selfAlive) return;
            selfIdentity = identity;
            selfMessage = selfIdentity
                ? text("selfCreated", "已创建本人档案「我自己」并标记身份")
                : text("selfCreateFailed", "本人档案建立失败，请稍后重试");
            selfMessageError = !selfIdentity;
            await refreshSelfSection();
        } catch (error) {
            if (selfAlive) { selfMessage = requestErrorMessage(error); selfMessageError = true; }
        } finally {
            if (selfAlive) selfBusy = false;
        }
    }

    async function previewSelf(target: string | null) {
        if (selfBusy || identityLoading || selfReadError || typeof facade.previewSelfIdentityChange !== "function") return;
        if (target !== null && !selfDesignateTargetAvailable) {
            selfDesignateTarget = "";
            return;
        }
        selfBusy = true;
        selfMessage = "";
        selfMessageError = false;
        try {
            const preview = await facade.previewSelfIdentityChange(target);
            if (!selfAlive) return;
            selfPreview = preview;
            await tick();
            selfPreviewElement?.focus();
        } catch (error) {
            if (selfAlive) { selfMessage = requestErrorMessage(error); selfMessageError = true; }
        } finally {
            if (selfAlive) selfBusy = false;
        }
    }

    async function confirmSelfChange() {
        if (selfBusy || !selfPreview) return;
        selfBusy = true;
        selfMessage = "";
        selfMessageError = false;
        try {
            const identity = await facade.applySelfIdentityChange(selfPreview);
            if (!selfAlive) return;
            selfIdentity = identity;
            selfPreview = null;
            selfDesignateTarget = "";
            selfMessage = identity ? text("selfDesignated", "本人身份已改绑到所选联系人（原资料保留）")
                : text("selfCleared", "已清除本人身份，人物档案与历史记录保留");
            await refreshSelfSection();
        } catch (error) {
            if (selfAlive) { selfMessage = requestErrorMessage(error); selfMessageError = true; }
        } finally {
            if (selfAlive) selfBusy = false;
        }
    }

    let checking = $state(false);
    // FUNC-01.4 资料体检：只读巡检，结果按类列出（缺字段/悬空关系/孤儿互动等）
    let auditOpen = $state(false);
    let auditBusy = $state(false);
    let orgProjectionBusy = $state(false);
    let cityRepairBusy = $state(false);
    let auditAlive = true;
    onDestroy(() => { auditAlive = false; });
    // B08 / B2：已暂缓提醒（含独立纪念日提醒）查看与恢复入口
    let dismissedReminders: AnyReminderDismissal[] | null = $state(null);
    let reminderRosterNames: Record<string, string> = $state({});
    let dismissalsLoading = $state(false);
    let dismissalsBusy = $state(false);
    let dismissalsError = $state("");
    let dismissalsRequest = 0;
    onDestroy(() => { dismissalsRequest += 1; });
    type ReminderFacadeApi = ContactsPluginFacade & {
        loadAllReminderDismissals?: () => Promise<AnyReminderDismissal[]>;
        resumeAnniversaryReminder?: (personDocId: string, anniversaryId: string) => Promise<void>;
    };
    async function fetchAllDismissedReminders(): Promise<AnyReminderDismissal[]> {
        const api = facade as ReminderFacadeApi;
        if (typeof api.loadAllReminderDismissals === "function") return api.loadAllReminderDismissals();
        return facade.loadReminderDismissals();
    }
    async function loadDismissedReminders(): Promise<void> {
        if (dismissalsLoading || dismissalsBusy) return;
        const request = ++dismissalsRequest;
        dismissalsLoading = true;
        dismissalsError = "";
        try {
            const [result, roster] = await Promise.all([
                fetchAllDismissedReminders(),
                typeof facade.listContacts === "function" ? facade.listContacts().catch(() => []) : Promise.resolve([]),
            ]);
            if (!selfAlive || request !== dismissalsRequest) return;
            dismissedReminders = result;
            reminderRosterNames = Object.fromEntries(
                (roster ?? [])
                    .filter((person) => person?.docId && person?.name)
                    .map((person) => [person.docId, person.name]),
            );
        } catch (error) {
            if (selfAlive && request === dismissalsRequest) dismissalsError = requestErrorMessage(error);
        } finally {
            // A resume action can supersede this read so its stale result is
            // ignored, but the read's own loading indicator must still end.
            if (selfAlive) dismissalsLoading = false;
        }
    }
    function reminderPersonName(entry: AnyReminderDismissal): string {
        const mapped = reminderRosterNames[entry.personDocId]?.trim();
        if (mapped) return mapped;
        if (entry.kind === "anniversary") return entry.anniversaryTitle?.trim() || text("wc1_anniversaryReminder", "纪念日提醒");
        if (entry.kind === "birthday") return text("birthdayReminder", "生日提醒");
        return text("cadenceReminder", "久未联系/从未互动提醒");
    }
    function reminderKindLabel(entry: AnyReminderDismissal): string {
        if (entry.kind === "anniversary") {
            return entry.anniversaryTitle
                ? text("wc1_anniversaryReminderNamed", "纪念日提醒 · {title}", { title: entry.anniversaryTitle })
                : text("wc1_anniversaryReminder", "纪念日提醒");
        }
        if (entry.kind === "birthday") return text("birthdayReminder", "生日提醒");
        return text("cadenceReminder", "久未联系/从未互动提醒");
    }
    async function resumeOne(entry: AnyReminderDismissal): Promise<void> {
        if (dismissalsBusy || dismissalsLoading) return;
        const request = ++dismissalsRequest;
        dismissalsBusy = true;
        dismissalsError = "";
        try {
            const api = facade as ReminderFacadeApi;
            if (entry.kind === "anniversary") {
                if (typeof api.resumeAnniversaryReminder === "function") {
                    await api.resumeAnniversaryReminder(entry.personDocId, entry.anniversaryId);
                } else {
                    await (facade.resumeReminder as unknown as (personDocId: string, kind: string, anniversaryId?: string) => Promise<void>)(
                        entry.personDocId,
                        "anniversary",
                        entry.anniversaryId,
                    );
                }
            } else {
                await facade.resumeReminder(entry.personDocId, entry.kind);
            }
            const result = await fetchAllDismissedReminders();
            if (!selfAlive || request !== dismissalsRequest) return;
            dismissedReminders = result;
        } catch (error) {
            if (selfAlive && request === dismissalsRequest) dismissalsError = requestErrorMessage(error);
        } finally {
            // A concurrent refresh may advance dismissalsRequest while this
            // write is in flight. The busy guard still belongs to this
            // component operation and must be released on every live exit;
            // otherwise the restore buttons can remain disabled forever.
            if (selfAlive) dismissalsBusy = false;
        }
    }
    let rebuilding = $state(false);
    let rebuildPreview = $state.raw<FieldRebuildPreview | null>(null);
    let rebindPreview = $state.raw<SettingsRebindPreview | null>(null);
    let rebuildPreviewElement: HTMLElement | undefined = $state();
    let rebindPreviewElement: HTMLElement | undefined = $state();
    // E-33 联系人回收站：软删除缓冲区列表 + 一键恢复 + 清空
    let trashEntries: TrashContactEntry[] | null = $state(null);
    let trashLoading = $state(false);
    let trashBusy = $state(false);
    let trashError = $state("");
    let trashMessage = $state("");
    let trashRequest = 0;
    onDestroy(() => { trashRequest += 1; mergeUndoRequest += 1; });
    // E-31 合并快照撤销（7 天内）
    let mergeUndoEntries: MergeUndoSummary[] = $state([]);
    let mergeUndoLoading = $state(false);
    let mergeUndoBusy = $state<string | null>(null);
    let mergeUndoError = $state("");
    let mergeUndoMessage = $state("");
    let mergeUndoRequest = 0;
    async function loadMergeUndos(): Promise<void> {
        if (!facade.listContactMergeUndos || mergeUndoLoading) return;
        const request = ++mergeUndoRequest;
        mergeUndoLoading = true;
        mergeUndoError = "";
        try {
            const result = await facade.listContactMergeUndos();
            if (!selfAlive || request !== mergeUndoRequest) return;
            mergeUndoEntries = result;
        } catch (error) {
            if (selfAlive && request === mergeUndoRequest) mergeUndoError = requestErrorMessage(error);
        } finally {
            if (selfAlive) mergeUndoLoading = false;
        }
    }
    async function undoMergeSnapshot(entry: MergeUndoSummary): Promise<void> {
        if (!facade.undoContactMerge || mergeUndoBusy) return;
        const confirmed = await confirmDialog({
            title: text("c3_1256_contacts_mergeUndoConfirmTitle", "撤销合并"),
            message: text("c3_1256_contacts_mergeUndoConfirmMsg", "将恢复「{secondary}」并撤销之前并入「{primary}」的合并，主次人物资料与迁移的关联数据会回到合并前状态。确定继续吗？", {
                primary: entry.primaryName,
                secondary: entry.secondaryName,
            }),
            confirmLabel: text("c3_1256_contacts_mergeUndoConfirmBtn", "撤销合并"),
            cancelLabel: text("commonCancel", "取消"),
            danger: true,
        });
        if (!confirmed) return;
        mergeUndoBusy = entry.id;
        mergeUndoError = "";
        mergeUndoMessage = "";
        try {
            await facade.undoContactMerge(entry.id);
            emitDataChanged({ topics: ["people", "memberships"], docIds: [entry.primaryDocId, entry.secondaryDocId] });
            const result = facade.listContactMergeUndos ? await facade.listContactMergeUndos() : [];
            if (!selfAlive) return;
            mergeUndoEntries = result;
            mergeUndoMessage = text("c3_1256_contacts_mergeUndoDone", "已撤销合并，主次人物资料与关联数据已恢复到合并前状态。");
        } catch (error) {
            if (selfAlive) mergeUndoError = requestErrorMessage(error);
        } finally {
            if (selfAlive) mergeUndoBusy = null;
        }
    }
    onMount(() => { void loadMergeUndos(); });
    async function loadTrash(): Promise<void> {
        if (!facade.listTrash || trashLoading || trashBusy) return;
        const request = ++trashRequest;
        trashLoading = true;
        trashError = "";
        try {
            const result = await facade.listTrash();
            if (!selfAlive || request !== trashRequest) return;
            trashEntries = result;
        } catch (error) {
            if (selfAlive && request === trashRequest) trashError = requestErrorMessage(error);
        } finally {
            if (selfAlive) trashLoading = false;
        }
    }
    async function restoreTrashEntry(entryId: string): Promise<void> {
        if (!facade.restoreContactFromTrash || trashBusy || trashLoading) return;
        const request = ++trashRequest;
        trashBusy = true;
        trashError = "";
        trashMessage = "";
        try {
            const restored = await facade.restoreContactFromTrash(entryId);
            emitDataChanged({ topics: ["people"], ...(restored?.docId ? { docIds: [restored.docId] } : {}) });
            const result = facade.listTrash ? await facade.listTrash() : [];
            if (!selfAlive || request !== trashRequest) return;
            trashEntries = result;
            const pathNote = restored.pathWarnings?.length
                ? (restored.warnings?.length
                    ? "文档已移到笔记本根目录（原父文档不存在）。"
                    : "文档已移到笔记本根目录（原父文档不存在）；回收站快照已消费。")
                : "";
            const relationNote = restored.warnings?.length
                ? `部分关联恢复存在告警（快照已保留）：${restored.warnings.join("；")}`
                : "";
            trashMessage = pathNote || relationNote
                ? `已恢复「${restored.name}」，${[pathNote, relationNote].filter(Boolean).join(" ")}`
                : `已恢复「${restored.name}」，资料按移除时的快照写回。`;
        } catch (error) {
            if (selfAlive && request === trashRequest) trashError = requestErrorMessage(error);
        } finally {
            if (selfAlive) trashBusy = false;
        }
    }
    async function emptyTrashBin(): Promise<void> {
        if (!facade.emptyTrash || trashBusy || trashLoading) return;
        const confirmed = await confirmDialog({
            title: "清空回收站",
            message: "将永久删除回收站中的全部缓冲记录（仅清除 30 天撤销能力；人物文档不会被删除，已归档到「已删除人脉」的文档仍留在该文件夹）。确定继续吗？",
            confirmLabel: "清空",
            cancelLabel: "取消",
            danger: true,
        });
        if (!confirmed) return;
        const request = ++trashRequest;
        trashBusy = true;
        trashError = "";
        trashMessage = "";
        try {
            await facade.emptyTrash();
            const result = facade.listTrash ? await facade.listTrash() : [];
            if (!selfAlive || request !== trashRequest) return;
            trashEntries = result;
            trashMessage = "回收站已清空。";
        } catch (error) {
            if (selfAlive && request === trashRequest) trashError = requestErrorMessage(error);
        } finally {
            if (selfAlive) trashBusy = false;
        }
    }
    let savingPreferences = $state(false);
let interactionWriteBusy = $state(false);
let interactionWriteMessage = $state("");

const interactionWriteOptions = [
    {
        value: "diary" as const,
        label: "当日日记",
        behavior: "互动正文写入思源日记本对应日期；联系人档案用 SQL 动态汇总。",
        scenario: "习惯用日记做时间流（lifelog），希望全文可被思源搜索。",
        risk: "会跨笔记本写入；需知道日记本位置，日记文档改动面较大。",
        location: "宿主配置的日记本 · 当日日记",
    },
    {
        value: "profile" as const,
        label: "仅联系人档案",
        behavior: "不写日记；正文写入联系人文档的「往来记录」受控静态区。",
        scenario: "只在联系人库内管理往来，不接受跨笔记本写入。",
        risk: "人物文档体积增长；同一文档多端改写面变大。",
        location: "联系人文档 · 「往来记录」受控区",
    },
    {
        value: "off" as const,
        label: "不自动写思源文档",
        behavior: "只保存到插件数据；档案页展示插件时间线，不改思源正文。",
        scenario: "临时试用，或只想先收集、稍后手动整理。",
        risk: "换设备/重装需备份插件数据；思源全局搜索不到互动正文。",
        location: "插件数据 interaction-events.json",
    },
];
    let preferencesMessage = $state("");
    type PreferenceDayField = "birthdayWindowDays" | "staleThresholdDays" | "reminderGraceDays";
    let preferenceDayErrors: Partial<Record<PreferenceDayField, string>> = $state({});
    let birthdayWindowInput: HTMLInputElement | undefined = $state();
    let staleThresholdInput: HTMLInputElement | undefined = $state();
    let reminderGraceInput: HTMLInputElement | undefined = $state();
    let rebinding = $state(false);
    let rebindOpen = $state(false);
    // FUNC-01.8 锚点找回：全库只读扫描候选，选中后填入手填框，提交仍走既有验证路径
    let anchorCandidates: AnchorCandidate[] | null = $state(null);
    let anchorScan: AnchorScanResult | null = $state(null);
    let scanningAnchors = $state(false);
    let selectedCandidateKey = $state("");
    function candidateKey(candidate: AnchorCandidate): string {
        return `${candidate.notebookId}/${candidate.hostDocId}/${candidate.dbBlockId}/${candidate.avId}`;
    }
    function mergeAnchorCandidates(previous: readonly AnchorCandidate[], incoming: readonly AnchorCandidate[]): AnchorCandidate[] {
        const merged = new Map<string, AnchorCandidate>();
        for (const candidate of [...previous, ...incoming]) merged.set(candidateKey(candidate), candidate);
        return [...merged.values()].sort((left, right) => right.matchedFields - left.matchedFields);
    }
    async function runAnchorScan(resume = false) {
        if (scanningAnchors) return;
        const cursor = resume ? anchorScan?.cursor : null;
        if (resume && !cursor) return;
        scanningAnchors = true;
        errorText = "";
        try {
            const result = await facade.scanAnchorCandidates(cursor ? { cursor } : undefined);
            if (!selfAlive) return;
            anchorScan = result;
            anchorCandidates = mergeAnchorCandidates(resume ? (anchorCandidates ?? []) : [], result.candidates);
            if (!resume) selectedCandidateKey = "";
        } catch (error) {
            if (selfAlive) errorText = requestErrorMessage(error);
        } finally {
            if (selfAlive) scanningAnchors = false;
        }
    }
    function applySelectedCandidate() {
        const picked = (anchorCandidates ?? []).find((candidate) => candidateKey(candidate) === selectedCandidateKey);
        if (!picked) return;
        anchorDraft = { notebookId: picked.notebookId, hostDocId: picked.hostDocId, dbBlockId: picked.dbBlockId, avId: picked.avId };
        rebindPreview = null;
        rebindMessage = `已填入「${picked.notebookName}」的候选锚点，确认后点「验证并重新绑定」。`;
    }
    let rebindMessage = $state("");
    let exportingInteractions = $state(false);
    let exportMessage = $state("");
    let exportingRoster = $state(false);
    let rosterExportMessage = $state("");
    let exportingIcs = $state(false);
    let icsExportMessage = $state("");
    let exportSummary: ExportSummary | null = $state(null);
    let loadingSummary = $state(false);
    let summaryError = $state("");
    let summaryRequest = 0;
    onDestroy(() => { summaryRequest += 1; });
    // 跟进事项导出与合并恢复（F05）
    let exportingFollowUps = $state(false);
    let followUpsExportMessage = $state("");
    let fuImportPreview: { added: number; skipped: number } | null = $state(null);
    let fuImportText = "";
    let fuImportRequest = 0;
    let fuPreviewing = $state(false);
    let fuImporting = $state(false);
    let fuImportMessage = $state("");
    let fuFileInput = $state<HTMLInputElement>();
    let importPreview: InteractionImportSummary | null = $state(null);
    let importDiff: InteractionImportDiff | null = $state(null);
    let importDiffError = $state("");
    let importDiffOpen = $state(false);
    let importText = "";
    let importRequest = 0;
    let previewingImport = $state(false);
    let importingInteractions = $state(false);
    let importMessage = $state("");
    let importFileInput = $state<HTMLInputElement>();
    let mappingDraft: Record<string, string> = $state({});
    let mappingBusy = $state(false);
    let brandAvatarFileInput = $state<HTMLInputElement>();
    let brandAvatarMessage = $state("");
    let brandAvatarMessageError = $state(false);
    let brandAvatarReadRequest = 0;
    let mappingFeedback = $state("");
    let mappingFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
    // svelte-ignore state_referenced_locally
    let draft: ViewPreferences = $state({ ...preferences });
    // svelte-ignore state_referenced_locally
    let savedDraft: ViewPreferences = $state({ ...preferences });
    // 统一驱动三个偏好保存入口，避免没有修改时仍触发一次写入请求。
    // 这里比较的是归一化前的草稿，保存成功后会由 savePreferences 重建基线。
    let preferencesDirty = $derived(JSON.stringify(draft) !== JSON.stringify(savedDraft));
    // Phase 2B：高德 Key 仅存设备 localStorage（不进 view-preferences.json / 云同步 / 迁移包）。
    let amapKeyDraft = $state("");
    let amapKeyMessage = $state("");
    onMount(() => {
        amapKeyDraft = readAmapWebServiceKey();
    });
    function saveAmapKey() {
        const saved = writeAmapWebServiceKey(amapKeyDraft);
        amapKeyDraft = saved;
        amapKeyMessage = saved
            ? text("settingsAmapKeySaved", "地址搜索 Key 已保存到本机设备（不会随思源云同步）")
            : text("settingsAmapKeyUnavailable", "地址搜索 Key 已清空或本机存储不可用");
    }
    function clearAmapKey() {
        clearAmapWebServiceKey();
        amapKeyDraft = "";
        amapKeyMessage = text("settingsAmapKeyCleared", "地址搜索 Key 已从本机清除");
    }
    let preferencesAlive = true;
    let preferencesRequest = 0;
    $effect(() => {
        const latest = preferences;
        untrack(() => {
            if (!latest || typeof latest !== "object") return;
            if ((latest?.revision ?? 0) < (savedDraft?.revision ?? 0)) return;
            draft = rebasePreferenceDraft(latest, draft, savedDraft);
            savedDraft = normalizeViewPreferences(latest);
        });
    });
    onDestroy(() => {
        preferencesAlive = false;
        preferencesRequest += 1;
        brandAvatarReadRequest += 1;
        if (mappingFeedbackTimer) clearTimeout(mappingFeedbackTimer);
    });
    // svelte-ignore state_referenced_locally
    let anchorDraft: SettingsAnchorPatch = $state({
        notebookId: settings.notebookId,
        hostDocId: settings.hostDocId,
        dbBlockId: settings.dbBlockId,
        avId: settings.avId,
    });
    let errorText = $state("");

    function setBrandAvatarPreset(value: string): void {
        if (savingPreferences) return;
        // 图片优先显示；切换文字不会悄悄删除已上传的图片，需显式点击“移除图片”。
        draft = { ...draft, brandAvatar: value };
        brandAvatarMessage = "";
        brandAvatarMessageError = false;
    }

    function removeBrandAvatarImage(): void {
        if (savingPreferences) return;
        brandAvatarReadRequest += 1;
        draft = { ...draft, brandAvatarImage: "" };
        if (brandAvatarFileInput) brandAvatarFileInput.value = "";
        brandAvatarMessage = "已移除图片，将使用文字头像";
        brandAvatarMessageError = false;
    }

    function selectBrandAvatarImage(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (!file) return;
        if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
            brandAvatarMessage = "仅支持 PNG、JPG、WebP 或 GIF 图片，请重新选择";
            brandAvatarMessageError = true;
            input.value = "";
            return;
        }
        // 先按原始文件大小挡住明显过大的文件，再生成 data URL，避免一次性读取超大图片。
        if (file.size > 1_000_000) {
            brandAvatarMessage = "图片过大，请选择 1 MB 以内的 PNG、JPG、WebP 或 GIF";
            brandAvatarMessageError = true;
            input.value = "";
            return;
        }
        const request = ++brandAvatarReadRequest;
        brandAvatarMessage = "";
        brandAvatarMessageError = false;
        const reader = new FileReader();
        reader.onload = () => {
            if (!preferencesAlive || request !== brandAvatarReadRequest) return;
            const value = typeof reader.result === "string" ? reader.result : "";
            if (!isValidBrandAvatarImage(value)) {
                const rawLength = typeof reader.result === "string" ? reader.result.length : 0;
                brandAvatarMessage = rawLength > BRAND_AVATAR_IMAGE_MAX_LENGTH
                    ? "图片过大，请选择 1 MB 以内的 PNG、JPG、WebP 或 GIF"
                    : "仅支持 PNG、JPG、WebP 或 GIF 图片，请重新选择";
                brandAvatarMessageError = true;
                input.value = "";
                return;
            }
            draft = { ...draft, brandAvatarImage: value };
            brandAvatarMessage = "图片已载入，点击“保存偏好”后生效";
            brandAvatarMessageError = false;
        };
        reader.onerror = () => {
            if (!preferencesAlive || request !== brandAvatarReadRequest) return;
            brandAvatarMessage = "图片读取失败，请重新选择";
            brandAvatarMessageError = true;
            input.value = "";
        };
        reader.readAsDataURL(file);
    }
    const guardedClose = useCloseGuard({
        /* CODE-02.1：全部挂起类操作（偏好/重绑/映射/互动与迁移导入导出/扫描/字段重建/体检/提醒恢复）期间不关 */
        busy: () => identityLoading || selfBusy || checking || auditBusy || orgProjectionBusy || cityRepairBusy || dismissalsLoading || dismissalsBusy
            || bridgeGateBusy || mcpWriteGateBusy || savingPreferences || rebinding || mappingBusy || importingInteractions || previewingImport
            || scanningAnchors || rebuilding
            || loadingSummary || exportingInteractions || exportingRoster || exportingIcs || exportingFollowUps || exportingBundle
            || previewingBundle || importingBundle || fuPreviewing || fuImporting
            || oneDocPreviewBusy || oneDocMigrating || oneDocRollbackBusy,
        dirty: () => JSON.stringify(draft) !== JSON.stringify(savedDraft) || importText.trim().length > 0 || selfPreview !== null
            || rebuildPreview !== null || rebindPreview !== null,
        changes: () => [
            ...(JSON.stringify(draft) !== JSON.stringify(savedDraft) ? [text("guardPrefsDraft", "显示偏好尚未保存")] : []),
            ...(importText.trim().length > 0 ? [text("guardImportTextDraft", "互动合并输入尚未处理")] : []),
            ...(selfPreview ? [text("selfPreviewPending", "本人身份修复预览尚未确认")] : []),
            ...(rebuildPreview || rebindPreview ? ["设置修复预览尚未确认"] : []),
        ],
    });

    function setHealth(value: SettingsHealth) {
        health = value;
        const next = { ...mappingDraft };
        for (const item of value.missing) {
            if (next[item.key] === undefined) next[item.key] = "";
        }
        mappingDraft = next;
    }

    async function runHealthCheck() {
        if (checking) return;
        checking = true;
        errorText = "";
        try {
            const next = await facade.checkSettingsHealth();
            if (selfAlive) setHealth(next);
        } catch (error) {
            if (selfAlive) { health = null; errorText = requestErrorMessage(error); }
        } finally {
            if (selfAlive) checking = false;
        }
    }

    let auditCoverage = $state<{ storageChecks: StorageAuditCheck[]; systemChecks: SystemAuditCheck[] } | null>(null);
    let cleanupBusy = $state<"" | "tidy" | "duplicates">("");
    let cleanupMessage = $state("");
    function captureAuditCoverage(report: HealthAuditReport): void {
        const candidate = report as Partial<HealthAuditReportWithCoverage>;
        if (Array.isArray(candidate.storageChecks) && Array.isArray(candidate.systemChecks)) {
            auditCoverage = {
                storageChecks: candidate.storageChecks,
                systemChecks: candidate.systemChecks,
            };
        }
    }
    async function runDataAudit(previous?: HealthAuditReport): Promise<HealthAuditReport> {
        auditBusy = true;
        try {
            const report = await facade.runHealthAuditReport(previous);
            if (auditAlive) captureAuditCoverage(report);
            return report;
        } finally {
            if (auditAlive) auditBusy = false;
        }
    }

    async function retryDataAudit(previous: HealthAuditReport): Promise<HealthAuditReport> {
        auditBusy = true;
        try {
            const report = await facade.retryFailedHealthAuditModules(previous);
            if (auditAlive) captureAuditCoverage(report);
            return report;
        } finally {
            if (auditAlive) auditBusy = false;
        }
    }

    async function openPeopleCleanup(kind: "tidy" | "duplicates"): Promise<void> {
        if (cleanupBusy) return;
        cleanupBusy = kind;
        cleanupMessage = "";
        try {
            const people = typeof facade.listContacts === "function" ? await facade.listContacts() : [];
            let ids: string[] = [];
            if (kind === "tidy") {
                ids = people.filter((person) => isUnorganizedPerson(person)).map((person) => person.itemId);
                if (ids.length === 0) {
                    cleanupMessage = text("wc1_cleanupEmptyTidy", "当前没有待安顿联系人。");
                    return;
                }
            } else {
                const pairs = filterIgnoredDuplicatePairs(findDuplicatePairs(people), loadDuplicateIgnoredPairKeys());
                ids = [...new Set(pairs.flatMap((pair) => [pair.a.itemId, pair.b.itemId]))];
                if (ids.length === 0) {
                    cleanupMessage = text("wc1_cleanupEmptyDuplicates", "当前没有疑似重复联系人。");
                    return;
                }
            }
            const label = kind === "tidy"
                ? text("wc1_cleanupTidyFocus", "待安顿整理")
                : text("wc1_cleanupDuplicateFocus", "重复合并候选");
            const focus = { itemIds: ids, label };
            if (onOpenPeopleCleanup) onOpenPeopleCleanup(kind, focus);
            else if (onOpenPeople) onOpenPeople(focus);
            else window.dispatchEvent(new CustomEvent("lvct-workbench-view", { detail: { view: "people", focus, cleanup: kind } }));
        } catch (error) {
            cleanupMessage = requestErrorMessage(error);
        } finally {
            cleanupBusy = "";
        }
    }

    function jumpToTrash(): void {
        void loadTrash();
        void tick().then(() => {
            if (typeof document !== "undefined") {
                document.querySelector('[data-testid="data-trash-section"]')?.scrollIntoView({ block: "start" });
            }
        });
    }

    async function runRebuild() {
        if (rebuilding) return;
        rebuilding = true;
        errorText = "";
        try {
            const preview = await facade.previewMissingFields();
            if (!selfAlive) return;
            rebuildPreview = preview;
            await tick();
            if (selfAlive) rebuildPreviewElement?.focus();
        } catch (error) {
            if (selfAlive) errorText = requestErrorMessage(error);
        } finally {
            if (selfAlive) rebuilding = false;
        }
    }

    async function confirmRebuild() {
        if (rebuilding || !rebuildPreview) return;
        rebuilding = true;
        errorText = "";
        try {
            const updated = await facade.rebuildMissingFields(rebuildPreview);
            if (!selfAlive) return;
            onSettingsUpdated(updated);
            rebuildPreview = null;
            const next = await facade.checkSettingsHealth();
            if (selfAlive) setHealth(next);
        } catch (error) {
            if (selfAlive) errorText = requestErrorMessage(error);
        } finally {
            if (selfAlive) rebuilding = false;
        }
    }

    async function changeInteractionWriteTarget(target: "diary" | "profile" | "off") {
        const current = settings.interactionWriteTarget ?? "diary";
        if (interactionWriteBusy || current === target) return;
        const option = interactionWriteOptions.find((item) => item.value === target);
        if (!option) return;
        const confirmed = await confirmDialog({
            title: "切换互动记录写入位置",
            message: `新记录将改为「${option.label}」，落点：${option.location}。只影响新记录，旧记录不迁移；旧日记与旧档案保持原样。`,
            confirmLabel: "确认切换",
        });
        if (!confirmed) return;
        interactionWriteBusy = true;
        interactionWriteMessage = "";
        try {
            if (!facade.setInteractionWriteTarget) throw new Error("当前版本不支持切换互动写入位置");
            const updated = await facade.setInteractionWriteTarget(target);
            onSettingsUpdated(updated);
            interactionWriteMessage = `已切换为「${option.label}」；旧记录未迁移。`;
        } catch (error) {
            interactionWriteMessage = requestErrorMessage(error);
        } finally {
            interactionWriteBusy = false;
        }
    }

    let bridgeGateBusy = $state(false);
    let bridgeGateMessage = $state("");
    const bridgeProfileEnabled = $derived(settings.externalBridgeProfileEnabled === true);
    const bridgeWriteEnabled = $derived(settings.externalBridgeWriteEnabled === true);

    async function toggleBridgeGate(kind: "profile" | "write") {
        if (bridgeGateBusy) return;
        const enabled = kind === "profile" ? bridgeProfileEnabled : bridgeWriteEnabled;
        const label = kind === "profile" ? "读取扩展资料" : "写入人脉数据";
        const scope = kind === "profile"
            ? "开启后，同窗口内的其他插件可读取联系人的电话、邮箱、生日、组织与角色；searchPeople/getPerson 也会恢复返回这些字段。"
            : "开启后，同窗口内的其他插件可新建联系人、记录互动、追加事实与往来账。";
        const confirmed = await confirmDialog({
            title: `${enabled ? "关闭" : "开启"}服务桥「${label}」权限`,
            message: `${scope}${enabled ? "关闭后相关桥调用将以 bridge_disabled 拒绝。" : "仅在你信任同窗口内运行的插件时开启。"}`,
            confirmLabel: enabled ? "确认关闭" : "确认开启",
        });
        if (!confirmed) return;
        bridgeGateBusy = true;
        bridgeGateMessage = "";
        try {
            if (!facade.setExternalBridgeGate) throw new Error("当前版本不支持设置服务桥权限");
            const updated = await facade.setExternalBridgeGate(kind === "profile" ? { profileEnabled: !enabled } : { writeEnabled: !enabled });
            onSettingsUpdated(updated);
            bridgeGateMessage = `服务桥「${label}」已${enabled ? "关闭" : "开启"}。`;
        } catch (error) {
            bridgeGateMessage = requestErrorMessage(error);
        } finally {
            bridgeGateBusy = false;
        }
    }

    let mcpWriteGateBusy = $state(false);
    let mcpWriteGateMessage = $state("");
    const mcpWriteEnabled = $derived(settings.mcpWritesEnabled === true);

    async function toggleMcpWriteGate() {
        if (mcpWriteGateBusy) return;
        const enabled = mcpWriteEnabled;
        const confirmed = await confirmDialog({
            title: enabled
                ? text("c3_mcpWriteDialogTitleOff", "关闭外部 AI 修改联系人资料权限")
                : text("c3_mcpWriteDialogTitleOn", "开启外部 AI 修改联系人资料权限"),
            message: enabled
                ? text("c3_mcpWriteDialogMsgOff", "关闭后外部 MCP 写入人脉会被拒绝（MCP_WRITES_DISABLED），已写入的数据不回滚。")
                : text("c3_mcpWriteDialogMsgOn", "开启后，经你授权的思源 MCP 客户端可通过 lv_contacts_write 修改联系人的电话、邮箱、微信、分组、标签；每次写入仍需先预览 diff 并确认，写前备份、可回滚。只影响这 5 个字段，不改 Markdown。"),
            confirmLabel: enabled ? text("settingsBridgeGateDisable", "关闭") : text("settingsBridgeGateEnable", "开启"),
        });
        if (!confirmed) return;
        mcpWriteGateBusy = true;
        mcpWriteGateMessage = "";
        try {
            if (!facade.setMcpWriteGate) throw new Error(text("c3_mcpWriteUnsupported", "当前版本不支持设置 MCP 写入开关"));
            const updated = await facade.setMcpWriteGate(!enabled);
            onSettingsUpdated(updated);
            mcpWriteGateMessage = !enabled
                ? text("c3_mcpWriteToastOn", "MCP 受控写入已开启。")
                : text("c3_mcpWriteToastOff", "MCP 受控写入已关闭。");
        } catch (error) {
            mcpWriteGateMessage = requestErrorMessage(error);
        } finally {
            mcpWriteGateBusy = false;
        }
    }

    async function savePreferences() {
        if (savingPreferences || !preferencesDirty) return;
        preferenceDayErrors = {};
        const invalidDays = [
            ["birthdayWindowDays", draft.birthdayWindowDays, "生日提醒窗口"],
            ["staleThresholdDays", draft.staleThresholdDays, "久未联系阈值"],
            ["reminderGraceDays", draft.reminderGraceDays, "收编宽限期"],
        ] as const satisfies readonly (readonly [PreferenceDayField, number, string])[];
        const invalid = invalidDays.find(([, value]) => !isValidPreferenceDays(value));
        if (invalid) {
            const [field, , label] = invalid;
            const message = `${label}必须是 0–365 的整数`;
            preferenceDayErrors = { [field]: message };
            errorText = "";
            preferencesMessage = "";
            await tick();
            const target = field === "birthdayWindowDays" ? birthdayWindowInput
                : field === "staleThresholdDays" ? staleThresholdInput : reminderGraceInput;
            target?.focus();
            return;
        }
        const request = ++preferencesRequest;
        const submitted = normalizeViewPreferences(draft);
        const baseline = normalizeViewPreferences(savedDraft);
        savingPreferences = true;
        errorText = "";
        preferencesMessage = "";
        try {
            const updated = await savePreferenceChanges(facade, submitted, baseline);
            if (!preferencesAlive || request !== preferencesRequest) return;
            const latest = preferences.revision > updated.revision ? preferences : updated;
            draft = rebasePreferenceDraft(latest, draft, submitted);
            savedDraft = normalizeViewPreferences(latest);
            onPreferencesUpdated(latest);
            preferencesMessage = JSON.stringify(draft) === JSON.stringify(savedDraft) ? "偏好已保存" : "本次偏好已保存，后续修改仍未保存";
        } catch (error) {
            if (preferencesAlive && request === preferencesRequest) errorText = requestErrorMessage(error);
        } finally {
            if (preferencesAlive && request === preferencesRequest) savingPreferences = false;
        }
    }

    function updateGraphPreference(key: "graphMode" | "nativeScope", event: Event): void {
        const value = (event.currentTarget as HTMLSelectElement).value as ViewPreferences[typeof key];
        draft = { ...draft, [key]: value };
    }

    const cardFieldOptions = [
        { key: "birthday", label: "生日" },
        { key: "phone", label: "电话" },
        { key: "wechat", label: "微信" },
        { key: "email", label: "邮箱" },
        { key: "org", label: "组织经历" },
        { key: "recent", label: "最近互动/温度" },
        { key: "tags", label: "分组与标签" },
        { key: "region", label: "常驻城市" },
    ] as const;

    function toggleCardField(key: string, enabled: boolean) {
        const currentFields = draft.cardFields || [];
        const set = new Set(currentFields);
        if (enabled) {
            set.add(key as any);
        } else {
            if (set.size <= 1) return;
            set.delete(key as any);
        }
        draft = { ...draft, cardFields: Array.from(set) as any };
    }

    function clearPreferenceDayError(field: PreferenceDayField): void {
        if (!(field in preferenceDayErrors)) return;
        const next = { ...preferenceDayErrors };
        delete next[field];
        preferenceDayErrors = next;
    }

    async function reopenOnboarding(): Promise<void> {
        if (savingPreferences || !draft.onboardingDismissed) return;
        const previous = draft;
        draft = { ...draft, onboardingDismissed: false };
        await savePreferences();
        if (errorText) {
            draft = previous;
            return;
        }
        preferencesMessage = text("onboardingReopened", "首页快速开始引导已重新开启");
    }

    async function runRebind() {
        if (rebinding) return;
        rebinding = true;
        errorText = "";
        rebindMessage = "";
        try {
            const preview = await facade.previewRebindSettings({ ...anchorDraft });
            if (!selfAlive) return;
            rebindPreview = preview;
            await tick();
            if (selfAlive) rebindPreviewElement?.focus();
        } catch (error) {
            if (selfAlive) errorText = requestErrorMessage(error);
        } finally {
            if (selfAlive) rebinding = false;
        }
    }

    async function confirmRebind() {
        if (rebinding || !rebindPreview) return;
        rebinding = true;
        errorText = "";
        try {
            const updated = await facade.rebindSettings({ ...anchorDraft }, rebindPreview);
            if (!selfAlive) return;
            anchorDraft = {
                notebookId: updated.notebookId,
                hostDocId: updated.hostDocId,
                dbBlockId: updated.dbBlockId,
                avId: updated.avId,
            };
            onSettingsUpdated(updated);
            rebindPreview = null;
            const next = await facade.checkSettingsHealth();
            if (!selfAlive) return;
            setHealth(next);
            rebindMessage = "锚点已更新，已重新检查字段健康状态";
        } catch (error) {
            if (selfAlive) errorText = requestErrorMessage(error);
        } finally {
            if (selfAlive) rebinding = false;
        }
    }

    async function refreshExportSummary() {
        const request = ++summaryRequest;
        loadingSummary = true;
        summaryError = "";
        try {
            const summary = await facade.loadExportSummary();
            if (selfAlive && request === summaryRequest) exportSummary = summary;
        } catch {
            if (selfAlive && request === summaryRequest) { exportSummary = null; summaryError = "导出数量尚未核实，统计读取失败；可重新读取或执行导出核实数据。"; }
        } finally {
            if (selfAlive && request === summaryRequest) loadingSummary = false;
        }
    }

    $effect(() => {
        if (activeSection === "data") {
            void refreshExportSummary();
            void refreshVaultStatus();
            void refreshManagedSectionReview();
        }
    });

    // ---- 跨机自动容灾快照 & 从联系人文档重建互动记录 ----
    let vaultStatus = $state<ContactsVaultStatus | null>(null);
    let vaultLoading = $state(false);
    let vaultSyncing = $state(false);
    let vaultMessage = $state("");
    let vaultError = $state("");
    const ecoAiToggles = $derived.by(() => {
        activeSection;
        return getLvEcosystemToggles();
    });
    const contactsSharedKeyAllowed = $derived.by(() => {
        activeSection;
        return isLvPluginSharedKeyAllowed("siyuan-contacts");
    });

    async function refreshVaultStatus(): Promise<void> {
        if (!facade.getVaultStatus) return;
        vaultLoading = true;
        try {
            const st = await facade.getVaultStatus();
            if (selfAlive) vaultStatus = st;
        } catch {
            /* ignore */
        } finally {
            if (selfAlive) vaultLoading = false;
        }
    }

    async function runVaultSyncNow(): Promise<void> {
        if (vaultSyncing) return;
        vaultSyncing = true;
        vaultMessage = "";
        vaultError = "";
        try {
            const res = facade.syncVaultNow
                ? await facade.syncVaultNow()
                : await lvSnapshotVault.runBackupNow("siyuan-contacts");
            if (!selfAlive) return;
            if (res?.ok) {
                vaultMessage = `已生成跨机容灾快照（第 ${res.snapshotRevision ?? 1} 版，共 ${res.recordCount ?? 0} 条记录）`;
                await refreshVaultStatus();
            } else if (res?.reason === "empty_store_refused") {
                vaultError = "当前本地记录为空，为防止误覆盖云端已有备份已自动拦截；若需恢复旧设备数据，请点击「打开全生态跨机恢复向导」。";
            } else if (res?.reason === "no_data_skip") {
                vaultMessage = "当前暂无业务记录需要备份，添加联系人或互动后会自动同步。";
            } else if (res?.reason === "revision_conflict") {
                vaultError = "检测到另一台设备刚刚更新了更晚的快照版本，为防冲突已暂停覆盖；请先打开恢复向导对比并合并。";
            } else if (res?.reason === "plaintext_secret_detected") {
                vaultError = "检测到疑似未脱敏凭据内容，本次快照已安全熔断。";
            } else {
                vaultError = "暂未能写入快照，请确认工作空间至少有一个已打开的笔记本。";
            }
        } catch (err) {
            if (selfAlive) vaultError = requestErrorMessage(err);
        } finally {
            if (selfAlive) vaultSyncing = false;
        }
    }

    async function openEcosystemRestoreWizard(): Promise<void> {
        vaultError = "";
        try {
            if (facade.openVaultRestoreWizard) {
                await facade.openVaultRestoreWizard();
            } else {
                await lvSnapshotVault.openRestoreWizardDialog();
            }
            if (selfAlive) {
                await refreshVaultStatus();
                await refreshExportSummary();
                onInteractionsUpdated();
            }
        } catch (err) {
            if (selfAlive) vaultError = requestErrorMessage(err);
        }
    }

    let docRebuildPreviewBusy = $state(false);
    let docRebuildApplying = $state(false);
    let docRebuildPreview = $state<InteractionDocRebuildPreview | null>(null);
    let docRebuildMessage = $state("");
    let docRebuildError = $state("");

    async function runPreviewDocRebuild(): Promise<void> {
        if (docRebuildPreviewBusy || docRebuildApplying || !facade.previewRebuildInteractionsFromDocs) return;
        docRebuildPreviewBusy = true;
        docRebuildMessage = "";
        docRebuildError = "";
        try {
            const preview = await facade.previewRebuildInteractionsFromDocs();
            if (!selfAlive) return;
            docRebuildPreview = preview;
            if (preview.restoreCount > 0) {
                docRebuildMessage = `已只读扫描 ${preview.scannedDocsCount} 篇联系人文档，发现 ${preview.totalFoundCount} 条往来记录，其中 ${preview.restoreCount} 条可安全补回（已自动跳过 ${preview.skippedDuplicateCount} 条本地已有记录）。`;
            } else {
                docRebuildMessage = `已只读扫描 ${preview.scannedDocsCount} 篇联系人文档，共检查 ${preview.totalFoundCount} 条记录，均已与本地记录保持一致，无需重复补回。`;
            }
        } catch (err) {
            if (selfAlive) docRebuildError = requestErrorMessage(err);
        } finally {
            if (selfAlive) docRebuildPreviewBusy = false;
        }
    }

    async function runExecuteDocRebuild(): Promise<void> {
        if (docRebuildPreviewBusy || docRebuildApplying || !docRebuildPreview || docRebuildPreview.restoreCount === 0 || !facade.executeRebuildInteractionsFromDocs) return;
        const ok = await confirmDialog({
            title: "从联系人文档重建互动记录",
            message: `将从思源联系人文档中按只增不删原则补回 ${docRebuildPreview.restoreCount} 条互动记录到本地库（已存在记录自动去重，绝不修改任何思源文档原文）。确认继续？`,
            confirmLabel: "确认补回",
            cancelLabel: "取消",
        });
        if (!ok || !selfAlive) return;
        docRebuildApplying = true;
        docRebuildError = "";
        try {
            const res = await facade.executeRebuildInteractionsFromDocs(docRebuildPreview.scannedCandidates);
            if (!selfAlive) return;
            docRebuildPreview = null;
            docRebuildMessage = `补回完成：新增 ${res.restoredCount} 条互动记录，跳过已有 ${res.skippedDuplicateCount} 条（思源原文档零修改）。`;
            onInteractionsUpdated();
            await refreshExportSummary();
            await refreshVaultStatus();
        } catch (err) {
            if (selfAlive) docRebuildError = requestErrorMessage(err);
        } finally {
            if (selfAlive) docRebuildApplying = false;
        }
    }

    async function runExportInteractions() {
        if (exportingInteractions) return;
        exportingInteractions = true;
        errorText = "";
        exportMessage = "";
        try {
            const text = await facade.exportInteractionJson();
            const blob = new Blob([text], { type: "application/json;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `小驴人脉_互动事件_${toLocalDateKey(new Date())}.json`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 0);
            exportMessage = "互动事件与原始数据快照已导出";
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            exportingInteractions = false;
        }
    }

    let exportingBundle = $state(false);
    let bundlePreview: { key: string; label: string; count: number; tombstones?: number }[] | null = $state(null);
    let bundlePreviewText = "";
    let previewingBundle = $state(false);
    let importingBundle = $state(false);
    let bundleMessage = $state("");
    let bundleResult: MigrationImportResult | null = $state(null);
    let bundleRequest = 0;
    let bundleResultElement: HTMLElement | undefined = $state();
    onDestroy(() => { bundleRequest += 1; });

    async function runExportBundle() {
        if (exportingBundle) return;
        exportingBundle = true;
        errorText = "";
        try {
            const text = await facade.exportMigrationBundle();
            const blob = new Blob([text], { type: "application/json;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `小驴人脉_插件数据迁移包_${toLocalDateKey(new Date())}.json`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 0);
            bundleMessage = "插件数据迁移包已导出（含账本、别名、本人身份、组织成员和关系称谓；思源原生文档需另行备份）";
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            exportingBundle = false;
        }
    }
    function selectMigrationBundle(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (!file) return;
        const request = ++bundleRequest;
        bundleResult = null;
        bundlePreview = null;
        previewingBundle = true;
        bundleMessage = "";
        const reader = new FileReader();
        reader.onload = async () => {
            try {
                const text = String(reader.result ?? "");
                const preview = await facade.previewMigrationImport(text);
                if (!selfAlive || request !== bundleRequest) return;
                bundlePreviewText = text;
                bundlePreview = preview;
            } catch (error) {
                if (!selfAlive || request !== bundleRequest) return;
                bundleMessage = requestErrorMessage(error);
                bundlePreview = [];
            } finally {
                if (selfAlive && request === bundleRequest) previewingBundle = false;
            }
        };
        reader.onerror = () => {
            if (!selfAlive || request !== bundleRequest) return;
            bundleMessage = "迁移包文件读取失败，请重新选择文件";
            bundlePreviewText = "";
            bundlePreview = null;
            previewingBundle = false;
        };
        reader.readAsText(file);
        input.value = "";
    }
    async function runImportBundle(): Promise<void> {
        if (importingBundle || !bundlePreviewText) return;
        const request = ++bundleRequest;
        importingBundle = true;
        try {
            const result = await facade.importMigrationBundle(bundlePreviewText);
            if (!selfAlive || request !== bundleRequest) return;
            bundleResult = result;
            if (result.affectedDocIds?.length) {
                /* RM4：把本轮恢复实际改动的组织/人物文档逐个通知刷新，不整库重载 */
                emitDataChanged({ topics: ["organizations", "memberships", "people"], docIds: result.affectedDocIds });
            }
            const summary = result.modules.map((module) => `${module.label} +${module.merged}`).join("、") || "没有可合并的模块";
            /* FUNC-01.6-b：失败模块必须可见（指名模块与原因），不把部分失败报成整包成功 */
            const failedNote = result.failed.length > 0
                ? `；恢复失败模块：${result.failed.map((module) => `${module.label}（${module.message}）`).join("、")}`
                : "";
            const issuesNote = result.issues.length > 0
                ? `；待处理：${result.issues.map((entry) => `${entry.label} ${entry.id}（人物 ${entry.personDocId}${entry.orgDocId ? `，组织 ${entry.orgDocId}` : ""}${entry.selfDocId ? `，本人 ${entry.selfDocId}` : ""}；${entry.message}）`).join("、")}`
                : "";
            /* RM6：迁移包不含 assets 二进制；目标工作区缺资源时明确提示，不把裂图当成功。 */
            const missingAssets = result.missingAssets ?? [];
            const missingAssetsNote = missingAssets.length > 0
                ? `；缺失资源 ${missingAssets.length} 个（${missingAssets.slice(0, 3).map((asset) => `${asset.label} ${asset.docId}：${asset.path}`).join("、")}${missingAssets.length > 3 ? " 等" : ""}），对应图片暂时无法显示；请从原工作区复制 assets 文件后重新打开`
                : "";
            const skipped = result.modules.reduce((total, module) => total + (module.skipped
                ?? (module.key === "interactions" ? result.skipped.interactions : module.key === "followUps" ? result.skipped.followUps : 0)), 0);
            const removed = result.modules.reduce((total, module) => total + (module.removed ?? 0), 0);
            const tombstonesAdded = result.modules.reduce((total, module) => total + (module.tombstonesAdded ?? 0), 0);
            const prefix = result.failed.length > 0 || result.issues.length > 0 || (result.missingAssets?.length ?? 0) > 0 ? "迁移恢复待核实" : "迁移恢复完成";
            bundleMessage = `${prefix}：${summary}${skipped > 0 ? `（跳过 ${skipped} 条）` : ""}${removed > 0 ? `；删除标记移除 ${removed} 条` : ""}${tombstonesAdded > 0 ? `；新增删除标记 ${tombstonesAdded} 条` : ""}${failedNote}${issuesNote}${missingAssetsNote}`;
            bundlePreviewText = result.retryBundle ?? "";
            const next = result.retryBundle ? await facade.previewMigrationImport(result.retryBundle) : null;
            if (!selfAlive || request !== bundleRequest) return;
            bundlePreview = next;
            onInteractionsUpdated();
        } catch (error) {
            if (!selfAlive || request !== bundleRequest) return;
            bundleMessage = requestErrorMessage(error);
        } finally {
            if (selfAlive && request === bundleRequest) {
                importingBundle = false;
                await tick();
                if (selfAlive && request === bundleRequest) bundleResultElement?.focus();
            }
        }
    }

    // ---- 老用户存量数据一键迁入「一人一档」 ----
    let oneDocPreviewBusy = $state(false);
    let oneDocMigrating = $state(false);
    let oneDocRollbackBusy = $state(false);
    let oneDocPreview = $state<OneDocMigrationDryRun | null>(null);
    let oneDocResult = $state<OneDocMigrationResult | null>(null);
    let oneDocRollbackResult = $state<OneDocMigrationRollbackResult | null>(null);
    let oneDocMessage = $state("");
    let oneDocProgress = $state("");

    async function runPreviewOneDocMigration() {
        const host = migrationHost;
        if (!host || oneDocPreviewBusy || oneDocMigrating || oneDocRollbackBusy) return;
        oneDocPreviewBusy = true;
        oneDocMessage = "";
        oneDocRollbackResult = null;
        try {
            const preview = await previewOneDocMigration(host, settings);
            if (!selfAlive) return;
            oneDocPreview = preview;
            oneDocMessage = preview.pendingCount > 0
                ? `预检完成：共 ${preview.totalPeople} 位联系人，待迁入 ${preview.pendingCount} 篇文档，已同步 ${preview.alreadySyncedCount} 篇`
                : `预检完成：共 ${preview.totalPeople} 位联系人，均已落盘「一人一档」标准文档`;
        } catch (error) {
            if (selfAlive) oneDocMessage = requestErrorMessage(error);
        } finally {
            if (selfAlive) oneDocPreviewBusy = false;
        }
    }

    async function runExecuteOneDocMigration() {
        const host = migrationHost;
        if (!host || oneDocPreviewBusy || oneDocMigrating || oneDocRollbackBusy) return;
        oneDocMigrating = true;
        oneDocMessage = "";
        oneDocProgress = "";
        oneDocRollbackResult = null;
        try {
            const res = await executeOneDocMigration(host, settings, {
                onProgress: (cur, total) => {
                    if (selfAlive) oneDocProgress = `正在迁移 ${cur} / ${total}…`;
                },
            });
            if (!selfAlive) return;
            oneDocResult = res;
            oneDocMessage = res.failed === 0
                ? `迁移完成：已迁入 ${res.migrated} 篇，跳过已同步 ${res.skipped} 篇（已自动生成 30 天安全备份）`
                : `迁移部分完成：成功 ${res.migrated} 篇，跳过 ${res.skipped} 篇，未完成 ${res.failed} 篇（原 JSON 数据均已完整保留，可重试）`;
            oneDocPreview = await previewOneDocMigration(host, settings).catch(() => oneDocPreview);
            emitDataChanged({ topics: ["people", "all"] }, (facade as any).lifecycleToken);
            onInteractionsUpdated();
        } catch (error) {
            if (selfAlive) oneDocMessage = requestErrorMessage(error);
        } finally {
            if (selfAlive) {
                oneDocMigrating = false;
                oneDocProgress = "";
            }
        }
    }

    async function runRollbackOneDocMigration() {
        const host = migrationHost;
        if (!host || oneDocPreviewBusy || oneDocMigrating || oneDocRollbackBusy) return;
        const ok = await confirmDialog({
            title: "回滚一人一档迁移",
            message: "将从 30 天备份包恢复迁移前地区属性与迁移新增区块；若您迁移后手工修改过思源正文，将保留您的正文内容并仅剥离迁移标记。确认继续？",
            confirmLabel: "确认回滚",
            cancelLabel: "取消",
            danger: true,
        });
        if (!ok) return;
        oneDocRollbackBusy = true;
        oneDocMessage = "";
        try {
            const res = await rollbackOneDocMigration(host, settings);
            if (!selfAlive) return;
            oneDocRollbackResult = res;
            oneDocMessage = `已回滚 ${res.restoredCount} 篇人物设置、移除 ${res.removedBlocksCount} 个迁移块${res.restoredJsonRecords > 0 ? `、补回 ${res.restoredJsonRecords} 条旧 JSON 记录` : ""}${res.restoredSectionHashes > 0 ? `、还原 ${res.restoredSectionHashes} 项手写保护指纹` : ""}${res.userModifiedPreserved.length > 0 ? `；保留用户手工修改正文 ${res.userModifiedPreserved.length} 处` : ""}`;
            oneDocPreview = await previewOneDocMigration(host, settings).catch(() => null);
            emitDataChanged({ topics: ["people", "all"] }, (facade as any).lifecycleToken);
            onInteractionsUpdated();
        } catch (error) {
            if (selfAlive) oneDocMessage = requestErrorMessage(error);
        } finally {
            if (selfAlive) oneDocRollbackBusy = false;
        }
    }

    async function runExportRoster() {
        if (exportingRoster) return;
        exportingRoster = true;
        errorText = "";
        rosterExportMessage = "";
        try {
            const vcf = await facade.exportRosterVcf();
            const blob = new Blob([vcf], { type: "text/vcard;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `小驴人脉_联系人_${toLocalDateKey(new Date())}.vcf`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 0);
            rosterExportMessage = "全量名册已导出为 vCard 3.0";
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            exportingRoster = false;
        }
    }

    async function runExportIcs() {
        if (exportingIcs || !facade.exportAllAnniversariesIcs) return;
        exportingIcs = true;
        errorText = "";
        icsExportMessage = "";
        try {
            const res = await facade.exportAllAnniversariesIcs();
            const blob = new Blob([res.content], { type: "text/calendar;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = res.filename;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 0);
            icsExportMessage = "全量重要日期与纪念日已导出为 iCalendar (.ics)";
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            exportingIcs = false;
        }
    }

    async function runExportFollowUps() {
        if (exportingFollowUps) return;
        exportingFollowUps = true;
        errorText = "";
        followUpsExportMessage = "";
        try {
            const text = await facade.exportFollowUpsJson();
            const blob = new Blob([text], { type: "application/json;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `小驴人脉_跟进事项_${toLocalDateKey(new Date())}.json`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 0);
            followUpsExportMessage = "跟进事项与原始数据快照已导出";
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            exportingFollowUps = false;
        }
    }

    async function selectFollowUpBackup(event: Event) {
        if (fuImporting) return;
        const request = ++fuImportRequest;
        const file = (event.currentTarget as HTMLInputElement).files?.[0];
        fuImportPreview = null;
        fuImportText = "";
        fuImportMessage = "";
        errorText = "";
        fuPreviewing = Boolean(file);
        if (!file) return;
        try {
            const text = await file.text();
            if (request !== fuImportRequest) return;
            const preview = await facade.previewFollowUpsImport(text);
            if (request !== fuImportRequest) return;
            fuImportText = text;
            fuImportPreview = preview;
        } catch (error) {
            if (request === fuImportRequest) errorText = requestErrorMessage(error);
        } finally {
            if (request === fuImportRequest) fuPreviewing = false;
        }
    }

    async function runImportFollowUps() {
        if (fuImporting || fuPreviewing || !fuImportPreview) return;
        if (!(await confirmDialog({ message: "将合并所选跟进备份：现状优先按事项 ID，只新增缺失条目，不覆盖已有内容。确认继续吗？" }))) return;
        fuImporting = true;
        errorText = "";
        fuImportMessage = "";
        try {
            const result = await facade.importFollowUpsJson(fuImportText);
            fuImportMessage = `合并完成：新增 ${result.added} 条，跳过 ${result.skipped} 条`;
            fuImportPreview = null;
            fuImportText = "";
            if (fuFileInput) fuFileInput.value = "";
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            fuImporting = false;
        }
    }

    async function loadInteractionDiff(request = importRequest): Promise<void> {
        if (!importText) return;
        importDiffError = "";
        try {
            const diff = await facade.previewInteractionImportDiff(importText);
            if (request !== importRequest) return;
            importDiff = diff;
        } catch (error) {
            if (request !== importRequest) return;
            importDiff = null;
            importDiffError = requestErrorMessage(error);
        }
    }

    async function selectInteractionBackup(event: Event) {
        if (importingInteractions) return;
        const request = ++importRequest;
        const file = (event.currentTarget as HTMLInputElement).files?.[0];
        importPreview = null;
        importText = "";
        importDiffError = "";
        importMessage = "";
        errorText = "";
        previewingImport = Boolean(file);
        if (!file) return;
        try {
            const text = await file.text();
            if (request !== importRequest) return;
            const preview = await facade.previewInteractionImport(text);
            if (request !== importRequest) return;
            importText = text;
            importPreview = preview;
            await loadInteractionDiff(request);
        } catch (error) {
            if (request === importRequest) errorText = requestErrorMessage(error);
        } finally {
            if (request === importRequest) previewingImport = false;
        }
    }

    async function runImportInteractions() {
        if (importingInteractions || previewingImport || !importPreview) return;
        if (!(await confirmDialog({ message: "将合并所选互动备份，不覆盖整个库、不创建联系人文档。备份中的删除标记会移除对应互动，已删除记录不会复活。确认继续吗？" }))) return;
        importingInteractions = true;
        errorText = "";
        importMessage = "";
        try {
            const result = await facade.importInteractionJson(importText);
            importMessage = `合并完成：新增 ${result.added} 条，跳过 ${result.skipped} 条，移除 ${result.removed} 条，新增删除标记 ${result.tombstonesAdded} 条`;
            importPreview = null;
            importDiff = null;
            importDiffError = "";
            importDiffOpen = false;
            importText = "";
            if (importFileInput) importFileInput.value = "";
            onInteractionsUpdated();
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            importingInteractions = false;
        }
    }

    function autoMatchColumns(): void {
        if (!health?.missing || !health?.availableColumns) return;
        const used = new Set(Object.values(mappingDraft).filter(Boolean));
        let matchedCount = 0;
        for (const item of health.missing) {
            let spec: import("../domain/fields.ts").FieldSpec;
            try {
                spec = fieldSpec(item.key as any);
            } catch {
                continue;
            }
            const candidates = health.availableColumns.filter((c) => c.type === item.type && !used.has(c.id));
            const matched = candidates.find((c) => isSemanticallyMatchingColumn(spec, c));
            if (matched) {
                mappingDraft[item.key] = matched.id;
                used.add(matched.id);
                matchedCount += 1;
            }
        }
        mappingFeedback = matchedCount > 0 ? `已智能嗅探并匹配 ${matchedCount} 个建议列` : "未发现可自动匹配的现有列，可手动选择";
        if (mappingFeedbackTimer) clearTimeout(mappingFeedbackTimer);
        mappingFeedbackTimer = setTimeout(() => { mappingFeedback = ""; }, 3000);
    }

    async function runFieldMapRepair() {
        if (mappingBusy || !health) return;
        const patch = {} as FieldMapPatch;
        for (const item of health.missing) {
            const columnId = mappingDraft[item.key];
            if (columnId) (patch as Record<string, string>)[item.key] = columnId;
        }
        if (Object.keys(patch).length === 0) {
            errorText = "请至少为一个缺失字段选择现有列";
            return;
        }
        mappingBusy = true;
        errorText = "";
        try {
            const updated = await facade.repairFieldMap(patch);
            onSettingsUpdated(updated);
            setHealth(await facade.checkSettingsHealth());
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            mappingBusy = false;
        }
    }
</script>

<div class="lvct-settings" bind:this={rootElement} data-lvct-theme={draft.themeScheme && draft.themeScheme !== "cognac" ? draft.themeScheme : undefined} data-settings-searching={searchActive ? "true" : undefined} use:attachDialogRootClass={"lvct-dialog-root--settings"}>
    <div class="lvct-settings__topbar">
        <button class="b3-button b3-button--outline" style="border-radius: var(--lv-r-pill, 9999px);" onclick={() => guardedClose(onBack)}>← {text("settingsBack", "返回工作台")}</button>
        <div class="lvct-settings__heading">
            <h1>{text("settingsPageTitle", "设置与数据")}</h1>
            <p>{text("settingsPageSubtitle", "配置默认行为、数据锚点和提醒，让联系人工作台保持可控。")}</p>
        </div>
    </div>

    <div class="lvct-settings__search" role="search">
        <Search size={15} strokeWidth={1.6} aria-hidden="true" class="lvct-settings__search-icon" />
        <input
            bind:this={searchInput}
            class="b3-text-field lvct-settings__search-input"
            type="search"
            placeholder={text("c3_settingsSearchPlaceholder", "")}
            aria-label={text("c3_settingsSearchAria", "")}
            title={text("c3_settingsSearchShortcutHint", "")}
            aria-keyshortcuts="Control+K Meta+K /"
            autocomplete="off"
            spellcheck="false"
            enterkeyhint="search"
            disabled={auditBusy || orgProjectionBusy}
            bind:value={searchQuery}
            oninput={handleSearchInput}
            onkeydown={handleSearchKeydown}
        />
        {#if searchQuery}
            <button type="button" class="lvct-settings__search-clear" aria-label={text("c3_settingsSearchClear", "")} onclick={() => clearSearch(true)}>
                <X size={14} strokeWidth={1.6} aria-hidden="true" />
            </button>
        {/if}
    </div>

    <div class="lvct-settings__layout">
        <div class="lvct-settings__nav" role="tablist" tabindex="-1" aria-label="设置分区" onkeydown={handleNavKeydown}>
            {#each sections as section (section.id)}
                <button
                    id={`lvct-settings-tab-${section.id}`}
                    type="button"
                    role="tab"
                    class="lvct-settings__nav-item"
                    class:lvct-settings__nav-item--active={activeSection === section.id}
                    aria-selected={activeSection === section.id}
                    aria-controls={`lvct-settings-panel-${section.id}`}
                    tabindex={activeSection === section.id ? 0 : -1}
                    aria-describedby={auditBusy || orgProjectionBusy ? "lvct-settings-nav-status" : undefined}
                    title={auditBusy ? "资料体检进行中，完成后可切换设置分区" : orgProjectionBusy ? "组织双链核对进行中，完成后可切换设置分区" : undefined}
                    disabled={auditBusy || orgProjectionBusy}
                    onclick={() => switchSectionFromNav(section.id)}
                >
                    <span aria-hidden="true">
                        {#if section.id === "general"}<SlidersHorizontal size={16} strokeWidth={1.6} />
                        {:else if section.id === "data"}<Database size={16} strokeWidth={1.6} />
                        {:else if section.id === "reminder"}<Bell size={16} strokeWidth={1.6} />
                        {:else if section.id === "ai"}<Sparkles size={16} strokeWidth={1.6} />
                        {:else if section.id === "bridge"}<Plug size={16} strokeWidth={1.6} />
                        {:else}<Info size={16} strokeWidth={1.6} />{/if}
                    </span>{section.label}
                </button>
            {/each}
            {#if auditBusy || orgProjectionBusy}
                <p id="lvct-settings-nav-status" class="lvct-settings__nav-status" role="status">
                    {#if auditBusy && orgProjectionBusy}
                        {text("c3_settingsViewProfileCheckupAndOrganizationBacklinkVerificatio", "资料体检和组织双链核对进行中，完成后可切换设置分区。")}
                    {:else if auditBusy}
                        {text("c3_settingsViewProfileCheckupInProgressYouCanSwitchSettings", "资料体检进行中，完成后可切换设置分区。")}
                    {:else}
                        {text("c3_settingsViewOrganizationBacklinkVerificationInProgressYouCan", "组织双链核对进行中，完成后可切换设置分区。")}
                    {/if}
                </p>
            {/if}
            <div class="lvct-settings__nav-badge" title="小驴全生态协同状态">
                <span class="lvct-ecosystem-badge">{lvEcosystem.getStatusBadgeText()}</span>
            </div>
        </div>

        <div class="lvct-settings__body">
            <StatusNotice message={errorText ? `操作失败：${errorText}` : ""} error {i18n} />

            {#if searchActive}
                <section class="lvct-settings__search-results" role="region" aria-label={text("c3_settingsSearchResultsLabel", "")}>
                    {#if searchResults.length > 0}
                        <div class="lvct-settings__search-status" role="status" aria-live="polite">{text("c3_settingsSearchResultsCount", "", { n: searchResults.length })}</div>
                        {#each searchResults as result, index (result.entry.id)}
                            <button
                                type="button"
                                class="lvct-settings__search-item"
                                data-settings-search-result={result.entry.id}
                                onclick={() => void openSearchResult(result)}
                                onkeydown={(event) => handleSearchResultKeydown(event, index)}
                            >
                                <span class="lvct-settings__search-item-main">
                                    <span class="lvct-settings__search-item-title">{result.title}</span>
                                    {#if result.description}<span class="lvct-settings__search-item-desc">{result.description}</span>{/if}
                                </span>
                                <span class="lvct-settings__search-item-section">{sectionLabel(result.entry.section)}</span>
                            </button>
                        {/each}
                    {:else}
                        <div class="lvct-settings__search-empty" role="status" aria-live="polite">
                            <strong>{text("c3_settingsSearchNoResults", "", { query: searchQuery.trim() })}</strong>
                            <span>{text("c3_settingsSearchNoResultsHint", "")}</span>
                        </div>
                    {/if}
                </section>
            {/if}

            {#if activeSection === "general"}
                <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -- tabpanel semantics are required for the tablist contract. -->
                <section id="lvct-settings-panel-general" class="lvct-settings__panel" role="tabpanel" aria-labelledby="lvct-settings-tab-general" tabindex="0">
                    <h2 tabindex="-1">{text("settingsGeneral", "通用")}</h2>
                    <p class="lvct-settings__desc">{text("c3_settingsViewUIAndDefaultBehaviorPreferencesAreStoredOnly", "界面与默认行为偏好，仅存于插件本地 JSON，不影响数据库内容。")}</p>
                    {#if preferencesDirty}
                        <p class="lvct-settings__draft-status" role="status">{text("c3_settingsViewYouHaveUnsavedChangesSwitchingSettingsSectionsKe", "有未保存修改；切换设置分区会保留草稿，返回工作台时会提示你。")}</p>
                    {/if}

                    <!-- 多主题色彩方案切换 -->
                    <div class="lvct-settings__row lvct-settings__theme-row" data-settings-search-id="themeScheme">
                        <div>
                            <b>{text("c3_settingsViewThemeColorScheme", "主题色彩方案")}</b>
                            <small>{text("c3_settingsViewChooseThePluginSPrimaryAccentColorCard", "选择插件界面主色调；全套卡片高光、微浮雕与状态胶囊将全量自洽联动。")}</small>
                        </div>
                        <div class="lvct-theme-picker" role="radiogroup" aria-label="主题色彩方案">
                            {#each THEME_SCHEMES as scheme (scheme.id)}
                                <button
                                    type="button"
                                    class="lvct-theme-picker__item"
                                    class:lvct-theme-picker__item--active={draft.themeScheme === scheme.id}
                                    onclick={() => { draft = { ...draft, themeScheme: scheme.id }; }}
                                    title={`${scheme.label} · ${scheme.description}`}
                                    role="radio"
                                    aria-checked={draft.themeScheme === scheme.id}
                                >
                                    <span class="lvct-theme-picker__swatch" style={`background: linear-gradient(135deg, ${scheme.brandColor} 60%, ${scheme.accentColor} 100%);`}>
                                        {#if draft.themeScheme === scheme.id}
                                            <Check size={12} color="#ffffff" strokeWidth={1.6} />
                                        {/if}
                                    </span>
                                    <span class="lvct-theme-picker__label">{scheme.label}</span>
                                </button>
                            {/each}
                        </div>
                    </div>

                    <div class="lvct-settings__row lvct-settings__brand-avatar-row" data-settings-search-id="workspaceAvatar">
                        <div>
                            <b>{text("c3_settingsViewWorkspaceAvatar", "工作台头像")}</b>
                            <small>{text("c3_settingsViewUsedOnlyForTheLvContactsBrandMark", "仅用于左上角“小驴人脉”品牌标记；联系人头像不受影响。")}</small>
                        </div>
                        <div class="lvct-settings__brand-avatar-controls">
                            <span class="lvct-settings__brand-avatar-preview" aria-label="工作台头像预览">
                                {#if draft.brandAvatarImage}
                                    <img src={draft.brandAvatarImage} alt="" width="48" height="48" decoding="async" />
                                {:else}
                                    {draft.brandAvatar || DEFAULT_VIEW_PREFERENCES.brandAvatar}
                                {/if}
                            </span>
                            <div class="lvct-settings__brand-avatar-actions">
                                <div class="lvct-settings__brand-avatar-presets" role="group" aria-label="头像文字预设">
                                    {#each ["驴", "我", "人"] as preset (preset)}
                                        <button type="button" class="b3-button b3-button--text" class:lvct-settings__brand-avatar-preset-active={!draft.brandAvatarImage && draft.brandAvatar === preset}
                                            onclick={() => setBrandAvatarPreset(preset)} disabled={savingPreferences}>{preset}</button>
                                    {/each}
                                    <input class="b3-text-field lvct-settings__brand-avatar-text" value={draft.brandAvatar} maxlength="4" placeholder="自定义" aria-label="自定义头像文字"
                                        oninput={(event) => {
                                            draft = { ...draft, brandAvatar: (event.currentTarget as HTMLInputElement).value };
                                            brandAvatarMessage = "";
                                            brandAvatarMessageError = false;
                                        }} disabled={savingPreferences} />
                                </div>
                                <input bind:this={brandAvatarFileInput} class="lvct-settings__brand-avatar-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onchange={selectBrandAvatarImage} disabled={savingPreferences} aria-label="上传工作台头像" />
                                <div class="lvct-settings__brand-avatar-buttons">
                                    <button type="button" class="b3-button b3-button--outline" onclick={() => brandAvatarFileInput?.click()} disabled={savingPreferences}>{text("c3_settingsViewUploadImage", "上传图片")}</button>
                                    {#if draft.brandAvatarImage}<button type="button" class="b3-button b3-button--text" onclick={removeBrandAvatarImage} disabled={savingPreferences}>{text("c3_settingsViewRemoveImage", "移除图片")}</button>{/if}
                                </div>
                                <small class="lvct-settings__brand-avatar-hint">{draft.brandAvatarImage ? "当前优先显示图片；移除后使用文字头像" : "可使用预设、最多 4 个字符，或上传本地图片"}</small>
                            </div>
                        </div>
                    </div>
                    {#if brandAvatarMessage}
                        <div class:lvct-form__error={brandAvatarMessageError} class="lvct-settings__inline-hint" role={brandAvatarMessageError ? "alert" : "status"}>{brandAvatarMessage}</div>
                    {/if}

                    <div class="lvct-settings__row" data-settings-search-id="contactsNotebook">
                        <div><b>{text("c3_settingsViewContactsNotebook", "联系人笔记本")}</b><small>{text("c3_settingsViewFixedDataAnchorInTheWorkspace", "工作空间的固定数据锚点")}</small></div>
                        <span class="lvct-settings__status">{settings.notebookName}</span>
                    </div>
                    {#if notebookWriteBanner.show}
                        <div class="lvct-settings__inline-hint" role="status">{notebookWriteBanner.text}</div>
                    {/if}
                    {#if isKernel38WriteCompatibilityMode()}
                        <div class="lvct-settings__inline-hint" role="status">{text("c3_settingsViewSiYuan38CompatibilityModeDoesNotProvide", "思源 3.8 兼容模式不提供加密状态标记，无法可靠识别加密笔记本；建议升级到 3.9 或更新版本。")}</div>
                    {/if}
                    <div class="lvct-settings__row" data-settings-search-id="masterTable">
                        <div><b>{text("c3_settingsViewMasterContactsTable", "联系人总表")}</b><small>{text("c3_settingsViewDatabaseHostDocument", "数据库宿主文档")}</small></div>
                        <button class="b3-button b3-button--text" onclick={() => facade.openHostDoc()}>{text("detailOpenDoc", "打开文档")}</button>
                    </div>
                    <div class="lvct-settings__row" data-testid="settings-checkin-bridge" data-settings-search-id="checkinBridge">
                        <div><b>{text("dashBridgeTitle", "小驴打卡联动")}</b><small>{bridgeSummary}</small></div>
                        <span class="lvct-settings__status">{bridgeStateText}</span>
                    </div>

                    <section class="lvct-settings__interaction-write" aria-labelledby="lvct-interaction-write-title" data-settings-search-id="interactionWrite">
                        <div class="lvct-settings__interaction-write-head">
                            <b id="lvct-interaction-write-title">{text("c3_settingsViewInteractionRecordLocation", "互动记录写入位置")}</b>
                            <small>{text("c3_settingsViewDeterminesWhereNewRecordsAreWrittenTheDefault", "决定新记录写到哪里。默认「当日日记」保持原有行为；切换只影响新记录，旧记录不迁移。")}</small>
                        </div>
                        <div class="lvct-settings__interaction-options" role="radiogroup" aria-label="互动记录写入位置">
                            {#each interactionWriteOptions as option (option.value)}
                                <button
                                    type="button"
                                    class="lvct-settings__interaction-option"
                                    class:lvct-settings__interaction-option--active={(settings.interactionWriteTarget ?? "diary") === option.value}
                                    role="radio"
                                    aria-checked={(settings.interactionWriteTarget ?? "diary") === option.value}
                                    disabled={interactionWriteBusy}
                                    onclick={() => void changeInteractionWriteTarget(option.value)}
                                >
                                    <span class="lvct-settings__interaction-option-title">
                                        {option.label}
                                        {#if option.value === "diary"}<em>{text("c3_settingsViewRecommendedCurrentBehavior", "推荐 / 当前行为")}</em>{/if}
                                    </span>
                                    <span class="lvct-settings__interaction-option-line">{option.behavior}</span>
                                    <span class="lvct-settings__interaction-option-meta"><b>{text("c3_settingsViewSuitableFor", "适用")}</b>{option.scenario}</span>
                                    <span class="lvct-settings__interaction-option-meta"><b>{text("c3_settingsViewRisks", "风险")}</b>{option.risk}</span>
                                    <span class="lvct-settings__interaction-option-meta"><b>{text("c3_settingsViewDestination", "落点")}</b>{option.location}</span>
                                </button>
                            {/each}
                        </div>
                        {#if interactionWriteMessage}
                            <p class="lvct-settings__inline-hint" role="status">{interactionWriteMessage}</p>
                        {/if}
                        <details class="lvct-settings__interaction-guide">
                            <summary>{text("c3_settingsViewMigrationGuideUpgradeSwitchRollbackChecks", "迁移指南：升级、切换、回滚与检查")}</summary>
                            <ul>
                                <li><b>{text("c3_settingsViewAfterUpgrade", "升级后")}</b>{text("c3_settingsViewDefaultIsStillDailyNoteExistingDailyNote", "：默认仍是「当日日记」，已有日记与档案记录保持不动。")}</li>
                                <li><b>{text("c3_settingsViewAfterSwitching", "切换后")}</b>{text("c3_settingsViewOldDailyNotesProfilesAreNotBackfilledOr", "：旧日记/旧档案不回填、不迁移；新记录按新落点写入。切回「当日日记」对旧记录同样不补写。")}</li>
                                <li><b>{text("c3_settingsViewHowToRollBack", "如何回滚")}</b>{text("c3_settingsViewReselectDailyNoteOnThisPageAndConfirm", "：在本页重新选择「当日日记」并确认；之后的新记录恢复写当日日记。")}</li>
                                <li><b>{text("c3_settingsViewCheckRecordDistribution", "检查记录分布")}</b>{text("c3_settingsViewInTheDailyNoteCheckTheLvRecord", "：日记中看「🐴 小驴记录」事件块 attrs；联系人档案看「往来记录」受控区；插件 store 为 interaction-events.json。")}</li>
                                <li><b>{text("c3_settingsViewDeleteContactDailyNote", "删除联系人/日记")}</b>{text("c3_settingsViewDeletingADailyNoteDocumentDoesNotAutomatically", "：删除日记文档不会自动删除插件 store 或档案静态区；删除联系人前先备份互动数据。")}</li>
                                <li><b>{text("c3_settingsViewBackupRestore", "备份/恢复")}</b>{text("c3_settingsViewSwitchingTheWriteLocationDoesNotRequireData", "：切换写入位置不需要迁移数据；换设备或重装前，off 模式务必同时备份插件数据与联系人文档。")}</li>
                            </ul>
                        </details>
                    </section>

                    <!-- B11.3/B11.5：本人档案状态与显式指定入口（改绑需经此确认，不静默） -->
                    <div class="lvct-settings__row" data-settings-search-id="selfIdentity">
                        <div><b>{text("selfSectionTitle", "本人档案")}</b>
                            <small>{text("selfSectionDesc", "「我自己」的身份标记，统计与提醒默认排除本人")}</small>
                        </div>
                        {#if identityLoading}
                            <span class="lvct-settings__status">…</span>
                        {:else if selfReadError}
                            <span class="lvct-settings__status">{text("selfUnknown", "本人身份尚未核实")}</span>
                        {:else if selfIdentity}
                            <span class="lvct-settings__status">{selfDisplayName}</span>
                        {:else}
                            <button class="b3-button b3-button--text" disabled={selfBusy || selfPreview !== null} onclick={createSelf}>
                                {selfBusy ? "…" : text("selfCreate", "创建本人档案「我自己」")}</button>
                        {/if}
                    </div>
                    {#if !identityLoading && !selfReadError && typeof facade.previewSelfIdentityChange === "function"}
                        <div class="lvct-settings__row lvct-settings__identity-row">
                            <span>{text("selfDesignateLabel", "把本人身份改绑到其他已有联系人（保留原资料）")}</span>
                            <span class="lvct-settings__identity-controls">
                                <PersonPicker
                                    items={designationPickerItems}
                                    value={selfDesignateTarget}
                                    placeholder={text("selfDesignatePick", "选择联系人…")}
                                    emptyText={text("selfDesignateEmpty", "没有可改绑的联系人")}
                                    searchText={text("selfDesignateSearch", "输入姓名、电话、微信或文档 ID 筛选")}
                                    ariaLabel={text("selfDesignatePick", "选择联系人…")}
                                    i18n={i18n}
                                    disabled={selfBusy || selfPreview !== null}
                                    onSelect={(itemId) => (selfDesignateTarget = itemId)}
                                />
                                <button class="b3-button b3-button--outline" disabled={selfBusy || !selfDesignateTargetAvailable || selfPreview !== null}
                                    onclick={() => void previewSelf(selfDesignateTarget)}>{text("selfPreviewChange", "预览指定本人")}</button>
                                {#if selfIdentity}
                                    <button class="b3-button b3-button--text" disabled={selfBusy || selfPreview !== null} onclick={() => void previewSelf(null)}>{text("selfPreviewClear", "预览清除本人身份")}</button>
                                {/if}
                            </span>
                        </div>
                    {/if}
                    {#if selfReadError}
                        <div class="lvct-form__error" role="alert">{selfReadError}</div>
                        <button class="b3-button b3-button--text" disabled={identityLoading || selfBusy} onclick={() => void refreshSelfSection()}>{text("selfRetryRead", "重新核实本人身份")}</button>
                    {/if}
                    {#if selfPreview}
                        <section class="lvct-settings__rebind" tabindex="-1" bind:this={selfPreviewElement} aria-label={text("selfChangePreview", "本人身份影响预览")}>
                            <b>{text("selfChangePreview", "本人身份影响预览")}</b>
                            <p>{selfPreview.previousName} → {selfPreview.target?.name ?? text("selfNone", "未指定本人")}</p>
                            <p class="ft__smaller">{selfPreview.target?.docId ?? selfPreview.previous?.selfDocId}</p>
                            <p>{text("selfOrdinaryScope", "普通联系人统计范围")}: {selfPreview.ordinaryBefore} → {selfPreview.ordinaryAfter}</p>
                            <p>{text("selfChangeImpact", "生日、待联系和普通资料体检将排除新本人；图谱默认中心随本人变化，清除后需手动选择。原人物资料、互动、成员与历史称谓保留，不自动转移到新本人。")}</p>
                            <button class="b3-button" disabled={selfBusy} onclick={confirmSelfChange}>{selfBusy ? text("selfVerifying", "核实并保存中…") : text("selfConfirmChange", "确认本人身份变更")}</button>
                            <button class="b3-button b3-button--text" disabled={selfBusy} onclick={() => { selfPreview = null; selfMessage = ""; selfMessageError = false; }}>{text("selfCancelPreview", "取消本人预览")}</button>
                        </section>
                    {/if}
                    <StatusNotice message={selfMessage} error={selfMessageError} onDismiss={() => { selfMessage = ""; selfMessageError = false; }} {i18n} />

                    <div class="lvct-settings__form-grid">
                        <label class="lvct-form__item" data-settings-search-id="defaultView">
                            <span>{text("c3_settingsViewDefaultLandingPage", "默认打开页面")}</span>
                            <select class="b3-select fn__block" bind:value={draft.defaultView}>
                                <option value="home">{text("navHome", "首页")}</option>
                                <option value="people">{text("navPeople", "联系人")}</option>
                                <option value="graph">{text("navGraph", "关系图谱")}</option>
                                <option value="orgs">{text("navOrganizations", "组织")}</option>
                            </select>
                        </label>
                        <label class="lvct-form__item" data-settings-search-id="peopleSort">
                            <span>{text("c3_settingsViewDefaultContactSort", "联系人默认排序")}</span>
                            <select class="b3-select fn__block" bind:value={draft.peopleSort}>
                                <option value="name">{text("peopleSortName", "按姓名")}</option>
                                <option value="group">{text("peopleSortGroup", "按分组")}</option>
                                <option value="birthday">{text("peopleSortBirthday", "按生日临近")}</option>
                                <option value="recent">{text("peopleSortRecent", "按最近互动")}</option>
                                <option value="frequency">{text("peopleSortFrequency", "按交往密度")}</option>
                                <option value="created">{text("peopleSortCreated", "按最新录入")}</option>
                                <option value="updated">{text("peopleSortUpdated", "按最近编辑")}</option>
                                <option value="stale">{text("peopleSortStale", "按久未联系")}</option>
                            </select>
                        </label>
                        <label class="lvct-form__item" data-settings-search-id="peopleView">
                            <span>{text("c3_settingsViewDefaultContactView", "联系人默认形态")}</span>
                            <select class="b3-select fn__block" bind:value={draft.peopleView}>
                                <option value="card">{text("peopleCards", "卡片")}</option>
                                <option value="table">{text("peopleTable", "表格")}</option>
                            </select>
                        </label>
                        <label class="lvct-form__item" data-settings-search-id="graphMode">
                            <span>{text("c3_settingsViewDefaultGraphDataSource", "图谱默认数据源")}</span>
                            <select class="b3-select fn__block" value={draft.graphMode} onchange={(event) => updateGraphPreference("graphMode", event)}>
                                <option value="relations">{text("c3_settingsViewRelationshipGraphContactRelations", "关系图（联系人关系）")}</option>
                                <option value="native">{text("c3_settingsViewDocumentReferenceGraphSiYuanReferences", "文档引用图（思源引用）")}</option>
                            </select>
                            <small>{text("c3_settingsViewUsedWhenOpeningTheRelationshipGraphCanStill", "进入关系图谱时使用；页面内仍可临时切换。")}</small>
                        </label>
                        <label class="lvct-form__item" data-settings-search-id="nativeScope">
                            <span>{text("c3_settingsViewDefaultDocumentReferenceGraphScope", "文档引用图默认范围")}</span>
                            <select class="b3-select fn__block" value={draft.nativeScope} onchange={(event) => updateGraphPreference("nativeScope", event)}>
                                <option value="self">{text("graphScopeSelf", "以本人为中心")}</option>
                                <option value="person">{text("c3_settingsViewCenteredOnAContact", "以联系人为中心")}</option>
                                <option value="global">{text("graphNativeScopeGlobal", "全部登记文档")}</option>
                            </select>
                            <small>{text("c3_settingsViewOnlyAppliesWhenTheGraphDataSourceIs", "仅在图谱数据源为“文档引用图”时生效；中心联系人可在图谱页选择。")}</small>
                        </label>
                    </div>

                    <div class="lvct-settings__row" data-settings-search-id="contactDisplay">
                        <div><b>{text("c3_settingsViewContactDisplay", "联系人显示")}</b><small>{text("c3_settingsViewColumnVisibilityAndOrderAreAdjustedInColumn", "表格列的显隐与顺序在联系人页「列设置」中调整；姓名列固定显示")}</small></div>
                        <button class="b3-button b3-button--outline" onclick={() => {
                            draft = {
                                ...draft,
                                peopleView: DEFAULT_VIEW_PREFERENCES.peopleView,
                                tableColumns: [...DEFAULT_VIEW_PREFERENCES.tableColumns],
                                cardFields: [...DEFAULT_VIEW_PREFERENCES.cardFields],
                            };
                        }}>{text("c3_settingsViewRestoreDefaultDisplay", "恢复默认显示")}</button>
                    </div>

                    <div style="margin: 10px 0 14px 0; padding: 12px 14px; background: color-mix(in srgb, var(--lvct-bg-elevated) 70%, transparent); border: 1px solid var(--lvct-border-subtle); border-radius: var(--lvct-r-md, 10px);" data-settings-search-id="cardFields">
                        <div style="margin-bottom: 8px;">
                            <b>{text("c3_settingsViewRosterCardDisplayFields", "名册卡片展示字段")}</b>
                            <div class="ft__smaller ft__on-surface">{text("c3_settingsViewChooseAuxiliaryFieldsToAlwaysShowOnRoster", "选择在名册卡片常驻展示的辅助字段，满足销售、HR、校友多场景诉求")}</div>
                        </div>
                        <div style="display: flex; flex-wrap: wrap; gap: 12px 16px;">
                            {#each cardFieldOptions as opt (opt.key)}
                                <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; cursor: pointer; user-select: none;">
                                    <input
                                        type="checkbox"
                                        checked={(draft.cardFields || []).includes(opt.key)}
                                        onchange={(e) => toggleCardField(opt.key, (e.currentTarget as HTMLInputElement).checked)}
                                    />
                                    <span>{opt.label}</span>
                                </label>
                            {/each}
                        </div>
                    </div>

                    <label class="lvct-settings__switch-row" data-settings-search-id="openOnStartup">
                        <div><b>{text("c3_settingsViewOpenWorkbenchOnStartup", "启动时打开工作台")}</b><small>{text("c3_settingsViewAutomaticallyOpenTheContactsHomePageAfterSiYuan", "思源启动后自动展开人脉首页")}</small></div>
                        <span class="lvct-switch"><input type="checkbox" bind:checked={draft.openOnStartup} /><span class="lvct-switch__track"><span class="lvct-switch__thumb"></span></span></span>
                    </label>

                    <label class="lvct-settings__switch-row" data-settings-search-id="privacyShield">
                        <div><b>{text("c3_settingsViewPrivacyShieldForPrivateCardInfoWhenAway", "名片私密信息离席隐私保护盾")}</b><small>{text("c3_settingsViewWhenEnabledPhoneWeChatAndEmailOnContact", "开启后，名片中的手机、微信、邮箱默认以马赛克脱敏遮挡（可点击显形 5 秒）。默认关闭，不需遮挡的用户可保持直读。")}</small></div>
                        <span class="lvct-switch"><input type="checkbox" bind:checked={draft.privacyShieldEnabled} /><span class="lvct-switch__track"><span class="lvct-switch__thumb"></span></span></span>
                    </label>

                    <label class="lvct-settings__switch-row" data-settings-search-id="amapAddressSearch">
                        <div><b>{text("settingsAmapAddressTitle", "启用高德地址搜索补全与精准选点（地址搜索 Key · Web 服务）")}</b><small>{text("settingsAmapAddressDesc", "默认彻底关闭。开启并配置地址搜索 Key（Web 服务 Key）后，编辑弹窗/详情页的详细地址旁提供高德选点搜索：只发送你主动输入的地址关键词与可选城市，绝不携带姓名、电话、公司或备注；选点结果仅回填本地地址与坐标。关闭或未配置 Key 时零外网请求。")}</small></div>
                        <span class="lvct-switch"><input type="checkbox" bind:checked={draft.amapAddressSearchEnabled} /><span class="lvct-switch__track"><span class="lvct-switch__thumb"></span></span></span>
                    </label>

                    <div class="lvct-settings__row" data-settings-search-id="amapKey">
                        <div>
                            <b>{text("settingsAmapKeyTitle", "地址搜索 Key（Web 服务 Key）")}</b>
                            <small>{text("settingsAmapKeyDesc", "地址搜索 Key（Web 服务 Key）仅保存在本机设备 localStorage（不进入 view-preferences、云同步目录、迁移包、正文或日志）。可随时清空；Key 只用于你主动搜索的地址关键词，不用于在线底图。")}</small>
                            <p class="ft__smaller ft__on-surface lvct-settings__amap-online-hint" role="note">{text("settingsAmapKeyOnlineHint", "在线底图需使用「在线底图 Key（Web 端 JS API Key）」，请到 联系人 → 地图 → 高德在线底图 → 配置 中填写；两枚 Key 不通用，请勿混填。")}</p>
                            {#if draft.amapAddressSearchEnabled && !amapKeyDraft.trim()}
                                <div class="ft__smaller lvct-settings__amap-warning" role="status">{text("settingsAmapKeyMissing", "尚未配置地址搜索 Key，地址搜索不会发起任何网络请求。")}</div>
                            {/if}
                            {#if amapKeyMessage}
                                <div class="ft__smaller ft__on-surface" role="status">{amapKeyMessage}</div>
                            {/if}
                        </div>
                        <div class="lvct-settings__amap-key">
                            <input
                                type="password"
                                class="b3-text-field"
                                autocomplete="off"
                                spellcheck="false"
                                maxlength={128}
                                placeholder={text("settingsAmapKeyPlaceholder", "粘贴地址搜索 Key（Web 服务 Key）")}
                                aria-label={text("settingsAmapKeyTitle", "地址搜索 Key（Web 服务 Key）")}
                                bind:value={amapKeyDraft}
                            />
                            <button type="button" class="b3-button b3-button--outline" onclick={saveAmapKey}>{text("settingsAmapKeySave", "保存地址搜索 Key")}</button>
                            {#if amapKeyDraft}
                                <button type="button" class="b3-button b3-button--outline" onclick={clearAmapKey}>{text("clear", "清空")}</button>
                            {/if}
                        </div>
                    </div>

                    <label class="lvct-settings__switch-row" data-settings-search-id="pinStarredFirst">
                        <div><b>{text("settingsPinStarredTitle", "联系人列表置顶星标联系人")}</b><small>{text("settingsPinStarredDesc", "开启后，已标星的常用联系人将在任意排序方式下优先置顶展示")}</small></div>
                        <span class="lvct-switch"><input type="checkbox" bind:checked={draft.pinStarredFirst} /><span class="lvct-switch__track"><span class="lvct-switch__thumb"></span></span></span>
                    </label>

                    <label class="lvct-settings__switch-row" data-settings-search-id="autoSortSections">
                        <div><b>{text("c3_settingsViewProfilePageModulesWithContentMoveUpEmpty", "详情页「有内容模块自动靠前，空模块沉底收纳」")}</b><small>{text("c3_settingsViewWhenEnabledOnThePersonFullProfileTab", "开启后，人物「完整档案」页签除置顶个人备注外，已填内容的模块自动排在前面，0 内容空模块自动沉底收进按需托盘；关闭则保持固定顺位。")}</small></div>
                        <span class="lvct-switch"><input type="checkbox" bind:checked={draft.autoSortPopulatedSections} /><span class="lvct-switch__track"><span class="lvct-switch__thumb"></span></span></span>
                    </label>

                    <div class="lvct-settings__row" data-settings-search-id="onboardingQuickStart">
                        <div><b>{text("onboardingSettingsTitle", "首页快速开始")}</b><small>{text("onboardingSettingsDesc", "联系人为空时，在首页显示新建、导入和组织整理入口")}</small></div>
                        <button class="b3-button b3-button--outline" onclick={() => void reopenOnboarding()} disabled={savingPreferences || !draft.onboardingDismissed}>
                            {draft.onboardingDismissed ? text("onboardingReopen", "重新显示引导") : text("onboardingAlreadyVisible", "当前已显示")}
                        </button>
                    </div>

                    <div class="lvct-settings__actions">
                        <button class="b3-button b3-button--outline" onclick={savePreferences} disabled={savingPreferences || !preferencesDirty} title={!preferencesDirty ? "当前没有待保存的偏好修改" : undefined}>
                            {savingPreferences ? "保存中…" : "保存偏好"}
                        </button>
                        <StatusNotice message={preferencesMessage} onDismiss={() => (preferencesMessage = "")} {i18n} />
                    </div>
                </section>
            {:else if activeSection === "data"}
                <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -- tabpanel semantics are required for the tablist contract. -->
                <section id="lvct-settings-panel-data" class="lvct-settings__panel" role="tabpanel" aria-labelledby="lvct-settings-tab-data" tabindex="0">
                    <h2 tabindex="-1">{text("settingsData", "数据与字段")}</h2>

                    <p class="lvct-settings__desc">{text("wc1_dataHubDesc", "数据健康与维护中心：先体检、再预览修复；备份恢复与整理去重集中为三张卡片。")}</p>

                    <!-- ① 一键体检与安全自愈 -->
                    <section class="lvct-settings__rebind lvct-settings__card" data-testid="data-health-card" style="margin-top: 12px;" aria-label={text("wc1_healthCardTitle", "一键体检与安全自愈")} data-settings-search-id="dataHealth">
                        <div class="lvct-settings__row" style="border-top: 0; padding-top: 0;">
                            <div>
                                <b>{text("wc1_healthCardTitle", "一键体检与安全自愈")}</b>
                                <small>{text("wc1_healthCardDesc", "先只读体检全部数据、字段与投影；发现异常只给出预览与修复入口，确认前不写入。")}</small>
                            </div>
                            <span class="lvct-settings__status">{text("wc1_healthCardBadge", "26 项存储全覆盖")}</span>
                        </div>
                        {#if auditCoverage}
                            <div class="lvct-settings__rebind" data-testid="health-audit-coverage" style="margin-top: 8px;">
                                <div class="lvct-settings__row" style="border-top: 0;">
                                    <div>
                                        <b>{text("wc1_coverageTitle", "体检覆盖摘要")}</b>
                                        <small>{text("wc1_coverageStorageSummary", "已核实 {ok}/{total} 项数据文件，异常 {bad} 项。", { ok: auditCoverage.storageChecks.filter((item) => item.state === "success").length, total: auditCoverage.storageChecks.length, bad: auditCoverage.storageChecks.filter((item) => item.state !== "success").length })}</small>
                                    </div>
                                    <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (auditCoverage = null)}>{text("wc1_coverageHide", "收起摘要")}</button>
                                </div>
                                <ul class="lvct-settings__missing lvct-settings__audit-checks" style="margin-top: 4px;">
                                    {#each auditCoverage.systemChecks as check (check.key)}
                                        <li class="lvct-audit-check" class:lvct-audit-check--ok={check.state === "success" && check.issueCount === 0} class:lvct-audit-check--warn={check.state === "success" && check.issueCount > 0} class:lvct-audit-check--bad={check.state !== "success"}>{check.label}：{check.state === "success" ? (check.issueCount > 0 ? text("wc1_systemIssueCount", "发现 {count} 项待核对", { count: check.issueCount }) : text("wc1_systemOk", "正常")) : text("wc1_systemUnknown", "未核实/读取异常")}{check.message ? ` · ${check.message}` : ""}</li>
                                    {/each}
                                </ul>
                                <details style="margin-top: 4px;">
                                    <summary>{text("wc1_coverageStorageDetails", "查看 26 项数据检查明细")}</summary>
                                    <ul class="lvct-settings__missing lvct-settings__audit-checks" style="margin-top: 4px;">
                                        {#each auditCoverage.storageChecks as check (check.key)}
                                            <li class="lvct-audit-check" class:lvct-audit-check--ok={check.state === "success" && check.readStatus !== "not_found"} class:lvct-audit-check--muted={check.state === "success" && check.readStatus === "not_found"} class:lvct-audit-check--bad={check.state !== "success"}>{check.label}：{check.state === "success" ? (check.readStatus === "not_found" ? text("wc1_storageEmpty", "未建立或为空") : text("wc1_storageCount", "已核实 {count} 条", { count: check.count ?? 0 })) : (check.message ?? text("wc1_storageIssue", "读取异常"))}</li>
                                        {/each}
                                    </ul>
                                </details>
                            </div>
                        {/if}
                    <div class="lvct-settings__sub-heading" data-settings-search-id="fieldHealthCheck">
                        <b>{text("c3_settingsViewFieldHealthCheck", "字段健康检查")}</b>
                        <button class="b3-button b3-button--outline" onclick={runHealthCheck} disabled={checking}>{checking ? "检查中…" : "检查字段健康"}</button>
                    </div>

                    {#if health}
                        <div class:lvct-settings__health--ok={health.ok} class="lvct-settings__health">
                            <b>{health.ok ? "字段完整" : `发现字段问题：缺失 ${health.missing.length} 项、结构异常 ${health.problems.length} 项`}</b>
                            <span>{text("c3_settingsViewCurrentDatabaseColumnsP0", "当前数据库列：{p0}", { p0: health.columns })}</span>
                        </div>
                        {#if health.problems.length > 0}
                            <!-- CODE-02.4：结构问题（重复映射/列不存在/类型不一致）以修复态呈现，不静默自愈 -->
                            <ul class="lvct-settings__missing">
                                {#each health.problems as item (item.key + item.message)}<li>{item.message}</li>{/each}
                            </ul>
                        {/if}
                        {#if health.missing.length > 0}
                            <ul class="lvct-settings__missing">
                                {#each health.missing as item (item.key)}<li>{item.expectedName} · {item.keyId} · {item.type}</li>{/each}
                            </ul>
                            <div class="lvct-settings__mapping">
                                <div class="lvct-between" style="margin-bottom: 8px;">
                                    <b>{text("c3_settingsViewRestoreMappingFromExistingColumns", "从现有列恢复映射")}</b>
                                    <div style="display: flex; gap: 8px; align-items: center;">
                                        {#if mappingFeedback}
                                            <span class="ft__smaller" style="color: var(--lvct-success, #16a34a);">{mappingFeedback}</span>
                                        {/if}
                                        <button
                                            type="button"
                                            class="b3-button b3-button--text b3-button--small"
                                            onclick={autoMatchColumns}
                                            title="根据字段中文、拼音或英文语义自动匹配并填入建议列"
                                        ><Sparkles size={13} strokeWidth={1.6} class="lvct-icon-inline" /> {text("c3_settingsViewSmartMatchColumns", "智能匹配列")}</button>
                                    </div>
                                </div>
                                {#each health.missing as item (item.key)}
                                    <label class="lvct-form__item">
                                        <span>{item.expectedName}（{item.type}）</span>
                                        <select class="b3-select fn__block" bind:value={mappingDraft[item.key]}>
                                            <option value="">{text("c3_settingsViewDoNotMap", "不映射")}</option>
                                            {#each health.availableColumns.filter((column) => column.type === item.type) as column (column.id)}
                                                <option value={column.id}>{column.name || column.id}</option>
                                            {/each}
                                        </select>
                                    </label>
                                {/each}
                                <div class="lvct-settings__actions">
                                    <button class="b3-button b3-button--outline" onclick={runFieldMapRepair} disabled={mappingBusy}>{mappingBusy ? "保存映射中…" : "保存字段映射"}</button>
                                </div>
                            </div>
                            <div class="lvct-settings__actions">
                                <button class="b3-button b3-button--outline" onclick={runRebuild} disabled={rebuilding}>{rebuilding ? "重建中…" : "补建缺失字段"}</button>
                                <span class="ft__smaller ft__on-surface">{text("c3_settingsViewOnlyCreatesMissingColumnsExistingFieldsAndContac", "只补建缺失列，不修改已有字段或联系人数据。")}</span>
                            </div>
                        {/if}
                        {#if rebuildPreview}
                            <section class="lvct-settings__rebind" tabindex="-1" bind:this={rebuildPreviewElement} aria-label="补列影响预览">
                                <b>{text("c3_settingsViewAddColumnImpactPreviewReadOnly", "补列影响预览（只读）")}</b>
                                <p>{text("c3_settingsViewDatabaseP0P1MissingMappingSVerifiedThis", "数据库：{p0} · 本次核实 {p1} 项缺失映射。", { p0: rebuildPreview.anchors.avId, p1: rebuildPreview.missing.length })}</p>
                                <ul class="lvct-settings__missing">{#each rebuildPreview.missing as field (field.key)}<li>{field.expectedName} {text("c3_settingsViewP0OriginalMappingP1", "· {p0} · 原映射 {p1}", { p0: field.type, p1: field.keyId })}</li>{/each}</ul>
                                {#if rebuildPreview.requestId}<p>{text("c3_settingsViewOriginalRequestP0VerifyTheOriginalColumnFirst", "原请求：{p0}。先核实原列；结果未知时保留断点，不重复建列。", { p0: rebuildPreview.requestId })}</p>{/if}
                                <p>{text("c3_settingsViewAfterConfirmationColumnsAreAddedOneByOne", "确认后逐列补建并回读核实，相关人同时核实双向回链。已完成的列保留，失败后重新核实预览再继续。")}</p>
                                <div class="lvct-settings__actions">
                                    <button class="b3-button" onclick={confirmRebuild} disabled={rebuilding}>{text("c3_settingsViewConfirmAddAndVerify", "确认补建并核实")}</button>
                                    <button class="b3-button b3-button--outline" onclick={runRebuild} disabled={rebuilding}>{text("c3_settingsViewReVerifyAddColumnPreview", "重新核实补列预览")}</button>
                                    <button class="b3-button b3-button--cancel" onclick={() => (rebuildPreview = null)} disabled={rebuilding}>{text("c3_settingsViewCancelAddColumnPreview", "取消补列预览")}</button>
                                </div>
                            </section>
                        {/if}
                    {:else}
                        <p class="lvct-settings__inline-hint">{text("c3_settingsViewWeRecommendRunningACheckToConfirmThe", "建议运行一次检查，确认数据库列没有被删除。")}</p>
                    {/if}


                    <div class="lvct-settings__sub-heading" data-settings-search-id="dataAudit">
                        <b>{text("c3_settingsViewDataCheckupReadOnlyInspection", "资料体检（只读巡检）")}</b>
                        {#if !auditOpen}<button class="b3-button b3-button--outline" onclick={() => (auditOpen = true)}>{text("c3_settingsViewRunDataCheckup", "运行资料体检")}</button>{/if}
                    </div>
                    {#if auditOpen}
                        <ReviewReportDialog {i18n} buildAuditReport={runDataAudit} retryFailedAuditModules={retryDataAudit} {onOpenPeople} {onOpenDoc} />
                    {:else}
                        <p class="lvct-settings__inline-hint">{text("c3_settingsViewChecksDataQualityMissingKeyFieldsDanglingRelatio", "检查数据内容质量：缺关键字段、悬空关系、跟进/互动指向不存在的人物等。")}</p>
                    {/if}

                    {#if facade.previewOrganizationProjections && facade.repairOrganizationProjection}
                        <OrgProjectionRepair {facade} {i18n} onBusyChange={(busy) => (orgProjectionBusy = busy)} />
                    {/if}
                    <CityRepairPanel {facade} {settings} {i18n} onBusyChange={(busy) => (cityRepairBusy = busy)} />

                    <!-- P-01 受控区块批量复核：对照原文与最新模板，逐条/批量保留原文或采用模板，并保留逐项反馈 -->
                    <div class="lvct-settings__row" data-settings-search-id="managedBlockReview">
                        <div>
                            <b>{text("c3_settingsViewManagedBlockReview", "受控区块复核")}</b>
                            <small>{text("c3_settingsViewManagedBlocksThatDifferFromTheLatestTemplate", "同步时发现与最新模板不一致的受控区块会保留原文并登记待核对；在此逐条对照后选择「保留我的原文为基线」或「采用最新模板」")}</small>
                        </div>
                        <button
                            class="b3-button b3-button--outline"
                            data-testid="managed-section-review-toggle"
                            disabled={!facade.listManagedSectionReview}
                            onclick={() => {
                                managedReviewOpen = !managedReviewOpen;
                                if (managedReviewOpen) void refreshManagedSectionReview();
                            }}
                        >{managedReviewOpen ? "收起复核" : `打开复核（待核对 ${managedReviewItems.length}）`}</button>
                    </div>
                    {#if managedReviewOpen}
                        <div class="lvct-settings__rebind" data-testid="managed-section-review-panel" role="region" aria-label="受控区块批量复核">
                            <p class="lvct-settings__fine-print">
                                {text("c3_settingsViewCompareTheCurrentTextAgainstThePluginS", "逐条对照当前原文与插件最新模板。「保留我的原文为基线」只记录当前内容的托管指纹、不改动正文；「采用最新模板」会以插件模板重写该受控区块。批量操作逐项执行并保留每条结果。")}
                            </p>
                            <div class="lvct-settings__actions">
                                <button class="b3-button b3-button--outline" onclick={() => void refreshManagedSectionReview()} disabled={managedReviewLoading || managedReviewBusy}>
                                    {managedReviewLoading ? "读取中…" : "刷新待核对列表"}
                                </button>
                                <button class="b3-button b3-button--outline" onclick={() => void runManagedSectionReview(managedReviewItems, "keep")} disabled={managedReviewBusy || managedReviewItems.length === 0}>
                                    {text("c3_settingsViewKeepAllMyTextAsBaseline", "全部保留我的原文为基线")}
                                </button>
                                <button class="b3-button b3-button--outline" onclick={() => void runManagedSectionReview(managedReviewItems, "adopt")} disabled={managedReviewBusy || managedReviewItems.length === 0}>
                                    {text("c3_settingsViewAdoptLatestTemplateForAll", "全部采用最新模板")}
                                </button>
                            </div>
                            {#if managedReviewError}<div class="lvct-form__error" role="alert">{managedReviewError}</div>{/if}
                            {#if managedReviewMessage}<StatusNotice message={managedReviewMessage} onDismiss={() => (managedReviewMessage = "")} {i18n} />{/if}
                            {#if managedReviewFeedback.length > 0}
                                <ul class="lvct-settings__missing" data-testid="managed-section-review-feedback" aria-label="逐项复核结果">
                                    {#each managedReviewFeedback as fb (`${fb.action}:${fb.key}`)}
                                        <li>
                                            <b>{fb.ok ? "成功" : "失败"}</b> · {fb.sectionLabel}（{fb.docId}）：{fb.message}
                                        </li>
                                    {/each}
                                </ul>
                            {/if}
                            {#if !managedReviewLoading && managedReviewItems.length === 0}
                                <p class="lvct-settings__inline-hint" role="status">{text("c3_settingsViewThereAreNoManagedBlocksPendingReview", "当前没有待核对的受控区块。")}</p>
                            {/if}
                            {#each managedReviewItems as item (item.key)}
                                <section class="lvct-settings__rebind lvct-settings__managed-review-item" data-key={item.key}>
                                    <div>
                                        <b>{item.sectionLabel}</b>
                                        <small class="ft__smaller ft__on-surface"> {text("c3_settingsViewDocumentP0P1VP2", "· 文档 {p0} · {p1} · v{p2}", { p0: item.docId, p1: item.reason === "unverifiable" ? text("c3_settingsViewMissingManagedFingerprint", "缺少托管指纹") : text("c3_settingsViewManualEditDetected", "检测到手工编辑"), p2: item.version })}</small>
                                    </div>
                                    <div class="lvct-settings__review-diff">
                                        <div>
                                            <span>{text("c3_settingsViewCurrentTextReadOnly", "当前原文（只读）")}</span>
                                            <pre>{item.actualMarkdown || "（空）"}</pre>
                                        </div>
                                        <div>
                                            <span>{text("c3_settingsViewPluginSLatestTemplateReadOnly", "插件最新模板（只读）")}</span>
                                            <pre>{item.expectedMarkdown || "（空）"}</pre>
                                        </div>
                                    </div>
                                    <div class="lvct-settings__actions">
                                        <button class="b3-button b3-button--outline" disabled={managedReviewBusy} onclick={() => void runManagedSectionReview([item], "keep")}>{text("c3_settingsViewKeepMyTextAsBaseline", "保留我的原文为基线")}</button>
                                        <button class="b3-button b3-button--outline" disabled={managedReviewBusy} onclick={() => void runManagedSectionReview([item], "adopt")}>{text("c3_settingsViewAdoptLatestTemplate", "采用最新模板")}</button>
                                    </div>
                                </section>
                            {/each}
                        </div>
                    {/if}


                    <div class="lvct-settings__row" data-settings-search-id="dataAnchors">
                        <div><b>{text("c3_settingsViewDataAnchors", "数据锚点")}</b><small>{text("c3_settingsViewDocumentDatabaseBlockAndAttributeViewIDs", "文档、数据库块和属性视图 ID")}</small></div>
                        <button class="b3-button b3-button--outline" onclick={() => (rebindOpen = !rebindOpen)}>
                            {rebindOpen ? "收起" : "重新绑定已有数据库"}
                        </button>
                    </div>
                    {#if rebindOpen}
                        <div class="lvct-settings__rebind">
                            <p class="lvct-settings__fine-print">{text("c3_settingsViewOnlyUseWhenMigratingOrRestoringAnExisting", "仅在迁移或恢复了已有数据库时使用。提交前会验证属性视图并按原 ID 或标准字段名恢复映射，剩余缺失字段可再通过健康检查补建。")}</p>
                            <div class="lvct-settings__actions">
                                <button class="b3-button b3-button--outline" onclick={() => void runAnchorScan()} disabled={scanningAnchors}>{scanningAnchors ? "扫描中…" : "扫描全库候选（只读）"}</button>
                                <span class="ft__smaller ft__on-surface">{text("c3_settingsViewCurrentBindingDocumentP0BlockP1ViewP2", "当前绑定：文档 …{p0} · 块 …{p1} · 视图 …{p2}（填错可按此改回）", { p0: settings.hostDocId.slice(-6), p1: settings.dbBlockId.slice(-6), p2: settings.avId.slice(-6) })}</span>
                            </div>
                            {#if anchorScan !== null}
                                <p class="lvct-settings__inline-hint" role={anchorScan.status === "blocked" ? "alert" : "status"}>
                                    {#if anchorScan.status === "complete"}
                                        {text("c3_settingsViewScanCompleteCheckedP0P1DocumentsFoundP2", "扫描完成：已检查 {p0} / {p1} 篇文档，找到 {p2} 个候选。", { p0: anchorScan.progress.documentsScanned, p1: anchorScan.progress.totalDocuments ?? text("c3_unknown", "未知"), p2: anchorCandidates?.length ?? 0 })}
                                    {:else if anchorScan.status === "truncated"}
                                        {text("c3_settingsViewCheckedP0DocumentSThisRoundP1P2", "本轮已检查 {p0} 篇，累计 {p1} / {p2} 篇文档，达到单次上限 {p3}；候选已保留，请点击“继续扫描”查看剩余范围。", { p0: anchorScan.progress.documentsScannedThisCall, p1: anchorScan.progress.documentsScanned, p2: anchorScan.progress.totalDocuments ?? text("c3_unknown", "未知"), p3: anchorScan.progress.maxDocuments })}
                                    {:else}
                                        {text("c3_settingsViewScanPausedAtDocumentP0ReadResultIs", "扫描在第 {p0} 篇文档处暂停，读取结果未知；没有自动绑定或写入，请修复原因后重试当前位置。", { p0: anchorScan.progress.documentsScanned })}
                                    {/if}
                                </p>
                                <p class="lvct-settings__inline-hint">{text("c3_settingsViewDocumentsAddedOrMovedDuringTheScanMay", "扫描期间新增或移动的文档，可能需要重新扫描才能完整核实。")}</p>
                                {#if anchorScan.issues.length > 0}
                                    <ul class="lvct-settings__missing">
                                        {#each anchorScan.issues as issue, i (issue.kind + ":" + issue.notebookId + ":" + (issue.avId ?? issue.hostDocId ?? "") + ":" + i)}
                                            <li><small class="ft__smaller ft__on-surface">{issue.notebookName}：{issue.message}</small></li>
                                        {/each}
                                    </ul>
                                {/if}
                                {#if anchorScan.status !== "complete" && anchorScan.cursor}
                                    <div class="lvct-settings__actions">
                                        <button class="b3-button b3-button--outline" onclick={() => void runAnchorScan(true)} disabled={scanningAnchors}>
                                            {scanningAnchors ? "扫描中…" : anchorScan.status === "blocked" ? "重试当前位置" : "继续扫描"}
                                        </button>
                                    </div>
                                {/if}
                                {#if anchorCandidates !== null}
                                    {#if anchorCandidates.length === 0}
                                        <p class="lvct-settings__inline-hint" role="status">
                                            {anchorScan.status === "complete"
                                                ? "全库未找到「联系人总表」文档及数据库块。确认笔记本未被删除后，可手动粘贴 ID；扫描零写入，不会自动创建第二套数据。"
                                                : "当前扫描范围暂未找到候选；扫描尚未完成，继续后仍会检查剩余文档。"}
                                        </p>
                                    {:else}
                                        <ul class="lvct-settings__missing">
                                            {#each anchorCandidates as candidate (candidateKey(candidate))}
                                                <li>
                                                    <label class="lvct-settings__candidate">
                                                        <input type="radio" name="lvct-anchor-candidate" value={candidateKey(candidate)} bind:group={selectedCandidateKey} />
                                                        <span>{candidate.notebookName} {text("c3_settingsViewP0P19FieldsMappable", "/ {p0} · 可对回字段 {p1}/9", { p0: candidate.hpath || "/", p1: candidate.matchedFields })}</span>
                                                        <small class="ft__smaller ft__on-surface">{text("c3_settingsViewDocumentP0BlockP1", "文档 …{p0} · 块 …{p1}", { p0: candidate.hostDocId.slice(-6), p1: candidate.dbBlockId.slice(-6) })}</small>
                                                    </label>
                                                </li>
                                            {/each}
                                        </ul>
                                        <div class="lvct-settings__actions">
                                            <button class="b3-button b3-button--outline" disabled={!selectedCandidateKey}
                                                title={!selectedCandidateKey ? "请先选择一个候选数据库" : undefined}
                                                onclick={applySelectedCandidate}>{text("c3_settingsViewFillInSelectedCandidate", "填入所选候选")}</button>
                                        </div>
                                    {/if}
                                {/if}
                            {/if}
                            <div class="lvct-settings__rebind-grid">
                                <label class="lvct-form__item"><span>{text("c3_settingsViewNotebookID", "笔记本 ID")}</span><input class="b3-text-field fn__block" bind:value={anchorDraft.notebookId} disabled={rebinding || !!rebindPreview} /></label>
                                <label class="lvct-form__item"><span>{text("c3_settingsViewHostDocumentID", "宿主文档 ID")}</span><input class="b3-text-field fn__block" bind:value={anchorDraft.hostDocId} disabled={rebinding || !!rebindPreview} /></label>
                                <label class="lvct-form__item"><span>{text("c3_settingsViewDatabaseBlockID", "数据库块 ID")}</span><input class="b3-text-field fn__block" bind:value={anchorDraft.dbBlockId} disabled={rebinding || !!rebindPreview} /></label>
                                <label class="lvct-form__item"><span>{text("c3_settingsViewAttributeViewID", "属性视图 ID")}</span><input class="b3-text-field fn__block" bind:value={anchorDraft.avId} disabled={rebinding || !!rebindPreview} /></label>
                            </div>
                            <div class="lvct-settings__actions">
                                <button class="b3-button b3-button--outline" onclick={runRebind} disabled={rebinding}>{rebinding ? "验证并保存中…" : "验证并重新绑定"}</button>
                                <StatusNotice message={rebindMessage} onDismiss={() => (rebindMessage = "")} {i18n} />
                            </div>
                            {#if rebindPreview}
                                <section class="lvct-settings__rebind" tabindex="-1" bind:this={rebindPreviewElement} aria-label="数据库重绑影响预览">
                                    <b>{text("c3_settingsViewDatabaseRebindImpactPreviewReadOnly", "数据库重绑影响预览（只读）")}</b>
                                    <p>{text("c3_settingsViewTargetP0P1P2FieldSVerified", "目标：{p0} / {p1} · 已核实 {p2} 项字段。", { p0: rebindPreview.notebookName, p1: rebindPreview.hostDocName, p2: rebindPreview.matchedFields })}</p>
                                    <p>{text("c3_settingsViewCurrentNotebookP0CurrentDocumentP1", "当前笔记本：{p0} · 当前文档：{p1}", { p0: rebindPreview.previous.notebookId, p1: rebindPreview.previous.hostDocId })}</p>
                                    <p>{text("c3_settingsViewCurrentDatabaseBlockP0CurrentAttributeViewP1", "当前数据库块：{p0} · 当前属性视图：{p1}", { p0: rebindPreview.previous.dbBlockId, p1: rebindPreview.previous.avId })}</p>
                                    <p>{text("c3_settingsViewTargetNotebookP0TargetDocumentP1", "目标笔记本：{p0} · 目标文档：{p1}", { p0: rebindPreview.target.notebookId, p1: rebindPreview.target.hostDocId })}</p>
                                    <p>{text("c3_settingsViewTargetDatabaseBlockP0TargetAttributeViewP1", "目标数据库块：{p0} · 目标属性视图：{p1}", { p0: rebindPreview.target.dbBlockId, p1: rebindPreview.target.avId })}</p>
                                    <p>{text("c3_settingsViewAfterConfirmationTheContactListAndFieldWrites", "确认后联系人列表和字段写入使用目标数据库。人物文档、本人身份、组织成员、互动和往来记录保留原文档 ID；本次不迁移这些资料。")}</p>
                                    <details><summary>{text("c3_settingsViewFieldMappingImpactP0ChangeS", "字段映射影响（{p0} 项变化）", { p0: rebindPreview.impacts.filter((impact) => impact.changed).length })}</summary>
                                        <ul class="lvct-settings__missing">{#each rebindPreview.impacts as impact (impact.key)}<li>{impact.key}：{impact.previousKeyId || "未映射"} → {impact.targetKeyId}</li>{/each}</ul>
                                    </details>
                                    <div class="lvct-settings__actions">
                                        <button class="b3-button" onclick={confirmRebind} disabled={rebinding}>{text("c3_settingsViewConfirmDatabaseSwitch", "确认切换数据库")}</button>
                                        <button class="b3-button b3-button--cancel" onclick={() => (rebindPreview = null)} disabled={rebinding}>{text("c3_settingsViewCancelRebindPreview", "取消重绑预览")}</button>
                                    </div>
                                </section>
                            {/if}
                        </div>
                    {/if}


                    <div class="lvct-settings__row" style="margin-top: 10px;" data-settings-search-id="rebuildInteractions">
                        <div>
                            <b>{text("c3_settingsViewRebuildInteractionRecordsFromContactDocuments", "从联系人文档重建互动记录")}</b>
                            <small>{text("c3_settingsViewReadOnlyScansTheLvRecordAndInteractions", "只读扫描已绑定联系人文档中的「#### 🐴 小驴记录」与「往来记录」区块，按去重指纹只增不删地补回本地互动库（100% 零改动原文）")}</small>
                        </div>
                        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                            <button type="button" class="b3-button b3-button--outline" onclick={() => void runPreviewDocRebuild()} disabled={docRebuildPreviewBusy || docRebuildApplying || !facade.previewRebuildInteractionsFromDocs}>
                                <History size={13} strokeWidth={1.6} class="lvct-icon-inline" />
                                {docRebuildPreviewBusy ? "正在扫描文档…" : "从联系人文档重建互动记录"}
                            </button>
                            {#if docRebuildPreview && docRebuildPreview.restoreCount > 0}
                                <button type="button" class="b3-button b3-button--primary" onclick={() => void runExecuteDocRebuild()} disabled={docRebuildApplying}>
                                    {docRebuildApplying ? "正在补回…" : `确认补回 ${docRebuildPreview.restoreCount} 条`}
                                </button>
                            {/if}
                        </div>
                    </div>
                    <StatusNotice message={docRebuildError} error onDismiss={() => (docRebuildError = "")} {i18n} />
                    <StatusNotice message={docRebuildMessage} onDismiss={() => (docRebuildMessage = "")} {i18n} />
                    {#if docRebuildPreview && docRebuildPreview.items.length > 0}
                        <details class="lvct-settings__rebind" style="margin-bottom: 10px;">
                            <summary>{text("c3_settingsViewInteractionsToRestoreTotalP0ShowingFirstP1", "预览将补回的互动明细（共 {p0} 条，展示前 {p1} 条）", { p0: docRebuildPreview.restoreCount, p1: Math.min(15, docRebuildPreview.items.length) })}</summary>
                            <ul class="lvct-settings__missing" style="margin-top: 6px;">
                                {#each docRebuildPreview.items.slice(0, 15) as item (item.fingerprint)}
                                    <li>
                                        <b>{item.personName || item.personDocId}</b> · {item.localDate} · {item.summary}
                                    </li>
                                {/each}
                            </ul>
                        </details>
                    {/if}


                        <details class="lvct-settings__rebind" data-testid="history-upgrade-tools" style="margin-top: 10px;" data-settings-search-id="historyTools">
                            <summary><b>{text("wc1_historyToolsTitle", "历史升级工具")}</b></summary>
                            <p class="lvct-settings__fine-print">{text("wc1_historyToolsDesc", "仅老版本升级时使用：把旧版散落数据迁入一人一档，或回滚 30 天内迁移；日常维护无需打开。")}</p>
                    {#if migrationHost}
                    <div class="lvct-settings__row" data-testid="one-doc-migration-panel" data-settings-search-id="oneDocMigration">
                        <div>
                            <b>{text("c3_settingsViewOneClickMigrateOldDataIntoOneProfile", "老数据一键迁入「一人一档」")}</b>
                            <small>{text("c3_settingsViewIdempotentlyMigrateExistingFreeTextRegionsCollab", "将存量自由文本地区、协作项目与未落盘明细幂等迁入人物思源文档；支持 Dry-Run 预检与 30 天安全回滚")}</small>
                        </div>
                        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                            <button type="button" class="b3-button b3-button--outline" onclick={runPreviewOneDocMigration} disabled={oneDocPreviewBusy || oneDocMigrating || oneDocRollbackBusy}>
                                {oneDocPreviewBusy ? "预检中…" : "预检待迁数据"}
                            </button>
                            <button type="button" class="b3-button b3-button--primary" onclick={runExecuteOneDocMigration} disabled={oneDocPreviewBusy || oneDocMigrating || oneDocRollbackBusy}>
                                {oneDocMigrating ? (oneDocProgress || "迁移中…") : "一键迁入一人一档"}
                            </button>
                            {#if oneDocPreview?.hasValidBackup}
                                <button type="button" class="b3-button b3-button--cancel" onclick={runRollbackOneDocMigration} disabled={oneDocPreviewBusy || oneDocMigrating || oneDocRollbackBusy}>
                                    {oneDocRollbackBusy ? "回滚中…" : "30 天备份回滚"}
                                </button>
                            {/if}
                        </div>
                    </div>
                    <StatusNotice message={oneDocMessage} onDismiss={() => (oneDocMessage = "")} {i18n} />
                    {#if oneDocPreview}
                        <div class="lvct-settings__migration-result" style="font-size: 12px; margin-bottom: 10px;">
                            <p style="margin: 4px 0;">
                                {text("c3_settingsViewP0ContactsPendingMigration", "共 {p0} 位联系人 · 待迁入", { p0: oneDocPreview.totalPeople })} <b>{oneDocPreview.pendingCount}</b> {text("c3_settingsViewDocsP0Synced", "篇 · 已同步 {p0} 篇", { p0: oneDocPreview.alreadySyncedCount })}
                                {#if oneDocPreview.hasValidBackup && oneDocPreview.backupExpiresAt}
                                    {text("c3_settingsViewBackupKeptUntilP0", "· 备份保留至 {p0}", { p0: new Date(oneDocPreview.backupExpiresAt).toLocaleDateString("zh-CN") })}
                                {/if}
                            </p>
                            {#if oneDocPreview.reconciliationSummary && oneDocPreview.reconciliationSummary.modules.length > 0}
                                <details open>
                                    <summary>{text("c3_settingsViewReconciliationSummaryTotalP0RecordsP1AlreadyIn", "迁移前后对账摘要（共 {p0} 条记录 · 已落盘 {p1} · 待迁 {p2}）", { p0: oneDocPreview.reconciliationSummary.totalJsonRecords, p1: oneDocPreview.reconciliationSummary.totalAlreadyInDoc, p2: oneDocPreview.reconciliationSummary.totalPendingToDoc })}</summary>
                                    <div style="overflow-x: auto; margin-top: 6px;">
                                        <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
                                            <thead>
                                                <tr>
                                                    <th style="text-align: left; padding: 4px 6px; border-bottom: 1px solid var(--lvct-border-subtle);">{text("c3_settingsViewModule", "模块")}</th>
                                                    <th style="text-align: right; padding: 4px 6px; border-bottom: 1px solid var(--lvct-border-subtle);">{text("c3_settingsViewTotalJSONRecords", "JSON 总条数")}</th>
                                                    <th style="text-align: right; padding: 4px 6px; border-bottom: 1px solid var(--lvct-border-subtle);">{text("c3_settingsViewAlreadyInSy", "已落 .sy")}</th>
                                                    <th style="text-align: right; padding: 4px 6px; border-bottom: 1px solid var(--lvct-border-subtle);">{text("c3_settingsViewPendingSy", "待迁 .sy")}</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {#each oneDocPreview.reconciliationSummary.modules as mod (mod.module)}
                                                    <tr>
                                                        <td style="padding: 4px 6px; border-bottom: 1px solid var(--lvct-border-subtle);">{mod.label}</td>
                                                        <td style="text-align: right; padding: 4px 6px; border-bottom: 1px solid var(--lvct-border-subtle);">{mod.jsonRecordCount}</td>
                                                        <td style="text-align: right; padding: 4px 6px; border-bottom: 1px solid var(--lvct-border-subtle);">{mod.alreadyInDocCount}</td>
                                                        <td style="text-align: right; padding: 4px 6px; border-bottom: 1px solid var(--lvct-border-subtle);">{mod.pendingToDocCount}</td>
                                                    </tr>
                                                {/each}
                                            </tbody>
                                        </table>
                                    </div>
                                </details>
                            {/if}
                            {#if oneDocPreview.items.filter((i) => !i.alreadySynced).length > 0}
                                <details>
                                    <summary>{text("c3_settingsViewViewPendingItemsFirstP0", "查看待迁入明细（前 {p0} 项）", { p0: Math.min(20, oneDocPreview.items.filter((i) => !i.alreadySynced).length) })}</summary>
                                    <ul>
                                        {#each oneDocPreview.items.filter((i) => !i.alreadySynced).slice(0, 20) as item (item.docId)}
                                            <li>
                                                <b>{item.name}</b>
                                                {#if item.residentPreview} {text("c3_settingsViewResidenceP0", "· 常住地：{p0}", { p0: item.residentPreview })}{/if}
                                                {#if item.hometownPreview} {text("c3_settingsViewHometownP0", "· 籍贯：{p0}", { p0: item.hometownPreview })}{/if}
                                                {#if item.projectsCount > 0} {text("c3_settingsViewProjectsP0", "· 项目 {p0} 项", { p0: item.projectsCount })}{/if}
                                                {#if item.topicsCount > 0} {text("c3_settingsViewTopicsP0", "· 谈资 {p0} 条", { p0: item.topicsCount })}{/if}
                                            </li>
                                        {/each}
                                    </ul>
                                </details>
                            {/if}
                        </div>
                    {/if}
                    {#if oneDocResult?.reconciliationSummary}
                        <div class="lvct-settings__migration-result" style="font-size: 12px; margin-bottom: 10px;" data-testid="one-doc-reconciliation-result">
                            <p style="margin: 4px 0;">
                                {text("c3_settingsViewReconciliationCheckJSONBeforeMigrationP0AlreadyI", "对账核验：迁前 JSON {p0} 条 · 已落盘 {p1} 项 · 本次新迁 {p2} 项 · 30 天备份 SHA-256：", { p0: oneDocResult.reconciliationSummary.totalJsonRecords, p1: oneDocResult.reconciliationSummary.totalAlreadyInDoc, p2: oneDocResult.reconciliationSummary.totalMigratedNow })}<code>{oneDocResult.backupSha256.slice(0, 12)}…</code>
                            </p>
                        </div>
                    {/if}
                    {#if oneDocResult && oneDocResult.failedDetails.length > 0}
                        <ul class="lvct-settings__missing">
                            {#each oneDocResult.failedDetails as f (f.docId)}
                                <li>{f.name}{text("c3_settingsViewP0P1OriginalJSONDataPreserved", "（{p0}）：{p1}（已保留原 JSON 数据）", { p0: f.docId, p1: f.error })}</li>
                            {/each}
                        </ul>
                    {/if}
                    {#if oneDocRollbackResult && oneDocRollbackResult.userModifiedPreserved.length > 0}
                        <ul class="lvct-settings__missing">
                            {#each oneDocRollbackResult.userModifiedPreserved as c (c.docId + c.attr)}
                                <li>{c.name}（{c.attr}）：{c.reason}</li>
                            {/each}
                        </ul>
                    {/if}
                    {/if}


                        </details>
                    </section>

                    <!-- ② 备份、恢复与导出 -->
                    <section class="lvct-settings__rebind lvct-settings__card" data-testid="data-backup-card" style="margin-top: 12px;" aria-label={text("wc1_backupCardTitle", "备份、恢复与导出")} data-settings-search-id="backupCard">
                        <div class="lvct-settings__row" style="border-top: 0; padding-top: 0;">
                            <div>
                                <b>{text("wc1_backupCardTitle", "备份、恢复与导出")}</b>
                                <small>{text("wc1_backupCardDesc", "跨机容灾快照覆盖全部 26 个扩展数据模块；vCard/iCal 用于通讯录与日历交换，互动/跟进 JSON 是局部快照，完整恢复插件扩展数据请用「插件数据迁移包」。")}</small>
                            </div>
                        </div>
                    <div class="lvct-settings__sub-heading">
                        <b>{text("c3_settingsViewCrossDeviceDisasterRecoveryDocumentFallbackResto", "跨机容灾保护与文档兜底恢复")}</b>
                        {#if vaultLoading}<span class="ft__smaller ft__on-surface">{text("c3_settingsViewReadingStatus", "读取状态中…")}</span>{/if}
                    </div>
                    <div class="lvct-vault-card" role="region" aria-label="跨机容灾保护" data-settings-search-id="vault">
                        <div class="lvct-vault-card__header">
                            <span class="lvct-vault-card__badge" class:is-active={vaultStatus?.enabled !== false}>
                                <ShieldCheck size={14} strokeWidth={1.6} aria-hidden="true" />
                                <span>{vaultStatus?.enabled === false ? "自动快照已暂停（可在小驴罗盘开启）" : "跨机自动容灾保护已开启"}</span>
                            </span>
                            <span class="ft__smaller ft__on-surface">
                                {#if vaultStatus?.lastUpdatedAt}
                                    {text("c3_settingsViewLastSnapshotP0VersionP1", "上次快照：{p0} · 第 {p1} 版", { p0: new Date(vaultStatus.lastUpdatedAt).toLocaleString("zh-CN"), p1: vaultStatus.localRevision || vaultStatus.remoteRevision || 1 })}
                                {:else if vaultStatus?.remoteAvailable}
                                    {text("c3_settingsViewCloudSnapshotAvailableVersionP0P1Records", "云端已有快照：第 {p0} 版（{p1} 条）", { p0: vaultStatus.remoteRevision, p1: vaultStatus.remoteRecordCount })}
                                {:else}
                                    {text("c3_settingsViewNoSnapshotYetAutoGenerated60SecondsAfter", "尚未生成快照（保存重要资料后 60 秒自动生成）")}
                                {/if}
                            </span>
                        </div>
                        <p class="lvct-settings__fine-print" style="margin: 6px 0 8px;">
                            <b>{text("c3_settingsViewBackupProtection", "备份保护说明：")}</b>{text("c3_settingsViewContactNotesAndTheDatabaseAreStoredIn", "联系人笔记与数据库保存在思源笔记本内；互动、跟进、关系称谓、人情账本等 26 个扩展数据模块会自动压缩成轻量容灾包，并由共享索引文档（")}<b>{vaultStatus?.pointerDocHint ?? "/🐴 小驴生态/跨机容灾快照中心"}</b>{text("c3_settingsViewToPreventAccidentalDeletionByCleanUnreferencedAs", "）引用保护，防止“清理未引用资源”误删。随思源同步自动带到新设备，绝不包含任何私密密钥或密码；空库绝不会覆盖已有备份。")}
                        </p>
                        {#if vaultStatus}
                            <p class="ft__smaller ft__on-surface" style="margin: 0 0 10px;">
                                {text("c3_settingsViewCurrentStatusP0", "当前状态：{p0}", { p0: vaultStatus.summary || text("c3_settingsViewLocalP0Records", "本机 {p0} 条记录", { p0: vaultStatus.localRecordCount }) })}
                            </p>
                        {/if}
                        <div class="lvct-settings__actions" style="flex-wrap: wrap;">
                            <button type="button" class="b3-button b3-button--primary" onclick={() => void runVaultSyncNow()} disabled={vaultSyncing}>
                                <RefreshCw size={13} strokeWidth={1.6} class="lvct-icon-inline" />
                                {vaultSyncing ? "正在同步快照…" : "立即同步跨机快照"}
                            </button>
                            <button type="button" class="b3-button b3-button--outline" onclick={() => void openEcosystemRestoreWizard()} disabled={vaultSyncing}>
                                {text("c3_settingsViewOpenFullEcosystemCrossDeviceRecoveryWizard", "打开全生态跨机恢复向导")}
                            </button>
                        </div>
                        <StatusNotice message={vaultError} error onDismiss={() => (vaultError = "")} {i18n} />
                        <StatusNotice message={vaultMessage} onDismiss={() => (vaultMessage = "")} {i18n} />
                    </div>


                    <div class="lvct-settings__row" data-settings-search-id="migrationBundle">
                        <div>
                            <b>{text("c3_settingsViewPluginDataMigrationBundle", "插件数据迁移包")}</b>
                            <small>{text("c3_settingsViewInteractionsFollowUpsCadenceSnoozedRemindersInta", "互动、跟进、节奏、提醒暂缓、收编索引、模板、账本、别名和本人身份；包含个人敏感信息，请妥善保管")}</small>
                        </div>
                        <button class="b3-button b3-button--outline" onclick={runExportBundle} disabled={exportingBundle}>
                            {exportingBundle ? "导出中…" : "导出迁移包"}
                        </button>
                    </div>
                    <p class="lvct-settings__fine-print">{text("c3_settingsViewSelfIdentityIsVerifiedAgainstTheCurrentBinding", "本人身份按原文档 ID 核实当前绑定，不覆盖不同本人；组织成员含任职分类、离职历史及删除标记。关系称谓保留原本人参照和明确空值，不转移给其他本人。人物与组织原文、组织归档状态、数据库及原生任务请另行备份思源工作区；界面偏好与数据库锚点不自动恢复。成员恢复后，可在组织双链核对中预览并逐文档重建关联段落。")}</p>
                    <div class="lvct-settings__migration-result" style="overflow-wrap:anywhere" tabindex="-1" bind:this={bundleResultElement} aria-label="迁移模块结果">
                        <StatusNotice message={bundleMessage} onDismiss={() => (bundleMessage = "")} {i18n} />
                        {#if bundleResult}
                            <ul aria-label="已核实模块">
                                {#each bundleResult.modules as module (module.key)}
                                    <li>{module.label}{text("c3_settingsViewVerifiedP0AddedP1SkippedP2DeletedP3", "：已核实新增 {p0} 条，跳过 {p1} 条，删除 {p2} 条{p3}。", { p0: module.merged, p1: module.skipped ?? (module.key === "interactions" ? bundleResult.skipped.interactions : module.key === "followUps" ? bundleResult.skipped.followUps : 0), p2: module.removed ?? 0, p3: module.tombstonesAdded !== undefined ? text("c3_settingsViewAddedTombstonesP0", "，新增删除标记 {p0} 条", { p0: module.tombstonesAdded }) : "" })}</li>
                                {/each}
                            </ul>
                            {#if bundleResult.failed.length > 0}<ul aria-label="未完成模块">
                                {#each bundleResult.failed as module (module.key)}
                                    <li>{module.label}：{module.status === "unknown" ? "结果未知，先核实" : "失败，可重试"}。{module.message}</li>
                                {/each}
                            </ul>{/if}
                            {#if bundleResult.issues.length > 0}<details><summary>{text("c3_settingsViewPerItemConflictsAndUnreachableP0", "逐项冲突与不可达（{p0} 条）", { p0: bundleResult.issues.length })}</summary>
                                <ul>{#each bundleResult.issues as issue (issue.key + issue.id)}
                                    <li>{issue.label} {text("c3_settingsViewP0PersonP1P2P3P4", "· {p0} · 人物 {p1}{p2}{p3}：{p4}", { p0: issue.id, p1: issue.personDocId, p2: issue.selfDocId ? text("c3_settingsViewSelfP0", " · 本人 {p0}", { p0: issue.selfDocId }) : "", p3: issue.orgDocId ? text("c3_settingsViewOrgP0", " · 组织 {p0}", { p0: issue.orgDocId }) : "", p4: issue.message })}</li>
                                {/each}</ul>
                            </details>{/if}
                            {#if (bundleResult.missingAssets ?? []).length > 0}<details open><summary>{text("c3_settingsViewMissingAssetFilesP0ImagesTemporarilyUnavailable", "缺失资源文件（{p0} 个，图片暂不可显示）", { p0: (bundleResult.missingAssets ?? []).length })}</summary>
                                <ul aria-label="缺失资源文件">{#each bundleResult.missingAssets ?? [] as asset (asset.docId + asset.path)}
                                    <li>{asset.label} {text("c3_settingsViewP0P1TargetWorkspaceLacksThisAssetCopy", "· {p0} · {p1}：目标工作区没有该资源，请从原工作区复制 assets 文件", { p0: asset.docId, p1: asset.path })}</li>
                                {/each}</ul>
                            </details>{/if}
                        {/if}
                    </div>
                    <div class="lvct-settings__row">
                        <label for="lvct-migration-bundle"><b>{text("c3_settingsViewRestoreMigrationBundle", "恢复迁移包")}</b></label>
                        <input id="lvct-migration-bundle" class="b3-text-field lvct-settings__backup-input" type="file" accept=".json,application/json" onchange={selectMigrationBundle} disabled={importingBundle || previewingBundle} />
                    </div>
                    {#if previewingBundle}<p class="lvct-settings__inline-hint" role="status">{text("c3_settingsViewCheckingMigrationBundle", "正在检查迁移包…")}</p>{/if}
                    {#if bundlePreview && bundlePreview.length > 0}
                        <ul class="lvct-settings__missing">
                            {#each bundlePreview as module (module.key)}
                                <li>{module.label}{text("c3_settingsViewP0RecordsP1", "：{p0} 条{p1}", { p0: module.count, p1: module.tombstones ? text("c3_settingsViewDeletedMarkersP0", "，删除标记 {p0} 条", { p0: module.tombstones }) : "" })}</li>
                            {/each}
                        </ul>
                        {#if bundlePreview.some((module) => module.key === "interactions" && (module.tombstones ?? 0) > 0)}
                            <p class="lvct-settings__inline-hint" role="note">{text("c3_settingsViewInteractionTombstonesRemoveInteractionsWithTheSa", "互动删除标记会移除当前库中同 ID 的互动，并阻止旧包复活记录。以上为包内数量，实际移除数在恢复后显示。")}</p>
                        {/if}
                        <div class="lvct-settings__actions">
                            <button class="b3-button b3-button--outline" onclick={runImportBundle} disabled={importingBundle}>
                                {importingBundle ? "恢复中…" : bundleMessage ? "核实并重试未完成模块" : "确认恢复（现状优先合并）"}
                            </button>
                        </div>
                    {:else if bundlePreview !== null && !previewingBundle && !bundleMessage}
                        <p class="lvct-settings__inline-hint" role="status">{text("c3_settingsViewTheMigrationBundleIsEmptyOrHasNo", "迁移包为空或没有可恢复的模块。")}</p>
                    {/if}
                    {#if bundlePreview && bundlePreview.length > 0}
                        <p class="ft__smaller ft__on-surface">{text("c3_settingsViewRestorePersonAndOrganizationSourceTextFirstAnd", "先恢复人物与组织原文并重绑数据库；按双方文档 ID 核对，不按姓名自动关联。互动、别名与成员删除标记优先，旧包不会复活已删除记录。只恢复成员事实，关联段落需另行预览重建；未核实项会保留供手动重试。")}</p>
                    {/if}


                    <div class="lvct-settings__sub-heading" data-settings-search-id="exportCenter">
                        <b>{text("c3_settingsViewExportCenter", "导出中心")}</b>
                        {#if loadingSummary}<span class="ft__smaller ft__on-surface">{text("c3_settingsViewCalculating", "统计中…")}</span>{/if}
                    </div>
                    <p class="lvct-settings__fine-print">{text("wc1_exportSemantics", "人物文档与联系人数据库是思源原生数据，随工作区保留。vCard 用于通讯录交换、iCal 用于日历交换、互动/跟进 JSON 是局部数据快照，均不是完整备份；完整恢复插件扩展数据请用「插件数据迁移包」。")}</p>
                    {#if summaryError}
                        <div class="lvct-settings__notice lvct-settings__notice--error" role="alert">
                            <p>{summaryError}</p>
                            <button class="b3-button b3-button--outline" disabled={loadingSummary} onclick={() => void refreshExportSummary()}>
                                {loadingSummary ? "正在重新读取…" : "重新读取导出数量"}
                            </button>
                        </div>
                    {/if}
                    <div class="lvct-settings__row" data-settings-search-id="exportRoster">
                        <div>
                            <b>{text("c3_settingsViewFullRosterVCard", "全量名册 vCard")}</b>
                            <small>{#if exportSummary}{exportSummary.peopleCount} {text("c3_settingsViewContacts", "位联系人 ·")} {/if}{text("c3_settingsViewStandardVCard30ImportableIntoAddressBooks", "标准 vCard 3.0，通讯录可导入；不含互动与关系，微信号不导出")}</small>
                        </div>
                        <button class="b3-button b3-button--outline" onclick={runExportRoster} title={exportSummary?.peopleCount === 0 ? "名册为空，请先在联系人页新建或收编联系人" : undefined} disabled={exportingRoster || (exportSummary !== null && exportSummary.peopleCount === 0)}>
                            {exportingRoster ? "导出中…" : "导出 .vcf"}
                        </button>
                    </div>
                    <div class="lvct-settings__row lvct-settings__row--status" role="status" aria-label="在线通讯录同步状态">
                        <div>
                            <b>{text("c3_settingsViewOnlineContactsSync", "在线通讯录同步")}</b>
                            <small>{text("c3_settingsViewCardDAVIsNotYetSupportedCurrentlyExchangingVcf", "CardDAV 尚未接入；当前通过 .vcf 文件交换。后续同步会单独选择地址簿、方向、字段和冲突策略。")}</small>
                        </div>
                        <span class="ft__smaller ft__on-surface">{text("c3_settingsViewNotConnected", "未接入")}</span>
                    </div>
                    {#if exportSummary && exportSummary.peopleCount === 0}
                        <p class="lvct-settings__inline-hint">{text("c3_settingsViewRosterIsEmptyCreateOrIntakeContactsOn", "名册为空：先在联系人页新建或收编联系人，再来导出。")}</p>
                    {/if}
                    <StatusNotice message={rosterExportMessage} onDismiss={() => (rosterExportMessage = "")} actionLabel="再次导出" onAction={runExportRoster} {i18n} />
                    <div class="lvct-settings__row" data-settings-search-id="exportIcs">
                        <div>
                            <b>{text("c3_settingsViewFullAnniversariesCalendarICal", "全量纪念日与日历 iCal")}</b>
                            <small>{text("c3_settingsViewStandardRFC5545ICalendarIcsAllContactBirthdays", "标准 RFC 5545 iCalendar (.ics)，全量联系人生日与纪念日（公历/农历双轨），可导入 Apple Calendar、Google、Outlook")}</small>
                        </div>
                        <button class="b3-button b3-button--outline" onclick={runExportIcs} disabled={exportingIcs || !facade.exportAllAnniversariesIcs}>
                            {exportingIcs ? "导出中…" : "导出 .ics"}
                        </button>
                    </div>
                    <StatusNotice message={icsExportMessage} onDismiss={() => (icsExportMessage = "")} actionLabel="再次导出" onAction={runExportIcs} {i18n} />
                    <div class="lvct-settings__row" data-settings-search-id="exportInteractions">
                        <div>
                            <b>{text("c3_settingsViewInteractionEventsJSON", "互动事件 JSON")}</b>
                            <small>{#if exportSummary}{exportSummary.interactionCount} {text("c3_settingsViewEvents", "条事件 ·")} {/if}{text("c3_settingsViewRawDataSnapshotsEventsAndTombstonesExcludesPerso", "原始数据快照、事件与墓碑；不含人物文档与数据库")}</small>
                        </div>
                        <button class="b3-button b3-button--outline" onclick={runExportInteractions} disabled={exportingInteractions}>
                            {exportingInteractions ? "导出中…" : "导出 JSON"}
                        </button>
                    </div>
                    <StatusNotice message={exportMessage} onDismiss={() => (exportMessage = "")} actionLabel="再次导出" onAction={runExportInteractions} {i18n} />
                    <div class="lvct-settings__row" data-settings-search-id="exportFollowUps">
                        <div>
                            <b>{text("c3_settingsViewFollowUpItemsJSON", "跟进事项 JSON")}</b>
                            <small>{text("c3_settingsViewDateBasedContactPlansWithRawSnapshotsExcludes", "日期型联系计划（含原始快照）；不含人物文档与互动记录")}</small>
                        </div>
                        <button class="b3-button b3-button--outline" onclick={runExportFollowUps} disabled={exportingFollowUps}>
                            {exportingFollowUps ? "导出中…" : "导出 JSON"}
                        </button>
                    </div>
                    <StatusNotice message={followUpsExportMessage} onDismiss={() => (followUpsExportMessage = "")} actionLabel="再次导出" onAction={runExportFollowUps} {i18n} />


                    <div class="lvct-settings__row" data-settings-search-id="importInteractions">
                        <label for="lvct-interaction-backup"><b>{text("c3_settingsViewMergeInteractionBackup", "合并互动备份")}</b></label>
                        <input id="lvct-interaction-backup" class="b3-text-field lvct-settings__backup-input" type="file" accept=".json,application/json" bind:this={importFileInput} onchange={selectInteractionBackup} disabled={importingInteractions} />
                    </div>
                    {#if previewingImport}<p class="lvct-settings__inline-hint" role="status">{text("c3_settingsViewCheckingBackup", "正在检查备份…")}</p>{/if}
                    {#if importPreview}
                        <p class="lvct-settings__inline-hint">{text("c3_settingsViewExpectedP0AddedP1SkippedP2RemovedP3", "预计新增 {p0} 条，跳过 {p1} 条，移除 {p2} 条，新增删除标记 {p3} 条", { p0: importPreview.added, p1: importPreview.skipped, p2: importPreview.removed, p3: importPreview.tombstonesAdded })}</p>
                        {#if importDiffError}
                            <div class="lvct-form__error" role="alert">
                                {text("c3_settingsViewFailedToLoadDiffDetailsP0", "差异明细读取失败：{p0}", { p0: importDiffError })}
                                <button type="button" class="b3-button b3-button--outline" disabled={previewingImport || importingInteractions} onclick={() => void loadInteractionDiff(importRequest)}>{text("c3_settingsViewRetryDiffDetails", "重试差异明细")}</button>
                            </div>
                        {:else if importDiff}
                            <button class="b3-button b3-button--text" aria-expanded={importDiffOpen} onclick={() => (importDiffOpen = !importDiffOpen)}>
                                {importDiffOpen ? "收起差异明细" : "查看差异明细"}
                            </button>
                            {#if importDiffOpen}
                                <div class="lvct-settings__diff lvct-anim-expand" role="region" aria-label="备份差异明细">
                                    <div class="lvct-settings__diff-section">
                                        <b>{text("c3_settingsViewToAddP0", "将新增（{p0} 条）", { p0: importDiff.added.length })}</b>
                                        {#if importDiff.added.length === 0}<p class="ft__smaller ft__on-surface">{text("c3_settingsViewNoNewEvents", "没有新增事件。")}</p>{/if}
                                        {#each importDiff.added as entry (entry.eventId)}
                                            <div class="lvct-settings__diff-row">
                                                {entry.localDate} · {entry.personName ?? "人物不可达（可能已解绑）"} · {entry.note || "互动"} · {entry.source}
                                                {#if !entry.personFound}<span class="lvct-form__error">{text("c3_settingsViewPersonUnreachable", "人物不可达")}</span>{/if}
                                            </div>
                                        {/each}
                                    </div>
                                    {#if importDiff.skipped.length > 0}
                                        <div class="lvct-settings__diff-section">
                                            <b>{text("c3_settingsViewToSkipP0", "将跳过（{p0} 条）", { p0: importDiff.skipped.length })}</b>
                                            {#each importDiff.skipped as entry (entry.eventId)}
                                                <div class="lvct-settings__diff-row">
                                                    {entry.localDate} · {entry.personName ?? "人物不可达（可能已解绑）"} · {entry.note || "互动"} · {entry.reason}
                                                </div>
                                            {/each}
                                        </div>
                                    {/if}
                                    <div class="lvct-settings__diff-section">
                                        <b>{text("c3_settingsViewTombstoneImpactP0Markers", "删除标记影响（{p0} 个标记）", { p0: importDiff.tombstoneHits.length })}</b>
                                        {#if importDiff.tombstoneHits.length === 0}<p class="ft__smaller ft__on-surface">{text("c3_settingsViewNoTombstonesInTheBackup", "备份中没有删除标记。")}</p>{/if}
                                        {#each importDiff.tombstoneHits as hit (hit.tombstoneId)}
                                            <div class="lvct-settings__diff-row">
                                                {#if hit.willRemove}
                                                    {text("c3_settingsViewWillRemoveP0P1", "将移除：{p0} · {p1}", { p0: hit.removed?.localDate ?? "", p1: hit.removed?.note || text("c3_settingsViewInteraction", "互动") })}
                                                {:else}
                                                    {text("c3_settingsViewNoMatchingInteractionInCurrentLibraryNoImpact", "当前库中无对应互动，无影响")}
                                                {/if}
                                            </div>
                                        {/each}
                                    </div>
                                    <p class="ft__smaller ft__on-surface">{text("c3_settingsViewTotalBackupHasP0EventsP1AddedP2", "合计：备份共 {p0} 条事件（新增 {p1} + 跳过 {p2}）。", { p0: importDiff.incomingTotal, p1: importDiff.added.length, p2: importDiff.skipped.length })}</p>
                                </div>
                            {/if}
                        {/if}
                    {/if}
                    <div class="lvct-settings__actions">
                        <button class="b3-button b3-button--outline" onclick={runImportInteractions} disabled={!importPreview || previewingImport || importingInteractions}
                            title={!importPreview && !previewingImport && !importingInteractions ? "请先读取并确认互动备份预览" : undefined}>
                            {importingInteractions ? "合并中…" : "确认合并备份"}
                        </button>
                        <StatusNotice message={importMessage} onDismiss={() => (importMessage = "")} {i18n} />
                    </div>


                    <div class="lvct-settings__sub-heading"><b>{text("c3_settingsViewMergeFollowUpBackup", "合并跟进备份")}</b></div>
                    <div class="lvct-settings__row" data-settings-search-id="importFollowUps">
                        <label for="lvct-followup-backup"><b>{text("c3_settingsViewChooseFollowUpBackupFile", "选择跟进备份文件")}</b><small>{text("c3_settingsViewCurrentDataTakesPriorityByItemIDOnly", "现状优先按事项 ID，只新增缺失条目")}</small></label>
                        <input id="lvct-followup-backup" class="b3-text-field lvct-settings__backup-input" type="file" accept=".json,application/json" bind:this={fuFileInput} onchange={selectFollowUpBackup} disabled={fuImporting} />
                    </div>
                    {#if fuPreviewing}<p class="lvct-settings__inline-hint" role="status">{text("c3_settingsViewCheckingBackup", "正在检查备份…")}</p>{/if}
                    {#if fuImportPreview}
                        <p class="lvct-settings__inline-hint">{text("c3_settingsViewExpectedP0AddedP1Skipped", "预计新增 {p0} 条，跳过 {p1} 条", { p0: fuImportPreview.added, p1: fuImportPreview.skipped })}</p>
                    {/if}
                    <div class="lvct-settings__actions">
                        <button class="b3-button b3-button--outline" onclick={runImportFollowUps} disabled={!fuImportPreview || fuPreviewing || fuImporting}
                            title={!fuImportPreview && !fuPreviewing && !fuImporting ? "请先读取并确认跟进备份预览" : undefined}>
                            {fuImporting ? "合并中…" : "确认合并备份"}
                        </button>
                        <StatusNotice message={fuImportMessage} onDismiss={() => (fuImportMessage = "")} {i18n} />
                    </div>


                    </section>

                    <!-- ③ 整理与去重 -->
                    <section class="lvct-settings__rebind lvct-settings__card" data-testid="data-cleanup-card" style="margin-top: 12px;" aria-label={text("wc1_cleanupCardTitle", "整理与去重")} data-settings-search-id="dataCleanup">
                        <div class="lvct-settings__row" style="border-top: 0; padding-top: 0;">
                            <div>
                                <b>{text("wc1_cleanupCardTitle", "整理与去重")}</b>
                                <small>{text("wc1_cleanupCardDesc", "统一入口：查看待安顿联系人、疑似重复候选，或恢复 30 天内移除的联系人。")}</small>
                            </div>
                        </div>
                        <div class="lvct-settings__actions" style="flex-wrap: wrap;">
                            <button type="button" class="b3-button b3-button--outline" data-testid="data-cleanup-tidy" disabled={cleanupBusy !== ""} onclick={() => void openPeopleCleanup("tidy")}>{cleanupBusy === "tidy" ? text("wc1_cleanupBusy", "正在查找…") : text("wc1_cleanupTidyBtn", "查看待安顿联系人")}</button>
                            <button type="button" class="b3-button b3-button--outline" data-testid="data-cleanup-duplicates" disabled={cleanupBusy !== ""} onclick={() => void openPeopleCleanup("duplicates")}>{cleanupBusy === "duplicates" ? text("wc1_cleanupBusy", "正在查找…") : text("wc1_cleanupDuplicatesBtn", "查看重复合并候选")}</button>
                            <button type="button" class="b3-button b3-button--outline" data-testid="data-cleanup-trash" onclick={() => jumpToTrash()}>{text("wc1_cleanupTrashBtn", "查看回收站")}</button>
                        </div>
                        <p class="lvct-settings__fine-print">{text("wc1_cleanupNavigationHint", "待安顿与重复合并会跳转到联系人页并筛选出对应联系人，可在联系人页工具栏继续整理或合并；回收站入口在下方。")}</p>
                        {#if cleanupMessage}<p class="lvct-settings__inline-hint" role="status">{cleanupMessage}</p>{/if}
                        <div data-testid="data-trash-section" data-settings-search-id="trash">
                    <div class="lvct-settings__sub-heading">
                        <b>{text("c3_settingsViewContactRecycleBin", "联系人回收站")}</b>
                        <button class="b3-button b3-button--outline" onclick={loadTrash} disabled={!facade.listTrash || trashLoading || trashBusy}>
                            {trashLoading ? "读取中…" : "刷新列表"}
                        </button>
                    </div>
                    <p class="lvct-settings__fine-print">{text("c3_settingsViewWhenAContactIsRemovedFromTheRoster", "从人脉名册移除联系人时，联系方式与标签等元数据会在此保留 30 天，可一键无损恢复；人物文档默认保留在原位置，仅当移除时明确勾选「移动到已删除人脉」才会移动，恢复联系人时会自动移回原位置。")}</p>
                    {#if trashError}<div class="lvct-form__error" role="alert">{trashError}</div>{/if}
                    {#if trashMessage}<StatusNotice message={trashMessage} onDismiss={() => (trashMessage = "")} {i18n} />{/if}
                    {#if !facade.listTrash}
                        <p class="lvct-settings__inline-hint">{text("c3_settingsViewThisVersionDoesNotProvideARecycleBin", "当前版本未提供回收站能力。")}</p>
                    {:else if trashEntries === null}
                        <p class="lvct-settings__inline-hint">{text("c3_settingsViewClickRefreshListToViewBufferedContactsThey", "点击「刷新列表」查看缓冲中的联系人；移除后 30 天内可在此恢复。")}</p>
                    {:else if trashEntries.length === 0}
                        <p class="lvct-settings__inline-hint" role="status">{text("c3_settingsViewTheRecycleBinIsEmptyRemovedContactsAppear", "回收站是空的。移除联系人后会在这里出现，30 天后自动清理；人物文档默认留在原位置，只有明确选择归档时才会移动到「已删除人脉」。")}</p>
                    {:else}
                        <ul class="lvct-settings__missing">
                            {#each trashEntries as entry (entry.id)}
                                <li>
                                    <div>
                                        <b>{entry.name}</b>
                                        {#if entry.snapshot.group} · {entry.snapshot.group}{/if}
                                        <span class="lvct-chip font-size-10" style="padding: 1px 6px; margin-left: 6px; background: var(--lv-brand-soft); color: var(--lvct-accent-text);">{text("trashDaysRemaining", "剩余 {n} 天", { n: daysUntilTrashExpiration(entry) })}</span>
                                    </div>
                                    <div class="ft__smaller ft__on-surface">
                                        {#if entry.snapshot.phone}{text("c3_settingsViewPhoneP0", "电话 {p0}", { p0: entry.snapshot.phone })}{/if}
                                        {#if entry.snapshot.tags && entry.snapshot.tags.length > 0} {text("c3_settingsViewTagsP0", "· 标签 {p0}", { p0: entry.snapshot.tags.join(text("c3_listSeparator", "、")) })}{/if}
                                    </div>
                                    <button
                                        type="button"
                                        class="b3-button b3-button--outline"
                                        disabled={trashBusy || trashLoading || !facade.restoreContactFromTrash}
                                        onclick={() => void restoreTrashEntry(entry.id)}
                                    ><RotateCcw size={12} strokeWidth={1.6} class="lvct-icon-inline" style="margin-right: 4px;" />{text("restoreContactBtn", "恢复联系人")}</button>
                                </li>
                            {/each}
                        </ul>
                        <div class="lvct-settings__actions">
                            <button class="b3-button b3-button--cancel" onclick={() => void emptyTrashBin()} disabled={trashBusy || trashLoading || !facade.emptyTrash}>
                                {trashBusy ? text("emptyingTrash", "处理中…") : text("emptyTrashBtn", "清空回收站")}
                            </button>
                        </div>
                    {/if}


                        </div>
                        <div data-testid="data-merge-undo-section" style="margin-top: 16px;">
                            <div class="lvct-settings__sub-heading">
                                <b>{text("c3_1256_contacts_mergeUndoSectionTitle", "合并撤销（7 天内）")}</b>
                                <button class="b3-button b3-button--outline" type="button" onclick={() => void loadMergeUndos()} disabled={!facade.listContactMergeUndos || mergeUndoLoading || mergeUndoBusy !== null}>
                                    {mergeUndoLoading ? text("commonLoading", "读取中…") : text("refreshList", "刷新列表")}
                                </button>
                            </div>
                            <p class="lvct-settings__fine-print">{text("c3_1256_contacts_mergeUndoSectionDesc", "重复联系人合并成功后 7 天内可在此撤销：恢复合并前的主次人物资料与已迁移的关联数据。")}</p>
                            {#if mergeUndoError}<div class="lvct-form__error" role="alert">{mergeUndoError}</div>{/if}
                            {#if mergeUndoMessage}<StatusNotice message={mergeUndoMessage} onDismiss={() => (mergeUndoMessage = "")} {i18n} />{/if}
                            {#if !facade.listContactMergeUndos}
                                <p class="lvct-settings__inline-hint">{text("c3_1256_contacts_mergeUndoUnavailable", "当前版本未提供合并撤销能力。")}</p>
                            {:else if mergeUndoEntries.length === 0}
                                <p class="lvct-settings__inline-hint" role="status">{text("c3_1256_contacts_mergeUndoEmpty", "近 7 天内没有可撤销的合并记录。")}</p>
                            {:else}
                                <ul class="lvct-settings__missing">
                                    {#each mergeUndoEntries as entry (entry.id)}
                                        <li>
                                            <div>
                                                <b>{entry.primaryName} ← {entry.secondaryName}</b>
                                                <span class="lvct-chip font-size-10" style="padding: 1px 6px; margin-left: 6px; background: var(--lv-brand-soft); color: var(--lvct-accent-text);">
                                                    {text("c3_1256_contacts_mergeUndoRemaining", "剩余 {n} 天", { n: Math.max(1, Math.ceil((entry.expiresAt - Date.now()) / 86400000)) })}
                                                </span>
                                            </div>
                                            <div class="ft__smaller ft__on-surface">
                                                {text("c3_1256_contacts_mergeUndoEntryMeta", "合并快照：{id}", { id: entry.id })}
                                            </div>
                                            <button
                                                type="button"
                                                class="b3-button b3-button--outline"
                                                style="min-height: 44px;"
                                                disabled={mergeUndoBusy !== null || !facade.undoContactMerge}
                                                onclick={() => void undoMergeSnapshot(entry)}
                                            ><RotateCcw size={12} strokeWidth={1.6} class="lvct-icon-inline" style="margin-right: 4px;" />{mergeUndoBusy === entry.id ? text("c3_1256_contacts_mergeUndoBusy", "撤销中…") : text("c3_1256_contacts_mergeUndoBtn", "撤销合并")}</button>
                                        </li>
                                    {/each}
                                </ul>
                            {/if}
                        </div>
                    </section>                </section>
            {:else if activeSection === "reminder"}
                <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -- tabpanel semantics are required for the tablist contract. -->
                <section id="lvct-settings-panel-reminder" class="lvct-settings__panel" role="tabpanel" aria-labelledby="lvct-settings-tab-reminder" tabindex="0">
                    <h2 tabindex="-1">{text("settingsReminder", "提醒")}</h2>
                    <p class="lvct-settings__desc">{text("c3_settingsViewHomeShowsUpcomingGregorianAndLunarBirthdaysAnd", "首页展示近期公历和农历生日，根据互动事件计算联系间隔。")}</p>

                    <!-- B08：已暂缓的提醒（reminder-dismissals）一键恢复，避免"点过就找不回" -->
                    <div class="lvct-settings__sub-heading" data-settings-search-id="dismissedReminders">
                        <b>{text("settingsDismissedHeading", "已暂缓的提醒")}</b>
                        <button class="b3-button b3-button--outline" onclick={loadDismissedReminders} disabled={dismissalsLoading || dismissalsBusy}>
                            {dismissalsLoading ? text("commonLoading", "读取中…") : text("refreshList", "刷新列表")}
                        </button>
                    </div>
                    {#if dismissalsError}<div class="lvct-form__error" role="alert">{dismissalsError}</div>{/if}
                    {#if dismissedReminders !== null}
                        {#if dismissedReminders.length === 0}
                            <p class="lvct-settings__inline-hint" role="status">{text("settingsDismissedEmpty", "当前没有暂缓中的提醒。生日「跳过本年」与「不再提醒」会出现在这里。")}</p>
                        {:else}
                            <ul class="lvct-settings__reminder-list">
                                {#each dismissedReminders as entry (entry.kind === "anniversary" ? `${entry.personDocId}|anniversary|${entry.anniversaryId}` : `${entry.personDocId}|${entry.kind}`)}
                                    <li>
                                        <div class="lvct-settings__reminder-main">
                                            <b>{reminderPersonName(entry)}</b>
                                            <div class="ft__smaller ft__on-surface">{reminderKindLabel(entry)}</div>
                                            <div class="ft__smaller ft__on-surface">
                                                {entry.kind === "anniversary" && entry.anniversaryDate ? `${text("wc1_anniversaryDate", "纪念日：{date}", { date: entry.anniversaryDate })} · ` : ""}
                                                {entry.until === "" ? text("settingsDismissedPerm", "长期暂缓（直到手动恢复）") : text("settingsDismissedUntil", "暂缓至 {date}", { date: entry.until })}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            class="b3-button b3-button--outline"
                                            disabled={dismissalsBusy || dismissalsLoading}
                                            onclick={() => resumeOne(entry)}
                                        >{text("settingsResumeReminderBtn", "恢复提醒")}</button>
                                    </li>
                                {/each}
                            </ul>
                        {/if}
                    {:else}
                        <p class="lvct-settings__inline-hint">{text("c3_settingsViewAfterLoadingTheSnoozeListRestoreHiddenReminders", "读取暂缓列表后可在此一键恢复被隐藏的提醒；暂缓只影响提醒呈现，不影响统计。")}</p>
                    {/if}

                    <div class="lvct-settings__sub-heading" style="display: flex; align-items: center; justify-content: space-between; margin-top: 14px;">
                        <b>{text("settingsReminderThresholds", "提醒阈值与联系节奏")}</b>
                        <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => {
                            draft = {
                                ...draft,
                                birthdayWindowDays: DEFAULT_VIEW_PREFERENCES.birthdayWindowDays,
                                staleThresholdDays: DEFAULT_VIEW_PREFERENCES.staleThresholdDays,
                                reminderGraceDays: DEFAULT_VIEW_PREFERENCES.reminderGraceDays,
                            };
                            clearPreferenceDayError("birthdayWindowDays");
                            clearPreferenceDayError("staleThresholdDays");
                            clearPreferenceDayError("reminderGraceDays");
                        }}>{text("settingsResetThresholds", "恢复默认阈值")}</button>
                    </div>

                    <div class="lvct-settings__form-grid">
                        <label class="lvct-form__item" data-settings-search-id="birthdayWindow">
                            <span>{text("settingsBirthdayWindowLabel", "生日提醒窗口（天）")}</span>
                            <input class="b3-text-field fn__block" type="number" inputmode="numeric" min="0" max="365" step="1" bind:this={birthdayWindowInput} bind:value={draft.birthdayWindowDays} aria-invalid={Boolean(preferenceDayErrors.birthdayWindowDays)} aria-describedby={preferenceDayErrors.birthdayWindowDays ? "lvct-pref-birthday-window-error" : undefined} oninput={() => clearPreferenceDayError("birthdayWindowDays")} />
                            <small>{text("settingsBirthdayWindowHint", "请输入 0–365 的整数，默认 30 天")}</small>
                            {#if preferenceDayErrors.birthdayWindowDays}<small id="lvct-pref-birthday-window-error" class="lvct-form__error" role="alert">{preferenceDayErrors.birthdayWindowDays}</small>{/if}
                        </label>
                        <label class="lvct-form__item" data-settings-search-id="staleThreshold">
                            <span>{text("settingsStaleThresholdLabel", "久未联系阈值（天）")}</span>
                            <input class="b3-text-field fn__block" type="number" inputmode="numeric" min="0" max="365" step="1" bind:this={staleThresholdInput} bind:value={draft.staleThresholdDays} aria-invalid={Boolean(preferenceDayErrors.staleThresholdDays)} aria-describedby={preferenceDayErrors.staleThresholdDays ? "lvct-pref-stale-threshold-error" : undefined} oninput={() => clearPreferenceDayError("staleThresholdDays")} />
                            <small>{text("settingsStaleThresholdHint", "请输入 0–365 的整数，默认 30 天")}</small>
                            {#if preferenceDayErrors.staleThresholdDays}<small id="lvct-pref-stale-threshold-error" class="lvct-form__error" role="alert">{preferenceDayErrors.staleThresholdDays}</small>{/if}
                        </label>
                        <label class="lvct-form__item" data-settings-search-id="reminderGrace">
                            <span>{text("settingsReminderGraceLabel", "收编宽限期（天）")}</span>
                            <input class="b3-text-field fn__block" type="number" inputmode="numeric" min="0" max="365" step="1" bind:this={reminderGraceInput} bind:value={draft.reminderGraceDays} aria-invalid={Boolean(preferenceDayErrors.reminderGraceDays)} aria-describedby={preferenceDayErrors.reminderGraceDays ? "lvct-pref-reminder-grace-error" : undefined} oninput={() => clearPreferenceDayError("reminderGraceDays")} />
                            <small>{text("settingsReminderGraceHint", "新收编联系人在此期限内不计入提醒；默认 14 天（0 为关闭）")}</small>
                            {#if preferenceDayErrors.reminderGraceDays}<small id="lvct-pref-reminder-grace-error" class="lvct-form__error" role="alert">{preferenceDayErrors.reminderGraceDays}</small>{/if}
                        </label>
                    </div>

                    <div class="lvct-settings__row lvct-settings__row--status" data-testid="reminder-sync-summary" data-settings-search-id="reminderSync">
                        <div>
                            <b>{text("syncRemindersTitle", "同步与提醒")}</b>
                            <small>{text("settingsSyncSummaryDesc", "生日/纪念日 → 小驴打卡（新装默认关闭，当前{state}）、小驴管家日程与日历 .ics 导出已收拢到一屏卡管理。", { state: preferences.syncOccasionsToCheckin ? text("c3_settingsViewEnabledLegacySettingsPreserved", "已开启（原有设置已保留）") : text("c3_settingsViewDisabled", "已关闭") })}</small>
                        </div>
                        <button type="button" class="b3-button b3-button--outline" onclick={openSyncRemindersCard}>{text("settingsSyncOpenCard", "打开同步与提醒")}</button>
                    </div>

                    <div class="lvct-settings__actions">
                        <button
                            class="b3-button {preferencesDirty ? 'b3-button--primary' : 'b3-button--outline'}"
                            onclick={savePreferences}
                            disabled={savingPreferences || !preferencesDirty}
                            title={!preferencesDirty ? text("noPendingChangesTip", "当前没有待保存的偏好修改") : text("settingsSavePreferencesDirtyTip", "点击保存对偏好设置的修改")}
                        >
                            {savingPreferences ? text("commonSaving", "保存中…") : text("settingsSavePreferencesBtn", "保存偏好")}
                        </button>
                        <StatusNotice message={preferencesMessage} onDismiss={() => (preferencesMessage = "")} {i18n} />
                    </div>
                </section>
            {:else if activeSection === "ai"}
                <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -- tabpanel semantics are required for the tablist contract. -->
                <section id="lvct-settings-panel-ai" class="lvct-settings__panel" role="tabpanel" aria-labelledby="lvct-settings-tab-ai" tabindex="0">
                    <h2 tabindex="-1">{text("settingsAiPrivacy", "AI 与隐私")}</h2>
                    <p class="lvct-settings__desc">{text("c3_settingsViewAIIsAlwaysTriggeredExplicitlyAndCanBe", "AI 一律显式触发，可全局关闭；插件不持有密钥、无后台扫描。")}</p>

                    <label class="lvct-settings__switch-row" data-settings-search-id="aiEnabled">
                        <div>
                            <b>{text("c3_settingsViewShowAIAnalysisEntries", "显示 AI 分析入口")}</b>
                            <small>{text("c3_settingsViewWhenOffAllEntriesSuchAsAnalyzeThis", "关闭后，捕获流程中的「AI 分析本页」等入口全部隐藏")}</small>
                        </div>
                        <span class="lvct-switch"><input type="checkbox" bind:checked={draft.aiEnabled} /><span class="lvct-switch__track"><span class="lvct-switch__thumb"></span></span></span>
                    </label>

                    <p class="lvct-settings__inline-hint">{text("c3_settingsViewYourOwnAIEndpointConfiguredInSiYuanIs", "只有开启入口并点击「AI 分析本页」时，才会调用你自己在思源中配置的 AI 端点；笔记内容不会由插件后台扫描，也不会上传到插件维护的服务。")}</p>

                    <div class="lvct-settings__row" style="margin-top: 10px;">
                        <div>
                            <b>{text("c3_settingsViewFullEcosystemAIPrivacyStatus", "全生态 AI 隐私保护状态")}</b>
                            <small>
                                {ecoAiToggles.aiSiyuanOnly
                                    ? "当前已开启「仅允许思源本体 AI」：所有外部 AI 通道均已硬拦截，仅允许思源内置 AI。"
                                    : "当前由思源内置 AI 执行文档识别（外发前显示目标并支持隐私脱敏，受全生态隐私闸门统一校验）。"}
                                {!contactsSharedKeyAllowed ? "（注意：小驴人脉的生态共享密钥授权当前已关闭。）" : ""}
                            </small>
                        </div>
                        <span class="lvct-settings__status">{ecoAiToggles.aiSiyuanOnly ? "仅思源内置 AI" : "受控放行"}</span>
                    </div>

                    <div class="lvct-settings__actions">
                        <button class="b3-button b3-button--outline" onclick={savePreferences} disabled={savingPreferences || !preferencesDirty} title={!preferencesDirty ? "当前没有待保存的偏好修改" : undefined}>
                            {savingPreferences ? "保存中…" : "保存偏好"}
                        </button>
                        <StatusNotice message={preferencesMessage} onDismiss={() => (preferencesMessage = "")} {i18n} />
                    </div>
                </section>
            {:else if activeSection === "bridge"}
                <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -- tabpanel semantics are required for the tablist contract. -->
                <section id="lvct-settings-panel-bridge" class="lvct-settings__panel" role="tabpanel" aria-labelledby="lvct-settings-tab-bridge" tabindex="0">
                    <h2 tabindex="-1">{text("settingsBridge", "服务桥")}</h2>
                    <p class="lvct-settings__desc">{text("settingsBridgeDescHuman", "供小驴管家、小驴打卡、块助手等已安装的小驴插件读取联系人摘要或写入互动；默认只共享姓名/分组/标签，读取生日、电话等扩展资料与写入人脉数据都须由你显式开启。")}</p>

                    <div class="lvct-settings__row" data-testid="bridge-profile-gate" data-settings-search-id="bridgeProfileGate">
                        <div>
                            <b>{text("settingsBridgeProfileTitleHuman", "允许其他小驴插件读取生日、电话等扩展资料")}</b>
                            <small>{text("settingsBridgeProfileDescHuman", "包含电话、邮箱、生日、组织和角色；默认关闭。开启后，小驴管家等插件可读取这些字段用于生日/纪念日提醒。")}</small>
                        </div>
                        <button
                            type="button"
                            class="b3-button b3-button--outline"
                            disabled={bridgeGateBusy}
                            aria-pressed={bridgeProfileEnabled}
                            onclick={() => toggleBridgeGate("profile")}
                        >{bridgeProfileEnabled ? text("settingsBridgeGateDisable", "关闭") : text("settingsBridgeGateEnable", "开启")}</button>
                    </div>
                    <p class="lvct-settings__inline-hint" role="status">
                        {text("settingsBridgeProfileState", "当前状态")}：{bridgeProfileEnabled ? text("settingsBridgeGateOn", "已开启") : text("settingsBridgeGateOff", "已关闭（仅共享姓名/分组/标签摘要）")}
                    </p>

                    <div class="lvct-settings__row" data-testid="bridge-write-gate" data-settings-search-id="bridgeWriteGate">
                        <div>
                            <b>{text("settingsBridgeWriteTitleHuman", "允许其他小驴插件写入人脉数据")}</b>
                            <small>{text("settingsBridgeWriteDescHuman", "包含新建联系人、记录互动、追加事实与往来账；默认关闭。开启后写入仍会校验来源与幂等。")}</small>
                        </div>
                        <button
                            type="button"
                            class="b3-button b3-button--outline"
                            disabled={bridgeGateBusy}
                            aria-pressed={bridgeWriteEnabled}
                            onclick={() => toggleBridgeGate("write")}
                        >{bridgeWriteEnabled ? text("settingsBridgeGateDisable", "关闭") : text("settingsBridgeGateEnable", "开启")}</button>
                    </div>
                    <p class="lvct-settings__inline-hint" role="status">
                        {text("settingsBridgeWriteState", "当前状态")}：{bridgeWriteEnabled ? text("settingsBridgeGateOn", "已开启") : text("settingsBridgeGateOff", "已关闭（写入类请求会被拒绝）")}
                    </p>
                    {#if bridgeGateMessage}
                        <StatusNotice message={bridgeGateMessage} onDismiss={() => (bridgeGateMessage = "")} {i18n} />
                    {/if}

                    <div class="lvct-settings__row" data-testid="mcp-write-gate" data-settings-search-id="mcpWriteGate">
                        <div>
                            <b>{text("c3_mcpWriteTitle", "允许外部 AI（MCP）修改联系人资料")}</b>
                            <small>{text("c3_mcpWriteDesc", "仅限电话、邮箱、微信、分组、标签 5 个字段，单条联系人；默认关闭。每次写入需先预览 diff 并确认，写前备份、可回滚；不改人物正文。")}</small>
                        </div>
                        <button
                            type="button"
                            class="b3-button b3-button--outline"
                            disabled={mcpWriteGateBusy}
                            aria-pressed={mcpWriteEnabled}
                            onclick={toggleMcpWriteGate}
                        >{mcpWriteEnabled ? text("settingsBridgeGateDisable", "关闭") : text("settingsBridgeGateEnable", "开启")}</button>
                    </div>
                    <p class="lvct-settings__inline-hint" role="status">
                        {text("c3_mcpWriteState", "当前状态")}：{mcpWriteEnabled ? text("c3_mcpWriteStateOn", "已开启（写入仍需预览与确认）") : text("c3_mcpWriteStateOff", "已关闭（MCP 写入会被拒绝）")}
                    </p>
                    {#if mcpWriteGateMessage}
                        <StatusNotice message={mcpWriteGateMessage} onDismiss={() => (mcpWriteGateMessage = "")} {i18n} />
                    {/if}

                    <div class="lvct-settings__row lvct-settings__row--status" data-testid="bridge-sync-summary" data-settings-search-id="bridgeSync">
                        <div>
                            <b>{text("syncRemindersTitle", "同步与提醒")}</b>
                            <small>{text("settingsBridgeSyncSummary", "生日/纪念日推送到小驴打卡、同步小驴管家与日历 .ics 导出已收拢到「同步与提醒」一屏卡（当前打卡同步：{state}）。", { state: preferences.syncOccasionsToCheckin ? text("c3_settingsViewEnabled", "已开启") : text("c3_settingsViewDisabled", "已关闭") })}</small>
                        </div>
                        <button type="button" class="b3-button b3-button--outline" onclick={openSyncRemindersCard}>{text("settingsSyncOpenCard", "打开同步与提醒")}</button>
                    </div>

                    <details class="lvct-settings__developer-info" data-testid="bridge-developer-info" style="margin-top: 14px; padding: 8px 12px; border: 1px solid var(--lvct-border-subtle, rgba(44, 28, 16, 0.1)); border-radius: 10px;" data-settings-search-id="bridgeDeveloperInfo">
                        <summary style="cursor: pointer; display: flex; align-items: center; font-size: 12px; color: var(--lvct-text-3, var(--b3-theme-on-surface-variant));">{text("settingsBridgeDeveloperInfo", "开发者信息（协议与能力）")}</summary>
                        <div class="lvct-settings__row">
                            <div><b>window.LvContacts</b><small>{text("c3_settingsViewCrossPluginPeopleServiceBridgeProtocol", "跨插件人员服务桥协议")}</small></div>
                            <span class="lvct-settings__status">{window.LvContacts ? `协议 v${window.LvContacts.protocol}` : "未挂载"}</span>
                        </div>
                        <p class="lvct-settings__inline-hint">
                            {text("c3_settingsViewCapabilitiesP0", "能力：{p0}", { p0: window.LvContacts?.capabilities.join(text("c3_listSeparator", "、")) ?? text("c3_settingsViewCapabilitiesPending", "搜索、查人、按名创建和记录互动将在工作台初始化后提供。") })}
                        </p>
                        <p class="lvct-settings__inline-hint">{text("c3_settingsViewWhenTheWriteExtendDataGateIsOff", "写入/扩展资料门控关闭时，对应调用固定返回 bridge_disabled，供排查联动问题参考；日常使用无需关注。")}</p>
                    </details>
                </section>
            {:else if activeSection === "about"}
                <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -- tabpanel semantics are required for the tablist contract. -->
                <section id="lvct-settings-panel-about" class="lvct-settings__panel" role="tabpanel" aria-labelledby="lvct-settings-tab-about" tabindex="0">
                    <h2 tabindex="-1">{text("settingsAbout", "关于")}</h2>
                    <p class="lvct-settings__desc">{text("c3_settingsViewContactDocumentsAndTheSiYuanDatabaseAreNative", "联系人文档和思源数据库是原生数据；插件互动事件、设置和视图偏好保存在插件数据目录，卸载并删除插件数据时可能丢失。请先导出互动备份。")}</p>

                    <div class="lvct-settings__row" data-settings-search-id="aboutVersion">
                        <div><b>{text("tabTitle", "小驴人脉")}</b><small>{text("c3_settingsViewDataOwnershipOneDocumentPerPersonDatabaseAs", "数据主权：一人一文档，数据库作主干")}</small></div>
                        <span class="lvct-settings__status">v{pluginManifest.version}</span>
                    </div>
                    <div class="lvct-settings__row" style="margin-top: 14px;" data-settings-search-id="ecosystemStatus">
                        <div><b>{text("c3_settingsViewEcosystemWideCollaborationStatus", "全生态协同状态")}</b><small>{text("c3_settingsViewConnectedToTheEcosystemWideHealthSelfCheck", "已接入全生态健康自省与联合灾备总线")}</small></div>
                        <span class="lvct-ecosystem-badge">{lvEcosystem.getStatusBadgeText()}</span>
                    </div>
                    <p class="lvct-settings__inline-hint">
                        <a href="https://github.com/xiaolv-suite/siyuan-contacts" target="_blank" rel="noreferrer">{text("c3_settingsViewProjectHome", "项目主页")}</a>
                        {text("c3_settingsViewDataContractsAndBridgeProtocolsArePublishedWith", "· 数据契约与桥接协议随仓库文档发布。")}
                    </p>
                </section>
            {/if}
        </div>
    </div>
</div>
