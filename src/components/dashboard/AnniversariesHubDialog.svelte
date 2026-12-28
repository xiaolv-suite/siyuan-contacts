<script lang="ts">
    import type { ContactsPluginFacade } from "../../types";
    import type { ContactSummary } from "../../domain/person.ts";
    import {
        type AnniversaryCategory,
        type AnniversaryProjection,
        ANNIVERSARY_CATEGORY_LABELS,
    } from "../../domain/anniversaries.ts";
    import {
        generateAnniversaryGreeting,
        filterAnniversaryMilestones,
        type MilestoneWindowFilter,
        type AnniversaryHubItem,
    } from "../../domain/anniversary-milestones.ts";
    import { toLocalDateKey } from "../../domain/interactions.ts";
    import { isAnniversaryDismissed, type AnyReminderDismissal } from "../../domain/reminder-dismissals.ts";
    import { translateText } from "../../domain/translation.ts";
    import { copyPlainText } from "../../shared/clipboard.ts";
    import { resolveAvatarUrl } from "../../shared/avatar-processor.ts";
    import { requestErrorMessage } from "../../shared/error-presenter.ts";
    import ViewState from "../ViewState.svelte";
    import LazyContactsLowFreq from "../LazyContactsLowFreq.svelte";
    import { onDestroy } from "svelte";
    import {
        Search,
        Copy,
        Check,
        ExternalLink,
        MessageSquarePlus,
        Sparkles,
        Bell,
        Handshake,
        Heart,
        Briefcase,
        Award,
        Calendar,
        PartyPopper,
    } from "@lucide/svelte";

    let {
        facade,
        people = [],
        onClose,
        onOpenPerson,
        onLogInteraction,
        i18n,
    }: {
        facade: ContactsPluginFacade;
        people?: readonly ContactSummary[];
        onClose: () => void;
        onOpenPerson: (docId: string) => void;
        onLogInteraction?: (person: ContactSummary, noteText?: string) => void;
        i18n?: Readonly<Record<string, string>>;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let alive = true;
    let loading = $state(true);
    let loadError = $state("");
    let loadVersion = $state(0);
    let syncError = $state("");
    let syncSettingsOpen = $state(false);
    let rawProjections = $state<AnniversaryProjection[]>([]);
    let dismissals = $state<AnyReminderDismissal[]>([]);
    let dismissNotice = $state("");
    let lastDismissed = $state<{ personDocId: string; anniversaryId: string; previous?: AnyReminderDismissal } | null>(null);
    let searchQuery = $state("");
    let windowFilter = $state<MilestoneWindowFilter>("all");
    let categoryFilter = $state<AnniversaryCategory | "all">("all");
    let copiedItemId = $state<string | null>(null);
    let copiedTimer: ReturnType<typeof setTimeout> | null = null;
    let copyErrorId = $state<string | null>(null);
    let copyErrorTimer: ReturnType<typeof setTimeout> | null = null;
    let syncedItemId = $state<string | null>(null);
    let syncedTimer: ReturnType<typeof setTimeout> | null = null;

    async function loadAnniversaries(): Promise<void> {
        if (!facade.listUpcomingAnniversaries) {
            loading = false;
            return;
        }
        loading = true;
        loadError = "";
        try {
            const loadAllDismissals = (facade as any).loadAllReminderDismissals ?? facade.loadReminderDismissals;
            const [res, dismissalList] = await Promise.all([
                facade.listUpcomingAnniversaries(90),
                typeof loadAllDismissals === "function"
                    ? loadAllDismissals.call(facade).catch(() => [] as AnyReminderDismissal[])
                    : Promise.resolve([] as AnyReminderDismissal[]),
            ]);
            if (alive) {
                rawProjections = res || [];
                dismissals = Array.isArray(dismissalList) ? dismissalList : [];
            }
        } catch (err) {
            if (alive) {
                rawProjections = [];
                loadError = requestErrorMessage(err);
            }
        } finally {
            if (alive) loading = false;
        }
    }

    $effect(() => {
        loadVersion;
        void loadAnniversaries();
    });

    onDestroy(() => {
        alive = false;
        if (copiedTimer) {
            clearTimeout(copiedTimer);
            copiedTimer = null;
        }
        if (copyErrorTimer) {
            clearTimeout(copyErrorTimer);
            copyErrorTimer = null;
        }
        if (syncedTimer) {
            clearTimeout(syncedTimer);
            syncedTimer = null;
        }
    });

    const peopleByDocId = $derived(new Map(people.map((p) => [p.docId, p])));

    const allHubItems = $derived.by(() => {
        const items: AnniversaryHubItem[] = [];
        const todayKey = toLocalDateKey(new Date());
        for (const proj of rawProjections) {
            if (isAnniversaryDismissed(dismissals, proj.item.personDocId, proj.item.id, todayKey)) continue;
            const p = peopleByDocId.get(proj.item.personDocId);
            const personName = p?.name || "好友";
            const greeting = generateAnniversaryGreeting(
                proj.item.category,
                personName,
                proj.yearsCount,
                proj.item.title,
            );
            items.push({
                id: proj.item.id,
                personDocId: proj.item.personDocId,
                personName,
                group: p?.group,
                anniversary: proj.item,
                category: proj.item.category,
                title: proj.item.title,
                daysUntil: proj.daysUntil,
                yearsCount: proj.yearsCount,
                displayDate: proj.displayDate,
                nextDateKey: toLocalDateKey(proj.nextDate),
                isToday: proj.daysUntil === 0,
                congratulatoryText: greeting,
            });
        }
        return items.sort((a, b) => a.daysUntil - b.daysUntil);
    });

    const filteredItems = $derived(
        filterAnniversaryMilestones(allHubItems, searchQuery, categoryFilter, windowFilter)
    );

    const todayCount = $derived(allHubItems.filter((i) => i.isToday).length);
    const weekCount = $derived(allHubItems.filter((i) => i.daysUntil <= 7).length);
    const milestoneCount = $derived(allHubItems.filter((i) => (i.yearsCount ?? 0) > 0).length);

    async function handleCopyGreeting(item: AnniversaryHubItem) {
        try {
            await copyPlainText(item.congratulatoryText);
            copiedItemId = item.id;
            copyErrorId = null;
            if (copiedTimer) clearTimeout(copiedTimer);
            copiedTimer = setTimeout(() => {
                copiedItemId = null;
            }, 2000);
        } catch (err) {
            console.warn("[LvContacts] 复制周年寄语失败", err);
            copyErrorId = item.id;
            copiedItemId = null;
            if (copyErrorTimer) clearTimeout(copyErrorTimer);
            copyErrorTimer = setTimeout(() => {
                copyErrorId = null;
            }, 2000);
        }
    }

    async function handleSyncToHome(item: AnniversaryHubItem) {
        if (!facade.syncAnniversariesToHome) return;
        syncError = "";
        try {
            const ok = await facade.syncAnniversariesToHome(item.title, item.nextDateKey);
            if (ok && alive) {
                syncedItemId = item.id;
                if (syncedTimer) clearTimeout(syncedTimer);
                syncedTimer = setTimeout(() => {
                    if (alive) syncedItemId = null;
                }, 2000);
            } else if (alive && !ok) {
                syncError = text("annivSyncFailed", "同步到管家日程失败，请稍后重试。");
            }
        } catch (err) {
            console.warn("[LvContacts] 同步到管家日程失败", err);
            if (alive) syncError = `${text("annivSyncFailed", "同步到管家日程失败，请稍后重试。")} ${requestErrorMessage(err)}`;
        }
    }

    function handleLog(item: AnniversaryHubItem) {
        const person = peopleByDocId.get(item.personDocId);
        if (!person) return;
        const defaultNote = `【${item.title}${item.yearsCount ? `第 ${item.yearsCount} 周年` : ""}】${item.congratulatoryText}`;
        if (onLogInteraction) {
            onLogInteraction(person, defaultNote);
        } else {
            onOpenPerson(item.personDocId);
        }
    }

    function addDays(days: number): string {
        const d = new Date();
        d.setDate(d.getDate() + days);
        return toLocalDateKey(d);
    }

    async function handleDismiss(item: AnniversaryHubItem, until: string, label: string): Promise<void> {
        const previous = dismissals.find((entry) => entry.personDocId === item.personDocId && entry.kind === "anniversary" && entry.anniversaryId === item.id);
        const previousAnniversary = previous && previous.kind === "anniversary" ? previous : undefined;
        const f = facade as any;
        try {
            if (typeof f.dismissAnniversaryReminder === "function") {
                await f.dismissAnniversaryReminder(item.personDocId, item.id, until, item.title, item.nextDateKey);
            } else {
                await f.dismissReminder(item.personDocId, "anniversary", until, item.id, item.title, item.nextDateKey);
            }
            if (!alive) return;
            dismissals = [
                ...dismissals.filter((entry) => !(entry.personDocId === item.personDocId && entry.kind === "anniversary" && entry.anniversaryId === item.id)),
                { personDocId: item.personDocId, kind: "anniversary", until, anniversaryId: item.id, anniversaryTitle: item.title, anniversaryDate: item.nextDateKey },
            ];
            lastDismissed = { personDocId: item.personDocId, anniversaryId: item.id, previous: previousAnniversary };
            dismissNotice = text("wb2_annivDismissed", "已{label}「{name}」的纪念日提醒", { label, name: item.personName });
        } catch (err) {
            if (alive) dismissNotice = `${text("wb2_annivDismissFailed", "纪念日提醒暂缓失败：")}${requestErrorMessage(err)}`;
        }
    }

    async function undoDismiss(): Promise<void> {
        const last = lastDismissed;
        if (!last) return;
        const f = facade as any;
        try {
            if (last.previous && last.previous.kind === "anniversary") {
                if (typeof f.dismissAnniversaryReminder === "function") {
                    await f.dismissAnniversaryReminder(last.personDocId, last.anniversaryId, last.previous.until, last.previous.anniversaryTitle, last.previous.anniversaryDate);
                } else {
                    await f.dismissReminder(last.personDocId, "anniversary", last.previous.until, last.anniversaryId, last.previous.anniversaryTitle, last.previous.anniversaryDate);
                }
            } else if (typeof f.resumeAnniversaryReminder === "function") {
                await f.resumeAnniversaryReminder(last.personDocId, last.anniversaryId);
            } else {
                await f.resumeReminder(last.personDocId, "anniversary", last.anniversaryId);
            }
            if (!alive) return;
            dismissals = dismissals.filter((entry) => !(entry.personDocId === last.personDocId && entry.kind === "anniversary" && entry.anniversaryId === last.anniversaryId));
            lastDismissed = null;
            dismissNotice = text("wb2_annivDismissUndone", "已恢复该纪念日提醒");
        } catch (err) {
            if (alive) dismissNotice = `${text("wb2_annivDismissFailed", "纪念日提醒暂缓失败：")}${requestErrorMessage(err)}`;
        }
    }

    const ANNIVERSARY_CATEGORY_ICONS = {
        acquaintance: Handshake,
        wedding: Heart,
        work: Briefcase,
        memorial: Award,
        other: Calendar,
    } as const;

    function getCategoryIcon(cat: AnniversaryCategory) {
        return ANNIVERSARY_CATEGORY_ICONS[cat] ?? Calendar;
    }
</script>

<div class="lvct-anniv-hub">
    <!-- 第五波 E1：低频「同步与提醒」3 卡默认折叠为 1 行状态条，点击展开完整同步设置 -->
    <div class="anniv-sync-shell">
        <div class="anniv-sync-bar">
            <span class="anniv-sync-bar__summary">
                <Bell size={13} strokeWidth={1.7} class="lvct-icon-inline" aria-hidden="true" />
                {text("we1_annivSyncBarSummary", "打卡同步 / 管家同步 / 日历导出（按需开启）")}
            </span>
            <button
                type="button"
                class="b3-button b3-button--outline b3-button--small anniv-sync-settings-toggle"
                style="min-height: 44px;"
                aria-expanded={syncSettingsOpen}
                aria-controls="anniv-sync-settings-panel"
                onclick={() => (syncSettingsOpen = !syncSettingsOpen)}
            >
                {syncSettingsOpen ? text("we1_annivSyncSettingsCollapse", "收起同步设置 ▴") : text("we1_annivSyncSettingsExpand", "同步设置 ▾")}
            </button>
        </div>
        {#if syncSettingsOpen}
            <div id="anniv-sync-settings-panel" class="anniv-sync-panel">
                <LazyContactsLowFreq
                    name="sync-reminders"
                    loadingTitle={text("syncRemindersLoading", "正在加载同步与提醒…")}
                    props={{ facade, i18n }}
                />
            </div>
        {/if}
    </div>

    <!-- 顶部指标概览：4 个等宽 KPI 压成单行紧凑条 -->
    <div class="anniv-metrics-bar">
        <div class="metric-card">
            <span class="metric-title">{text("annivTotalUpcoming", "近期纪念日总数")}</span>
            <span class="metric-number ft__primary">{allHubItems.length}</span>
        </div>
        <div class="metric-card" class:metric-card--highlight={todayCount > 0}>
            <span class="metric-title">{text("annivTodayCount", "今日正值纪念日")}</span>
            <span class="metric-number {todayCount > 0 ? 'ft__error' : ''}">{todayCount}</span>
        </div>
        <div class="metric-card">
            <span class="metric-title">{text("annivWeekCount", "本周 7 天内临近")}</span>
            <span class="metric-number ft__warning">{weekCount}</span>
        </div>
        <div class="metric-card">
            <span class="metric-title">{text("annivMilestoneCount", "满整周年里程碑")}</span>
            <span class="metric-number ft__success">{milestoneCount}</span>
        </div>
    </div>

    <!-- 工具与筛选栏 -->
    <div class="anniv-toolbar">
        <div class="search-input-box">
            <span class="search-icon"><Search size={14} /></span>
            <input
                class="b3-text-field fn__block"
                type="search"
                bind:value={searchQuery}
                placeholder={text("annivSearchPlaceholder", "搜索联系人姓名、纪念日名称或分类…")}
            />
        </div>

        <div class="filter-controls">
            <!-- 时间窗口快速切换 -->
            <div class="filter-pills">
                <button
                    type="button"
                    class="filter-pill {windowFilter === 'all' ? 'is-active' : ''}"
                    onclick={() => windowFilter = 'all'}
                >
                    {text("annivFilterAllWindow", "全部 (90天)")}
                </button>
                <button
                    type="button"
                    class="filter-pill {windowFilter === 'today' ? 'is-active' : ''}"
                    onclick={() => windowFilter = 'today'}
                >
                    {text("annivFilterToday", "今天")}
                </button>
                <button
                    type="button"
                    class="filter-pill {windowFilter === 'week' ? 'is-active' : ''}"
                    onclick={() => windowFilter = 'week'}
                >
                    {text("annivFilterWeek", "7天内")}
                </button>
                <button
                    type="button"
                    class="filter-pill {windowFilter === 'month' ? 'is-active' : ''}"
                    onclick={() => windowFilter = 'month'}
                >
                    {text("annivFilterMonth", "30天内")}
                </button>
            </div>

            <!-- 分类选择下拉 -->
            <select
                class="b3-select font-size-12 anniv-category-select"
                bind:value={categoryFilter}
                aria-label={text("annivCategorySelect", "按分类筛选")}
            >
                <option value="all">{text("annivAllCategories", "全部分类")}</option>
                <option value="acquaintance">{ANNIVERSARY_CATEGORY_LABELS.acquaintance.label}</option>
                <option value="wedding">{ANNIVERSARY_CATEGORY_LABELS.wedding.label}</option>
                <option value="work">{ANNIVERSARY_CATEGORY_LABELS.work.label}</option>
                <option value="memorial">{ANNIVERSARY_CATEGORY_LABELS.memorial.label}</option>
                <option value="other">{ANNIVERSARY_CATEGORY_LABELS.other.label}</option>
            </select>

        </div>
    </div>

    {#if syncError}
        <div class="lvct-form__error" role="alert">{syncError}</div>
    {/if}
    {#if dismissNotice}
        <div class="ft__smaller" role="status" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span>{dismissNotice}</span>
            {#if lastDismissed}
                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => void undoDismiss()}>{text("detailPrivacyUndo", "撤销")}</button>
            {/if}
        </div>
    {/if}

    <!-- 纪念日列表 -->
    <div class="anniv-content">
        {#if loading}
            <ViewState compact loading title={text("annivLoading", "正在读取全库重要纪念日与周年里程碑…")} />
        {:else if loadError}
            <ViewState compact error title={text("annivLoadErrorTitle", "纪念日读取失败")} description={loadError}>
                <button type="button" class="b3-button b3-button--outline" onclick={() => (loadVersion += 1)}>{text("retryRead", "重试读取")}</button>
            </ViewState>
        {:else if filteredItems.length === 0}
            <ViewState
                compact
                icon="calendar"
                title={searchQuery || windowFilter !== "all" || categoryFilter !== "all"
                    ? text("annivNoMatch", "未找到符合当前筛选条件的周年纪念日。")
                    : text("annivEmptyAll", "未来 90 天内暂无即将到来的周年纪念日。可在联系人详情页添加相识、入职、结婚等重要纪念日，提前备好温情问候。")}
            />
        {:else}
            <div class="anniv-grid">
                {#each filteredItems as item (item.id)}
                    {@const matchedPerson = peopleByDocId.get(item.personDocId)}
                    {@const CategoryIcon = getCategoryIcon(item.category)}
                    <div class="anniv-card {item.isToday ? 'anniv-card--today' : ''}">
                        <div class="anniv-card-top">
                            <div class="anniv-person-info">
                                <span class="anniv-avatar">
                                    {#if matchedPerson?.avatar}
                                        <img loading="lazy" decoding="async" class="anniv-avatar-img" src={resolveAvatarUrl(matchedPerson.avatar)} alt={item.personName} />
                                    {:else}
                                        {item.personName.slice(0, 1)}
                                    {/if}
                                </span>
                                <div class="anniv-person-text">
                                    <div class="anniv-name-row">
                                        <button
                                            type="button"
                                            class="b3-button b3-button--text anniv-name-btn"
                                            onclick={() => onOpenPerson(item.personDocId)}
                                            title={`查看 ${item.personName} 画像`}
                                        >
                                            {item.personName}
                                        </button>
                                        {#if item.group}
                                            <span class="lvct-chip lvct-chip--group font-size-11">{item.group}</span>
                                        {/if}
                                    </div>
                                    <div class="anniv-title-row">
                                        <span class="anniv-category-tag">
                                            <CategoryIcon size={12} strokeWidth={1.7} class="lvct-icon-inline" aria-hidden="true" />{ANNIVERSARY_CATEGORY_LABELS[item.category]?.label || "纪念日"}
                                        </span>
                                        <strong class="anniv-item-title">{item.title}</strong>
                                        {#if item.id.startsWith("kinship:")}
                                            <span class="lvct-chip lvct-chip--tag font-size-11">{text("wd1_kinshipBirthdayBadge", "亲属生日 · 只读投影")}</span>
                                        {/if}
                                    </div>
                                </div>
                            </div>

                            <div class="anniv-countdown-badge {item.isToday ? 'is-today' : ''}">
                                {#if item.isToday}
                                    <span class="countdown-text font-bold"><PartyPopper size={12} strokeWidth={1.7} class="lvct-icon-inline" aria-hidden="true" />{text("dashFuToday", "今天")}</span>
                                {:else if item.daysUntil === 1}
                                    <span class="countdown-text">{text("dashSnoozeTomorrow", "明天")}</span>
                                {:else}
                                    <span class="countdown-text">{item.daysUntil} {text("c3_1254_contacts_c4_026", "天后")}</span>
                                {/if}
                                <span class="countdown-date">{item.displayDate}</span>
                            </div>
                        </div>

                        {#if item.yearsCount && item.yearsCount > 0}
                            <div class="anniv-years-badge">
                                <Sparkles size={12} class="lvct-icon-inline" /> {text("c3_1254_contacts_c4_027", "满")} {item.yearsCount} {text("c3_1254_contacts_c4_028", "周年纪念")}
                            </div>
                        {/if}

                        <!-- 个性化祝贺文案预览盒 -->
                        <div class="anniv-greeting-box">
                            <p class="greeting-text">
                                “{item.congratulatoryText}”
                            </p>
                        </div>

                        <!-- 快捷操作区 -->
                        <div class="anniv-card-actions">
                            <button
                                type="button"
                                class="b3-button b3-button--small {copiedItemId === item.id ? 'b3-button--primary' : copyErrorId === item.id ? 'b3-button--cancel' : 'b3-button--outline'}"
                                onclick={() => void handleCopyGreeting(item)}
                                title={text("annivCopyGreetingTip", "复制温情祝贺寄语到剪贴板")}
                            >
                                {#if copiedItemId === item.id}
                                    <Check size={12} style="margin-right: 2px;" /> {text("copied", "已复制")}
                                {:else if copyErrorId === item.id}
                                    {text("copyFailed", "复制失败")}
                                {:else}
                                    <Copy size={12} style="margin-right: 2px;" /> {text("annivCopyGreeting", "复制寄语")}
                                {/if}
                            </button>

                            <button
                                type="button"
                                class="b3-button b3-button--small b3-button--outline"
                                onclick={() => handleLog(item)}
                                title={text("annivLogActivityTip", "为 TA 记一笔交往记录并填入周年备忘")}
                            >
                                <MessageSquarePlus size={12} style="margin-right: 2px;" />
                                {text("annivLogActivity", "记一笔")}
                            </button>
                            <button
                                type="button"
                                class="b3-button b3-button--small b3-button--outline"
                                onclick={() => void handleDismiss(item, addDays(7), text("wb2_annivSnooze7", "延后 7 天"))}
                                title={text("wb2_annivSnooze7Tip", "仅暂缓这条纪念日提醒 7 天，不影响生日提醒")}
                            >
                                {text("wb2_annivSnooze7", "延后 7 天")}
                            </button>
                            <button
                                type="button"
                                class="b3-button b3-button--small b3-button--outline"
                                onclick={() => void handleDismiss(item, `${new Date().getFullYear()}-12-31`, text("wb2_annivSkipYear", "跳过本年"))}
                                title={text("wb2_annivSkipYearTip", "仅跳过这条纪念日本年提醒，不影响生日提醒")}
                            >
                                {text("wb2_annivSkipYear", "跳过本年")}
                            </button>
                            <button
                                type="button"
                                class="b3-button b3-button--small b3-button--cancel"
                                onclick={() => void handleDismiss(item, "", text("wb2_annivMute", "不再提醒"))}
                                title={text("wb2_annivMuteTip", "仅关闭这条纪念日提醒，不影响生日提醒")}
                            >
                                {text("wb2_annivMute", "不再提醒")}
                            </button>

                            {#if facade?.syncAnniversariesToHome && !item.id.startsWith("kinship:")}
                                <button
                                    type="button"
                                    class="b3-button b3-button--small b3-button--outline"
                                    onclick={() => void handleSyncToHome(item)}
                                    title="同步该纪念日到小驴管家日程提醒"
                                >
                                    {#if syncedItemId === item.id}
                                        <Check size={12} style="margin-right: 2px; color: var(--lvct-success);" /> {text("c3_1254_contacts_c4_029", "已同步管家")}
                                    {:else}
                                        <Bell size={12} style="margin-right: 2px;" /> {text("c3_1254_contacts_c4_030", "同步管家")}
                                    {/if}
                                </button>
                            {/if}

                            <button
                                type="button"
                                class="b3-button b3-button--small b3-button--text"
                                onclick={() => onOpenPerson(item.personDocId)}
                                title={text("annivViewProfile", "查看联系人详情")}
                            >
                                <ExternalLink size={12} />
                            </button>
                        </div>
                    </div>
                {/each}
            </div>
        {/if}
    </div>

    <div class="anniv-footer">
        <span class="ft__smaller ft__on-surface-light">
            {text("annivFooterHint", "提前备好温情问候，让每一次周年重聚都自然有度。")}
        </span>
        <button type="button" class="b3-button b3-button--cancel" onclick={onClose}>
            {text("close", "关闭")}
        </button>
    </div>
</div>

<style>
    .lvct-anniv-hub {
        display: flex;
        flex-direction: column;
        gap: 12px;
        max-height: 80vh;
        max-height: 80dvh;
        min-width: 0;
        @media (max-width: 640px) {
            flex: 1;
            min-height: 0;
            max-height: none;
        }
    }

    .anniv-sync-shell {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .anniv-sync-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        min-height: 44px;
        padding: 4px 10px 4px 12px;
        background: var(--lvct-bg-surface, var(--lvct-bg-surface));
        border: 1px solid var(--lvct-color-border-200, rgba(44, 28, 16, 0.05));
        border-radius: var(--lvct-r-card, 12px);
        box-shadow: none;
    }

    .anniv-sync-bar__summary {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        font-size: 12px;
        line-height: 1.45;
        color: var(--lvct-text-3, var(--lvct-text-3));
    }

    .anniv-sync-settings-toggle {
        flex-shrink: 0;
        border-radius: var(--lv-r-pill, 9999px);
        font-size: 12px;
    }

    .anniv-sync-panel {
        min-width: 0;
    }

    .anniv-metrics-bar {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        align-items: stretch;
        background: var(--lvct-bg-surface, var(--lvct-bg-surface));
        border: 1px solid var(--lvct-color-border-200, rgba(44, 28, 16, 0.05));
        border-radius: var(--lvct-r-card, 12px);
        box-shadow: none;
        padding: 4px 6px;
        gap: 0;
    }

    .metric-card {
        flex: 1;
        min-width: 0;
        padding: 4px 10px;
        background: transparent;
        border: none;
        border-radius: 0;
        display: flex;
        flex-direction: row;
        align-items: baseline;
        justify-content: center;
        gap: 6px;
        position: relative;

        &:not(:last-child)::after {
            content: "";
            position: absolute;
            right: 0;
            top: 18%;
            bottom: 18%;
            width: 1px;
            background: var(--lvct-border-subtle, rgba(44, 28, 16, 0.08));
        }
    }

    .metric-card--highlight {
        background: color-mix(in srgb, var(--lv-data-amber, #d97706) 6%, transparent);
        border-radius: 8px;
    }

    @media (max-width: 640px) {
        .anniv-metrics-bar {
            grid-template-columns: repeat(4, minmax(0, 1fr));
            padding: 4px;
            gap: 0;
        }
        .metric-card {
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: 4px 3px;
            gap: 0;
            text-align: center;
            &:not(:last-child)::after {
                display: block;
                top: 22%;
                bottom: 22%;
            }
        }
    }

    .metric-title {
        font-size: 12px;
        color: var(--lvct-text-3, var(--lvct-text-3));
        font-weight: 500;
        line-height: 1.25;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .metric-number {
        font-size: 16px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        line-height: 1.2;
    }

    @media (max-width: 640px) {
        .metric-title {
            font-size: 12px;
            white-space: normal;
        }
        .metric-number {
            font-size: 15px;
        }
    }

    .anniv-toolbar {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        justify-content: space-between;

        .anniv-category-select {
            height: 32px;
            min-height: 32px;
            padding-top: 0;
            padding-bottom: 0;
            border-radius: var(--lv-r-pill, 9999px);
            font-size: 12px;
            box-sizing: border-box;
        }
    }

    .search-input-box {
        position: relative;
        flex: 1 1 160px;
        min-width: 0;
    }

    .search-input-box input {
        padding-left: 28px;
        border-radius: var(--lv-r-pill, 9999px);
        min-height: 32px;
        height: 32px;
        box-sizing: border-box;
    }

    .search-icon {
        position: absolute;
        left: 8px;
        top: 50%;
        transform: translateY(-50%);
        color: var(--lvct-text-3);
        pointer-events: none;
        display: flex;
        align-items: center;
    }

    .filter-controls {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
    }

    .filter-pills {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        min-height: 32px;
        box-sizing: border-box;
        gap: 4px;
        background: var(--lvct-bg-app, var(--lvct-bg-surface));
        padding: 3px;
        border-radius: var(--lv-r-pill, 9999px);
        border: 1px solid var(--lvct-color-border-200, rgba(44, 28, 16, 0.05));
    }

    .filter-pill {
        background: transparent;
        border: none;
        height: 24px;
        padding: 0 12px;
        font-size: 12px;
        line-height: 24px;
        border-radius: var(--lv-r-pill, 9999px);
        color: var(--lvct-text-2, var(--lvct-text-2));
        cursor: pointer;
        display: flex;
        align-items: center;
        transition: transform 0.15s ease, background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease, color 0.15s ease, opacity 0.15s ease;
    }

    .filter-pill.is-active {
        background: var(--lv-brand-soft, color-mix(in srgb, var(--lv-brand, #ea580c) 12%, transparent));
        color: var(--lvct-accent-text, #4756bc);
        font-weight: 600;
    }

    .anniv-content {
        overflow-y: auto;
        padding-right: 4px;
        @media (max-width: 640px) {
            flex: 1;
            min-height: 0;
        }
    }

    .anniv-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
        gap: 12px;
    }

    .anniv-card {
        background: var(--lvct-bg-surface);
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 16px);
        padding: 14px 16px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        box-shadow: var(--lvct-shadow-1);
        transition: transform var(--lvct-dur-fast) var(--lvct-ease), box-shadow var(--lvct-dur-fast) var(--lvct-ease), border-color var(--lvct-dur-fast) var(--lvct-ease);
    }

    .anniv-card:hover {
        transform: translateY(-1px);
        box-shadow: var(--lvct-shadow-2);
        border-color: color-mix(in srgb, var(--lv-brand) 30%, var(--lvct-border-subtle));
    }

    .anniv-card--today {
        border-color: var(--lv-data-amber, #d97706);
        background: var(--lv-data-amber-soft, rgba(217, 119, 6, 0.12));
    }

    .anniv-card-top {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-start;
        gap: 8px;
    }

    .anniv-person-info {
        display: flex;
        flex: 1 1 160px;
        min-width: 0;
        gap: 8px;
        align-items: center;
    }

    .anniv-avatar {
        width: 32px;
        height: 32px;
        border-radius: 50%;
        background: var(--lv-brand-soft, rgba(234, 88, 12, 0.12));
        color: var(--lvct-accent-text, #4756bc);
        font-weight: 600;
        font-size: 13px;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        overflow: hidden;
    }

    .anniv-avatar-img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        border-radius: inherit;
    }

    .anniv-person-text {
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    .anniv-name-row {
        display: flex;
        align-items: center;
        gap: 6px;
    }

    .anniv-name-btn {
        padding: 0;
        font-size: 14px;
        font-weight: 600;
        color: var(--lvct-text-2);
        cursor: pointer;
    }

    .anniv-title-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        min-width: 0;
        font-size: 12px;
    }

    .anniv-item-title {
        min-width: 0;
        overflow-wrap: anywhere;
    }

    .anniv-category-tag {
        font-size: 12px;
        color: var(--lvct-text-3);
    }

    .anniv-item-title {
        color: var(--lvct-text-2);
    }

    .anniv-countdown-badge {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        background: var(--lvct-bg-canvas);
        border: 1px solid var(--lvct-border-subtle);
        padding: 4px 10px;
        border-radius: var(--lv-r-pill, 9999px);
        flex-shrink: 0;
        font-variant-numeric: tabular-nums;
    }

    .anniv-countdown-badge.is-today {
        background: var(--lv-heat-cool, #f59e0b);
        color: var(--lvct-color-ink-900, #1c1917);
        border-color: var(--lv-heat-cool, #f59e0b);
    }

    .anniv-countdown-badge.is-today .countdown-date {
        color: color-mix(in srgb, var(--lvct-color-ink-900, #1c1917) 80%, transparent);
    }

    .countdown-text {
        font-size: 12px;
    }

    .countdown-date {
        font-size: 12px;
        color: var(--lvct-text-3);
    }

    .anniv-years-badge {
        font-size: 12px;
        color: var(--lv-data-amber, #d97706);
        background: var(--lv-data-amber-soft, rgba(217, 119, 6, 0.12));
        padding: 2px 9px;
        border-radius: var(--lv-r-pill, 9999px);
        align-self: flex-start;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
    }

    .anniv-greeting-box {
        background: var(--lvct-bg-app);
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-md, 12px);
        padding: 8px 12px;
    }

    .greeting-text {
        margin: 0;
        font-size: 12px;
        color: var(--lvct-text-2);
        line-height: 1.5;
        font-style: italic;
    }

    .anniv-card-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        align-items: center;
        gap: 6px;
        margin-top: 2px;

        .b3-button {
            border-radius: var(--lv-r-pill, 9999px);
        }
    }

    .anniv-footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding-top: 8px;
        border-top: 1px solid var(--lvct-border-subtle);
        margin-top: 4px;

        .b3-button {
            border-radius: var(--lv-r-pill, 9999px);
        }
    }
</style>
