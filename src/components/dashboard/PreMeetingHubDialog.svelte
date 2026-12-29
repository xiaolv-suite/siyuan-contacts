<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    import type { ContactsPluginFacade } from "../../types";
    import {
        filterPreMeetingDossiers,
        type ContactPreMeetingDossier,
    } from "../../domain/pre-meeting-hub.ts";
    import { profileText } from "../../domain/people-profiles.ts";
    import { buildPreMeetingBrief } from "../../domain/pre-meeting-brief.ts";
    import type { BriefingExportInput } from "../../domain/briefing-export.ts";
    import { translateText } from "../../domain/translation";
    import { requestErrorMessage } from "../../shared/error-presenter.ts";
    import ViewState from "../ViewState.svelte";
    import PreMeetingIcebreakerCard from "../people/PreMeetingIcebreakerCard.svelte";
    import { onDestroy, tick } from "svelte";
    import {
        ShieldAlert,
        Search,
        ExternalLink,
        Utensils,
        Sparkles,
        FileText,
        Pin,
    } from "@lucide/svelte";

    let {
        facade,
        onClose,
        onOpenPerson,
        i18n,
    }: {
        facade: ContactsPluginFacade;
        onClose: () => void;
        onOpenPerson: (docId: string) => void;
        i18n?: Readonly<Record<string, string>>;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let alive = true;
    let loading = $state(true);
    let loadError = $state("");
    let loadVersion = $state(0);
    let allDossiers = $state<ContactPreMeetingDossier[]>([]);
    let searchQuery = $state("");
    let filterType: "all" | "taboo_only" | "promise_only" = $state("all");
    let actionNotice = $state("");
    let actionError = $state("");
    let snoozedDocIds = $state<Set<string>>(new Set());
    let expandedIcebreakerDocId = $state("");
    let briefingBusyDocId = $state("");
    let briefingError = $state("");
    let briefingNotice = $state<{ docId: string; text: string; resultDocId?: string } | null>(null);
    let hubRoot: HTMLElement | undefined = $state();

    function focusIcebreakerCloseButton(docId: string): void {
        void tick().then(() => {
            if (!alive || expandedIcebreakerDocId !== docId) return;
            const button = Array.from(hubRoot?.querySelectorAll<HTMLElement>("[data-premeeting-icebreaker-close]") ?? [])
                .find((el) => el.dataset.premeetingIcebreakerClose === docId);
            button?.focus({ preventScroll: true });
        });
    }

    function focusDossierMoreToggle(docId: string): void {
        void tick().then(() => {
            if (!alive) return;
            const card = Array.from(hubRoot?.querySelectorAll<HTMLElement>("[data-dossier-doc-id]") ?? [])
                .find((el) => el.dataset.dossierDocId === docId);
            card?.querySelector<HTMLElement>(".dossier-more-toggle")?.focus({ preventScroll: true });
        });
    }

    function toggleIcebreakerCard(docId: string): void {
        if (expandedIcebreakerDocId === docId) {
            expandedIcebreakerDocId = "";
            focusDossierMoreToggle(docId);
            return;
        }
        expandedIcebreakerDocId = docId;
        focusIcebreakerCloseButton(docId);
    }

    function handleHubKeydown(event: KeyboardEvent): void {
        if (event.key !== "Escape" || event.defaultPrevented || isImeComposing(event)) return;
        const target = event.target instanceof Element ? event.target : null;
        const details = target?.closest<HTMLDetailsElement>("details.dossier-more");
        if (details?.open) {
            event.preventDefault();
            event.stopPropagation();
            details.open = false;
            details.querySelector<HTMLElement>(".dossier-more-toggle")?.focus({ preventScroll: true });
            return;
        }
        if (expandedIcebreakerDocId) {
            const docId = expandedIcebreakerDocId;
            event.preventDefault();
            event.stopPropagation();
            expandedIcebreakerDocId = "";
            focusDossierMoreToggle(docId);
        }
    }

    function briefForDossier(d: ContactPreMeetingDossier) {
        const orgText = profileText(d.person.profile, "work");
        return buildPreMeetingBrief({
            person: d.person,
            socialPreferences: [...d.taboos, ...d.normalPreferences],
            promises: d.pendingPromises,
            topics: d.topics,
            exchanges: d.openExchanges ?? [],
            orgText: orgText && orgText !== "未填写" && orgText !== "尚未核实" && orgText !== "组织归属尚未核实" ? orgText : undefined,
            nowTime: Date.now(),
        });
    }

    function runDossierMenuAction(event: Event, action: () => void): void {
        const target = event.currentTarget;
        if (target instanceof HTMLElement) target.closest("details")?.removeAttribute("open");
        action();
    }

    async function generateBriefingDoc(d: ContactPreMeetingDossier): Promise<void> {
        if (briefingBusyDocId) return;
        briefingError = "";
        briefingNotice = null;
        if (typeof facade.createBriefingDoc !== "function") {
            briefingError = text("wd1_briefingUnavailable", "当前宿主未提供会前简报文档生成接口");
            return;
        }
        briefingBusyDocId = d.person.docId;
        try {
            const now = new Date();
            const pad = (value: number) => String(value).padStart(2, "0");
            const generatedAt = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
            const input: BriefingExportInput = {
                person: d.person,
                timeline: d.lastMetSummary ? [{ localDate: "", note: d.lastMetSummary, source: "manual", groupSize: 1 }] : [],
                followUps: d.pendingPromises.map((promise) => ({ title: promise.title, dueDate: promise.dueOn ?? "" })),
                relatedNames: [],
                coAttendance: [],
                limit: 3,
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
            const result = await facade.createBriefingDoc(input);
            if (!alive) return;
            if (!result) {
                briefingError = text("wd1_briefingFailed", "生成会前简报文档失败，请检查笔记本设置");
                return;
            }
            briefingNotice = {
                docId: d.person.docId,
                text: text("wd1_briefingCreated", "会前简报文档已生成：{hpath}", { hpath: result.hpath }),
                resultDocId: result.docId,
            };
        } catch (err) {
            if (alive) briefingError = requestErrorMessage(err);
        } finally {
            if (alive) briefingBusyDocId = "";
        }
    }

    function openQuickRecord(d: ContactPreMeetingDossier): void {
        const f = facade as any;
        if (typeof f.openQuickRecordDialog === "function") {
            f.openQuickRecordDialog({ currentPerson: d.person, defaultType: "meeting", onSaved: () => { loadVersion += 1; } });
        } else {
            onClose?.();
            onOpenPerson?.(d.person.docId);
        }
    }

    function snoozeDossier(d: ContactPreMeetingDossier): void {
        actionError = "";
        actionNotice = "";
        /* 仅在本会话临时隐藏会前备忘卡片；绝不写 "stale" 久未联系提醒静音键。 */
        const next = new Set(snoozedDocIds);
        next.add(d.person.docId);
        snoozedDocIds = next;
        actionNotice = text("wd1_preMeetingSnoozedSession", "已在本会话临时隐藏「{name}」；不会关闭久未联系提醒，重开窗口后恢复显示", { name: d.person.name });
    }

    async function loadDossiers(): Promise<void> {
        if (!facade.loadAllPreMeetingDossiers) {
            loading = false;
            return;
        }
        loading = true;
        loadError = "";
        try {
            const res = await facade.loadAllPreMeetingDossiers();
            if (alive) allDossiers = res;
        } catch (err) {
            if (alive) {
                allDossiers = [];
                loadError = requestErrorMessage(err);
            }
        } finally {
            if (alive) loading = false;
        }
    }

    $effect(() => {
        loadVersion;
        void loadDossiers();
    });

    onDestroy(() => {
        alive = false;
    });

    // 默认优先展示具有实际偏好、忌口、承诺、谈资或未结人情的人物
    const activeDossiers = $derived(
        allDossiers.filter((d) =>
            !snoozedDocIds.has(d.person.docId) &&
            (d.taboos.length > 0 ||
            d.normalPreferences.length > 0 ||
            d.pendingPromises.length > 0 ||
            d.topics.length > 0 ||
            (d.openExchanges?.length ?? 0) > 0)
        )
    );

    const filteredDossiers = $derived(
        filterPreMeetingDossiers(activeDossiers, searchQuery, filterType)
    );

    const totalTaboos = $derived(
        allDossiers.reduce((acc, d) => acc + d.taboos.length, 0)
    );

    const totalPendingPromises = $derived(
        allDossiers.reduce((acc, d) => acc + d.pendingPromises.length, 0)
    );
</script>

<!-- svelte-ignore a11y_no_static_element_interactions — 根容器仅做 Escape 委托，优先收起当前破冰浮层/⋯菜单 -->
<div class="lvct-premeeting-hub" bind:this={hubRoot} onkeydown={handleHubKeydown}>
    <!-- 顶部概览与指标 -->
    <div class="premeeting-metrics-bar">
        <div class="metric-card">
            <span class="metric-title">{text("preMeetingTotalContacts", "备忘覆盖人脉")}</span>
            <span class="metric-number ft__primary">{activeDossiers.length}</span>
        </div>
        <div class="metric-card">
            <span class="metric-title">{text("preMeetingTotalTaboos", "全库红线忌口")}</span>
            <span class="metric-number ft__error">{totalTaboos}</span>
        </div>
        <div class="metric-card">
            <span class="metric-title">{text("preMeetingPendingPromises", "待履约信诺")}</span>
            <span class="metric-number ft__warning">{totalPendingPromises}</span>
        </div>
    </div>

    <!-- 搜索与筛选工具栏 -->
    <div class="premeeting-toolbar">
        <div class="search-input-box">
            <span class="search-icon"><Search size={14} /></span>
            <input
                class="b3-text-field fn__block"
                type="search"
                bind:value={searchQuery}
                placeholder={text("preMeetingSearchPlaceholder", "搜索联系人姓名、公司、标签、忌口或约定事项…")}
            />
        </div>

        <div class="filter-pills">
            <button
                type="button"
                class="filter-pill {filterType === 'all' ? 'is-active' : ''}"
                onclick={() => filterType = 'all'}
            >
                {text("preMeetingFilterAll", "全部备忘")}
            </button>
            <button
                type="button"
                class="filter-pill {filterType === 'taboo_only' ? 'is-active' : ''}"
                onclick={() => filterType = 'taboo_only'}
            >
                <ShieldAlert size={12} style="margin-right: 2px;" />
                {text("preMeetingFilterTaboo", "仅看红线雷区")}
            </button>
            <button
                type="button"
                class="filter-pill {filterType === 'promise_only' ? 'is-active' : ''}"
                onclick={() => filterType = 'promise_only'}
            >
                {text("preMeetingFilterPromise", "仅看待办承诺")}
            </button>
        </div>
    </div>

    {#if actionNotice}<div class="ft__smaller lvct-text-success" role="status">{actionNotice}</div>{/if}
    {#if actionError}<div class="lvct-form__error" role="alert">{actionError}</div>{/if}
    {#if briefingError}<div class="lvct-form__error" role="alert">{briefingError}</div>{/if}
    {#if briefingNotice}
        <div class="ft__smaller lvct-text-success fn__flex" role="status" style="align-items: center; gap: 8px; flex-wrap: wrap;">
            <span>{briefingNotice.text}</span>
            {#if briefingNotice.resultDocId}
                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => facade.openDoc?.(briefingNotice!.resultDocId!)}>{text("wd1_briefingOpen", "打开简报文档")}</button>
            {/if}
        </div>
    {/if}

    <!-- 档案卡片列表 -->
    <div class="premeeting-content">
        {#if loading}
            <ViewState compact loading title={text("preMeetingLoading", "正在读取全库偏好与会前备忘…")} />
        {:else if loadError}
            <ViewState compact error title={text("preMeetingLoadErrorTitle", "会前备忘读取失败")} description={loadError}>
                <button type="button" class="b3-button b3-button--outline" onclick={() => (loadVersion += 1)}>{text("retryRead", "重试读取")}</button>
            </ViewState>
        {:else if filteredDossiers.length === 0}
            <ViewState
                compact
                icon="inbox"
                title={searchQuery || filterType !== "all"
                    ? text("preMeetingNoMatch", "未找到符合当前筛选条件的会前备忘。")
                    : text("preMeetingEmptyAll", "当前名册中尚未登记任何饮食忌口、敏感雷区或会面备忘。在联系人详情页添加偏好，外出赴约更得心应手。")}
            />
        {:else}
            <div class="dossiers-grid">
                {#each filteredDossiers as d (d.person.docId)}
                    {@const orgText = profileText(d.person.profile, "work")}
                    <div class="dossier-card b3-card" data-dossier-doc-id={d.person.docId} class:has-alert={d.hasUrgentAlerts} class:is-icebreaker-open={expandedIcebreakerDocId === d.person.docId}>
                        <div class="dossier-head">
                            <div class="person-info" title={orgText && orgText !== "未填写" && orgText !== "尚未核实" && orgText !== "组织归属尚未核实" ? orgText : undefined}>
                                <span class="person-name">{d.person.name}</span>
                                {#if d.person.group}
                                    <span class="b3-chip font-size-11">{d.person.group}</span>
                                {/if}
                            </div>
                            <div class="dossier-actions">
                                <button
                                    type="button"
                                    class="b3-button b3-button--outline b3-button--small btn-quick-record"
                                    onclick={() => openQuickRecord(d)}
                                >
                                    {text("wb2_quickRecordAction", "记一笔")}
                                </button>
                                <details class="dossier-more">
                                    <summary class="b3-button b3-button--outline b3-button--small dossier-more-toggle" aria-label={text("we1_dossierMoreAria", "更多操作")}>⋯</summary>
                                    <div class="dossier-more-panel">
                                        <button
                                            type="button"
                                            class="b3-button b3-button--outline b3-button--small btn-snooze-premeeting"
                                            onclick={(event) => runDossierMenuAction(event, () => snoozeDossier(d))}
                                        >
                                            {text("wb2_snooze7Action", "延后 7 天")}
                                        </button>
                                        <button
                                            type="button"
                                            class="b3-button b3-button--text b3-button--small open-person-btn"
                                            onclick={(event) => runDossierMenuAction(event, () => {
                                                onClose?.();
                                                onOpenPerson?.(d.person.docId);
                                            })}
                                            title={text("preMeetingOpenPersonTip", "在人脉详情视窗中查看完整画像")}
                                        >
                                            <ExternalLink size={12} style="margin-right: 2px;" />
                                            <span>{text("preMeetingOpenPerson", "查看画像")}</span>
                                        </button>
                                        <button
                                            type="button"
                                            class="b3-button b3-button--outline b3-button--small btn-icebreaker"
                                            aria-expanded={expandedIcebreakerDocId === d.person.docId}
                                            onclick={(event) => runDossierMenuAction(event, () => toggleIcebreakerCard(d.person.docId))}
                                        >
                                            <Sparkles size={12} strokeWidth={1.7} class="lvct-icon-inline" />
                                            {expandedIcebreakerDocId === d.person.docId ? text("wd1_icebreakerCollapse", "收起破冰卡") : text("wd1_icebreakerExpand", "破冰卡 / 开场白")}
                                        </button>
                                        <button
                                            type="button"
                                            class="b3-button b3-button--text b3-button--small btn-briefing"
                                            disabled={briefingBusyDocId === d.person.docId}
                                            onclick={(event) => runDossierMenuAction(event, () => void generateBriefingDoc(d))}
                                        >
                                            <FileText size={12} strokeWidth={1.7} class="lvct-icon-inline" />
                                            {briefingBusyDocId === d.person.docId ? text("wd1_briefingGenerating", "生成简报中…") : text("wd1_briefingGenerate", "生成会前简报文档")}
                                        </button>
                                    </div>
                                </details>
                            </div>
                        </div>

                        {#if expandedIcebreakerDocId === d.person.docId}
                            <div class="premeeting-icebreaker-overlay" role="region" aria-label={text("wd1_icebreakerExpand", "破冰卡 / 开场白")}>
                                <div class="premeeting-icebreaker-overlay__head">
                                    <strong><Sparkles size={12} strokeWidth={1.7} class="lvct-icon-inline" /> {text("wd1_icebreakerExpand", "破冰卡 / 开场白")}</strong>
                                    <button type="button" class="b3-button b3-button--text b3-button--small" style="min-height: 44px;" data-premeeting-icebreaker-close={d.person.docId} onclick={() => toggleIcebreakerCard(d.person.docId)}>
                                        {text("wd1_icebreakerCollapse", "收起破冰卡")}
                                    </button>
                                </div>
                                <PreMeetingIcebreakerCard
                                    person={d.person}
                                    brief={briefForDossier(d)}
                                    showIdentity={false}
                                    compact={true}
                                />
                            </div>
                        {/if}

                        <!-- 上次互动摘要 -->
                        {#if d.lastMetSummary}
                            <div class="dossier-section">
                                <span class="section-label">{text("preMeetingLastMetLabel", "上次互动")}</span>
                                <div class="topic-row">{d.lastMetSummary}</div>
                            </div>
                        {/if}

                        <!-- 忌口与红线雷区 -->
                        {#if d.taboos.length > 0}
                            <div class="dossier-section dossier-section--taboo">
                                <span class="section-label ft__error">
                                    <ShieldAlert size={12} strokeWidth={1.7} style="margin-right: 4px;" />
                                    {text("preMeetingTaboosLabel", "红线禁忌与严重忌口")}
                                </span>
                                <div class="chips-flow">
                                    {#each d.taboos as taboo (taboo.id)}
                                        <span class="taboo-chip">
                                            {taboo.content}
                                        </span>
                                    {/each}
                                </div>
                            </div>
                        {/if}

                        <!-- 普通偏好 -->
                        {#if d.normalPreferences.length > 0}
                            <div class="dossier-section">
                                <span class="section-label">
                                    <Utensils size={12} style="margin-right: 3px;" />
                                    {text("preMeetingPrefsLabel", "饮食与习惯偏好")}
                                </span>
                                <div class="chips-flow">
                                    {#each d.normalPreferences as pref (pref.id)}
                                        <span class="pref-chip">
                                            {pref.content}
                                        </span>
                                    {/each}
                                </div>
                            </div>
                        {/if}

                        <!-- 待兑现约定 -->
                        {#if d.pendingPromises.length > 0}
                            <div class="dossier-section">
                                <span class="section-label ft__warning">
                                    {text("preMeetingPromisesLabel", "待兑现承诺约定")}
                                </span>
                                <div class="promises-list">
                                    {#each d.pendingPromises as p (p.id)}
                                        <div class="promise-row">
                                            <span class="promise-tag {p.direction}">
                                                {p.direction === "i_promised" ? "我承" : "彼承"}
                                            </span>
                                            <span class="promise-text">{p.title}</span>
                                            {#if p.dueOn}
                                                <span class="promise-due">({p.dueOn})</span>
                                            {/if}
                                        </div>
                                    {/each}
                                </div>
                            </div>
                        {/if}

                        <!-- 未结人情往来 -->
                        {#if d.openExchanges && d.openExchanges.length > 0}
                            <div class="dossier-section">
                                <span class="section-label">{text("preMeetingExchangesLabel", "未结人情往来")}</span>
                                <div class="promises-list">
                                    {#each d.openExchanges as ex (ex.id)}
                                        <div class="promise-row">
                                            <span class="promise-tag {ex.direction === 'receivable' ? 'they_promised' : 'i_promised'}">
                                                {ex.direction === "receivable" ? "应收" : "应付"}
                                            </span>
                                            <span class="promise-text">{ex.description}{typeof ex.amount === "number" ? ` ¥${ex.amount}` : ""}</span>
                                        </div>
                                    {/each}
                                </div>
                            </div>
                        {/if}

                        <!-- 会面谈资备忘 -->
                        {#if d.topics.length > 0}
                            <div class="dossier-section">
                                <span class="section-label">
                                    {text("preMeetingTopicsLabel", "谈资备忘")}
                                </span>
                                <div class="topics-list">
                                    {#each d.topics as t (t.id)}
                                        <div class="topic-row">
                                            <Pin size={12} strokeWidth={1.7} class="lvct-icon-inline" aria-hidden="true" />{t.text}
                                        </div>
                                    {/each}
                                </div>
                            </div>
                        {/if}
                    </div>
                {/each}
            </div>
        {/if}
    </div>
</div>

<style>
    .lvct-premeeting-hub {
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

    .premeeting-metrics-bar {
        display: flex;
        align-items: stretch;
        background: var(--lvct-bg-surface);
        border: 1px solid var(--lvct-color-border-200);
        border-radius: var(--lvct-r-card, 16px);
        box-shadow: 0 2px 10px rgba(28, 24, 21, 0.04);
        padding: 12px 16px;
        gap: 0;
    }

    @media (max-width: 640px) {
        .premeeting-metrics-bar {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            padding: 8px;
            gap: 8px;
        }
        .metric-card {
            padding: 6px 10px;
            &:not(:last-child)::after {
                display: none;
            }
        }
    }

    .metric-card {
        flex: 1;
        padding: 4px 16px;
        background: transparent !important;
        border: none !important;
        border-radius: 0 !important;
        box-shadow: none !important;
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 2px;
        position: relative;

        &:not(:last-child)::after {
            content: "";
            position: absolute;
            right: 0;
            top: 15%;
            bottom: 15%;
            width: 1px;
            background: var(--lvct-border-subtle);
        }
    }

    .metric-title {
        font-size: 12px;
        color: var(--lvct-text-3);
        font-weight: 500;
    }

    .metric-number {
        font-size: 24px;
        font-weight: 750;
        font-variant-numeric: tabular-nums;
        line-height: 1.1;
    }

    .premeeting-toolbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
    }

    .search-input-box {
        flex: 1;
        min-width: min(240px, 100%);
        position: relative;
    }

    .search-input-box .search-icon {
        position: absolute;
        left: 8px;
        top: 50%;
        transform: translateY(-50%);
        color: var(--lvct-text-3);
        pointer-events: none;
    }

    .search-input-box input {
        padding-left: 28px;
        border-radius: var(--lv-r-pill, 9999px);
    }

    .filter-pills {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }

    .filter-pill {
        border: 1px solid var(--lvct-border-subtle);
        background: transparent;
        font-size: 12px;
        padding: 3px 10px;
        border-radius: var(--lv-r-pill, 9999px);
        cursor: pointer;
        display: flex;
        align-items: center;
        color: var(--lvct-text-2);
        transition: transform var(--lvct-dur-fast) var(--lvct-ease), background var(--lvct-dur-fast) var(--lvct-ease), border-color var(--lvct-dur-fast) var(--lvct-ease), box-shadow var(--lvct-dur-fast) var(--lvct-ease), color var(--lvct-dur-fast) var(--lvct-ease), opacity var(--lvct-dur-fast) var(--lvct-ease);
    }

    .filter-pill.is-active {
        background: var(--lv-brand-soft);
        border-color: var(--lv-brand);
        color: var(--lvct-accent-text);
        font-weight: 600;
    }

    .premeeting-content {
        overflow-y: auto;
        padding-right: 4px;
        max-height: 58vh;
        max-height: 58dvh;
        @media (max-width: 640px) {
            flex: 1;
            min-height: 0;
            max-height: none;
        }
    }

    .dossiers-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        align-items: stretch;
        gap: 12px;
    }

    @media (max-width: 880px) {
        .dossiers-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
        }
    }

    @media (max-width: 640px) {
        .dossiers-grid {
            grid-template-columns: minmax(0, 1fr);
        }
    }

    .dossier-card {
        position: relative;
        height: 100%;
        min-width: 0;
        padding: 10px 12px;
        background: var(--lvct-bg-surface);
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 16px);
        box-shadow: var(--lvct-shadow-1);
        display: flex;
        flex-direction: column;
        gap: 8px;
        transition: transform var(--lvct-dur-fast) var(--lvct-ease), box-shadow var(--lvct-dur-fast) var(--lvct-ease);

        &:hover:not(.is-icebreaker-open) {
            transform: translateY(-1px);
            box-shadow: var(--lvct-shadow-2);
        }
    }

    .dossier-card.has-alert {
        border-left: 1px solid var(--lvct-border-subtle);
    }

    .dossier-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        flex-wrap: nowrap;
        min-height: 36px;
        padding-bottom: 6px;
        border-bottom: 1px solid var(--lvct-border-subtle);
    }

    .premeeting-icebreaker-overlay {
        position: absolute;
        inset: 6px;
        z-index: 8;
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-width: 0;
        padding: 8px 10px 10px;
        overflow-y: auto;
        overscroll-behavior: contain;
        background: var(--lvct-bg-elevated, var(--lvct-bg-surface));
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 14px);
        box-shadow: var(--lvct-shadow-2);
    }

    .premeeting-icebreaker-overlay__head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-height: 36px;
        padding-bottom: 4px;
        border-bottom: 1px solid var(--lvct-border-subtle);

        strong {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            font-size: 12px;
            font-weight: 600;
            color: var(--lvct-text-2);
        }
    }

    .person-info {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        flex: 1 1 auto;
    }

    .person-name {
        min-width: 0;
        font-size: 14px;
        font-weight: 600;
        color: var(--lvct-text-2);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .person-info .b3-chip {
        flex: 0 1 auto;
        min-width: 0;
        max-width: 110px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        padding: 1px 6px;
        font-size: 12px;
    }

    .dossier-actions {
        display: flex;
        align-items: center;
        gap: 4px;
        flex: 0 0 auto;
    }

    .dossier-actions .b3-button {
        min-height: 44px;
        padding: 0 8px;
        font-size: 12px;
        white-space: nowrap;
    }

    .dossier-more {
        position: relative;
    }

    .dossier-more-toggle {
        min-width: 44px;
        min-height: 44px;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        list-style: none;

        &::-webkit-details-marker {
            display: none;
        }
    }

    .dossier-more-panel {
        position: absolute;
        top: calc(100% + 4px);
        right: 0;
        z-index: 20;
        min-width: 190px;
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding: 6px;
        background: var(--lvct-bg-elevated, var(--lvct-bg-surface));
        border: 1px solid var(--lvct-border-subtle);
        border-radius: 12px;
        box-shadow: var(--lvct-shadow-2);

        .b3-button {
            justify-content: flex-start;
            min-height: 44px;
            width: 100%;
            text-align: left;
        }
    }

    .open-person-btn {
        padding: 1px 8px;
        font-size: 12px;
        display: flex;
        align-items: center;
    }

    .dossier-section {
        display: flex;
        flex-direction: column;
        gap: 4px;
    }

    .dossier-section--taboo {
        padding-left: 8px;
        border-left: 2px solid color-mix(in srgb, var(--lvct-danger, #e11d48) 72%, transparent);
    }

    .section-label {
        font-size: 12px;
        font-weight: 600;
        display: flex;
        align-items: center;
        color: var(--lvct-text-3);
    }

    .chips-flow {
        display: flex;
        gap: 4px;
        flex-wrap: wrap;
    }

    .taboo-chip {
        font-size: 12px;
        line-height: 1.5;
        padding: 0;
        border-radius: 0;
        background: transparent;
        color: var(--lvct-text-2);
        border: 0;
        font-weight: 500;
    }

    .pref-chip {
        font-size: 12px;
        padding: 2px 9px;
        border-radius: var(--lv-r-pill, 9999px);
        background: var(--lvct-bg-canvas);
        border: 1px solid var(--lvct-border-subtle);
        color: var(--lvct-text-2);
    }

    .promises-list, .topics-list {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 12px;
    }

    .promise-row {
        display: flex;
        align-items: center;
        gap: 6px;
        color: var(--lvct-text-2);
    }

    .promise-tag {
        font-size: 12px;
        padding: 1px 7px;
        border-radius: var(--lv-r-pill, 9999px);
        flex-shrink: 0;
        font-weight: 600;
    }

    .promise-tag.i_promised {
        background: var(--lv-brand-soft, rgba(234, 88, 12, 0.12));
        color: var(--lvct-accent-text, #4756bc);
    }

    .promise-tag.they_promised {
        background: var(--lvct-info-soft, rgba(2, 132, 199, 0.12));
        color: var(--lvct-info, #0284c7);
    }

    .promise-due {
        font-size: 12px;
        color: var(--lvct-text-3);
    }

    .topic-row {
        color: var(--lvct-text-2);
        line-height: 1.4;
    }
</style>
