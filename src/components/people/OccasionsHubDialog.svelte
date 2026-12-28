<script lang="ts">
    import type { OccasionEntity, OccasionType } from "../../domain/occasion-cluster.ts";
    import {
        OCCASION_TYPE_LABELS,
        filterOccasions,
    } from "../../domain/occasion-cluster.ts";
    import type { ContactSummary } from "../../domain/person.ts";
    import { translateText } from "../../domain/translation.ts";
    import ViewState from "../ViewState.svelte";
    import OccasionDialog from "../OccasionDialog.svelte";
    import { deleteOccasion, updateOccasion, type CreateOccasionInput } from "../../services/occasions";
    import { onDestroy } from "svelte";
    import {
        Search,
        Plus,
        Calendar,
        MapPin,
        Users,
        Trash2,
        Pencil,
        FileText,
        Sparkles,
        Copy,
        Check,
    } from "@lucide/svelte";
    import { copyPlainText } from "../../shared/clipboard";
    import { buildOccasionMemoMarkdown } from "../../domain/occasion-cluster.ts";

    let {
        people = [],
        onListOccasions,
        onDeleteOccasion,
        onOpenOccasionDialog,
        onOpenPerson,
        onOpenPeople,
        onOpenDoc,
        onClose,
        i18n,
    }: {
        people?: readonly ContactSummary[];
        onListOccasions?: () => Promise<OccasionEntity[]>;
        onDeleteOccasion?: (occasionId: string) => Promise<void>;
        onOpenOccasionDialog?: () => void;
        onOpenPerson?: (docId: string) => void;
        onOpenPeople?: (filter: { memberDocIds?: readonly string[]; label?: string }) => void;
        onOpenDoc?: (docId: string) => void;
        onClose: () => void;
        i18n?: Readonly<Record<string, string>>;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let alive = true;
    let loading = $state(true);
    let occasions = $state<OccasionEntity[]>([]);
    let searchQuery = $state("");
    let typeFilter = $state<OccasionType | "all">("all");
    let deletingId = $state<string | null>(null);
    let errorText = $state("");
    let editingOccasion = $state<OccasionEntity | null>(null);
    let deleteTarget = $state<OccasionEntity | null>(null);
    let deleteAlsoInteractions = $state(false);
    let deleteBusy = $state(false);
    let deleteError = $state("");

    async function loadData() {
        if (!onListOccasions) {
            loading = false;
            return;
        }
        loading = true;
        try {
            const list = await onListOccasions();
            if (alive) {
                occasions = [...(list || [])].sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
            }
        } catch (e: unknown) {
            if (alive) errorText = e instanceof Error ? e.message : String(e);
        } finally {
            if (alive) loading = false;
        }
    }

    $effect(() => {
        void loadData();
    });

    let copiedMemoId = $state<string | null>(null);
    let copiedMemoTimer: ReturnType<typeof setTimeout> | null = null;

    onDestroy(() => {
        alive = false;
        if (copiedMemoTimer) clearTimeout(copiedMemoTimer);
    });

    async function handleCopyOccasionMemo(occasion: OccasionEntity) {
        const md = buildOccasionMemoMarkdown(occasion);
        try {
            await copyPlainText(md);
            copiedMemoId = occasion.id;
            if (copiedMemoTimer) clearTimeout(copiedMemoTimer);
            copiedMemoTimer = setTimeout(() => {
                if (alive) copiedMemoId = null;
            }, 2000);
        } catch (err) {
            console.warn("[LvContacts] 复制活动纪要失败", err);
        }
    }

    const filteredOccasions = $derived(
        filterOccasions(occasions, searchQuery, typeFilter)
    );

    const totalAttendees = $derived(
        occasions.reduce((acc, o) => acc + (o.attendees?.length ?? 0), 0)
    );

    const currentYear = new Date().getFullYear();
    const thisYearCount = $derived(
        occasions.filter((o) => String(o.date ?? "").startsWith(String(currentYear))).length
    );

    const linkedDocCount = $derived(
        occasions.filter((o) => Boolean(o.sourceDocId)).length
    );

    function openDeleteConfirm(occasion: OccasionEntity) {
        if (deletingId) return;
        deleteTarget = occasion;
        deleteAlsoInteractions = false;
        deleteError = "";
    }

    function closeDeleteConfirm() {
        if (deleteBusy) return;
        deleteTarget = null;
        deleteAlsoInteractions = false;
        deleteError = "";
    }

    async function confirmDeleteOccasion() {
        const target = deleteTarget;
        if (!target || deletingId) return;
        deletingId = target.id;
        deleteBusy = true;
        deleteError = "";
        errorText = "";
        try {
            if (deleteAlsoInteractions) {
                await deleteOccasion(undefined, target.id, { removeDerivedInteractions: true });
            } else if (onDeleteOccasion) {
                await onDeleteOccasion(target.id);
            } else {
                await deleteOccasion(undefined, target.id);
            }
            occasions = occasions.filter((o) => o.id !== target.id);
            deleteTarget = null;
            deleteAlsoInteractions = false;
        } catch (e: unknown) {
            deleteError = e instanceof Error ? e.message : String(e);
        } finally {
            deletingId = null;
            deleteBusy = false;
        }
    }

    function openEditOccasion(occasion: OccasionEntity) {
        if (deletingId) return;
        editingOccasion = occasion;
    }

    function closeEditOccasion() {
        if (!editingOccasion) return;
        editingOccasion = null;
    }

    async function saveEditedOccasion(input: CreateOccasionInput) {
        const target = editingOccasion;
        if (!target) return;
        await updateOccasion(undefined, target.id, input, {
            syncInteractions: input.deriveInteractions !== false,
            syncDocument: input.syncDocumentBlock !== false,
        });
        await loadData();
        editingOccasion = null;
    }

    function handleHighlightAttendees(occasion: OccasionEntity) {
        if (!onOpenPeople || occasion.attendees.length === 0) return;
        const memberDocIds = occasion.attendees.map((a) => a.personDocId);
        onOpenPeople({
            memberDocIds,
            label: text("highlightAttendeesLabel", "活动记录 · {title}（{n}人）", { title: occasion.title, n: memberDocIds.length }),
        });
    }
</script>

<div class="lvct-occasions-hub">
    <!-- 指标概览条 -->
    <div class="occ-metrics-bar">
        <div class="metric-card">
            <span class="metric-title">{text("occTotalCount", "活动总数")}</span>
            <span class="metric-number ft__primary">{occasions.length}</span>
        </div>
        <div class="metric-card">
            <span class="metric-title">{text("occTotalAttendees", "累计参与人次")}</span>
            <span class="metric-number ft__success">{totalAttendees}</span>
        </div>
        <div class="metric-card">
            <span class="metric-title">{text("occThisYearCount", "本年活动场次")}</span>
            <span class="metric-number ft__warning">{thisYearCount}</span>
        </div>
        <div class="metric-card">
            <span class="metric-title">{text("occLinkedDocCount", "关联笔记沉淀")}</span>
            <span class="metric-number ft__info">{linkedDocCount}</span>
        </div>
    </div>

    <!-- 工具与筛选栏 -->
    <div class="occ-toolbar">
        <div class="search-input-box">
            <span class="search-icon"><Search size={14} strokeWidth={1.6} /></span>
            <input
                class="b3-text-field fn__block"
                type="search"
                bind:value={searchQuery}
                placeholder={text("occSearchPlaceholder", "搜索活动标题、地点、随行参与人或备忘…")}
            />
        </div>

        <div class="filter-controls">
            <select
                class="b3-select font-size-12"
                bind:value={typeFilter}
                aria-label={text("occFilterTypeAria", "按活动类型筛选")}
            >
                <option value="all">{text("occAllTypes", "全部类型")}</option>
                <option value="meeting">💼 {OCCASION_TYPE_LABELS.meeting.label}</option>
                <option value="meal">🍲 {OCCASION_TYPE_LABELS.meal.label}</option>
                <option value="wedding">💍 {OCCASION_TYPE_LABELS.wedding.label}</option>
                <option value="party">🍻 {OCCASION_TYPE_LABELS.party.label}</option>
                <option value="trip">✈️ {OCCASION_TYPE_LABELS.trip.label}</option>
                <option value="conference">🎙️ {OCCASION_TYPE_LABELS.conference.label}</option>
                <option value="other">🎉 {OCCASION_TYPE_LABELS.other.label}</option>
            </select>

            {#if onOpenOccasionDialog}
                <button
                    type="button"
                    class="b3-button b3-button--primary btn-new-occasion"
                    onclick={onOpenOccasionDialog}
                    title={text("newOccasionBtnTip", "记录聚餐、拜访、会议等多人活动")}
                >
                    <Plus size={14} strokeWidth={1.6} style="margin-right: 2px;" />
                    {text("newOccasionBtn", "记录新活动")}
                </button>
            {/if}
        </div>
    </div>

    {#if errorText}
        <div class="b3-snackbar--error" style="padding: 8px 12px; border-radius: 6px; font-size: 12px; margin-bottom: 8px;">
            {errorText}
        </div>
    {/if}

    <!-- 活动卡片列表 -->
    <div class="occ-content-list">
        {#if loading}
            <ViewState compact loading title={text("occLoading", "正在读取活动记录…")} />
        {:else if filteredOccasions.length === 0}
            <ViewState
                compact
                icon="calendar"
                title={searchQuery || typeFilter !== "all"
                    ? text("occNoMatch", "未找到符合当前筛选条件的活动记录。")
                    : text("occEmptyAll", "还没有活动记录。")}
                description={searchQuery || typeFilter !== "all" ? undefined : text("occEmptyDesc", "把聚餐、拜访、会议、出差等多人活动记在这里；保存后会为每位参与者生成互动记录。")}
            >
                {#if onOpenOccasionDialog && !searchQuery && typeFilter === "all"}
                    <button type="button" class="b3-button b3-button--outline" onclick={onOpenOccasionDialog}>
                        <Plus size={13} strokeWidth={1.6} style="margin-right: 2px;" /> {text("newOccasionBtn", "记录新活动")}
                    </button>
                {/if}
            </ViewState>
        {:else}
            <div class="occ-cards-grid">
                {#each filteredOccasions as occasion (occasion.id)}
                    {@const typeMeta = OCCASION_TYPE_LABELS[occasion.type] || OCCASION_TYPE_LABELS.other}
                    <div class="occ-card">
                        <div class="occ-card-top">
                            <div class="occ-card-meta-line">
                                <span class="occ-date-badge font-bold">
                                    <Calendar size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {occasion.date}{occasion.endDate ? ` ~ ${occasion.endDate}` : ""}
                                </span>
                                <span class="occ-type-tag">
                                    {typeMeta.icon} {typeMeta.label}
                                </span>
                                {#if occasion.place}
                                    <span class="occ-place-tag">
                                        <MapPin size={11} strokeWidth={1.6} class="lvct-icon-inline" /> {occasion.place}
                                    </span>
                                {/if}
                            </div>

                            <div class="occ-card-buttons">
                                <button
                                    type="button"
                                    class="b3-button b3-button--text b3-button--small btn-edit-occ"
                                    onclick={() => openEditOccasion(occasion)}
                                    disabled={Boolean(deletingId)}
                                    title={text("wb1_editOccasionTip", "编辑此条活动记录")}
                                    aria-label={text("wb1_editOccasionTip", "编辑此条活动记录")}
                                >
                                    <Pencil size={13} strokeWidth={1.6} />
                                </button>
                                <button
                                    type="button"
                                    class="b3-button b3-button--text b3-button--small btn-del-occ"
                                    onclick={() => openDeleteConfirm(occasion)}
                                    disabled={Boolean(deletingId)}
                                    title={text("deleteOccasionTip", "删除此条活动记录")}
                                    aria-label={text("deleteOccasionTip", "删除此条活动记录")}
                                >
                                    <Trash2 size={13} strokeWidth={1.6} />
                                </button>
                            </div>
                        </div>

                        <div class="occ-card-body">
                            <h4 class="occ-title">{occasion.title}</h4>
                            {#if occasion.note}
                                <p class="occ-note">
                                    💬 “{occasion.note}”
                                </p>
                            {/if}
                        </div>

                        <!-- 参会人员列表与名册高亮联动 -->
                        <div class="occ-attendees-bar">
                            <div class="occ-attendees-left">
                                <span class="attendees-label ft__smaller ft__on-surface-light">
                                    <Users size={12} strokeWidth={1.6} class="lvct-icon-inline" />
                                    {text("occAttendeesCount", "参会好友（{n}人）：", { n: occasion.attendees.length })}
                                </span>
                                <div class="attendee-chips">
                                    {#each occasion.attendees as attendee (attendee.personDocId)}
                                        <button
                                            type="button"
                                            class="attendee-chip"
                                            onclick={() => onOpenPerson?.(attendee.personDocId)}
                                            title={text("viewPersonProfileTip", "查看 {name} 画像", { name: attendee.name })}
                                        >
                                            <span class="attendee-avatar">{attendee.name.slice(0, 1)}</span>
                                            <span class="attendee-name">{attendee.name}</span>
                                            {#if attendee.role === "host"}
                                                <small class="role-badge">{text("occRoleHost", "主客")}</small>
                                            {/if}
                                        </button>
                                    {/each}
                                </div>
                            </div>

                            <div class="occ-card-actions">
                                {#if occasion.sourceDocId && onOpenDoc}
                                    <button
                                        type="button"
                                        class="b3-button b3-button--outline b3-button--small btn-open-note"
                                        onclick={() => onOpenDoc(occasion.sourceDocId!)}
                                        title={text("openLinkedNoteTip", "打开关联的思源笔记文档")}
                                    >
                                        <FileText size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("openLinkedNote", "来源笔记")}
                                    </button>
                                {/if}

                                {#if onOpenPeople && occasion.attendees.length > 0}
                                    <button
                                        type="button"
                                        class="b3-button b3-button--outline b3-button--small btn-highlight-people"
                                        onclick={() => handleHighlightAttendees(occasion)}
                                        title={text("highlightInRosterTip", "在联系人名册中筛选并高亮这些参与者")}
                                    >
                                        <Sparkles size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("highlightInRoster", "名册下钻")}
                                    </button>
                                {/if}

                                <button
                                    type="button"
                                    class="b3-button b3-button--outline b3-button--small btn-copy-memo"
                                    onclick={() => void handleCopyOccasionMemo(occasion)}
                                    title="复制为思源活动纪要文档 Markdown（包含全体参会人双链）"
                                >
                                    {#if copiedMemoId === occasion.id}
                                        <Check size={12} strokeWidth={1.6} class="lvct-text-success lvct-icon-inline" /> {text("c3_1254_contacts_occasions_copied", "已复制纪要")}
                                    {:else}
                                        <Copy size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("c3_1254_contacts_occasions_copy", "复制纪要")}
                                    {/if}
                                </button>
                            </div>
                        </div>
                    </div>
                {/each}
            </div>
        {/if}
    </div>

    <!-- 底部栏 -->
    <div class="occ-footer">
        <span class="ft__smaller ft__on-surface-light">
            {text("occFooterHint", "记录共同活动将自动在关系图谱中强化人物之间的共同经历与潜在连接。")}
        </span>
        <button type="button" class="b3-button b3-button--cancel" onclick={onClose}>
            {text("close", "关闭")}
        </button>
    </div>

    {#if editingOccasion}
        <div class="occ-edit-overlay" role="dialog" aria-modal="true" aria-label={text("wb1_occEditTitle", "编辑活动记录")}>
            <div class="occ-edit-card">
                <OccasionDialog
                    {i18n}
                    {people}
                    initialOccasion={editingOccasion}
                    {onListOccasions}
                    onSave={saveEditedOccasion}
                    onClose={closeEditOccasion}
                />
            </div>
        </div>
    {/if}

    {#if deleteTarget}
        <div class="occ-delete-overlay" role="alertdialog" aria-modal="true" aria-labelledby="lvct-occ-delete-title">
            <div class="occ-delete-card">
                <h3 id="lvct-occ-delete-title">{text("confirmDeleteOccasionTitle", "删除活动记录")}</h3>
                <p>{deleteAlsoInteractions
                    ? text("wb1_occDeleteAlsoDesc", "确认删除活动「{title}」吗？同时将移除该活动派生的个人互动记录，主笔记中的同步块将被自动清理。", { title: deleteTarget.title })
                    : text("confirmDeleteOccasionDesc", "确认删除活动「{title}」吗？已为各参与者生成的个人互动时间线将保留，主笔记中的同步块将被自动清理。", { title: deleteTarget.title })}</p>
                <label class="occ-delete-check">
                    <input type="checkbox" bind:checked={deleteAlsoInteractions} disabled={deleteBusy} />
                    <span>{text("wb1_occDeleteAlsoInteractions", "同时移除本次活动派生的互动记录")}</span>
                </label>
                {#if deleteError}<p class="lvct-form__error" role="alert">{deleteError}</p>{/if}
                <div class="occ-delete-actions">
                    <button type="button" class="b3-button b3-button--outline" disabled={deleteBusy} onclick={closeDeleteConfirm}>{text("cancel", "取消")}</button>
                    <button type="button" class="b3-button b3-button--error" disabled={deleteBusy} onclick={() => void confirmDeleteOccasion()}>
                        {deleteBusy ? text("wb1_occDeleting", "删除中…") : text("wb1_occDeleteConfirm", "确认删除")}
                    </button>
                </div>
            </div>
        </div>
    {/if}
</div>

<style>
    .lvct-occasions-hub {
        display: flex;
        flex-direction: column;
        gap: 12px;
        max-height: 80vh;
        max-height: 80dvh;
        min-width: 0;
        position: relative;
        @media (max-width: 640px) {
            flex: 1;
            min-height: 0;
            max-height: none;
        }
    }

    .occ-metrics-bar {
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
        .occ-metrics-bar {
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
        color: var(--lvct-text-1);
    }

    .occ-toolbar {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        justify-content: space-between;
    }

    .search-input-box {
        position: relative;
        flex: 1;
        min-width: min(220px, 100%);
    }

    .search-input-box input {
        padding-left: 28px;
        border-radius: var(--lv-r-pill, 9999px);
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
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;

        select {
            border-radius: var(--lv-r-pill, 9999px);
        }
    }

    .btn-new-occasion {
        white-space: nowrap;
        font-size: 12px;
        padding: 4px 10px;
        border-radius: var(--lv-r-pill, 9999px);
    }

    .occ-content-list {
        overflow-y: auto;
        padding-right: 4px;
        min-height: 240px;
        max-height: 58vh;
        max-height: 58dvh;
        @media (max-width: 640px) {
            flex: 1;
            min-height: 0;
            max-height: none;
        }
    }

    .occ-cards-grid {
        display: flex;
        flex-direction: column;
        gap: 10px;
    }

    .occ-card {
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

    .occ-card:hover {
        transform: translateY(-1px);
        box-shadow: var(--lvct-shadow-2);
        border-color: color-mix(in srgb, var(--lv-brand) 30%, var(--lvct-border-subtle));
    }

    .occ-card-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }

    .occ-card-meta-line {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
    }

    .occ-date-badge {
        font-size: 12px;
        font-weight: 600;
        color: var(--lvct-accent-text, #4756bc);
        background: var(--lv-brand-soft);
        padding: 2px 9px;
        border-radius: var(--lv-r-pill, 9999px);
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-variant-numeric: tabular-nums;
    }

    .occ-type-tag, .occ-place-tag {
        font-size: 12px;
        color: var(--lvct-text-2);
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 1px 8px;
        border-radius: var(--lv-r-pill, 9999px);
        background: var(--lvct-bg-app);
        border: 1px solid var(--lvct-color-border-200);
    }

    .btn-del-occ {
        width: 28px;
        height: 28px;
        min-width: 28px;
        min-height: 28px;
        padding: 0;
        color: var(--lvct-text-3);
        opacity: 0;
        border-radius: 50% !important;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        touch-action: manipulation;
        transition: opacity var(--lvct-dur-fast) var(--lvct-ease), color var(--lvct-dur-fast) var(--lvct-ease);

        &:hover {
            opacity: 1 !important;
            color: var(--lvct-danger, #ef4444);
        }

        &:focus-visible {
            opacity: 1;
            outline: 2px solid var(--lvct-accent);
        }

        @media (hover: none), (max-width: 768px) {
            opacity: 0.75;
            min-width: 36px;
            min-height: 36px;
        }
    }

    .occ-card:hover .btn-del-occ {
        opacity: 0.7;
    }

    .occ-card-body {
        display: flex;
        flex-direction: column;
        gap: 4px;
    }

    .occ-title {
        margin: 0;
        font-size: 14px;
        font-weight: 600;
        color: var(--lvct-text-2);
        word-break: break-word;
        overflow-wrap: break-word;
    }

    .occ-note {
        margin: 0;
        font-size: 12px;
        color: var(--lvct-text-2);
        font-style: italic;
        line-height: 1.5;
    }

    .occ-attendees-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding-top: 6px;
        border-top: 1px dashed var(--lvct-border-subtle);
    }

    .occ-attendees-left {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        flex: 1;
    }

    .attendee-chips {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
    }

    .attendee-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: 28px;
        background: var(--lvct-bg-canvas);
        border: 1px solid var(--lvct-border-subtle);
        padding: 2px 10px;
        border-radius: var(--lv-r-pill, 9999px);
        cursor: pointer;
        touch-action: manipulation;
        transition: border-color 0.15s ease, background-color 0.15s ease;
    }

    .attendee-chip:hover {
        border-color: var(--lvct-accent);
        background: var(--lvct-border-subtle);
    }

    .attendee-avatar {
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background: var(--lvct-border-subtle);
        color: var(--lvct-text-2);
        font-size: 12px;
        font-weight: 600;
        display: flex;
        align-items: center;
        justify-content: center;
    }

    .attendee-name {
        font-size: 12px;
        color: var(--lvct-text-2);
    }

    .role-badge {
        font-size: 12px;
        color: var(--lvct-accent-text, #4756bc);
        background: var(--lv-brand-soft, rgba(234, 88, 12, 0.1));
        padding: 2px 7px;
        border-radius: var(--lv-r-pill, 9999px);
    }

    .occ-card-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;

        .b3-button {
            border-radius: var(--lv-r-pill, 9999px);
        }
    }

    .occ-card-buttons {
        display: inline-flex;
        align-items: center;
        gap: 2px;
    }

    .btn-edit-occ {
        width: 28px;
        height: 28px;
        min-width: 28px;
        min-height: 28px;
        padding: 0;
        color: var(--lvct-text-3);
        opacity: 0;
        border-radius: 50% !important;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        touch-action: manipulation;
    }

    .occ-card:hover .btn-edit-occ {
        opacity: 0.7;
    }

    .btn-edit-occ:focus-visible,
    .btn-del-occ:focus-visible {
        opacity: 1;
        outline: 2px solid var(--lvct-accent);
        outline-offset: 1px;
    }

    .occ-edit-overlay,
    .occ-delete-overlay {
        position: absolute;
        inset: 0;
        z-index: 20;
        background: var(--lvct-bg-surface);
        border-radius: inherit;
        overflow: auto;
        padding: 12px;
        box-sizing: border-box;
    }

    .occ-edit-card,
    .occ-delete-card {
        background: var(--lvct-bg-elevated);
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 16px);
        padding: 14px;
    }

    .occ-delete-card {
        display: flex;
        flex-direction: column;
        gap: 10px;
        max-width: 460px;
        margin: 12px auto;
    }

    .occ-delete-card h3 {
        margin: 0;
        font-size: 15px;
    }

    .occ-delete-card p {
        margin: 0;
        font-size: 13px;
        line-height: 1.6;
        color: var(--lvct-text-2);
    }

    .occ-delete-check {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13px;
        min-height: 44px;
        cursor: pointer;
    }

    .occ-delete-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
    }

    .occ-delete-actions .b3-button {
        min-height: 44px;
        border-radius: var(--lv-r-pill, 9999px);
    }

    @media (max-width: 640px) {
        .btn-edit-occ,
        .btn-del-occ {
            width: 44px;
            height: 44px;
            min-width: 44px;
            min-height: 44px;
            opacity: 1;
        }
    }

    .occ-footer {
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
