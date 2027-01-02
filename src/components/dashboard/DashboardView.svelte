<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    /** 首页仪表盘：统计 + 近期生日（公/农历）+ 久未联系 */
    import type { ContactsPluginFacade } from "../../types";
    import {
        Users,
        Cake,
        UserX,
        Sparkles,
        Flame,
        Snowflake,
        TrendingUp,
        MapPin,
        Calendar,
        Pin,
        User,
        Copy,
        Check,
        MessageSquare,
        FileText,
        Shield,
        Clock,
        Bell,
        Activity,
        Gift,
        Search,
        Plus,
    } from "@lucide/svelte";
    import { queryBlocksIal } from "../../api/sql-coalescer";
    import { attachPopover } from "../../libs/popover";
    import { lvTicker, lvNotify, lvLaunchpad } from "../../libs/lv-notice-kit";
    import { formatBirthdayDisplay } from "../../domain/occasions";
    import { readMediaAttributesFromIal } from "../../domain/media-reference";
    import { resolveAvatarUrl } from "../../shared/avatar-processor";
    import { pickActions } from "../../services/dashboard";
    import { newFollowUpRequestId } from "../../services/followups";
    import type { DashboardData } from "../../services/dashboard";
    import type { ActionCard, ActionReason } from "../../domain/action-list";
    import { groupActionCards } from "../../domain/action-list";
    import type { ActionGroup } from "../../domain/action-list";
    import type { AnyReminderDismissal, ReminderDismissal } from "../../domain/reminder-dismissals";
    import type { ContactSummary } from "../../domain/person";
    import { DEFAULT_VIEW_PREFERENCES, type ViewPreferences } from "../../domain/preferences";
    import { detectCheckinBridge } from "../../bridge/checkin";
    import ViewState from "../ViewState.svelte";
    import StatusNotice from "../StatusNotice.svelte";
    import PersonProfileSummary from "../people/PersonProfileSummary.svelte";
    import LvctDialog from "../LvctDialog.svelte";
    import QuickStartPanel from "./QuickStartPanel.svelte";
    import ActivityHeatmap from "./ActivityHeatmap.svelte";
    import MobileQuickRecordModal from "./MobileQuickRecordModal.svelte";
    import MobileGlobalSearchModal from "./MobileGlobalSearchModal.svelte";
    import QuickRecordComposer from "../people/QuickRecordComposer.svelte";
    import { isAnniversaryDismissed } from "../../domain/reminder-dismissals";
    import { translateText } from "../../domain/translation";
    import { useCloseGuard } from "../close-guard";
    import { onDestroy, tick } from "svelte";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { confirmDialog } from "../../libs/confirm-dialog";
