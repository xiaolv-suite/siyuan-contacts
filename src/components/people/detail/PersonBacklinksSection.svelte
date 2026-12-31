<script lang="ts">
    import { onDestroy } from "svelte";
    import {
        AtSign,
        Calendar,
        Check,
        ChevronDown,
        ChevronRight,
        Copy,
        FileText,
        Link,
        Link2,
        RefreshCw,
        Zap,
    } from "@lucide/svelte";
    import { copyPlainText } from "../../../shared/clipboard";
    import { requestErrorMessage } from "../../../shared/error-presenter";
    import { isBacklinkOverflow, toggleBacklinkExpanded } from "../../../domain/backlink-clamp";
    import { inferInteractionType, parseBacklinkOccurredTime } from "../../../domain/backlink-converter";
    import { groupByMonth } from "../../../domain/date-review";
    import {
        INTERACTION_TYPES,
        INTERACTION_TYPE_LABELS,
        type InteractionType,
    } from "../../../domain/interactions";
    import type { BacklinkMentionItem } from "../../../services/insights";

    export interface EditingBacklinkDraft {
        blockId: string;
        date: string;
        type: InteractionType;
        note: string;
        originalItem: BacklinkMentionItem;
    }

    let {
        personName,
        backlinks,
        allConvertedBlockIds,
        busy = false,
        insightsLoading = false,
        batchConverting = false,
        copiedBlockUriId = "",
        editingBacklink = $bindable<EditingBacklinkDraft | null>(null),
        onRefresh,
        onOpenDoc,
        onCopyBlockUri,
        onStartEditBacklink,
        onCommitEditBacklink,
        onConvertBacklink,
        onConvertAllBacklinks,
        onError,
        text,
    }: {
        personName: string;
        backlinks: readonly BacklinkMentionItem[];
        allConvertedBlockIds: ReadonlySet<string>;
        busy?: boolean;
        insightsLoading?: boolean;
        batchConverting?: boolean;
        copiedBlockUriId?: string;
        editingBacklink?: EditingBacklinkDraft | null;
        onRefresh: () => void;
        onOpenDoc: (docId: string) => void;
        onCopyBlockUri: (blockId: string, event?: MouseEvent) => void;
        onStartEditBacklink: (item: BacklinkMentionItem) => void;
        onCommitEditBacklink: () => void;
        onConvertBacklink: (item: BacklinkMentionItem) => void;
        onConvertAllBacklinks: () => void;
        onError: (msg: string) => void;
        text: (key: string, fallback: string, values?: Record<string, string | number>) => string;
    } = $props();

    let backlinkQuery = $state("");
    let backlinkFilterKind = $state<"all" | "link" | "mention">("all");
    let backlinksCollapsed = $state(false);
    let expandedBacklinkIds = $state<string[]>([]);
    let overflowingBacklinkIds = $state<string[]>([]);
    let backlinkSummaryCopied = $state(false);
    let backlinkSummaryTimer: ReturnType<typeof setTimeout> | null = null;

    onDestroy(() => {
        if (backlinkSummaryTimer) clearTimeout(backlinkSummaryTimer);
    });

    const filteredBacklinks = $derived.by(() => {
        let list = [...backlinks];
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

    const unconvertedCount = $derived(
        backlinks.filter((item) => !allConvertedBlockIds.has(item.blockId)).length,
    );

    function isBacklinkExpanded(id: string): boolean {
        return expandedBacklinkIds.includes(id);
    }

    function toggleBacklinkCard(id: string): void {
        expandedBacklinkIds = toggleBacklinkExpanded(expandedBacklinkIds, id);
    }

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

    async function copyBacklinkSummaryMarkdown() {
        if (!filteredBacklinks.length) return;
        const lines = [`## 关于 ${personName} 的笔记反链与提及（共 ${filteredBacklinks.length} 条）`, ""];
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
            onError(`复制反链摘要失败：${requestErrorMessage(err)}`);
        }
    }
</script>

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
            <h4 style="margin: 0; display: inline-flex; align-items: center; gap: 5px;"><Link2 size={14.5} strokeWidth={1.6} /> {text("c3_personDetailNoteJournalBacklinksP0", "笔记与日志反链（{p0}）", { p0: backlinks.length })}</h4>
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
                onclick={onRefresh}
            ><RefreshCw size={12} strokeWidth={1.6} class={insightsLoading ? "fn__rotate" : ""} /> <span>{text("c3_personDetailRefreshBacklinks", "刷新反链")}</span></button>
            {#if !backlinksCollapsed && unconvertedCount > 0}
                <button
                    type="button"
                    class="b3-button b3-button--outline b3-button--small lvct-detail__backlinks-convert-all"
                    disabled={busy || batchConverting}
                    onclick={onConvertAllBacklinks}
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
                >{text("c3_personDetailAllP0", "全部 ({p0})", { p0: backlinks.length })}</button>
                <button
                    type="button"
                    class="lvct-seg__item"
                    class:lvct-seg__item--active={backlinkFilterKind === "link"}
                    aria-pressed={backlinkFilterKind === "link"}
                    onclick={() => (backlinkFilterKind = "link")}
                ><Link2 size={12} strokeWidth={1.6} /><span>{text("c3_personDetailLinksP0", "双链 ({p0})", { p0: backlinks.filter((i) => i.kind === "link").length })}</span></button>
                <button
                    type="button"
                    class="lvct-seg__item"
                    class:lvct-seg__item--active={backlinkFilterKind === "mention"}
                    aria-pressed={backlinkFilterKind === "mention"}
                    onclick={() => (backlinkFilterKind = "mention")}
                ><AtSign size={12} strokeWidth={1.6} /><span>{text("c3_personDetailMentionsP0", "提及 ({p0})", { p0: backlinks.filter((i) => i.kind === "mention").length })}</span></button>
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
                                    onclick={() => onOpenDoc(bItem.rootId)}
                                >{text("captureOpenNote", "打开原笔记")}</button>
                                <button
                                    type="button"
                                    class="lvct-detail__ghost-btn lvct-detail__copy-block-ref-btn"
                                    title="点击复制块引用深度定位链接，按住 Ctrl 点击可直接在思源中打开定位该块"
                                    onclick={(e) => onCopyBlockUri(bItem.blockId, e)}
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
                                        onclick={() => onStartEditBacklink(bItem)}
                                    >{editingBacklink?.blockId === bItem.blockId ? "收起微调" : "微调转入"}</button>
                                {/if}
                                <button
                                    type="button"
                                    class="b3-button b3-button--outline b3-button--small lvct-detail__convert-btn"
                                    class:lvct-text-success={allConvertedBlockIds.has(bItem.blockId)}
                                    title={allConvertedBlockIds.has(bItem.blockId) ? "已转录为互动事件" : `按历史日期 ${timeInfo.localDate} 转录为正式互动事件`}
                                    disabled={busy || allConvertedBlockIds.has(bItem.blockId)}
                                    onclick={() => onConvertBacklink(bItem)}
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
                                    {#each INTERACTION_TYPES as itype (itype)}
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
                                    onclick={onCommitEditBacklink}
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