import type { RelationshipHeatLevel } from "../../domain/cadence";
import LazyContactsLowFreq from "../LazyContactsLowFreq.svelte";
import { filterPeopleByRegion } from "../../domain/region";
import { toLocalDateKey } from "../../domain/interactions";
import { formatMemoryIcebreakerText, type OnThisDayMemory } from "../../domain/date-review.ts";
import { copyPlainText } from "../../shared/clipboard.ts";
import type { OccasionEntity } from "../../domain/occasion-cluster.ts";

    let {
        facade,
        i18n,
        preferences = DEFAULT_VIEW_PREFERENCES,
        revision = 0,
        isMobile = false,
        onOpenDetail,
        onOpenPeople,
        onOpenGraph,
        onCreate,
        onImportVCard,
        onImportDocuments,
        onCreateOccasion,
        onOpenPersonDoc,
        onOpenOrganizations,
        onOpenSettings,
        onPreferencesChange,
    }: {
        facade: ContactsPluginFacade;
        i18n?: Readonly<Record<string, string>>;
        preferences: ViewPreferences;
        revision?: number;
        isMobile?: boolean;
        onOpenDetail: (person: ContactSummary, initialTab?: "overview" | "activity" | "relations") => void;
        onOpenPeople: (focus?: { itemIds?: readonly string[]; memberDocIds?: readonly string[]; label?: string; sort?: import("../../domain/preferences").PeopleSortMode; openDetailPerson?: ContactSummary; openDetailInitialTab?: "overview" | "activity" | "records" | "relations" }) => Promise<void> | void;
        onOpenGraph: () => void;
        onCreate?: () => void;
        onImportVCard?: () => void;
        onImportDocuments?: () => void;
        onCreateOccasion?: () => void;
        onOpenPersonDoc?: (docId: string) => void;
        onOpenOrganizations?: () => void;
        onOpenSettings?: () => void;
        /** 摘要忽略等偏好写入（F08）；未接线时「当日不再展示」退化为本次隐藏 */
        onPreferencesChange?: (preferences: ViewPreferences) => Promise<ViewPreferences>;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    /** 近半年趋势/最近活动的月份短名走 i18n（中文「N月」，英文 Jan…Dec） */
    const DASH_MONTH_LABELS: readonly (readonly [string, string])[] = [
        ["dashMonth1", "1月"], ["dashMonth2", "2月"], ["dashMonth3", "3月"], ["dashMonth4", "4月"],
        ["dashMonth5", "5月"], ["dashMonth6", "6月"], ["dashMonth7", "7月"], ["dashMonth8", "8月"],
        ["dashMonth9", "9月"], ["dashMonth10", "10月"], ["dashMonth11", "11月"], ["dashMonth12", "12月"],
    ];
    function monthShortLabel(month: number): string {
        const entry = DASH_MONTH_LABELS[month - 1];
        return entry ? text(entry[0], entry[1]) : "";
    }
    function monthShortLabelFromKey(monthKey: string | undefined): string {
        const match = /^\d{4}-(\d{2})/.exec(String(monthKey ?? ""));
        return match ? monthShortLabel(Number(match[1])) : "";
    }

    /** FUNC-01.12：readFailures 模块键 → 展示名 */
    const MODULE_LABELS: Record<string, readonly [string, string]> = {
        interactions: ["storeModuleInteractions", "互动记录"],
        followUps: ["storeModuleFollowUps", "跟进计划"],
        cadences: ["storeModuleCadences", "联系节奏"],
        dismissals: ["storeModuleDismissals", "提醒暂缓"],
        registry: ["storeModuleRegistry", "收编时间"],
        self: ["selfSectionTitle", "本人档案"],
    };
    function moduleLabel(key: string): string {
        const entry = MODULE_LABELS[key];
        return entry ? text(entry[0], entry[1]) : key;
    }

    let data = $state<DashboardData | null>(null);
    let errorText: string = $state("");
    let refreshing = $state(false);
    let bridge = $state(detectCheckinBridge());
    let quickPersonId = $state("");
    let quickInputEl = $state<HTMLInputElement | null>(null);
    let quickNote = $state("");
    let quickBusy = $state(false);
    let railFollowUpKey = "";
    let railFollowUpRequestId = "";
    let quickError = $state("");
    let quickMessage = $state("");
    // 首页快捷互动没有单独的保存按钮，切页/关闭时必须阻止带备注的草稿被静默丢弃。
    // 空表单只是打开了输入区，不视为未保存修改；正在写入时仍独立阻断关闭。
    useCloseGuard({
        busy: () => quickBusy,
        dirty: () => Boolean(quickNote.trim()),
        changes: () => [text("guardQuickInteraction", "")],
    });
    let refreshVersion = 0;
    // 页面切换时丢弃尚未完成的仪表盘请求，避免旧视图的迟到结果回填新实例。
    let alive = true;
    let copiedMemoryId = $state("");
    let copiedMemoryTimer: ReturnType<typeof setTimeout> | null = null;

    let copyingMemory = false;
    async function handleCopyMemory(memory: OnThisDayMemory): Promise<void> {
        if (copyingMemory) return;
        copyingMemory = true;
        try {
            const textToCopy = formatMemoryIcebreakerText(memory);
            await copyPlainText(textToCopy);
            if (!alive) return;
            copiedMemoryId = memory.eventId;
            if (copiedMemoryTimer) clearTimeout(copiedMemoryTimer);
            copiedMemoryTimer = setTimeout(() => {
                if (alive) copiedMemoryId = "";
            }, 2000);
        } catch (err) {
            console.warn("[LvContacts] 复制那年今日破冰话题失败", err);
        } finally {
            copyingMemory = false;
        }
    }

    onDestroy(() => {
        alive = false;
        refreshVersion += 1;
        if (copiedMemoryTimer) clearTimeout(copiedMemoryTimer);
    });
    // 待办跟进（F05）
    let fuBusy = $state(false);
    /** 首页快捷建跟进的请求断点；写后同步未知时保留原 key 供下一次点击重试。 */
    /* 使用实例状态保存跨重试请求键；用 $state 确保 Svelte 运行时不会把该闭包状态提升/裁剪，
       首页快捷入口在异步失败后仍能复用同一幂等键。 */
    let followUpCreateRequests = $state(new Map<string, { requestId: string; title: string; dueDate: string }>());
    let regionExplorerOpen = $state(false);
    let generatingDigest = $state(false);
    let digestDocInfo: { docId: string; hpath: string; weekLabel: string } | null = $state(null);
    let digestError = $state("");
    let exchangesHubOpen = $state(false);
    let preMeetingOpen = $state(false);
    let coolingRadarOpen = $state(false);
    let anniversariesHubOpen = $state(false);
    let occasionsHubOpen = $state(false);
    /** 首页「最近活动」与统计区：默认展开（2026-12-19 孙堃裁定 A：4 批注 + 2 小改动） */
    let statsExpanded = $state(true);
    let occasions = $state<OccasionEntity[]>([]);
    let occasionsError = $state("");
    let mobileQuickRecordOpen = $state(false);
    let mobileSearchOpen = $state(false);
    let preMeetingDossierCount = $state<number | null>(null);
    let reminderDismissals = $state<AnyReminderDismissal[]>([]);
    let upcomingAnniversaries = $state<import("../../domain/anniversaries").AnniversaryProjection[]>([]);

    // 第三版清晰化重构：单一行动队列 4 态胶囊 + 本周日程默认折叠 + 右侧栏「快速记一笔」
    type DashActionFilter = "all" | "birthday" | "followup" | "stale";
    let actionFilter = $state<DashActionFilter>("all");
    let weekGlanceExpanded = $state(false);

    async function greetBirthdayOrAnniversary(person: ContactSummary, isBirthday: boolean): Promise<void> {
        /* 纪念日没有独立提醒通道，绝不能误用 birthday 通道把生日提醒抹掉。
           Wave B 接入纪念日独立提醒（按纪念日 id 暂缓/恢复）后再在此联动；当前纪念日卡只打开问候草稿，不走本函数写入。 */
        if (!isBirthday) return;
        const noteText = "已发送微信生日问候";
        await facade.recordInteraction(person.docId, noteText, "message");
        await facade.dismissReminder(person.docId, "birthday", toLocalToday());
        if (!alive) return;
        rowMenuKey = "";
        setUndo(
            `已为「${person.name}」记录微信问候并消除今日提醒`,
            () => facade.resumeReminder(person.docId, "birthday"),
        );
        await refresh();
    }

    async function handleGenerateWeeklyDigest() {
        if (!facade.createWeeklyDigestDoc || generatingDigest) return;
        generatingDigest = true;
        digestError = "";
        try {
            const res = await facade.createWeeklyDigestDoc();
            if (alive) {
                if (res) {
                    digestDocInfo = res;
                } else {
                    digestError = text("dashDigestCreateFailed", "");
                }
            }
        } catch (err) {
            if (alive) digestError = requestErrorMessage(err);
        } finally {
            if (alive) generatingDigest = false;
        }
    }

    function openHeatPeople(level: RelationshipHeatLevel, label: string) {
        if (!data?.heatDistribution) return;
        const itemIds = data.heatDistribution[level]?.itemIds ?? [];
        if (itemIds.length === 0) {
            onOpenPeople();
            return;
        }
        onOpenPeople({ itemIds, label: text("dashHeatFilterLabel", "", { label }), sort: "recent" });
    }

    function openRegionPeople(city: string, itemIds: string[]) {
        if (!itemIds || itemIds.length === 0) {
            onOpenPeople();
            return;
        }
        onOpenPeople({ itemIds, label: text("dashCityFilterLabel", "", { city }) });
    }

    function openMonthTrendPeople(monthLabel: string, personDocIds: string[]) {
        if (!personDocIds || personDocIds.length === 0 || !data?.allPeople) {
            onOpenPeople();
            return;
        }
        const docSet = new Set(personDocIds);
        const matched = (data.allPeople ?? []).filter((p) => docSet.has(p.docId));
        if (matched.length === 0) {
            onOpenPeople();
            return;
        }
        onOpenPeople({
            itemIds: matched.map((p) => p.itemId),
            label: text("dashTrendMonthFilter", "", { month: monthLabel, n: matched.length }),
            sort: "recent",
        });
    }
    // B01：行动分组与折叠（会话内保持；「从未互动」默认折叠，组头计数即展开入口）
    // C02：neverOrder（收编日期映射）→ never 组按最近收编倒序
    const actionGroupsOf = (dashboardData: DashboardData | null): ActionGroup[] =>
        groupActionCards(actions, new Map(Object.entries(dashboardData?.neverOrder ?? {})));
    let groupOverrides = $state(new Set<string>());
    function isGroupCollapsed(group: ActionGroup): boolean {
        const overridden = groupOverrides.has(group.key);
        return group.defaultCollapsed ? !overridden : overridden;
    }
    function toggleGroup(group: ActionGroup): void {
        const next = new Set(groupOverrides);
        if (next.has(group.key)) next.delete(group.key);
        else next.add(group.key);
        groupOverrides = next;
    }

    // ---- B08 行内快捷处置（生日跳过本年 / 久未联系顺延与不再提醒 / 从未互动跳过今天） ----
    let rowMenuKey = $state("");
    let moreToolsOpen = $state(false);
    let moreToolsEl: HTMLDetailsElement | undefined = $state();
    let moreToolsPanelEl: HTMLElement | undefined = $state();

    $effect(() => {
        if (!moreToolsOpen || !moreToolsEl || !moreToolsPanelEl) return;
        const summary = moreToolsEl.querySelector<HTMLElement>("summary") ?? moreToolsEl;
        return attachPopover(moreToolsPanelEl, moreToolsEl, () => {
            moreToolsOpen = false;
        }, { anchor: summary });
    });

    function toggleRowMenu(key: string): void {
        rowMenuKey = rowMenuKey === key ? "" : key;
    }

    function handleGlobalPointerDown(event: PointerEvent): void {
        const target = event.target as HTMLElement | null;
        if (moreToolsOpen && moreToolsEl && target && !moreToolsEl.contains(target)) {
            moreToolsOpen = false;
        }
        if (rowMenuKey && target && !target.closest(".lvct-dash__rowmenu, [data-row-menu-trigger]")) {
            rowMenuKey = "";
        }
    }

    function handleGlobalKeydown(event: KeyboardEvent): void {
        if (isImeComposing(event)) return;
        if (event.key === "Escape" && moreToolsOpen) {
            event.preventDefault();
            event.stopPropagation();
            moreToolsOpen = false;
            moreToolsEl?.querySelector<HTMLElement>("summary")?.focus();
            return;
        }
        if (event.key === "Escape" && rowMenuKey) {
            event.preventDefault();
            event.stopPropagation();
            rowMenuKey = "";
        }
    }
    function isNeverCard(card: ActionCard): boolean {
        return card.reasons.some((reason) => reason.neverContacted);
    }
    async function dismissBirthdayUntil(person: ContactSummary, until: string, label: string): Promise<void> {
        /* C06：覆盖已有暂缓前先快照，撤销时精确恢复 */
        const list = await facade.loadReminderDismissals?.().catch(() => []) ?? [];
        if (!alive) return;
        const previous = list.find((entry) => entry.personDocId === person.docId && entry.kind === "birthday");
        await facade.dismissReminder(person.docId, "birthday", until);
        if (!alive) return;
        setUndo(
            `已${label}「${person.name}」的生日提醒，可在设置-提醒中恢复`,
            previous
                ? () => facade.dismissReminder(person.docId, "birthday", previous.until)
                : () => facade.resumeReminder(person.docId, "birthday"),
        );
        rowMenuKey = "";
        await refresh();
    }
    async function dismissBirthday(person: ContactSummary): Promise<void> {
        const year = new Date().getFullYear();
        await dismissBirthdayUntil(person, `${year}-12-31`, "跳过本年");
    }
    async function dismissBirthdayToday(person: ContactSummary): Promise<void> {
        await dismissBirthdayUntil(person, addDaysToToday(0), "今天先跳过");
    }
    async function dismissBirthdayWeek(person: ContactSummary): Promise<void> {
        await dismissBirthdayUntil(person, addDaysToToday(7), "未来 7 天先跳过");
    }
    async function dismissBirthdayForever(person: ContactSummary): Promise<void> {
        await dismissBirthdayUntil(person, "", "不再提醒");
    }
    function findAnniversaryForReason(card: ActionCard, reason: ActionReason | undefined) {
        if (!reason || reason.kind !== "anniversary") return null;
        return upcomingAnniversaries.find((proj) =>
            proj.item.personDocId === card.person.docId
            && toLocalDateKey(proj.nextDate) === reason.dueDate
            && reason.label.includes(proj.item.title)) ?? null;
    }
    async function dismissAnniversaryUntil(card: ActionCard, reason: ActionReason | undefined, until: string, label: string): Promise<void> {
        const proj = findAnniversaryForReason(card, reason);
        const anniversaryId = proj?.item.id ?? `${reason?.dueDate ?? ""}|${reason?.label ?? ""}`;
        const title = proj?.item.title ?? reason?.label ?? "";
        const anniversaryDate = reason?.dueDate ?? (proj ? toLocalDateKey(proj.nextDate) : "");
        const loadAllDismissals = (facade as any).loadAllReminderDismissals ?? facade.loadReminderDismissals;
        const list: AnyReminderDismissal[] = typeof loadAllDismissals === "function"
            ? await loadAllDismissals.call(facade).catch(() => [])
            : [];
        if (!alive) return;
        const previous = list.find((entry) => entry.personDocId === card.person.docId && entry.kind === "anniversary" && entry.anniversaryId === anniversaryId);
        const f = facade as any;
        if (typeof f.dismissAnniversaryReminder === "function") {
            await f.dismissAnniversaryReminder(card.person.docId, anniversaryId, until, title, anniversaryDate);
        } else {
            await f.dismissReminder(card.person.docId, "anniversary", until, anniversaryId, title, anniversaryDate);
        }
        if (!alive) return;
        setUndo(
            text("wb2_annivDismissedNotice", "已处理「{name}」的纪念日提醒（{label}）", { name: card.person.name, label }),
            previous && previous.kind === "anniversary"
                ? () => (typeof f.dismissAnniversaryReminder === "function"
                    ? f.dismissAnniversaryReminder(card.person.docId, anniversaryId, previous.until, title, anniversaryDate)
                    : f.dismissReminder(card.person.docId, "anniversary", previous.until, anniversaryId, title, anniversaryDate))
                : () => (typeof f.resumeAnniversaryReminder === "function"
                    ? f.resumeAnniversaryReminder(card.person.docId, anniversaryId)
                    : f.resumeReminder(card.person.docId, "anniversary", anniversaryId)),
        );
        rowMenuKey = "";
        await refresh();
    }
    async function dismissStaleReminder(person: ContactSummary): Promise<void> {
        const list = await facade.loadReminderDismissals?.().catch(() => []) ?? [];
        if (!alive) return;
        const previous = list.find((entry) => entry.personDocId === person.docId && entry.kind === "stale");
        await facade.dismissReminder(person.docId, "stale", "");
        if (!alive) return;
        setUndo(
            `已不再提醒「${person.name}」，可在设置-提醒中恢复`,
            previous
                ? () => facade.dismissReminder(person.docId, "stale", previous.until)
                : () => facade.resumeReminder(person.docId, "stale"),
        );
        rowMenuKey = "";
        await refresh();
    }
    async function dismissNeverToday(person: ContactSummary): Promise<void> {
        const list = await facade.loadReminderDismissals?.().catch(() => []) ?? [];
        if (!alive) return;
        const previous = list.find((entry) => entry.personDocId === person.docId && entry.kind === "stale");
        await facade.dismissReminder(person.docId, "stale", toLocalToday());
        if (!alive) return;
        setUndo(
            `今天先跳过「${person.name}」的提醒`,
            previous
                ? () => facade.dismissReminder(person.docId, "stale", previous.until)
                : () => facade.resumeReminder(person.docId, "stale"),
        );
        rowMenuKey = "";
        await refresh();
    }
    async function snoozeStale(person: ContactSummary, days: number): Promise<void> {
        const previous = (await facade.loadReminderDismissals())
            .find((entry) => entry.personDocId === person.docId && entry.kind === "stale");
        if (!alive) return;
        const until = addDaysToToday(days);
        await facade.dismissReminder(person.docId, "stale", until);
        if (!alive) return;
        setUndo(
            `「${person.name}」已顺延到 ${until}`,
            previous
                ? () => facade.dismissReminder(person.docId, "stale", previous.until)
                : () => facade.resumeReminder(person.docId, "stale"),
        );
        rowMenuKey = "";
        await refresh();
    }
    async function createFollowUpFor(person: ContactSummary): Promise<void> {
        const due = addDaysToToday(7);
        const requestKey = `${person.docId}|${due}`;
        const pending = followUpCreateRequests.get(requestKey) ?? { requestId: newFollowUpRequestId(), title: "联系一下", dueDate: due };
        followUpCreateRequests.set(requestKey, pending);
        try {
            await facade.createFollowUp(person.docId, pending.title, pending.dueDate, pending.requestId);
        } catch (error) {
            /* 保留 key，下一次点击沿用原请求；不能因未知结果再建一条。 */
            const returned = (error as { requestId?: unknown })?.requestId;
            if (typeof returned === "string" && returned !== pending.requestId) followUpCreateRequests.delete(requestKey);
            throw error;
        }
        followUpCreateRequests.delete(requestKey);
        if (!alive) return;
        /* C07：默认标题「联系一下」+7 天（D-0020）；不自动为生日/久未联系批量生成 */
        alMessage = `已为「${person.name}」建跟进「联系一下」，到期 ${due}`;
        undoAction = null;
        undoRecordPerson = null;
        rowMenuKey = "";
        await refresh();
    }
    function toLocalToday(): string {
        const now = new Date();
        const pad = (value: number) => String(value).padStart(2, "0");
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    }
    // C02 批量安顿：「从未互动」组整体暂缓 30 天；撤销只携带本批前值并做冲突核对。
    type SettleUndoEntry = { personDocId: string; kind: "stale"; previous?: ReminderDismissal };
    type SettleUndo = { until: string; entries: SettleUndoEntry[] };
    type SettleRetry = { until: string; cards: ActionCard[]; entries: SettleUndoEntry[] };
    let settleUndo: SettleUndo | null = $state(null);
    let settleRetry: SettleRetry | null = $state(null);

    async function settleCards(
        cards: readonly ActionCard[],
        until: string,
        preserved: readonly SettleUndoEntry[] = [],
        previousOverrides: readonly SettleUndoEntry[] = [],
    ): Promise<void> {
        if (cards.length === 0) return;
        if (preserved.length === 0) settleUndo = null;
        settleRetry = null;
        const snapshot = await facade.loadReminderDismissals();
        const previousByKey = new Map<string, ReminderDismissal>(
            snapshot
                .filter((entry) => entry.kind === "stale")
                .map((entry) => [`${entry.personDocId}|${entry.kind}`, entry] as const),
        );
        const retryConflicts: string[] = [];
        const blockedRetryKeys = new Set<string>();
        for (const entry of previousOverrides) {
            const key = `${entry.personDocId}|${entry.kind}`;
            const actual = previousByKey.get(key);
            const expected = entry.previous;
            const matches = expected
                ? actual?.until === expected.until
                : !actual;
            if (!matches) {
                blockedRetryKeys.add(key);
                retryConflicts.push(entry.personDocId);
                continue;
            }
            if (expected) previousByKey.set(key, expected);
            else previousByKey.delete(key);
        }
        const completed: SettleUndoEntry[] = [...preserved];
        const failed: ActionCard[] = [];
        const failedEntries: SettleUndoEntry[] = [];
        const errors: string[] = [];
        for (const card of cards) {
            if (blockedRetryKeys.has(`${card.person.docId}|stale`)) continue;
            try {
                await facade.dismissReminder(card.person.docId, "stale", until);
                completed.push({
                    personDocId: card.person.docId,
                    kind: "stale",
                    ...(previousByKey.get(`${card.person.docId}|stale`) ? { previous: previousByKey.get(`${card.person.docId}|stale`) } : {}),
                });
            } catch (error) {
                failed.push(card);
                const previous = previousByKey.get(`${card.person.docId}|stale`);
                failedEntries.push({
                    personDocId: card.person.docId,
                    kind: "stale",
                    ...(previous ? { previous } : {}),
                });
                errors.push(`${card.person.name}：${requestErrorMessage(error)}`);
            }
        }
        if (completed.length > 0) settleUndo = { until, entries: completed };
        if (failed.length > 0) settleRetry = { until, cards: failed, entries: failedEntries };
        if (failed.length === 0 && retryConflicts.length === 0) {
            alMessage = `已把 ${completed.length} 位从未互动的提醒整体暂缓 30 天`;
            alError = "";
        } else {
            const conflictMessage = retryConflicts.length > 0 ? `另有 ${retryConflicts.length} 位在重试前已被修改，已保留现状` : "";
            alMessage = failed.length > 0
                ? `已完成 ${completed.length} 位，${failed.length} 位失败；可重试失败项`
                : `批量暂缓已完成，${conflictMessage}`;
            alError = [...errors, ...retryConflicts.map((docId) => `${docId}：重试前已被其他窗口修改`)].join("；");
        }
    }

    async function settleNeverGroup(): Promise<void> {
        const group = actionGroupsOf(data).find((item) => item.key === "never");
        if (!group || group.cards.length === 0 || alBusy) return;
        alBusy = true;
        alError = "";
        try {
            await settleCards(group.cards, addDaysToToday(30));
            rowMenuKey = "";
            await refresh();
        } catch (error) {
            alError = requestErrorMessage(error);
        } finally {
            alBusy = false;
        }
    }

    async function retrySettle(): Promise<void> {
        const retry = settleRetry;
        if (!retry || alBusy) return;
        const preserved = settleUndo?.entries ?? [];
        alBusy = true;
        alError = "";
        try {
            await settleCards(retry.cards, retry.until, preserved, retry.entries);
            await refresh();
        } catch (error) {
            alError = requestErrorMessage(error);
        } finally {
            alBusy = false;
        }
    }

    async function undoSettle(): Promise<void> {
        if (!settleUndo || alBusy) return;
        const batch = settleUndo;
        alBusy = true;
        alError = "";
        try {
            const current = await facade.loadReminderDismissals();
            const currentByKey = new Map<string, ReminderDismissal>(current.map((entry) => [`${entry.personDocId}|${entry.kind}`, entry]));
            let conflicts = 0;
            let restored = 0;
            for (const entry of batch.entries) {
                const key = `${entry.personDocId}|${entry.kind}`;
                const currentEntry = currentByKey.get(key);
                // 只有本批写入仍在当前位置时才恢复，避免覆盖另一窗口的修改或新增。
                if (!currentEntry || currentEntry.until !== batch.until) {
                    conflicts += 1;
                    continue;
                }
                if (entry.previous) await facade.dismissReminder(entry.personDocId, entry.kind, entry.previous.until);
                else await facade.resumeReminder(entry.personDocId, entry.kind);
                restored += 1;
            }
            settleUndo = null;
            alMessage = conflicts > 0
                ? `已撤销 ${restored} 位；${conflicts} 位已被其他窗口修改，保留现状`
                : `已撤销批量暂缓（${restored} 位）`;
            await refresh();
        } catch (error) {
            alError = requestErrorMessage(error);
        } finally {
            alBusy = false;
        }
    }
    function addDaysToToday(days: number): string {
        const date = new Date();
        date.setDate(date.getDate() + days);
        return toLocalDateKey(date);
    }
    async function runRowAction(action: () => Promise<void>): Promise<void> {
        if (alBusy || !alive) return;
        alBusy = true;
        alError = "";
        try {
            await action();
        } catch (error) {
            if (alive) alError = requestErrorMessage(error);
        } finally {
            if (alive) alBusy = false;
        }
    }

    // 工作台可能跨午夜持续打开或休眠挂机；定期推进时钟依赖，并监听唤醒与窗口可见性，
    // 跨天或长时间挂机返回时自动静默刷新，让生日、行动清单和问候实时更新。
    let clockTick = $state(0);
    const localTodayKey = $derived.by(() => {
        clockTick;
        return toLocalDateKey(new Date());
    });
    let lastRefreshedDate = $state(toLocalToday());
    let lastRefreshedTime = $state(Date.now());

    $effect(() => {
        const onWakeCheck = () => {
            clockTick += 1;
            const currentToday = toLocalToday();
            const elapsed = Date.now() - lastRefreshedTime;
            if (currentToday !== lastRefreshedDate || elapsed > 15 * 60 * 1000) {
                lastRefreshedDate = currentToday;
                lastRefreshedTime = Date.now();
                if (!quickBusy && !fuBusy && !alBusy) {
                    void refresh();
                }
            }
        };

        const unregisterMinute = lvTicker.onMinute("siyuan-contacts-dash", () => {
            clockTick += 1;
        });

        const unregisterDateCross = lvTicker.onDateCross("siyuan-contacts-dash", () => {
            onWakeCheck();
        });

        const onVisibility = () => {
            if (document.visibilityState === "visible") onWakeCheck();
        };
        const onFocus = () => onWakeCheck();

        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("focus", onFocus);

        return () => {
            unregisterMinute();
            unregisterDateCross();
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("focus", onFocus);
        };
    });

    $effect(() => {
        if (localTodayKey !== lastRefreshedDate) {
            lastRefreshedDate = localTodayKey;
            lastRefreshedTime = Date.now();
            void refresh();
        }
    });
    const todayLabel = $derived.by(() => {
        clockTick;
        return new Date().toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "short" });
    });
    const todayBirthdays = $derived.by(() => data?.birthdays?.filter((item) => item.bucket === "today") ?? []);
    const isMobileScreen = $derived(isMobile || lvLaunchpad.isMobileFrontend());
    let workspaceMainWidth = $state(0);
    const railQuickCollapsed = $derived(!isMobileScreen && workspaceMainWidth > 0 && workspaceMainWidth < 620);

    interface UpcomingCelebration {
        id: string;
        person: ContactSummary;
        kind: "birthday" | "anniversary";
        title: string;
        daysUntil: number;
        detail: string;
    }

    /* Mobile Spec v1 专项 4：手机端首页置顶展示临近（≤7 天）生日与纪念日 */
    const upcomingCelebrations = $derived.by(() => {
        if (!data) return [];
        const list: UpcomingCelebration[] = [];

        for (const b of (data.birthdays ?? [])) {
            if (b.projection.daysUntil >= 0 && b.projection.daysUntil <= 7) {
                list.push({
                    id: `bday-${b.person.docId}`,
                    person: b.person,
                    kind: "birthday",
                    title: b.projection.daysUntil === 0 ? "今天生日" : `${b.projection.daysUntil}天后生日`,
                    daysUntil: b.projection.daysUntil,
                    detail: b.projection.daysUntil === 0 ? `今天 ${b.person.name} 过生日 🎂` : `${b.person.name} ${b.projection.daysUntil} 天后过生日（${formatBirthdayDisplay(b.person.birthday, b.person.isLunar, Boolean(b.person.lunarLeap))}）`,
                });
            }
        }

        for (const card of (data.actions ?? [])) {
            for (const r of card.reasons) {
                if (r.kind === "anniversary") {
                    const daysUntil = r.bucket === "today" ? 0 : Number(r.label.match(/(\d+)\s*天后/)?.[1] ?? 7);
                    list.push({
                        id: `anniv-${card.person.docId}-${r.dueDate}`,
                        person: card.person,
                        kind: "anniversary",
                        title: r.bucket === "today" ? "今天纪念日" : `${daysUntil}天后纪念日`,
                        daysUntil,
                        detail: `${card.person.name} · ${r.label}`,
                    });
                }
            }
        }

        return list.sort((a, b) => a.daysUntil - b.daysUntil);
    });

    function remindLaterCelebration(item: UpcomingCelebration) {
        lvLaunchpad.haptic(8);
        lvNotify.card({
            source: "小驴人脉",
            category: "contacts-celebration",
            title: `${item.person.name} 的${item.kind === "birthday" ? "生日" : "纪念日"}临近提醒`,
            message: item.detail,
            level: "info",
            duration: 8000,
            allowMute: true,
            actions: [
                {
                    label: "去祝贺",
                    primary: true,
                    onClick: () => {
                        onOpenDetail(item.person);
                    },
                },
            ],
        } as Parameters<typeof lvNotify.card>[0] & { allowMute?: boolean });
    }

    // C06：会话内撤销——只保留最近一次操作的反向闭包，跨刷新/重启不保留
    let undoAction: { run: () => Promise<void> } | null = $state(null);
    /** FUNC-14：完成跟进撤销条旁的「+ 顺手记互动」目标联系人。 */
    let undoRecordPerson: ContactSummary | null = $state(null);
    function setUndo(message: string, run: () => Promise<void>, person?: ContactSummary | null): void {
        alMessage = message;
        undoAction = { run };
        undoRecordPerson = person ?? null;
    }
    async function runUndo(): Promise<void> {
        const action = undoAction;
        if (!action || alBusy) return;
        alBusy = true;
        alError = "";
        try {
            await action.run();
            undoAction = null;
            undoRecordPerson = null;
            alMessage = "已撤销";
            await refresh();
        } catch (error) {
            alError = requestErrorMessage(error);
        } finally {
            alBusy = false;
        }
    }
    /** FUNC-14：完成跟进后顺手记一笔互动——复用统一速记弹窗，未接线时退回详情互动页签。 */
    function quickRecordAfterFollowUp(): void {
        const person = undoRecordPerson;
        if (!person) return;
        const f = facade as any;
        if (typeof f.openQuickRecordDialog === "function") {
            f.openQuickRecordDialog({
                currentPerson: person,
                people: data?.allPeople ?? [],
                defaultType: "message",
                onSaved: () => { void refresh(); },
            });
            return;
        }
        onOpenDetail(person, "activity");
    }

    async function enrichDashboardAvatars(docIds: (string | undefined)[]) {
        const validIds = [...new Set(docIds.filter((id): id is string => Boolean(id)))];
        if (validIds.length === 0) return;
        try {
            const ialMap = await queryBlocksIal(validIds);
            const map = new Map<string, string>();
            for (const [id, ial] of ialMap) {
                try {
                    const attrs = readMediaAttributesFromIal(ial);
                    const av = attrs["custom-lvct-avatar"] || attrs["icon"];
                    if (av) map.set(id, av);
                } catch {}
            }
            if (map.size > 0 && alive && data) {
                for (const b of (data.birthdays ?? [])) {
                    if (map.has(b.person.docId)) b.person.avatar = map.get(b.person.docId);
                }
                for (const s of (data.stale ?? [])) {
                    if (map.has(s.person.docId)) s.person.avatar = map.get(s.person.docId);
                }
                for (const f of (data.followUps ?? [])) {
                    if (f.person && map.has(f.person.docId)) f.person.avatar = map.get(f.person.docId);
                }
                for (const p of (data.allPeople ?? [])) {
                    if (map.has(p.docId)) p.avatar = map.get(p.docId);
                }
                data = { ...data };
            }
        } catch {}
    }

    async function refresh() {
        const version = ++refreshVersion;
        refreshing = true;
        errorText = "";
        try {
            const occasionsPromise: Promise<{ ok: true; list: OccasionEntity[] } | { ok: false; error: string } | null> = facade.listOccasions
                ? facade.listOccasions()
                    .then((list) => ({ ok: true as const, list: list ?? [] }))
                    .catch((err) => ({ ok: false as const, error: requestErrorMessage(err) }))
                : Promise.resolve(null);
            const loadAllDismissals = (facade as any).loadAllReminderDismissals ?? facade.loadReminderDismissals;
            const dismissalsPromise = typeof loadAllDismissals === "function"
                ? loadAllDismissals.call(facade).catch(() => [] as AnyReminderDismissal[])
                : Promise.resolve([] as AnyReminderDismissal[]);
            const anniversariesPromise = facade.listUpcomingAnniversaries
                ? facade.listUpcomingAnniversaries(90).catch(() => [] as import("../../domain/anniversaries").AnniversaryProjection[])
                : Promise.resolve([] as import("../../domain/anniversaries").AnniversaryProjection[]);
            const [result, dismissalsResult, anniversariesResult] = await Promise.all([
                facade.loadDashboard({
                    birthdayWindowDays: preferences?.birthdayWindowDays,
                    staleThresholdDays: preferences?.staleThresholdDays,
                    reminderGraceDays: preferences?.reminderGraceDays,
                }),
                dismissalsPromise,
                anniversariesPromise,
            ]);
            const occasionsResult = await occasionsPromise;
            if (alive && version === refreshVersion) {
                if (occasionsResult) {
                    if (occasionsResult.ok) {
                        occasions = [...occasionsResult.list].sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
                        occasionsError = "";
                    } else {
                        occasionsError = occasionsResult.error;
                    }
                }
                reminderDismissals = Array.isArray(dismissalsResult) ? dismissalsResult : [];
                upcomingAnniversaries = Array.isArray(anniversariesResult) ? anniversariesResult : [];
                data = result;
                if (result) {
                    const candidateDocs = [
                        ...(result.birthdays ?? []).map((b) => b.person.docId),
                        ...(result.stale ?? []).map((s) => s.person.docId),
                        ...(result.followUps ?? []).map((f) => f.person?.docId),
                        ...(result.allPeople ?? []).map((p) => p.docId),
                    ];
                    void enrichDashboardAvatars(candidateDocs);
                    if (facade.loadAllPreMeetingDossiers) {
                        void facade.loadAllPreMeetingDossiers().then((list) => {
                            if (alive && version === refreshVersion && Array.isArray(list)) {
                                preMeetingDossierCount = list.filter((d) =>
                                    d.taboos.length > 0
                                    || d.normalPreferences.length > 0
                                    || d.pendingPromises.length > 0
                                    || d.topics.length > 0
                                    || (d.openExchanges?.length ?? 0) > 0,
                                ).length;
                            }
                        }).catch(() => {});
                    }
                }
            }
        } catch (error) {
            if (alive && version === refreshVersion) errorText = requestErrorMessage(error);
        } finally {
            if (alive && version === refreshVersion) refreshing = false;
        }
    }

    $effect(() => {
        revision;
        preferences?.birthdayWindowDays;
        preferences?.staleThresholdDays;
        preferences?.reminderGraceDays;
        void refresh();
    });

    function openBirthdayPeople() {
        if (!data) return;
        const itemIds = (data.birthdays ?? [])
            .filter((item) => item.bucket === "today" || item.bucket === "week")
            .map((item) => item.person.itemId);
        if (itemIds.length === 0) {
            onOpenPeople();
            return;
        }
        onOpenPeople({ itemIds, label: "本周生日", sort: "birthday" });
    }

    function openNeverContactedPeople() {
        if (!data) return;
        if (data.neverContactedItemIds.length === 0) {
            onOpenPeople();
            return;
        }
        onOpenPeople({ itemIds: data.neverContactedItemIds, label: "从未互动" });
    }

    let selectedGlanceOffset = $state<number | null>(null);

    const weekGlanceDays = $derived.by(() => {
        if (!data || data.ordinaryScopeUnknown) return [];
        const days = [];
        const base = new Date();
        const dayNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
        for (let offset = 0; offset < 7; offset++) {
            const d = new Date(base.getTime() + offset * 86400000);
            const dateKey = toLocalDateKey(d);
            const bdays = (data.birthdays ?? []).filter((item) => item.projection.daysUntil === offset);
            const fus = (data.followUps ?? []).filter((card) => card.item.dueDate === dateKey && card.item.status === "open");
            days.push({
                offset,
                dateKey,
                dayName: offset === 0 ? "今天" : dayNames[d.getDay()],
                dayNum: d.getDate(),
                birthdays: bdays,
                followUps: fus,
                totalEvents: bdays.length + fus.length,
            });
        }
        return days;
    });

    const selectedGlanceDay = $derived(
        selectedGlanceOffset !== null ? weekGlanceDays.find((d) => d.offset === selectedGlanceOffset) : null
    );

    async function startQuickRecord(person: ContactSummary): Promise<void> {
        if (quickBusy) return;
        if (quickPersonId === person.itemId) return;
        if (quickPersonId && quickNote.trim()) {
            const confirmed = await confirmDialog({
                title: "放弃未记录的备注",
                message: "当前互动备注草稿尚未记录，切换将放弃已输入的内容，确定切换吗？",
                confirmLabel: "放弃并切换",
                cancelLabel: "继续编辑",
                danger: true,
            });
            if (!confirmed) return;
        }
        quickPersonId = person.itemId;
        quickNote = "";
        quickError = "";
        await tick();
        if (alive && quickPersonId === person.itemId) quickInputEl?.focus();
    }

    function handleQuickRecordKeydown(event: KeyboardEvent, person: ContactSummary): void {
        if (isImeComposing(event)) return;
        if (event.key === "Enter") {
            event.preventDefault();
            if (!quickBusy) void recordQuick(person);
        } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (!quickBusy) void cancelQuickRecord();
        }
    }

    async function cancelQuickRecord(): Promise<void> {
        if (quickBusy) return;
        if (quickNote.trim()) {
            const confirmed = await confirmDialog({
                title: "放弃未记录的备注",
                message: "当前互动备注草稿尚未记录，取消将放弃已输入的内容，确定取消吗？",
                confirmLabel: "放弃备注",
                cancelLabel: "继续编辑",
                danger: true,
            });
            if (!confirmed) return;
        }
        quickPersonId = "";
        quickNote = "";
        quickError = "";
    }

    async function recordQuick(person: ContactSummary) {
        if (quickBusy) return;
        quickBusy = true;
        quickError = "";
        quickMessage = "";
        try {
            await facade.recordInteraction(person.docId, quickNote.trim() || undefined);
            quickPersonId = "";
            quickNote = "";
            quickMessage = `已记录与「${person.name}」的互动`;
            await refresh();
        } catch (error) {
            quickError = requestErrorMessage(error);
        } finally {
            quickBusy = false;
        }
    }

    // ---- 待办跟进（F05） ----
    async function runFollowUp(action: () => Promise<void>, message: string) {
        if (fuBusy) return;
        fuBusy = true;
        alError = "";
        alMessage = "";
        try {
            await action();
            alMessage = message;
            await refresh();
        } catch (error) {
            alError = requestErrorMessage(error);
        } finally {
            fuBusy = false;
        }
    }
    const completeFollowUp = (id: string, title: string) => {
        const card = data?.followUps?.find((entry) => entry.item.id === id);
        const person = card?.person
            ?? data?.allPeople?.find((p) => p.docId === (card?.item.personDocId ?? ""))
            ?? null;
        return runFollowUp(async () => {
            /* C06：完成可撤销（待办列表只列 open，恢复即重新打开）；FUNC-14：撤销条旁顺手记互动 */
            rowMenuKey = "";
            await facade.setFollowUpStatus(id, "done");
            setUndo(`已完成「${title}」`, () => facade.setFollowUpStatus(id, "open"), person);
        }, `已完成「${title}」`);
    };
    const skipFollowUp = (id: string, title: string) => runFollowUp(async () => {
        rowMenuKey = "";
        await facade.setFollowUpStatus(id, "cancelled");
        setUndo(`已跳过「${title}」，可在人物详情中重新打开`, () => facade.setFollowUpStatus(id, "open"));
    }, `已跳过「${title}」，可在人物详情中重新打开`);
    const snoozeFollowUp = (
        id: string,
        option: "tomorrow" | "threeDays" | "nextMonday" | "nextMonth" | "custom",
        label: string,
        title: string,
        customDate?: string,
    ) =>
        runFollowUp(async () => {
            /* C06：撤销必须回到跟进原本的真实到期日（从 data.followUps 查回，不能硬编码今天） */
            const originalDueDate = data?.followUps?.find((card) => card.item.id === id)?.item.dueDate ?? toLocalToday();
            await facade.snoozeFollowUp(id, option, option === "custom" ? customDate : undefined);
            setUndo(`已将「${title}」推迟到${label}`, () => facade.snoozeFollowUp(id, "custom", originalDueDate));
        }, `已将「${title}」推迟到${label}`);

    // ---- 今日行动清单（F07） ----
    let alBusy = $state(false);
    let alError = $state("");
    let alMessage = $state("");
    type OverdueRetry = { ids: string[]; today: string; titles: string[] };
    let overdueRetry = $state<OverdueRetry | null>(null);
    const actions: ActionCard[] = $derived.by(() => {
        const today = toLocalDateKey(new Date());
        const cards = pickActions(data);
        const filtered: ActionCard[] = [];
        for (const card of cards) {
            const reasons = card.reasons.filter((reason) => {
                if (reason.kind !== "anniversary") return true;
                const proj = upcomingAnniversaries.find((item) =>
                    item.item.personDocId === card.person.docId
                    && toLocalDateKey(item.nextDate) === reason.dueDate
                    && reason.label.includes(item.item.title));
                if (proj) return !isAnniversaryDismissed(reminderDismissals, card.person.docId, proj.item.id, today);
                return !reminderDismissals.some((entry) =>
                    entry.personDocId === card.person.docId
                    && entry.kind === "anniversary"
                    && (entry.until === "" || entry.until >= today)
                    && Boolean(entry.anniversaryDate) && entry.anniversaryDate === reason.dueDate
                    && (!entry.anniversaryTitle || reason.label.includes(entry.anniversaryTitle)));
            });
            if (reasons.length > 0) filtered.push({ ...card, reasons });
        }
        return filtered;
    });
    const filteredActions: ActionCard[] = $derived.by(() => {
        if (actionFilter === "all") return actions;
        if (actionFilter === "birthday") {
            return actions.filter((c) => c.reasons.some((r) => r.kind === "birthday" || r.kind === "anniversary"));
        }
        if (actionFilter === "followup") {
            return actions.filter((c) => c.reasons.some((r) => r.kind === "followup"));
        }
        return actions.filter((c) => c.reasons.some((r) => r.kind === "stale"));
    });
    const birthdayActionCount = $derived(
        actions.filter((c) => c.reasons.some((r) => r.kind === "birthday" || r.kind === "anniversary")).length,
    );
    const followUpActionCount = $derived(
        actions.filter((c) => c.reasons.some((r) => r.kind === "followup")).length,
    );
    const staleActionCount = $derived(
        actions.filter((c) => c.reasons.some((r) => r.kind === "stale")).length,
    );
    const overdueFollowUpIds: string[] = $derived(actions.flatMap((card: ActionCard) =>
        card.reasons
            .filter((reason) => reason.kind === "followup" && reason.bucket === "overdue" && reason.followUpId)
            .map((reason) => reason.followUpId as string)));
    const overdueCount: number = $derived(overdueFollowUpIds.length);
    const openFollowUpCount = $derived.by(() => {
        const current: DashboardData | null = data;
        return (current?.followUps ?? []).filter((f) => f.item.status === "open").length;
    });
    const pendingTodoCount = $derived(
        openFollowUpCount > 0 ? openFollowUpCount : actions.length,
    );
    const currentMonthInteractionsCount = $derived.by(() => {
        const months = data?.monthlyTrend?.months;
        if (!months || months.length === 0) return 0;
        return months[months.length - 1]?.count ?? 0;
    });
    /** F8：手机快捷卡与「待问候」列表共用同一数据源（久未联系 + 到期跟进） */
    const reachCards = $derived(actions.filter((card) => card.reasons.some((reason) => reason.kind === "stale" || reason.kind === "followup")));
    const reachCount = $derived(reachCards.length);

    /** F1：右栏「最近活动」只取最近 3 场（按日期倒序，已在加载时排序） */
    const recentOccasions = $derived(occasions.slice(0, 3));
    function occasionDay(date: string | undefined): string {
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date ?? ""));
        return match ? match[3] : "--";
    }
    function occasionMonth(date: string | undefined): string {
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date ?? ""));
        return match ? monthShortLabel(Number(match[2])) : "";
    }
    function occasionMeta(occasion: OccasionEntity): string {
        const names = (occasion.attendees ?? []).slice(0, 3).map((item) => item.name).filter(Boolean);
        const total = (occasion.attendees ?? []).length;
        const joined = names.join(text("dashListSeparator", "、"));
        const peopleText = names.length > 0
            ? (total > names.length ? text("dashOccasionPeopleMore", "", { names: joined, total }) : joined)
            : "";
        return [occasion.place, peopleText].filter(Boolean).join(" · ");
    }
    function openNewOccasion(): void {
        occasionsHubOpen = false;
        if (onCreateOccasion) onCreateOccasion();
        else onOpenPeople();
    }

    /** F3：近半年互动折线图几何（纯展示 SVG，月份按钮另起一行保证字号/触达 ≥12px） */
    const trendMonths = $derived((data?.monthlyTrend?.months ?? []).map((m) => ({
        ...m,
        label: monthShortLabelFromKey(m.monthKey) || m.label,
    })));
    const trendSummary = $derived.by(() => {
        const months = trendMonths;
        return {
            current: months.length ? months[months.length - 1].count : 0,
            max: data?.monthlyTrend?.maxCount ?? 0,
            active: months.filter((m) => m.count > 0).length,
        };
    });
    const trendChart = $derived.by(() => {
        const months = trendMonths;
        const max = Math.max(1, data?.monthlyTrend?.maxCount ?? 0);
        const width = 300;
        const height = 118;
        const left = 28;
        const right = 10;
        const topT = 16;
        const bottomT = 10;
        const plotW = width - left - right;
        const plotH = height - topT - bottomT;
        const n = months.length;
        const points = months.map((m, i) => {
            const x = left + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1));
            const y = topT + plotH * (1 - Math.min(1, m.count / max));
            return {
                x: Math.round(x * 10) / 10,
                y: Math.round(y * 10) / 10,
                count: m.count,
                label: m.label,
                monthKey: m.monthKey,
                personDocIds: m.personDocIds,
            };
        });
        const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ");
        const baseY = topT + plotH;
        const areaPath = points.length > 0
            ? `${linePath} L${points[points.length - 1].x} ${baseY} L${points[0].x} ${baseY} Z`
            : "";
        const ticks = [max, Math.round(max / 2), 0].map((value, i) => ({
            value,
            y: Math.round((topT + (plotH * i) / 2) * 10) / 10,
        }));
        return { width, height, left, right, top: topT, bottom: bottomT, plotW, plotH, baseY, points, linePath, areaPath, ticks, max };
    });

    /** F10：统计范围口径写进统计标题旁，不再常驻首屏说明条 */
    const insightsScopeText = $derived.by(() => {
        if (!data) return "";
        return data.excludedSelfDocId
            ? text("dashInsightsScopeSelf", "", { n: data.people })
            : text("dashInsightsScope", "", { n: data.people });
    });
    /** 原「工作空间 / 小驴打卡联动」卡片移到设置页；统计区底部只留一行同步状态与总表入口 */
    const bridgeFootnote = $derived.by(() => {
        if (bridge.state === "ready") {
            return facade.viewPreferences?.syncOccasionsToCheckin
                ? text("dashBridgeFootReadyOn", "")
                : text("dashBridgeFootReadyOff", "");
        }
        if (bridge.state === "pending") return text("dashBridgeFootPending", "");
        if (bridge.state === "failed") return text("dashBridgeFootFailed", "");
        return text("dashBridgeFootMissing", "");
    });

    function openMobileFollowUpList(): void {
        if (data?.people === 0) return;
        actionFilter = followUpActionCount > 0 ? "followup" : "all";
        const el = document.getElementById("lvct-dash-actions-card");
        if (!isMobile && el) {
            el.scrollIntoView({ behavior: "smooth", block: "start" });
            return;
        }
        const pendingIds = reachCards.map((card) => card.person.itemId);
        void onOpenPeople({
            itemIds: pendingIds,
            label: text("dashPendingContactFilter", ""),
            sort: "recent",
        });
    }

    function overdueTitle(id: string): string {
        return actions
            .flatMap((card) => card.reasons)
            .find((reason) => reason.kind === "followup" && reason.followUpId === id)
            ?.label ?? id;
    }

    async function postponeOverdue(ids: readonly string[], today: string): Promise<void> {
        let done = 0;
        const failed: Array<{ id: string; title: string; error: string }> = [];
        for (const id of ids) {
            try {
                await facade.snoozeFollowUp(id, "custom", today);
                done += 1;
            } catch (error) {
                const title = overdueTitle(id);
                failed.push({ id, title, error: requestErrorMessage(error) });
            }
        }
        if (failed.length > 0) {
            overdueRetry = { ids: failed.map((item) => item.id), today, titles: failed.map((item) => item.title) };
            alMessage = text("dashPostponePartial", "", { done, failed: failed.length });
            alError = failed.map((item) => `${item.title}：${item.error}`).join("；");
        } else {
            overdueRetry = null;
            alMessage = `已把 ${done} 条逾期跟进顺延到今天`;
            alError = "";
        }
    }

    async function postponeOverdueToToday() {
        if (alBusy || overdueCount === 0) return;
        alBusy = true;
        alError = "";
        alMessage = "";
        const pad = (value: number) => String(value).padStart(2, "0");
        const now = new Date();
        const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        try {
            await postponeOverdue(overdueFollowUpIds, today);
            await refresh();
        } catch (error) {
            alError = requestErrorMessage(error);
        } finally {
            alBusy = false;
        }
    }

    async function retryOverdue() {
        const retry = overdueRetry;
        if (!retry || alBusy) return;
        alBusy = true;
        alError = "";
        try {
            await postponeOverdue(retry.ids, retry.today);
            await refresh();
        } catch (error) {
            alError = requestErrorMessage(error);
        } finally {
            alBusy = false;
        }
    }

    // ---- 打开工作台时的关注摘要（F08） ----
    let reviewOpen = $state(false);

    // ---- 潜在人脉关联发现（RF-10 / 3.2） ----
    let discoveryOpen = $state(false);
    let discoveryLoading = $state(false);
    let potentialConnections: import("../../domain/connections-discovery").PotentialConnection[] = $state([]);
    let discoveryError = $state("");
    let establishingKey = $state("");

    async function loadPotentialConnections() {
        if (!facade.discoverPotentialConnections) return;
        discoveryLoading = true;
        discoveryError = "";
        try {
            potentialConnections = await facade.discoverPotentialConnections({ minScore: 2, maxResults: 20 });
        } catch (err) {
            potentialConnections = [];
            discoveryError = requestErrorMessage(err);
        } finally {
            discoveryLoading = false;
        }
    }

    async function handleEstablishConnection(pair: import("../../domain/connections-discovery").PotentialConnection) {
        if (!facade.establishPotentialConnection || establishingKey) return;
        establishingKey = pair.id;
        discoveryError = "";
        try {
            await facade.establishPotentialConnection(pair.personA.docId, pair.personB.docId);
            potentialConnections = potentialConnections.filter((p) => p.id !== pair.id);
        } catch (err) {
            discoveryError = `建立关联未完成：${requestErrorMessage(err)}`;
        } finally {
            establishingKey = "";
        }
    }
    let onboardingHiddenThisSession = $state(false);
    let onboardingSaving = $state(false);
    const showQuickStart = $derived(Boolean(
        data
        && data.people === 0
        && !data.ordinaryScopeUnknown
        && !(data.readFailures?.length)
        && !preferences.onboardingDismissed
        && !onboardingHiddenThisSession
    ));
    let onboardingError = $state("");

    async function dismissOnboarding(): Promise<void> {
        if (onboardingSaving) return;
        onboardingSaving = true;
        onboardingError = "";
        try {
            if (onPreferencesChange) {
                await onPreferencesChange({ ...preferences, onboardingDismissed: true });
            }
            onboardingHiddenThisSession = true;
        } catch (error) {
            onboardingError = requestErrorMessage(error);
        } finally {
            onboardingSaving = false;
        }
    }
</script>

<svelte:window onpointerdowncapture={handleGlobalPointerDown} onkeydown={handleGlobalKeydown} />

<div class="lvct-dash" class:lvct-dash--rail-quick-collapsed={railQuickCollapsed} data-rail-quick-collapsed={railQuickCollapsed ? "true" : "false"}>
    {#if errorText}
        <ViewState
            compact
            state="error"
            title={text("dashLoadFailTitle", "")}
            description={errorText}
            onRetry={refresh}
            retrying={refreshing}
            retryLabel={refreshing ? text("dashRefreshingReload", "") : text("dashReload", "")}
        />
    {/if}
    {#if data?.readFailures?.length}
        <StatusNotice
            error
            message={text("dashReadFailure", "", { modules: data.readFailures.map((key) => moduleLabel(key)).join("、") })}
            actionLabel={refreshing ? text("dashRefreshingReload", "") : text("dashReload", "")}
            onAction={refresh}
            actionDisabled={refreshing}
        {i18n} />
    {/if}
    {#if onboardingError}
        <StatusNotice
            error
            message={text("onboardingSaveFailed", "", { msg: onboardingError })}
            actionLabel={text("commonRetry", "")}
            onAction={() => void dismissOnboarding()}
        {i18n} />
    {/if}
    {#if data?.ordinaryScopeUnknown}
        <StatusNotice error message={text("dashSelfUnknown", "")} {i18n} />
    {/if}
    {#if !data && !errorText}
        <div class="lvct-dash__skeleton" aria-busy="true" aria-label={text("dashSkeletonLabel", "")}>
            {#each Array(4) as _, index (index)}<span class="lvct-skeleton"></span>{/each}
            <span class="lvct-skeleton lvct-dash__skeleton-block"></span>
            <span class="lvct-skeleton lvct-dash__skeleton-block"></span>
        </div>
    {:else if data}
        {#if refreshing}<p class="ft__smaller ft__on-surface" role="status" aria-live="polite">{text("dashRefreshingUpdate", "")}</p>{/if}

        <!-- Mobile Spec v1 专项 4：手机端首页置顶横幅（生日/纪念日临近 ≤7天） -->
        {#if isMobileScreen && upcomingCelebrations.length > 0}
            <div class="lvct-dash__celebration-banner">
                <div class="lvct-dash__celebration-main">
                    <span class="lvct-dash__celebration-icon" aria-hidden="true">
                        {#if upcomingCelebrations[0].kind === "birthday"}
                            <Cake size={16} strokeWidth={1.6} />
                        {:else}
                            <Sparkles size={16} strokeWidth={1.6} />
                        {/if}
                    </span>
                    <div class="lvct-dash__celebration-text">
                        <b>{upcomingCelebrations[0].title}</b>
                        <span>{upcomingCelebrations[0].detail}{upcomingCelebrations.length > 1 ? text("dashCelebrationMore", "", { n: upcomingCelebrations.length }) : ""}</span>
                    </div>
                </div>
                <div class="lvct-dash__celebration-actions">
                    <button
                        type="button"
                        class="b3-button b3-button--primary b3-button--small"
                        onclick={() => onOpenDetail(upcomingCelebrations[0].person)}
                    >{text("dashCelebrationCongrats", "")}</button>
                    <button
                        type="button"
                        class="b3-button b3-button--outline b3-button--small"
                        onclick={() => remindLaterCelebration(upcomingCelebrations[0])}
                        title={text("dashCelebrationRemindLaterTitle", "")}
                    ><Bell size={13} strokeWidth={1.6} /> {text("dashCelebrationRemindLater", "")}</button>
                </div>
            </div>
        {/if}

        {#if isMobileScreen || todayBirthdays.length > 0}
        <div class="lvct-dash__welcome">
            {#if isMobileScreen}
                <span class="ft__smaller ft__on-surface">
                    {todayLabel}
                    {#if !data.ordinaryScopeUnknown}
                        {text("dashWelcomeStats", "", { people: data.people, birthdays: data.birthdaysThisWeek, pending: pendingTodoCount })}
                    {/if}
                </span>
            {/if}
            {#if todayBirthdays.length > 0}
                <button class="lvct-dash__birthday-banner" onclick={openBirthdayPeople} aria-label={text("dashBirthdayBannerAria", "")}>
                    <Cake size={16} strokeWidth={1.6} aria-hidden="true" />
                    <span><b>{text("dashBannerToday", "")}</b> · {todayBirthdays.slice(0, 3).map((item) => item.person.name).join(", ")}{todayBirthdays.length > 3 ? text("dashBirthdayMore", "", { n: todayBirthdays.length }) : ""}</span>
                    <span aria-hidden="true">›</span>
                </button>
            {/if}
        </div>
        {/if}
        {#if showQuickStart}
            <QuickStartPanel
                i18n={i18n}
                saving={onboardingSaving}
                onCreate={() => onCreate?.()}
                onImportVCard={() => onImportVCard?.()}
                onImportDocuments={() => onImportDocuments?.()}
                onOpenOrganizations={() => onOpenOrganizations?.()}
                onOpenGraph={() => onOpenGraph()}
                onOpenSettings={() => onOpenSettings?.()}
                onDismiss={() => void dismissOnboarding()}
            />
        {/if}

        <!-- 移动端（<=640px / 手机端模式）首屏顶部收敛 2×2 四高频快捷操作卡；空名册由 QuickStartPanel 承载，不再叠加禁用快捷卡 -->
        {#if !showQuickStart}
        <section class="lvct-dash__mobile-quick-grid" aria-label={text("dashMobileQuickGridAria", "")}>
            <button
                type="button"
                class="lvct-dash__mobile-quick-card"
                onclick={() => (mobileQuickRecordOpen = true)}
                disabled={data.people === 0}
                title={data.people === 0 ? text("dashQuickRecordDisabledEmpty", "") : text("dashQuickRecordHint", "")}
            >
                <span class="lvct-dash__mobile-quick-icon lvct-dash__mobile-quick-icon--accent" aria-hidden="true">
                    <MessageSquare size={16} strokeWidth={1.6} />
                </span>
                <span class="lvct-dash__mobile-quick-body">
                    <b>{text("dashQuickCardRecord", "")}</b>
                    <small>{currentMonthInteractionsCount > 0 ? text("dashQuickCardRecordMonth", "", { n: currentMonthInteractionsCount }) : text("dashQuickCardContacts", "", { n: data.people })}</small>
                </span>
            </button>

            <button
                type="button"
                class="lvct-dash__mobile-quick-card"
                onclick={openMobileFollowUpList}
                disabled={data.ordinaryScopeUnknown || data.people === 0}
                title={data.people === 0 ? text("dashQuickCardReachEmptyFt", "") : undefined}
            >
                <span class="lvct-dash__mobile-quick-icon lvct-dash__mobile-quick-icon--warn" aria-hidden="true">
                    <Bell size={16} strokeWidth={1.6} />
                </span>
                <span class="lvct-dash__mobile-quick-body">
                    <b>{data.people === 0 ? text("dashQuickCardReachEmptyTitle", "") : reachCount > 0 ? text("dashQuickCardReach", "", { n: reachCount }) : text("dashQuickCardReachZero", "")}</b>
                    <small>{data.people === 0 ? text("dashQuickCardReachEmptyFt", "") : data.neverContacted > 0 ? text("dashQuickCardReachFt", "", { n: data.neverContacted }) : text("dashQuickCardReachClear", "")}</small>
                </span>
            </button>

            <button
                type="button"
                class="lvct-dash__mobile-quick-card"
                onclick={() => (preMeetingOpen = true)}
                disabled={!facade.loadAllPreMeetingDossiers}
            >
                <span class="lvct-dash__mobile-quick-icon lvct-dash__mobile-quick-icon--info" aria-hidden="true">
                    <FileText size={16} strokeWidth={1.6} />
                </span>
                <span class="lvct-dash__mobile-quick-body">
                    <b>{text("dashQuickCardPreMeeting", "")}</b>
                    <small>{preMeetingDossierCount !== null ? text("dashPreMeetingDossierCount", "", { n: preMeetingDossierCount }) : text("dashPreMeetingDossierHint", "")}</small>
                </span>
            </button>

            <button
                type="button"
                class="lvct-dash__mobile-quick-card"
                onclick={() => (mobileSearchOpen = true)}
            >
                <span class="lvct-dash__mobile-quick-icon lvct-dash__mobile-quick-icon--neutral" aria-hidden="true">
                    <Search size={16} strokeWidth={1.6} />
                </span>
                <span class="lvct-dash__mobile-quick-body">
                    <b>{text("dashQuickCardSearch", "")}</b>
                    <small>{text("dashQuickCardContacts", "", { n: data.people })}</small>
                </span>
            </button>
        </section>
        {/if}

        <!-- 统一 1px 分割四格指标条（桌面端展示，手机端已合并至问候副标题以压缩首屏） -->
        {#if !isMobileScreen}
        <div class="lvct-dash__stats">
            <button class="lvct-dash__stat lvct-dash__stat--people" onclick={() => onOpenPeople()}>
                <span class="lvct-dash__stat-label">
                    <Users size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>{text("dashStatPeople", "")}</span>
                </span>
                <b>{data.ordinaryScopeUnknown ? "—" : data.people}</b>
                {#if data.neverContacted > 0}<span class="lvct-dash__stat-ft">{text("dashStatPeopleFt", "", { n: data.neverContacted })}</span>{/if}
            </button>
            <button class="lvct-dash__stat lvct-dash__stat--birthdays" onclick={openBirthdayPeople} disabled={data.ordinaryScopeUnknown}
                title={data.ordinaryScopeUnknown ? text("dashStatDisabledSelfHint", "") : undefined}>
                <span class="lvct-dash__stat-label">
                    <Cake size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>{text("dashStatBirthdaysWeek", "")}</span>
                </span>
                <b>{data.ordinaryScopeUnknown ? "—" : data.birthdaysThisWeek}</b>
                {#if data.birthdays.length > data.birthdaysThisWeek}<span class="lvct-dash__stat-ft">{text("dashStatBirthdaysFt", "", { n: data.birthdays.length })}</span>{/if}
            </button>
            <button class="lvct-dash__stat lvct-dash__stat--relations" onclick={() => { actionFilter = "followup"; }}>
                <span class="lvct-dash__stat-label">
                    <Pin size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>{text("dashStatFollowups", "")}</span>
                </span>
                <b>{data.ordinaryScopeUnknown ? "—" : followUpActionCount}</b>
                {#if overdueCount > 0}<span class="lvct-dash__stat-ft">{text("dashStatOverdueFt", "", { n: overdueCount })}</span>{/if}
            </button>
            <button class="lvct-dash__stat lvct-dash__stat--never" onclick={openNeverContactedPeople} disabled={data.ordinaryScopeUnknown}
                title={data.ordinaryScopeUnknown ? text("dashStatDisabledSelfHint", "") : undefined}>
                <span class="lvct-dash__stat-label">
                    <UserX size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>{text("dashStatNever", "")}</span>
                </span>
                <!-- P0：点击打开的是「从未互动」名单（neverContactedItemIds），主数字必须同口径用 neverContacted；久未联系其余人数另作脚注，不再拿 staleTotal 冒充 -->
                <b>{data.ordinaryScopeUnknown ? "—" : data.neverContacted}</b>
                {#if !data.ordinaryScopeUnknown && data.staleTotal > data.neverContacted}
                    <span class="lvct-dash__stat-ft">{text("dashStatNeverFt", "", { n: data.staleTotal - data.neverContacted })}</span>
                {/if}
            </button>
        </div>
        {/if}

        <div class="lvct-dash__workspace-split">
        <div class="lvct-dash__workspace-main" bind:clientWidth={workspaceMainWidth}>
        <div id="lvct-dash-actions-card" class="lvct-home__card lvct-dash__actions">
            <div class="lvct-dash__actions-head">
                <div class="lvct-dash__actions-title">
                    <h3>{text("dashActionsTitle", "")}</h3>
                    <p>{text("dashActionsSub", "")}</p>
                </div>
                <div class="lvct-dash__actions-tools">
                    {#if railQuickCollapsed}
                        <button
                            type="button"
                            class="b3-button b3-button--outline lvct-dash__head-action lvct-dash__rail-quick-trigger"
                            onclick={() => (mobileQuickRecordOpen = true)}
                            title={text("dashQuickRecordHint", "")}
                        >
                            <MessageSquare size={13.5} strokeWidth={1.6} class="lvct-icon-inline" /> {text("we1_railQuickTrigger", "快速记一笔")}
                        </button>
                    {/if}
                    {#if weekGlanceDays.length > 0}
                        <button
                            type="button"
                            class="b3-button b3-button--outline lvct-dash__head-action"
                            aria-expanded={weekGlanceExpanded}
                            onclick={() => (weekGlanceExpanded = !weekGlanceExpanded)}
                        >
                            <Calendar size={13.5} strokeWidth={1.6} class="lvct-icon-inline" /> {text("c3_1254_contacts_c4_018", "本周日程")} {weekGlanceExpanded ? "▴" : "▾"}
                        </button>
                    {/if}
                    {#if overdueCount > 0 && !overdueRetry}
                        <button class="b3-button b3-button--outline lvct-dash__head-action" onclick={postponeOverdueToToday} disabled={alBusy}
                            aria-label={text("dashPostponeOverdue", "", { n: overdueCount })}>
                            {alBusy ? text("dashPostponing", "") : text("dashPostponeOverdueShort", "", { n: overdueCount })}
                        </button>
                    {/if}
                    {#if overdueRetry}
                        <button class="b3-button b3-button--text lvct-dash__head-action" onclick={retryOverdue} disabled={alBusy} title={overdueRetry.titles.join("、")}>
                            {text("dashRetryFailed", "", { n: overdueRetry.ids.length })}
                        </button>
                    {/if}
                    <details class="lvct-dash__more-tools" bind:this={moreToolsEl} bind:open={moreToolsOpen}>
                        <summary class="b3-button b3-button--outline lvct-dash__head-action">{text("dashMoreTools", "")}</summary>
                        <div class="lvct-dash__more-tools-panel" bind:this={moreToolsPanelEl} role="group" aria-label={text("dashMoreToolsAria", "")}>
                            {#if facade.loadAllPreMeetingDossiers}
                                <button
                                    class="b3-button b3-button--outline lvct-dash__head-action lvct-dash__pre-meeting-btn"
                                    onclick={() => { moreToolsOpen = false; preMeetingOpen = true; }}
                                    title={text("dashPreMeetingBtnTitle", "")}
                                >
                                    <Shield size={13} strokeWidth={1.6} class="lvct-icon-inline" /> {text("dashPreMeetingBtn", "")}
                                </button>
                            {/if}
                            {#if facade.loadCoolingRadarSummary}
                                <button
                                    type="button"
                                    class="b3-button b3-button--outline lvct-dash__head-action lvct-dash__cooling-radar-btn"
                                    title={text("dashCoolingRadarBtnTitle", "")}
                                    onclick={() => { moreToolsOpen = false; coolingRadarOpen = true; }}
                                >
                                    <Snowflake size={13} strokeWidth={1.6} class="lvct-icon-inline" /> {text("dashCoolingRadarBtn", "")}
                                </button>
                            {/if}
                            <button
                                type="button"
                                class="b3-button b3-button--outline lvct-dash__head-action"
                                onclick={() => { moreToolsOpen = false; regionExplorerOpen = true; }}
                            >
                                <MapPin size={13} strokeWidth={1.6} class="lvct-icon-inline" /> {text("c3_1254_contacts_c4_019", "城市与地图")}
                            </button>
                            {#if facade.discoverPotentialConnections}
                                <button
                                    class="b3-button b3-button--outline lvct-dash__head-action lvct-dash__discover-btn"
                                    onclick={() => { moreToolsOpen = false; discoveryOpen = true; void loadPotentialConnections(); }}
                                    title={text("dashDiscoverBtnTitle", "")}
                                >
                                    <Sparkles size={13} strokeWidth={1.6} class="lvct-icon-inline" /> {text("dashDiscoverBtn", "")}
                                    {#if potentialConnections.length > 0}
                                        <span class="lvct-chip lvct-chip--tag" style="margin-left: 3px; padding: 0 4px; font-size: 12px;">{potentialConnections.length}</span>
                                    {/if}
                                </button>
                            {/if}
                            <button class="b3-button b3-button--outline lvct-dash__head-action" onclick={() => { moreToolsOpen = false; reviewOpen = true; }}><TrendingUp size={13} strokeWidth={1.6} class="lvct-icon-inline" /> {text("dashReview", "")}</button>
                            {#if facade.loadExchangesSummary}
                                <button
                                    class="b3-button b3-button--outline lvct-dash__head-action lvct-dash__exchanges-btn"
                                    onclick={() => { moreToolsOpen = false; exchangesHubOpen = true; }}
                                    title={text("dashExchangesHubTitle", "")}
                                >
                                    <Gift size={13} strokeWidth={1.6} class="lvct-icon-inline" /> {text("dashExchangesHub", "")}
                                </button>
                            {/if}
                            {#if facade.listUpcomingAnniversaries}
                                <button
                                    class="b3-button b3-button--outline lvct-dash__head-action lvct-dash__anniversaries-btn"
                                    onclick={() => { moreToolsOpen = false; anniversariesHubOpen = true; }}
                                    title={text("dashAnniversariesHubTitle", "")}
                                >
                                    <Sparkles size={13} strokeWidth={1.6} class="lvct-icon-inline" /> {text("dashAnniversariesHub", "")}
                                </button>
                            {/if}
                            {#if facade.listOccasions}
                                <button
                                    class="b3-button b3-button--outline lvct-dash__head-action lvct-dash__occasions-btn"
                                    onclick={() => { moreToolsOpen = false; occasionsHubOpen = true; }}
                                    title={text("dashOccasionsHubTitle", "")}
                                >
                                    <Calendar size={13} strokeWidth={1.6} class="lvct-icon-inline" /> {text("dashOccasionsHub", "")}
                                </button>
                            {/if}
                        </div>
                    </details>
                </div>
            </div>

            <!-- 4 枚轻量筛选胶囊 -->
            <div class="lvct-dash__queue-pills" role="tablist" aria-label="行动队列筛选">
                <button type="button" role="tab" class="b3-chip" class:b3-chip--primary={actionFilter === "all"} aria-selected={actionFilter === "all"} onclick={() => (actionFilter = "all")}>
                    {text("c3_1252_contacts_0248", "全部 (")}{actions.length})
                </button>
                <button type="button" role="tab" class="b3-chip" class:b3-chip--primary={actionFilter === "birthday"} aria-selected={actionFilter === "birthday"} onclick={() => (actionFilter = "birthday")}>
                    {text("c3_1254_contacts_c4_020", "生日 (")}{birthdayActionCount})
                </button>
                <button type="button" role="tab" class="b3-chip" class:b3-chip--primary={actionFilter === "followup"} aria-selected={actionFilter === "followup"} onclick={() => (actionFilter = "followup")}>
                    {text("c3_1254_contacts_c4_021", "待办跟进 (")}{followUpActionCount})
                </button>
                <button type="button" role="tab" class="b3-chip" class:b3-chip--primary={actionFilter === "stale"} aria-selected={actionFilter === "stale"} onclick={() => (actionFilter = "stale")}>
                    {text("c3_1254_contacts_c4_022", "久未联系 (")}{staleActionCount})
                </button>
            </div>

            <!-- 周度 7 天时序滑轨（默认折叠，点击「本周日程 ▾」按需展开） -->
            {#if weekGlanceExpanded && weekGlanceDays.length > 0}
                <div class="lvct-week-glance" role="region" aria-label="本周人脉日程滑轨">
                    <div class="lvct-week-glance__header">
                        <span class="lvct-week-glance__title" style="display: inline-flex; align-items: center;"><Calendar size={14} strokeWidth={1.6} class="lvct-icon-inline" /> {text("c3_1254_contacts_c4_023", "本周日程视窗")}</span>
                        <div class="fn__flex" style="gap: 6px; align-items: center;">
                            {#if facade.createWeeklyDigestDoc}
                                <button
                                    type="button"
                                    class="b3-button b3-button--text b3-button--small lvct-week-glance__digest-btn"
                                    onclick={handleGenerateWeeklyDigest}
                                    disabled={generatingDigest}
                                    title={text("dashDigestBtnTitle", "")}
                                >
                                    <FileText size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {generatingDigest ? text("dashDigestGenerating", "") : text("dashDigestCreate", "")}
                                </button>
                            {/if}
                            {#if selectedGlanceOffset !== null}
                                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (selectedGlanceOffset = null)}>
                                    {text("dashViewAllActions", "")}
                                </button>
                            {/if}
                        </div>
                    </div>
                    <div class="lvct-week-glance__track">
                        {#each weekGlanceDays as day (day.offset)}
                            <button
                                type="button"
                                class="lvct-week-glance__pill"
                                class:lvct-week-glance__pill--today={day.offset === 0}
                                class:lvct-week-glance__pill--active={selectedGlanceOffset === day.offset}
                                class:lvct-week-glance__pill--has-events={day.totalEvents > 0}
                                onclick={() => {
                                    selectedGlanceOffset = selectedGlanceOffset === day.offset ? null : day.offset;
                                }}
                                title={text("dashDayGlanceTip", "", { day: day.dayName, date: day.dateKey, b: day.birthdays.length, f: day.followUps.length })}
                            >
                                <span class="lvct-week-glance__day">{day.dayName}</span>
                                <span class="lvct-week-glance__num">{day.dayNum}</span>
                                <div class="lvct-week-glance__dots">
                                    {#if day.birthdays.length > 0}<span class="lvct-week-glance__dot lvct-week-glance__dot--bday" title="有生日"><Cake size={11} strokeWidth={1.6} /></span>{/if}
                                    {#if day.followUps.length > 0}<span class="lvct-week-glance__dot lvct-week-glance__dot--fu" title="有待办"><Pin size={11} strokeWidth={1.6} /></span>{/if}
                                    {#if day.totalEvents === 0}<span class="lvct-week-glance__dot lvct-week-glance__dot--empty">·</span>{/if}
                                </div>
                            </button>
                        {/each}
                    </div>
                    {#if selectedGlanceDay}
                        <div class="lvct-week-glance__focus-bar fn__flex" style="flex-wrap: wrap; align-items: center; gap: 6px;">
                            <span class="lvct-week-glance__focus-label">
                                <b>{text("dashDayScheduleTitle", "", { day: selectedGlanceDay.dayName, date: selectedGlanceDay.dateKey })}</b>
                                {#if selectedGlanceDay.totalEvents === 0}
                                    {text("dashDayScheduleEmpty", "")}
                                {/if}
                            </span>
                            {#if selectedGlanceDay.totalEvents > 0}
                                {#each selectedGlanceDay.birthdays as b (b.person.itemId)}
                                    <button
                                        type="button"
                                        class="b3-button b3-button--text b3-button--small"
                                        style="padding: 2px 8px; font-size: 12px; border-radius: 6px; background: var(--lv-heat-cool-soft); color: var(--lv-heat-cool); display: inline-flex; align-items: center;"
                                        title={text("viewPersonDetailTip", "", { name: b.person.name })}
                                        onclick={() => onOpenDetail(b.person)}
                                    ><Cake size={11} strokeWidth={1.6} class="lvct-icon-inline" /> {b.person.name}</button>
                                {/each}
                                {#each selectedGlanceDay.followUps as f (f.item.id)}
                                    <button
                                        type="button"
                                        class="b3-button b3-button--text b3-button--small"
                                        style="padding: 2px 8px; font-size: 12px; border-radius: 6px; background: var(--lv-brand-soft); color: var(--lvct-accent-text); display: inline-flex; align-items: center;"
                                        title={f.person ? text("viewPersonDetailTip", "", { name: f.person.name }) : f.item.title || "跟进"}
                                        onclick={() => { if (f.person) onOpenDetail(f.person); }}
                                    ><Pin size={11} strokeWidth={1.6} class="lvct-icon-inline" /> {f.item.title || "保持联系"}{f.person ? `（${f.person.name}）` : ""}</button>
                                {/each}
                            {/if}
                        </div>
                    {/if}
                    {#if digestDocInfo}
                        <div class="lvct-week-glance__digest-notice fn__flex" style="align-items: center; justify-content: space-between; margin-top: 8px; padding: 6px 12px; background: color-mix(in srgb, var(--lvct-accent) 10%, var(--lvct-bg-surface)); border: 1px solid color-mix(in srgb, var(--lvct-accent) 30%, transparent); border-radius: 6px; font-size: 12px;">
                            <span style="color: var(--lvct-text-2);">{text("dashDigestNotice", "", { week: digestDocInfo.weekLabel, hpath: digestDocInfo.hpath })}</span>
                            <div class="fn__flex" style="gap: 6px;">
                                <button
                                    type="button"
                                    class="b3-button b3-button--text b3-button--small"
                                    style="padding: 0 4px; font-size: 12px; color: var(--lvct-accent-text);"
                                    onclick={() => {
                                        facade.openPersonDoc?.(digestDocInfo!.docId);
                                    }}
                                >
                                    {text("detailOpenInMainEditor", "")}
                                </button>
                                <button
                                    type="button"
                                    class="b3-button b3-button--text b3-button--small"
                                    style="padding: 0 4px; font-size: 12px;"
                                    onclick={() => (digestDocInfo = null)}
                                    title={text("detailCloseNotice", "")}
                                >
                                    ✕
                                </button>
                            </div>
                        </div>
                    {/if}
                    {#if digestError}
                        <div class="ft__smaller lvct-text-danger" style="margin-top: 6px; padding: 4px 8px;">{digestError}</div>
                    {/if}
                </div>
            {/if}

            <StatusNotice message={alError ? text("dashOpFailed", "", { msg: alError }) : ""} error {i18n} />
            <StatusNotice
                message={alMessage}
                actionLabel={undoAction ? "撤销" : undefined}
                onAction={undoAction ? runUndo : undefined}
                secondaryActionLabel={undoAction && undoRecordPerson ? text("dashFollowUpQuickRecord", "+ 顺手记互动") : undefined}
                onSecondaryAction={undoAction && undoRecordPerson ? quickRecordAfterFollowUp : undefined}
                onDismiss={() => { alMessage = ""; undoAction = null; undoRecordPerson = null; }}
                {i18n}
            />
            <StatusNotice message={quickError ? text("dashRecordFail", "", { msg: quickError }) : ""} error {i18n} />
            <StatusNotice message={quickMessage} onDismiss={() => (quickMessage = "")} {i18n} />
            {#if data.ordinaryScopeUnknown}
                <ViewState compact state="unconfigured" icon="unconfigured" title={text("dashSelfUnverifiedTitle", "")} description={text("dashSelfUnverifiedDesc", "")} />
            {:else if filteredActions.length === 0}
                    <ViewState compact state="empty" icon="check" title={actionFilter === "all" ? text("dashActionsEmptyTitle", "") : "当前筛选下暂无待办事项"} description={actionFilter === "all" ? text("dashActionsEmptyDesc", "") : "可切换其他筛选胶囊或前往联系人列表。"}>
                    {#if actionFilter !== "all"}
                        <button class="b3-button b3-button--primary" onclick={() => (actionFilter = "all")}>{text("dashViewAllActions", "查看全部行动")}</button>
                    {:else}
                        <button class="b3-button b3-button--primary" onclick={() => onOpenPeople()}>{text("dashBrowsePeople", "")}</button>
                    {/if}
                </ViewState>
            {:else}
                {#snippet actionRow(card: ActionCard)}
                    {@const hasBirthday = card.reasons.some((r) => r.kind === "birthday")}
                    {@const hasAnniversary = card.reasons.some((r) => r.kind === "anniversary")}
                    {@const anniversaryReason = card.reasons.find((r) => r.kind === "anniversary")}
                    {@const topFollowUp = card.reasons.find((r) => r.kind === "followup" && r.followUpId)}
                    <div class="lvct-dash__rowwrap">
                        <div class="lvct-dash__row lvct-dash__action-row">
                            <button type="button" class="lvct-dash__row-main" aria-label={`查看 ${card.person.name} 的详情`} onclick={() => onOpenDetail(card.person)}>
                                <span class="lvct-dash__row-primary">
                                    <span class="lvct-dash__person-avatar" data-group={card.person.group || "未分组"}>
                                        {#if card.person.avatar}
                                            <img loading="lazy" decoding="async" src={resolveAvatarUrl(card.person.avatar)} alt="" class="lvct-avatar-img" />
                                        {:else}
                                            {card.person.name.slice(0, 1)}
                                        {/if}
                                    </span>
                                    <span class="lvct-dash__row-identity">
                                        <b>{card.person.name}</b>
                                        <PersonProfileSummary profile={card.person.profile} compact hideEmpty plain />
                                    </span>
                                </span>
                                <span class="lvct-dash__reasons">
                                    {#each card.reasons as reason (`${reason.kind}|${reason.followUpId ?? ""}|${reason.dueDate ?? ""}|${reason.label}|${reason.anniversaryId ?? ""}`)}
                                        {#if reason === card.reasons[0]}
                                            <span class="lvct-chip lvct-action-chip lvct-action-chip--{reason.bucket}">
                                                {reason.label}
                                            </span>
                                        {:else}
                                            <span class="lvct-dash__reason-rest">{reason.label}</span>
                                        {/if}
                                    {/each}
                                </span>
                            </button>
                            {#if quickPersonId === card.person.itemId}
                                <div class="lvct-dash__quick-form">
                                    <input bind:this={quickInputEl} class="b3-text-field" type="text" aria-label={text("dashQuickNoteLabel", "", { name: card.person.name })} placeholder={text("dashQuickNotePlaceholder", "")} bind:value={quickNote} onkeydown={(event) => handleQuickRecordKeydown(event, card.person)} disabled={quickBusy} />
                                    <button type="button" class="b3-button b3-button--text" onclick={() => void recordQuick(card.person)} disabled={quickBusy}>{quickBusy ? text("dashRecording", "") : text("dashRecord", "")}</button>
                                    <button type="button" class="b3-button b3-button--cancel" onclick={() => void cancelQuickRecord()} disabled={quickBusy}>{text("dashCancel", "")}</button>
                                </div>
                            {:else}
                                <div class="lvct-dash__row-quick-ops">
                                    {#if hasBirthday || hasAnniversary}
                                        <button type="button" class="b3-button b3-button--outline lvct-dash__quick-button" disabled={alBusy}
                                            onclick={() => {
                                                if (hasBirthday) {
                                                    void runRowAction(() => greetBirthdayOrAnniversary(card.person, true));
                                                } else {
                                                    /* 纪念日卡：只打开问候草稿所在的互动页，不零确认直写互动、不触碰生日提醒 */
                                                    onOpenDetail(card.person, "activity");
                                                }
                                            }}>
                                            {hasBirthday ? "已微信问候" : text("annivOpenGreetingDraft", "打开问候")}
                                        </button>
                                    {:else if topFollowUp?.followUpId}
                                        <button type="button" class="b3-button b3-button--outline lvct-dash__quick-button" disabled={fuBusy} onclick={() => completeFollowUp(topFollowUp.followUpId!, topFollowUp.label || card.person.name)}>
                                            {text("dashFuComplete", "完成")}
                                        </button>
                                    {:else}
                                        <button type="button" class="b3-button b3-button--outline lvct-dash__quick-button" disabled={quickBusy} onclick={() => void startQuickRecord(card.person)}>
                                            {text("dashQuickRecord", "记一笔")}
                                        </button>
                                    {/if}
                                    {#if !isNeverCard(card)}
                                        <button type="button" class="b3-button b3-button--text lvct-dash__quick-button" disabled={alBusy || fuBusy}
                                            onclick={() => {
                                                if (topFollowUp?.followUpId) {
                                                    /* P0：真实 +7 天（custom + addDaysToToday(7)），不再借用 nextMonday 提前/错推 */
                                                    void snoozeFollowUp(topFollowUp.followUpId, "custom", "7天后", topFollowUp.label || card.person.name, addDaysToToday(7));
                                                } else if (hasBirthday) {
                                                    void runRowAction(() => dismissBirthdayWeek(card.person));
                                                } else if (hasAnniversary) {
                                                    void runRowAction(() => dismissAnniversaryUntil(card, anniversaryReason, addDaysToToday(7), text("wb2_annivDismiss7dShort", "7天后")));
                                                } else {
                                                    void runRowAction(() => snoozeStale(card.person, 7));
                                                }
                                            }}
                                        >{text("wb2_annivSnooze7", "延后 7 天")}</button>
                                    {/if}
                                </div>
                            {/if}
                            <button
                                type="button"
                                id={`lvct-dash-action-menu-btn-${card.person.docId}`}
                                class="b3-button b3-button--outline lvct-dash__quick-button lvct-dash__quick-button--more"
                                aria-label={text("dashMoreActionsAria", "", { name: card.person.name })}
                                aria-expanded={rowMenuKey === `action:${card.person.docId}`}
                                aria-controls={rowMenuKey === `action:${card.person.docId}` ? `lvct-dash-action-menu-${card.person.docId}` : undefined}
                                data-row-menu-trigger="true"
                                onclick={() => toggleRowMenu(`action:${card.person.docId}`)}
                            >⋯</button>
                        </div>
                        {#if rowMenuKey === `action:${card.person.docId}`}
                            <div id={`lvct-dash-action-menu-${card.person.docId}`} class="lvct-dash__quick-form lvct-dash__rowmenu" role="group" aria-labelledby={`lvct-dash-action-menu-btn-${card.person.docId}`}>
                                {#if isNeverCard(card)}
                                    <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => dismissNeverToday(card.person))}>{text("dashSkipToday", "")}</button>
                                {/if}
                                {#if !isNeverCard(card) && card.reasons.some((reason) => reason.kind === "stale")}
                                    <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => snoozeStale(card.person, 3))}>{text("dashSnooze3Days", "")}</button>
                                    <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => snoozeStale(card.person, 7))}>{text("dashSnooze1Week", "")}</button>
                                    <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => snoozeStale(card.person, 30))}>{text("dashSnooze1Month", "")}</button>
                                {/if}
                                {#if card.reasons.some((reason) => reason.kind === "birthday")}
                                    <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => dismissBirthdayToday(card.person))}>{text("dashDismissTodayRow", "")}</button>
                                    <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => dismissBirthdayWeek(card.person))}>{text("dashDismiss7Days", "")}</button>
                                    <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => dismissBirthday(card.person))}>{text("dashSkipThisYear", "")}</button>
                                    <button class="b3-button b3-button--cancel" disabled={alBusy} onclick={() => runRowAction(() => dismissBirthdayForever(card.person))}>{text("dashDismissForever", "")}</button>
                                {/if}
                                {#if anniversaryReason}
                                    <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => dismissAnniversaryUntil(card, anniversaryReason, addDaysToToday(0), text("wb2_annivDismissTodayLabel", "今天先跳过")))}>{text("dashDismissTodayRow", "")}</button>
                                    <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => dismissAnniversaryUntil(card, anniversaryReason, addDaysToToday(7), text("wb2_annivDismiss7dLabel", "未来 7 天先跳过")))}>{text("dashDismiss7Days", "")}</button>
                                    <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => dismissAnniversaryUntil(card, anniversaryReason, `${new Date().getFullYear()}-12-31`, text("dashSkipThisYear", "")))}>{text("dashSkipThisYear", "")}</button>
                                    <button class="b3-button b3-button--cancel" disabled={alBusy} onclick={() => runRowAction(() => dismissAnniversaryUntil(card, anniversaryReason, "", text("wb2_annivDismissForeverLabel", "不再提醒")))}>{text("dashDismissForever", "")}</button>
                                {/if}
                                {#if card.reasons.some((reason) => reason.kind === "followup")}
                                    {@const fuReason = card.reasons.find((r) => r.kind === "followup" && r.followUpId)}
                                    {#if fuReason?.followUpId}
                                        {@const fuTitle = fuReason.label || card.person.name}
                                        <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => snoozeFollowUp(fuReason.followUpId!, "threeDays", "3天后", fuTitle))}>{text("dashSnooze3Days", "")}</button>
                                        <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => snoozeFollowUp(fuReason.followUpId!, "nextMonday", "下周一", fuTitle))}>{text("dashSnooze1Week", "")}</button>
                                        <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => snoozeFollowUp(fuReason.followUpId!, "nextMonth", "1个月后", fuTitle))}>{text("dashSnooze1Month", "")}</button>
                                        <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => completeFollowUp(fuReason.followUpId!, fuTitle))}>{text("dashCompleteFollowUpNoRemind", "")}</button>
                                        <button class="b3-button b3-button--cancel" disabled={alBusy} onclick={() => runRowAction(() => skipFollowUp(fuReason.followUpId!, fuTitle))}>{text("dashSkipFollowUpNoRemind", "")}</button>
                                    {/if}
                                {/if}
                                <button class="b3-button b3-button--primary" disabled={alBusy} onclick={() => onOpenDetail(card.person, "activity")}>{text("dashRecordInteractionRow", "")}</button>
                                <button class="b3-button b3-button--outline" disabled={alBusy} onclick={() => runRowAction(() => createFollowUpFor(card.person))}>{text("dashCreateFollowUpRow", "")}</button>
                                {#if card.bucket === "stale"}
                                    <button class="b3-button b3-button--cancel" disabled={alBusy} onclick={() => runRowAction(() => dismissStaleReminder(card.person))}>{text("dashDismissForever", "")}</button>
                                {/if}
                            </div>
                        {/if}
                    </div>
                {/snippet}
                {#if actionFilter === "all"}
                    <!-- B01：按原因分组折叠；「从未互动」单独归组且默认折叠，组头计数即展开入口 -->
                    <div class="lvct-dash__groups">
                        {#each actionGroupsOf(data) as group (group.key)}
                            <section class="lvct-dash__group" data-action-group={group.key}>
                                <button
                                    type="button"
                                    id={`lvct-dash-group-btn-${group.key}`}
                                    class="lvct-dash__group-head"
                                    aria-expanded={!isGroupCollapsed(group)}
                                    aria-controls={`lvct-dash-group-content-${group.key}`}
                                    onclick={() => toggleGroup(group)}
                                >
                                    <span class="lvct-dash__group-caret" aria-hidden="true">{isGroupCollapsed(group) ? "▸" : "▾"}</span>
                                    <b>{group.label}</b>
                                    <span class="lvct-dash__group-count">{group.cards.length}</span>
                                </button>
                                {#if group.key === "never" && !isGroupCollapsed(group)}
                                    <div class="lvct-dash__settle">
                                        <button class="b3-button b3-button--outline lvct-dash__quick-button" disabled={alBusy} onclick={settleNeverGroup}>
                                            {text("dashSettleAllNever30", "")}
                                        </button>
                                        {#if settleRetry}
                                            <button class="b3-button b3-button--text lvct-dash__quick-button" disabled={alBusy} onclick={retrySettle}>{text("dashRetryFailedSettle", "", { n: settleRetry.cards.length })}</button>
                                        {/if}
                                        {#if settleUndo}
                                            <button class="b3-button b3-button--text lvct-dash__quick-button" disabled={alBusy} onclick={undoSettle}>{text("dashSettleUndo", "")}</button>
                                        {/if}
                                    </div>
                                {/if}
                                {#if !isGroupCollapsed(group)}
                                    <div id={`lvct-dash-group-content-${group.key}`} role="region" aria-labelledby={`lvct-dash-group-btn-${group.key}`} class="lvct-dash__list">
                                        {#each group.cards as card (card.person.docId)}
                                            {@render actionRow(card)}
                                        {/each}
                                    </div>
                                {/if}
                            </section>
                        {/each}
                    </div>
                {:else}
                    <div class="lvct-dash__list">
                        {#each filteredActions as card (card.person.docId)}
                            {@render actionRow(card)}
                        {/each}
                    </div>
                {/if}
            {/if}
        </div>
        </div><!-- /.lvct-dash__workspace-main -->

        <!-- 右侧静谧栏：常驻「快速记一笔」 + 「最近活动」 + 「历史上的今天」；手机端保留紧凑活动卡 -->
        <aside class="lvct-dash__workspace-rail" aria-label={text("dashWorkspaceRailAria", "")}>
            {#if !isMobileScreen}
                <div class="lvct-home__card lvct-dash__rail-quick" hidden={railQuickCollapsed}>
                    <h3><MessageSquare size={14} strokeWidth={1.6} class="lvct-icon-inline" /> {text("we1_railQuickTrigger", "快速记一笔")}</h3>
                    <QuickRecordComposer
                        mode="compact"
                        multiline={false}
                        people={data?.allPeople ?? []}
                        {i18n}
                        defaultType="message"
                        clearOnSuccess={true}
                        showPersonPicker={true}
                        showDiarySync={false}
                        showFactOption={false}
                        showTemplates={false}
                        inputWrapClass="lvct-dash__rail-input-row"
                        submitLabel={text("dashRecord", "")}
                        onSave={async (payload, ctx) => {
                            const targetDate = payload.date || toLocalDateKey(new Date());
                            const occurredAt = targetDate === toLocalDateKey(new Date())
                                ? Date.now()
                                : new Date(`${targetDate}T12:00:00`).getTime();
                            if (!ctx.interactionRecorded) {
                                await facade.recordInteraction(payload.person.docId, payload.note.trim() || undefined, payload.type, {
                                    occurredAt,
                                    ...(payload.direction ? { direction: payload.direction } : {}),
                                });
                            }
                            let followUpRecorded = ctx.followUpRecorded;
                            if (payload.followUp && !ctx.followUpRecorded) {
                                const key = `${payload.person.docId}|${payload.followUp.dueDate}|${payload.followUp.title}`;
                                if (railFollowUpKey !== key) {
                                    railFollowUpKey = key;
                                    railFollowUpRequestId = newFollowUpRequestId();
                                }
                                try {
                                    await facade.createFollowUp(payload.person.docId, payload.followUp.title, payload.followUp.dueDate, railFollowUpRequestId);
                                    railFollowUpKey = "";
                                    railFollowUpRequestId = "";
                                    followUpRecorded = true;
                                } catch (followUpError) {
                                    return {
                                        ok: false,
                                        interactionRecorded: true,
                                        followUpPendingRetry: true,
                                        errorMessage: text("wd1_followUpFailed", "下次跟进创建失败：{error}", { error: requestErrorMessage(followUpError) }),
                                    };
                                }
                            }
                            return { ok: true, interactionRecorded: true, ...(payload.followUp ? { followUpRecorded } : {}) };
                        }}
                        onSaved={refresh}
                    />
                </div>
            {/if}

            <!-- 批注 1：右栏「快速记一笔」下方补「最近活动」（手机端在行动清单后保留紧凑版） -->
            <section class="lvct-home__card lvct-dash__rail-activities" aria-label={text("dashRecentActivitiesAria", "")} data-testid="dash-recent-activities">
                <div class="lvct-dash__rail-act-head">
                    <h3><Calendar size={14} strokeWidth={1.6} class="lvct-icon-inline" aria-hidden="true" /> {text("dashRecentActivitiesTitle", "")}</h3>
                    {#if occasions.length > 0}
                        <button type="button" class="lvct-dash__link-btn" onclick={() => (occasionsHubOpen = true)}>
                            {text("dashRecentActivitiesAll", "", { n: occasions.length })}
                        </button>
                    {/if}
                </div>
                {#if occasionsError}
                    <p class="lvct-dash__act-note lvct-text-danger" role="status">{text("dashRecentActivitiesLoadFailed", "")}</p>
                {:else if recentOccasions.length === 0}
                    <p class="lvct-dash__act-empty">
                        {text("dashRecentActivitiesEmpty", "")}
                    </p>
                {:else}
                    <ul class="lvct-dash__act-list">
                        {#each recentOccasions as occ (occ.id)}
                            <li class="lvct-dash__act-item">
                                <span class="lvct-dash__act-date" aria-hidden="true">
                                    <b>{occasionDay(occ.date)}</b>
                                    <small>{occasionMonth(occ.date)}</small>
                                </span>
                                <span class="lvct-dash__act-body">
                                    <b>{occ.title}</b>
                                    {#if occasionMeta(occ)}<span class="lvct-dash__act-meta">{occasionMeta(occ)}</span>{/if}
                                </span>
                            </li>
                        {/each}
                    </ul>
                {/if}
                <button type="button" class="b3-button b3-button--outline lvct-dash__act-new" onclick={openNewOccasion}>
                    <Plus size={14} strokeWidth={1.6} class="lvct-icon-inline" aria-hidden="true" /> {text("dashRecordNewOccasion", "")}
                </button>
            </section>

            {#if data.onThisDayMemories && data.onThisDayMemories.length > 0}
                <div class="lvct-home__card lvct-dash__on-this-day" role="region" aria-label="历史上的今天时光胶囊">
                    <div class="lvct-dash__on-this-day-head">
                        <div class="lvct-dash__on-this-day-title">
                            <span class="lvct-dash__on-this-day-icon" aria-hidden="true"><Clock size={14} strokeWidth={1.6} /></span>
                            <b>{text("dashOnThisDayTitle", "")}</b>
                            <span class="ft__smaller ft__on-surface">（{data.onThisDayMemories.length} {text("c3_1254_contacts_c4_024", "条）")}</span>
                        </div>
                    </div>
                    <div class="lvct-dash__on-this-day-list">
                        {#each data.onThisDayMemories as memory (memory.eventId)}
                            <div class="lvct-dash__memory-item">
                                <div class="lvct-dash__memory-badge">
                                    <span class="lvct-dash__memory-years">{memory.yearsAgo} {text("c3_1254_contacts_c4_025", "年前")}</span>
                                    <small class="lvct-dash__memory-date">{memory.localDate}</small>
                                </div>
                                <div class="lvct-dash__memory-main">
                                    <div class="lvct-dash__memory-person">
                                        <button
                                            type="button"
                                            class="b3-button b3-button--text lvct-dash__memory-name"
                                            onclick={() => {
                                                if (memory.person) onOpenDetail(memory.person);
                                                else onOpenPeople({ memberDocIds: [memory.personDocId] });
                                            }}
                                            title={text("dashViewPersonDetail", "")}
                                        >
                                            <User size={13} strokeWidth={1.6} class="lvct-icon-inline" /> {memory.personName}
                                        </button>
                                    </div>
                                    {#if memory.note}
                                        <p class="lvct-dash__memory-note" title={memory.note}>“{memory.note}”</p>
                                    {/if}
                                </div>
                                <div class="lvct-dash__memory-actions">
                                    <button
                                        type="button"
                                        class="b3-button b3-button--small b3-button--outline lvct-dash__memory-copy-btn"
                                        onclick={() => void handleCopyMemory(memory)}
                                        title={text("dashCopyIcebreakerTitle", "")}
                                    >
                                        {#if copiedMemoryId === memory.eventId}
                                            <Check size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("copied", "")}
                                        {:else}
                                            <Copy size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("dashCopyMemory", "")}
                                        {/if}
                                    </button>
                                    <button
                                        type="button"
                                        class="b3-button b3-button--small b3-button--text lvct-dash__memory-icebreak-btn"
                                        onclick={() => {
                                            if (memory.person) onOpenDetail(memory.person, "activity");
                                            else onOpenPeople({ memberDocIds: [memory.personDocId] });
                                        }}
                                        title={text("dashIcebreakerHint", "")}
                                    >
                                        <MessageSquare size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("dashIcebreakerAction", "")}
                                    </button>
                                </div>
                            </div>
                        {/each}
                    </div>
                </div>
            {/if}
        </aside>
        </div><!-- /.lvct-dash__workspace-split -->

        <!-- 批注 2/3 + 小改动：人脉统计默认展开（手机保留紧凑版）；按小驴打卡「回顾 → 分析」重排；工作空间/打卡联动卡移进设置 -->
        <section class="lvct-dash__insights" aria-labelledby="lvct-dash-insights-title" data-testid="dash-insights">
            <header class="lvct-dash__insights-head">
                <div class="lvct-dash__insights-title-wrap">
                    <h3 id="lvct-dash-insights-title" class="lvct-dash__insights-title">
                        <Activity size={15} strokeWidth={1.6} class="lvct-icon-inline" aria-hidden="true" />
                        {text("dashInsightsTitle", "")}
                    </h3>
                    {#if insightsScopeText}
                        <span class="lvct-dash__insights-scope">{insightsScopeText}</span>
                    {/if}
                </div>
                <button
                    type="button"
                    class="lvct-dash__insights-toggle"
                    aria-expanded={statsExpanded}
                    aria-controls="lvct-dash-insights-body"
                    onclick={() => (statsExpanded = !statsExpanded)}
                >
                    {statsExpanded ? text("dashInsightsCollapse", "") : text("dashInsightsExpand", "")}
                    <span aria-hidden="true">{statsExpanded ? "▴" : "▾"}</span>
                </button>
            </header>
            <div id="lvct-dash-insights-body" class="lvct-dash__insights-body" hidden={!statsExpanded}>
                {#if (data.heatDistribution && data.heatDistribution.total > 0) || (data.monthlyTrend && data.monthlyTrend.totalCount > 0) || (data.topRegions && data.topRegions.length > 0)}
                <div class="lvct-dash__insight-grid">
                    {#if data.heatDistribution && data.heatDistribution.total > 0}
                        <section class="lvct-dash__insight-card" aria-labelledby="lvct-dash-temp-title">
                            <div class="lvct-dash__insight-card-head">
                                <h4 id="lvct-dash-temp-title" class="lvct-dash__insight-card-title">
                                    <Flame size={14} strokeWidth={1.6} class="lvct-icon-inline" aria-hidden="true" />
                                    {text("dashTempTitle", "")}
                                </h4>
                                <span class="lvct-dash__insight-muted">{text("dashTempTotal", "", { n: data.heatDistribution.total })}</span>
                            </div>
                            <div class="lvct-dash__temp-bar" role="img" aria-label={text("dashTempBarAria", "")}>
                                {#if data.heatDistribution.hot.count > 0}
                                    <span class="lvct-dash__temp-seg lvct-dash__temp-seg--hot" style={`width: ${data.heatDistribution.hot.percentage}%`} title={text("dashTempSegHotTitle", "", { n: data.heatDistribution.hot.count })}></span>
                                {/if}
                                {#if data.heatDistribution.warm.count > 0}
                                    <span class="lvct-dash__temp-seg lvct-dash__temp-seg--warm" style={`width: ${data.heatDistribution.warm.percentage}%`} title={text("dashTempSegWarmTitle", "", { n: data.heatDistribution.warm.count })}></span>
                                {/if}
                                {#if data.heatDistribution.cool.count > 0}
                                    <span class="lvct-dash__temp-seg lvct-dash__temp-seg--cool" style={`width: ${data.heatDistribution.cool.percentage}%`} title={text("dashTempSegCoolTitle", "", { n: data.heatDistribution.cool.count })}></span>
                                {/if}
                                {#if data.heatDistribution.cold.count > 0}
                                    <span class="lvct-dash__temp-seg lvct-dash__temp-seg--cold" style={`width: ${data.heatDistribution.cold.percentage}%`} title={text("dashTempSegColdTitle", "", { n: data.heatDistribution.cold.count })}></span>
                                {/if}
                                {#if data.heatDistribution.unknown.count > 0}
                                    <span class="lvct-dash__temp-seg lvct-dash__temp-seg--unknown" style={`width: ${data.heatDistribution.unknown.percentage}%`} title={text("dashTempSegUnknownTitle", "", { n: data.heatDistribution.unknown.count })}></span>
                                {/if}
                                {#if data.heatDistribution.paused.count > 0}
                                    <span class="lvct-dash__temp-seg lvct-dash__temp-seg--paused" style={`width: ${data.heatDistribution.paused.percentage}%`} title={text("dashTempSegPausedTitle", "", { n: data.heatDistribution.paused.count })}></span>
                                {/if}
                            </div>
                            <div class="lvct-dash__insight-tiles lvct-dash__insight-tiles--2">
                                {#if data.heatDistribution.hot.count > 0}
                                    <button type="button" class="lvct-dash__temp-tile" onclick={() => openHeatPeople("hot", text("dashTempHot", ""))}>
                                        <span class="lvct-dash__temp-tile-label"><i class="lvct-dash__temp-dot lvct-dash__temp-dot--hot" aria-hidden="true"></i>{text("dashTempHot", "")}</span>
                                        <b>{data.heatDistribution.hot.count}<small>{text("dashUnitPeople", "")}</small></b>
                                    </button>
                                {/if}
                                {#if data.heatDistribution.warm.count > 0}
                                    <button type="button" class="lvct-dash__temp-tile" onclick={() => openHeatPeople("warm", text("dashTempWarm", ""))}>
                                        <span class="lvct-dash__temp-tile-label"><i class="lvct-dash__temp-dot lvct-dash__temp-dot--warm" aria-hidden="true"></i>{text("dashTempWarm", "")}</span>
                                        <b>{data.heatDistribution.warm.count}<small>{text("dashUnitPeople", "")}</small></b>
                                    </button>
                                {/if}
                                {#if data.heatDistribution.cool.count > 0}
                                    <button type="button" class="lvct-dash__temp-tile" onclick={() => openHeatPeople("cool", text("dashTempCool", ""))}>
                                        <span class="lvct-dash__temp-tile-label"><i class="lvct-dash__temp-dot lvct-dash__temp-dot--cool" aria-hidden="true"></i>{text("dashTempCool", "")}</span>
                                        <b>{data.heatDistribution.cool.count}<small>{text("dashUnitPeople", "")}</small></b>
                                    </button>
                                {/if}
                                {#if data.heatDistribution.cold.count > 0}
                                    <button type="button" class="lvct-dash__temp-tile" onclick={() => openHeatPeople("cold", text("dashTempCold", ""))}>
                                        <span class="lvct-dash__temp-tile-label"><i class="lvct-dash__temp-dot lvct-dash__temp-dot--cold" aria-hidden="true"></i>{text("dashTempCold", "")}</span>
                                        <b>{data.heatDistribution.cold.count}<small>{text("dashUnitPeople", "")}</small></b>
                                    </button>
                                {/if}
                                {#if data.heatDistribution.unknown.count > 0}
                                    <button type="button" class="lvct-dash__temp-tile" onclick={() => openHeatPeople("unknown", text("dashTempUnknown", ""))}>
                                        <span class="lvct-dash__temp-tile-label"><i class="lvct-dash__temp-dot lvct-dash__temp-dot--unknown" aria-hidden="true"></i>{text("dashTempUnknown", "")}</span>
                                        <b>{data.heatDistribution.unknown.count}<small>{text("dashUnitPeople", "")}</small></b>
                                    </button>
                                {/if}
                                {#if data.heatDistribution.paused.count > 0}
                                    <button type="button" class="lvct-dash__temp-tile" onclick={() => openHeatPeople("paused", text("dashTempPaused", ""))}>
                                        <span class="lvct-dash__temp-tile-label"><i class="lvct-dash__temp-dot lvct-dash__temp-dot--paused" aria-hidden="true"></i>{text("dashTempPaused", "")}</span>
                                        <b>{data.heatDistribution.paused.count}<small>{text("dashUnitPeople", "")}</small></b>
                                    </button>
                                {/if}
                            </div>
                            <p class="lvct-dash__insight-note">{text("dashTempNote", "")}</p>
                        </section>
                    {/if}

                    {#if data.monthlyTrend && data.monthlyTrend.totalCount > 0}
                        <section class="lvct-dash__insight-card" aria-labelledby="lvct-dash-trend-title">
                            <div class="lvct-dash__insight-card-head">
                                <h4 id="lvct-dash-trend-title" class="lvct-dash__insight-card-title">
                                    <TrendingUp size={14} strokeWidth={1.6} class="lvct-icon-inline" aria-hidden="true" />
                                    {text("dashTrendTitle", "")}
                                </h4>
                                <span class="lvct-dash__insight-muted">{text("dashTrendTotal", "", { n: data.monthlyTrend.totalCount })}</span>
                            </div>
                            <div class="lvct-dash__insight-tiles lvct-dash__insight-tiles--3">
                                <div class="lvct-dash__insight-tile">
                                    <span>{text("dashTrendThisMonth", "")}</span>
                                    <b>{trendSummary.current}<small>{text("dashUnitTimes", "")}</small></b>
                                </div>
                                <div class="lvct-dash__insight-tile">
                                    <span>{text("dashTrendMax", "")}</span>
                                    <b>{trendSummary.max}<small>{text("dashUnitTimes", "")}</small></b>
                                </div>
                                <div class="lvct-dash__insight-tile">
                                    <span>{text("dashTrendActiveMonths", "")}</span>
                                    <b>{trendSummary.active}<small>{text("dashUnitMonths", "")}</small></b>
                                </div>
                            </div>
                            <div class="lvct-dash__trend-chart">
                                <svg viewBox={`0 0 ${trendChart.width} ${trendChart.height}`} role="img" aria-label={text("dashTrendChartAria", "")}>
                                    {#each trendChart.ticks as tick (tick.value + ":" + tick.y)}
                                        <line class="lvct-dash__trend-grid" x1={trendChart.left} y1={tick.y} x2={trendChart.width - trendChart.right} y2={tick.y} />
                                        <text class="lvct-dash__trend-axis" x={trendChart.left - 5} y={tick.y + 4} text-anchor="end">{tick.value}</text>
                                    {/each}
                                    {#if trendChart.areaPath}
                                        <path class="lvct-dash__trend-area" d={trendChart.areaPath} />
                                    {/if}
                                    {#if trendChart.linePath}
                                        <path class="lvct-dash__trend-line" d={trendChart.linePath} />
                                    {/if}
                                    {#each trendChart.points as p (p.monthKey)}
                                        {#if p.count > 0}
                                            <circle class="lvct-dash__trend-dot" cx={p.x} cy={p.y} r="3" />
                                            <text class="lvct-dash__trend-val" x={p.x} y={Math.max(11, p.y - 7)} text-anchor="middle">{p.count}</text>
                                        {/if}
                                    {/each}
                                </svg>
                                <div class="lvct-dash__trend-months" role="group" aria-label={text("dashTrendMonthsAria", "")}>
                                    {#each trendMonths as m (m.monthKey)}
                                        <button
                                            type="button"
                                            class="lvct-dash__trend-month"
                                            title={text("dashTrendMonthTitle", "", { month: m.label, count: m.count, people: m.personDocIds.length })}
                                            onclick={() => openMonthTrendPeople(m.label, m.personDocIds)}
                                        >{m.label}</button>
                                    {/each}
                                </div>
                            </div>
                        </section>
                    {/if}

                    {#if data.topRegions && data.topRegions.length > 0}
                        <section class="lvct-dash__insight-card" aria-labelledby="lvct-dash-city-title">
                            <div class="lvct-dash__insight-card-head">
                                <h4 id="lvct-dash-city-title" class="lvct-dash__insight-card-title">
                                    <MapPin size={14} strokeWidth={1.6} class="lvct-icon-inline" aria-hidden="true" />
                                    {text("dashCityTitle", "")}
                                </h4>
                                <button type="button" class="lvct-dash__link-btn" onclick={() => (regionExplorerOpen = true)}>{text("dashCityOpenMap", "")}</button>
                            </div>
                            <div class="lvct-dash__city-chips">
                                {#each data.topRegions.slice(0, 4) as reg (reg.city)}
                                    {@const isUnknown = reg.city === "未知"}
                                    <button
                                        type="button"
                                        class="lvct-dash__city-chip"
                                        class:lvct-dash__city-chip--unknown={isUnknown}
                                        onclick={() => openRegionPeople(isUnknown ? text("dashCityFillUnknown", "") : reg.city, reg.people.map((p) => p.itemId))}
                                    >
                                        {isUnknown ? text("dashCityUnknown", "") : reg.city} <b>{reg.count}</b>
                                    </button>
                                {/each}
                            </div>
                            <p class="lvct-dash__insight-note">{text("dashCityNote", "", { n: data.people })}</p>
                        </section>
                    {/if}
                </div>
                {/if}

                {#if data.activityHeatmap && data.activityHeatmap.totalEvents > 0}
                    <section class="lvct-dash__heatmap-panel" aria-labelledby="lvct-dash-heatmap-title">
                        <div class="lvct-dash__heatmap-head">
                            <h4 id="lvct-dash-heatmap-title" class="lvct-dash__insight-card-title">
                                <Calendar size={14} strokeWidth={1.6} class="lvct-icon-inline" aria-hidden="true" />
                                {text("dashHeatmapTitle", "")}
                            </h4>
                            <span class="lvct-dash__insight-muted">{data.activityHeatmap.startDate} ~ {data.activityHeatmap.endDate}</span>
                        </div>
                        <p class="lvct-dash__heatmap-desc">{text("dashHeatmapDesc", "")}</p>
                        <ActivityHeatmap
                            data={data.activityHeatmap}
                            {i18n}
                            onSelectDate={async (dateKey) => {
                                const day = data?.activityHeatmap?.weeks.flat().find((d) => d.dateKey === dateKey);
                                const docIds = day?.personDocIds ?? [];
                                if (docIds.length === 0) return;
                                const matched = docIds.length === 1
                                    ? (data?.allPeople ?? []).find((p) => p.docId === docIds[0])
                                    : undefined;
                                await onOpenPeople({
                                    memberDocIds: docIds,
                                    label: text("dashHeatmapDayFilterLabel", "", { date: dateKey }),
                                    ...(matched ? { openDetailPerson: matched, openDetailInitialTab: "activity" as const } : {}),
                                });
                            }}
                        />
                    </section>
                {/if}

                <div class="lvct-dash__insights-foot">
                    <span class="lvct-dash__insights-foot-note">{bridgeFootnote}</span>
                    <button type="button" class="lvct-dash__link-btn" onclick={() => facade.openHostDoc()}>{text("dashOpenHostDocLink", "")}</button>
                </div>
            </div>
        </section>
    {/if}
</div>

{#if reviewOpen}
    <LvctDialog title={text("dash.reviewReportTitle", "")} closeLabel={text("dialog.close", "")} wide onClose={() => (reviewOpen = false)}>
        <LazyContactsLowFreq
            name="review-report"
            loadingTitle={text("reviewLoading", "正在生成报表")}
            props={{
                i18n: facade.i18n,
                buildReport: (range: any) => facade.buildReviewReport(range.from, range.to),
                createDocReport: facade.createReviewReportDoc ? (range: any) => facade.createReviewReportDoc!(range) : undefined,
                onOpenDoc: (docId: string) => {
                    reviewOpen = false;
                    facade.openDoc?.(docId);
                },
                onOpenPeople: (focus: any) => {
                    reviewOpen = false;
                    onOpenPeople(focus);
                },
            }}
        />
    </LvctDialog>
{/if}

{#if regionExplorerOpen && data?.allPeople}
    <LvctDialog title={text("regionExplorerTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (regionExplorerOpen = false)}>
        <LazyContactsLowFreq
            name="region-explorer"
            loadingTitle="正在加载城市人脉…"
            props={{
                contacts: data.allPeople,
                notebookId: facade.settings?.notebookId,
                settings: facade.settings,
                isMobile,
                onLoadPreMeetingDossiers: facade.loadAllPreMeetingDossiers ? () => facade.loadAllPreMeetingDossiers!() : undefined,
                onOpenDetail: (person: ContactSummary) => {
                    regionExplorerOpen = false;
                    onOpenDetail(person);
                },
                i18n,
                onApplyRegionFilter: (region: string) => {
                    regionExplorerOpen = false;
                    const matched = data?.allPeople ? filterPeopleByRegion(data.allPeople, region) : [];
                    onOpenPeople({ itemIds: matched.map((p) => p.itemId), label: `城市 · ${region}` });
                },
                onOpenDoc: (docId: string) => {
                    regionExplorerOpen = false;
                    facade.openDoc?.(docId);
                },
                onClose: () => (regionExplorerOpen = false),
            }}
        />
    </LvctDialog>
{/if}

{#if discoveryOpen}
    <LvctDialog title={text("dashDiscoveryDialogTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (discoveryOpen = false)}>
        <div class="lvct-discovery-panel">
            <p class="ft__smaller ft__on-surface" style="margin-top: 0;">
                {text("dashDiscoveryDesc", "")}
            </p>

            {#if discoveryError}
                <StatusNotice message={discoveryError} error onDismiss={() => (discoveryError = "")} {i18n} />
            {/if}
            {#if discoveryLoading}
                <div style="padding: 24px; text-align: center;" class="ft__smaller ft__on-surface">
                    {text("dashDiscoveryLoading", "")}
                </div>
            {:else if discoveryError && potentialConnections.length === 0}
                <div style="padding: 16px; text-align: center;">
                    <button type="button" class="b3-button b3-button--outline" onclick={() => void loadPotentialConnections()}>
                        {text("commonRetry", "")}
                    </button>
                </div>
            {:else if potentialConnections.length === 0}
                <div style="padding: 24px; text-align: center;" class="ft__smaller ft__on-surface">
                    {text("dashDiscoveryEmpty", "")}
                </div>
            {:else}
                <div class="lvct-discovery-list">
                    {#each potentialConnections as pair (pair.id)}
                        <div class="lvct-discovery-item">
                            <div class="lvct-discovery-pair">
                                <button
                                    type="button"
                                    class="b3-button b3-button--text lvct-discovery-person-btn"
                                    onclick={() => onOpenDetail(pair.personA)}
                                    title={text("viewPersonDetailTip", "", { name: pair.personA.name })}
                                >
                                    <div class="lvct-discovery-avatar">{pair.personA.name.slice(0, 1)}</div>
                                    <b>{pair.personA.name}</b>
                                </button>
                                <span class="lvct-discovery-arrow">↔</span>
                                <button
                                    type="button"
                                    class="b3-button b3-button--text lvct-discovery-person-btn"
                                    onclick={() => onOpenDetail(pair.personB)}
                                    title={text("viewPersonDetailTip", "", { name: pair.personB.name })}
                                >
                                    <div class="lvct-discovery-avatar">{pair.personB.name.slice(0, 1)}</div>
                                    <b>{pair.personB.name}</b>
                                </button>
                            </div>
                            <div class="lvct-discovery-reasons">
                                {#each pair.reasons as reason, i (reason + ":" + i)}
                                    <span class="lvct-chip lvct-chip--tag">{reason}</span>
                                {/each}
                            </div>
                            <div class="lvct-discovery-actions" style="display: flex; gap: 6px; align-items: center;">
                                <button
                                    type="button"
                                    class="b3-button b3-button--outline b3-button--small"
                                    onclick={() => {
                                        discoveryOpen = false;
                                        onOpenPeople({ itemIds: [pair.personA.itemId, pair.personB.itemId], label: text("dashPotentialConnectionLabel", "", { nameA: pair.personA.name, nameB: pair.personB.name }) });
                                    }}
                                    title={text("dashRosterCompareTip", "")}
                                >{text("dashRosterCompareBtn", "")}</button>
                                <button
                                    type="button"
                                    class="b3-button b3-button--primary"
                                    style="font-size: 12px; padding: 4px 10px;"
                                    disabled={Boolean(establishingKey)}
                                    onclick={() => handleEstablishConnection(pair)}
                                >
                                    {#if establishingKey === pair.id}{text("establishingConnection", "")}{:else}{text("establishConnectionBtn", "")}{/if}
                                </button>
                            </div>
                        </div>
                    {/each}
                </div>
            {/if}
        </div>
    </LvctDialog>
{/if}

{#if exchangesHubOpen}
    <LvctDialog title={text("dashExchangesHubDialogTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (exchangesHubOpen = false)}>
        <LazyContactsLowFreq
            name="exchanges-hub"
            loadingTitle="正在加载人情往来账本…"
            props={{
                facade, i18n,
                onClose: () => (exchangesHubOpen = false),
                onOpenPerson: async (docId: string) => {
                    exchangesHubOpen = false;
                    const matched = (data?.allPeople ?? []).find((p) => p.docId === docId);
                    await onOpenPeople({ memberDocIds: [docId], label: matched?.name ?? "指定联系人", ...(matched ? { openDetailPerson: matched } : {}) });
                },
            }}
        />
    </LvctDialog>
{/if}

{#if preMeetingOpen}
    <LvctDialog title={text("dashPreMeetingDialogTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (preMeetingOpen = false)}>
        <LazyContactsLowFreq
            name="pre-meeting-hub"
            loadingTitle="正在加载会前速查…"
            props={{
                facade, i18n,
                onClose: () => (preMeetingOpen = false),
                onOpenPerson: async (docId: string) => {
                    preMeetingOpen = false;
                    const matched = (data?.allPeople ?? []).find((p) => p.docId === docId);
                    await onOpenPeople({ memberDocIds: [docId], label: matched?.name ?? "会前速查联系人", ...(matched ? { openDetailPerson: matched } : {}) });
                },
            }}
        />
    </LvctDialog>
{/if}

{#if coolingRadarOpen}
    <LvctDialog title={text("dashCoolingRadarDialogTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (coolingRadarOpen = false)}>
        <LazyContactsLowFreq
            name="cooling-radar"
            loadingTitle="正在加载降温预警…"
            props={{
                facade, i18n,
                onClose: () => (coolingRadarOpen = false),
                onOpenPerson: async (docId: string) => {
                    coolingRadarOpen = false;
                    const matched = (data?.allPeople ?? []).find((p) => p.docId === docId);
                    await onOpenPeople({ memberDocIds: [docId], label: matched?.name ?? "降温预警联系人", ...(matched ? { openDetailPerson: matched } : {}) });
                },
            }}
        />
    </LvctDialog>
{/if}

{#if anniversariesHubOpen}
    <LvctDialog title={text("dashAnniversariesDialogTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (anniversariesHubOpen = false)}>
        <LazyContactsLowFreq
            name="anniversaries-hub"
            loadingTitle={text("annivLoading", "正在读取全库重要纪念日与周年里程碑…")}
            props={{
                facade,
                people: data?.allPeople ?? [],
                i18n,
                onClose: () => (anniversariesHubOpen = false),
                onOpenPerson: async (docId: string) => {
                    anniversariesHubOpen = false;
                    const matched = (data?.allPeople ?? []).find((p) => p.docId === docId);
                    await onOpenPeople({ memberDocIds: [docId], label: matched?.name ?? "纪念日联系人", ...(matched ? { openDetailPerson: matched } : {}) });
                },
                onLogInteraction: async (person: ContactSummary, defaultNote?: string) => {
                    anniversariesHubOpen = false;
                    const f = facade as any;
                    /* 纪念日中心「记一笔」打开预填草稿的统一速记弹窗，不再零确认直写 */
                    if (typeof f.openQuickRecordDialog === "function") {
                        f.openQuickRecordDialog({
                            currentPerson: person,
                            people: data?.allPeople ?? [],
                            defaultNote: defaultNote ?? "",
                            defaultType: "message",
                            onSaved: () => { void refresh(); },
                        });
                        return;
                    }
                    onOpenDetail(person, "activity");
                },
            }}
        />
    </LvctDialog>
{/if}

{#if mobileQuickRecordOpen}
    <LvctDialog title={text("dashQuickCardRecord", "")} closeLabel={text("dialog.close", "")} onClose={() => (mobileQuickRecordOpen = false)}>
        <MobileQuickRecordModal
            {facade}
            {i18n}
            people={data?.allPeople ?? []}
            onSaved={refresh}
            onClose={() => (mobileQuickRecordOpen = false)}
        />
    </LvctDialog>
{/if}

{#if mobileSearchOpen}
    <LvctDialog title={text("dashQuickCardSearch", "")} closeLabel={text("dialog.close", "")} beforeClose={() => Promise.resolve(true)} initialFocusSelector=".lvct-mobile-search input" allowTouchInputFocus onClose={() => (mobileSearchOpen = false)}>
        <MobileGlobalSearchModal
            {facade}
            {i18n}
            people={data?.allPeople ?? []}
            onOpenPerson={(person) => onOpenDetail(person)}
            onOpenPersonActivity={(person) => onOpenDetail(person, "activity")}
            onOpenOrg={() => onOpenOrganizations?.()}
            onClose={() => (mobileSearchOpen = false)}
        />
    </LvctDialog>
{/if}

{#if occasionsHubOpen}
    <LvctDialog title={text("occasionsHubDialogTitle", "")} wide beforeClose={() => Promise.resolve(true)} onClose={() => (occasionsHubOpen = false)}>
        <LazyContactsLowFreq
            name="occasions-hub"
            loadingTitle="正在加载人情活动…"
            props={{
                people: data?.allPeople ?? [],
                onListOccasions: facade.listOccasions ? () => facade.listOccasions!() : undefined,
                onDeleteOccasion: facade.deleteOccasion ? (id: string) => facade.deleteOccasion!(id) : undefined,
                onOpenOccasionDialog: () => {
                    occasionsHubOpen = false;
                    if (onCreateOccasion) onCreateOccasion();
                    else onOpenPeople();
                },
                onOpenPerson: async (docId: string) => {
                    occasionsHubOpen = false;
                    const matched = (data?.allPeople ?? []).find((p) => p.docId === docId);
                    await onOpenPeople({ memberDocIds: [docId], label: matched?.name ?? text("dashOccasionDesignatedAttendee", ""), ...(matched ? { openDetailPerson: matched } : {}) });
                },
                onOpenPeople: (filter: any) => {
                    occasionsHubOpen = false;
                    onOpenPeople({ ...filter, label: filter.label ?? text("dashOccasionParticipantsFilter", "") });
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
