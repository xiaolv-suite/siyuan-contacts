<script lang="ts">
    import type { TrashContactEntry } from "../../domain/trash.ts";
    import type { ContactSummary } from "../../domain/person.ts";
    import { findDuplicatePairs } from "../../domain/duplicate-check.ts";
    import type { RestoreTrashOptions } from "../../services/trash.ts";
    import { daysUntilTrashExpiration, filterTrashEntries, resolveTrashDocumentLocation, TrashRestoreLocationPersistError } from "../../domain/trash.ts";
    import { translateText } from "../../domain/translation.ts";
    import { resolveAvatarUrl } from "../../shared/avatar-processor.ts";
    import ViewState from "../ViewState.svelte";
    import { confirmDialog } from "../../libs/confirm-dialog.ts";
    import { onDestroy } from "svelte";
    import { swipeDismiss } from "../../shared/swipe-dismiss.ts";
    import {
        Search,
        RotateCcw,
        Trash2,
        Clock,
        Phone,
    } from "@lucide/svelte";

    let {
        onListTrash,
        onRestoreContact,
        existingPeople = [],
        isMobile = false,
        onEmptyTrash,
        onOpenPerson,
        onClose,
        onRestored,
        i18n,
    }: {
        onListTrash?: () => Promise<TrashContactEntry[]>;
        onRestoreContact?: (entryId: string, options?: RestoreTrashOptions) => Promise<{ docId: string; itemId: string; name: string; warnings?: string[]; pathWarnings?: string[]; cancelled?: boolean; mergedIntoDocId?: string }>;
        existingPeople?: readonly ContactSummary[];
        isMobile?: boolean;
        onEmptyTrash?: () => Promise<void>;
        onOpenPerson?: (docId: string) => void;
        onClose: () => void;
        onRestored?: () => void;
        i18n?: Readonly<Record<string, string>>;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let alive = true;
    let loading = $state(true);
    let entries = $state<TrashContactEntry[]>([]);
    let searchQuery = $state("");
    let restoringId = $state<string | null>(null);
    let emptying = $state(false);
    let errorText = $state("");
    let successText = $state("");
    let pendingDuplicateRestore = $state<{ entry: TrashContactEntry; duplicates: ContactSummary[] } | null>(null);

    async function loadData(options?: { preserveError?: boolean }) {
        if (!onListTrash) {
            loading = false;
            return;
        }
        loading = true;
        try {
            const list = await onListTrash();
            if (alive) entries = list || [];
        } catch (e: unknown) {
            if (alive && !options?.preserveError) errorText = e instanceof Error ? e.message : String(e);
        } finally {
            if (alive) loading = false;
        }
    }

    $effect(() => {
        void loadData();
    });

    onDestroy(() => {
        alive = false;
    });

    const filteredEntries = $derived(filterTrashEntries(entries, searchQuery));

    function documentLocationText(entry: TrashContactEntry): string {
        const loc = resolveTrashDocumentLocation(entry);
        if (loc.kind === "restored") {
            return text("trashDocMovedOut", "文档已移出归档夹（{path}）", { path: loc.hpath ?? "" });
        }
        if (loc.kind === "archived") return text("trashArchivedDoc", "文档在「已删除人脉」");
        return text("trashDocKeptInPlace", "文档留在原位置");
    }

    function documentLocationTip(entry: TrashContactEntry): string {
        const loc = resolveTrashDocumentLocation(entry);
        if (loc.kind === "restored") {
            return text("trashDocRestoredTip", "快照保留；最近记录位置：{path}（位置以当前记录为准）", { path: loc.hpath ?? "" });
        }
        if (loc.kind === "archived") {
            return text("trashArchivedDocTip", "恢复时会自动把人物文档移回原路径：{path}", { path: loc.hpath ?? "" });
        }
        return text("trashDocKeptInPlace", "文档留在原位置");
    }

    function mergeConfirmText(entry: TrashContactEntry): string {
        const loc = resolveTrashDocumentLocation(entry);
        if (loc.kind === "restored") {
            return text("trashMergeConfirmRestored", "并入只合并结构化资料；文档已移出归档夹（{path}）；本次会删除 30 天回收站快照与自动恢复能力。", { path: loc.hpath ?? "" });
        }
        if (loc.kind === "archived") {
            return text("trashMergeConfirmArchived", "并入只合并结构化资料；本次会删除 30 天回收站快照与原路径自动恢复能力，归档源文档仍留在「已删除人脉」。");
        }
        return text("trashMergeConfirmInPlace", "并入只合并结构化资料；本次会删除 30 天回收站快照与自动恢复能力，源人物文档不会移动。");
    }

    function mergeSuccessText(entry: TrashContactEntry, targetName: string): string {
        const loc = resolveTrashDocumentLocation(entry);
        if (loc.kind === "restored") {
            return text("trashMergeSuccessRestored", "已并入「{name}」；文档已移出归档夹（{path}）；本次仅删除快照与自动恢复能力。", { name: targetName, path: loc.hpath ?? "" });
        }
        if (loc.kind === "archived") {
            return text("trashMergeSuccessArchived", "已并入「{name}」；归档原文档仍留在「已删除人脉」（{path}），不再支持自动移回原路径。", { name: targetName, path: entry.archive?.archivedHPath ?? loc.hpath ?? "" });
        }
        return text("trashMergeSuccessInPlace", "已并入「{name}」；源人物文档保持原位置。", { name: targetName });
    }

    function findDuplicatesForTrashEntry(entry: TrashContactEntry): ContactSummary[] {
        const others = existingPeople.filter((p) => p.docId !== entry.docId);
        if (others.length === 0) return [];
        const synthetic: ContactSummary = {
            docId: entry.docId,
            itemId: entry.itemId || entry.id,
            name: entry.name,
            phone: entry.snapshot.phone ?? "",
            email: entry.snapshot.email ?? "",
            wechat: entry.snapshot.wechat ?? "",
            website: entry.snapshot.website ?? "",
            birthday: entry.snapshot.birthday ?? "",
            isLunar: Boolean(entry.snapshot.isLunar),
            lunarLeap: Boolean(entry.snapshot.lunarLeap),
            group: entry.snapshot.group ?? "",
            tags: entry.snapshot.tags ?? [],
            relatedItemIds: entry.snapshot.relatedItemIds ?? [],
        };
        const pairs = findDuplicatePairs([synthetic, ...others]);
        const matched = new Map<string, ContactSummary>();
        for (const pair of pairs) {
            if (pair.a.docId === synthetic.docId) matched.set(pair.b.docId, pair.b);
            else if (pair.b.docId === synthetic.docId) matched.set(pair.a.docId, pair.a);
        }
        return [...matched.values()];
    }

    function mergedTargetName(entry: TrashContactEntry): string {
        if (!entry.mergedIntoDocId) return "";
        return existingPeople.find((p) => p.docId === entry.mergedIntoDocId)?.name || text("wb2_trashMergedTargetFallback", "主档联系人");
    }

    async function executeRestoreWithResolution(entry: TrashContactEntry, options?: RestoreTrashOptions) {
        if (!onRestoreContact || restoringId || emptying) return;
        if (entry.mergedIntoDocId) {
            errorText = text("wb2_trashMergedCannotRestore", "该条目已并入主档，不能再次恢复成空壳；请查看主档联系人。");
            return;
        }
        restoringId = entry.id;
        errorText = "";
        successText = "";
        pendingDuplicateRestore = null;
        try {
            const res = await onRestoreContact(entry.id, options);
            if (res?.cancelled) {
                return;
            }
            if (res?.mergedIntoDocId) {
                entries = entries.filter((e) => e.id !== entry.id);
                successText = mergeSuccessText(entry, res.name);
            } else if (res?.pathWarnings?.length) {
                if (res.warnings?.length) {
                    successText = `已恢复「${entry.name}」，文档已移到笔记本根目录（原父文档不存在）。`;
                    errorText = `部分关联关系未完成（快照已保留）：${res.warnings.join("；")}`;
                    await loadData();
                } else {
                    entries = entries.filter((e) => e.id !== entry.id);
                    successText = `已恢复「${entry.name}」，文档已移到笔记本根目录（原父文档不存在）；回收站快照已消费。`;
                }
            } else if (res?.warnings?.length) {
                errorText = `已恢复「${entry.name}」主体资料，但部分关联关系未完成（快照已保留）：${res.warnings.join("；")}`;
                await loadData();
            } else {
                entries = entries.filter((e) => e.id !== entry.id);
            }
            if (onRestored) onRestored();
        } catch (e: unknown) {
            errorText = e instanceof Error ? e.message : String(e);
            // 服务层可能已移回文档并写入 restoredHPath；错误后立即回读，避免同一抽屉继续用 stale 条目误报位置。
            // 回读失败必须保留上面的原恢复错误，不能被 loadData 内部覆盖。
            await loadData({ preserveError: true }).catch(() => {});
            if (e instanceof TrashRestoreLocationPersistError) {
                // 落盘失败且回滚失败：本次会话给该条目叠加已知实际位置/中性“未记录”，不得继续显示仍在归档夹。
                entries = entries.map((item) => item.id === entry.id && item.archive
                    ? { ...item, archive: { ...item.archive, restoredHPath: e.hpath ?? "文档位置未记录", restoredAt: Date.now() } }
                    : item);
            }
        } finally {
            restoringId = null;
        }
    }

    async function handleRestore(entry: TrashContactEntry) {
        if (!onRestoreContact || restoringId || emptying) return;
        if (entry.mergedIntoDocId) {
            errorText = text("wb2_trashMergedCannotRestore", "该条目已并入主档，不能再次恢复成空壳；请查看主档联系人。");
            return;
        }
        const duplicates = findDuplicatesForTrashEntry(entry);
        if (duplicates.length > 0) {
            pendingDuplicateRestore = { entry, duplicates };
            return;
        }
        await executeRestoreWithResolution(entry, { duplicateResolution: "restore_separate" });
    }

    async function handleEmpty() {
        if (!onEmptyTrash || emptying || Boolean(restoringId) || entries.length === 0) return;
        const confirmed = await confirmDialog({
            title: text("confirmEmptyTrashTitle", "清空回收站"),
            message: text("confirmEmptyTrashDesc", "确认清空回收站吗？回收站中所有联系人将被永久清除，此操作不可撤销。"),
        });
        if (!confirmed) return;

        emptying = true;
        errorText = "";
        try {
            await onEmptyTrash();
            entries = [];
            if (onRestored) onRestored();
        } catch (e: unknown) {
            errorText = e instanceof Error ? e.message : String(e);
        } finally {
            emptying = false;
        }
    }

    function formatRemovedDate(timestamp: number): string {
        const d = new Date(timestamp);
        const pad = (n: number) => String(n).padStart(2, "0");
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }
</script>

<div class="lvct-trash-drawer" use:swipeDismiss={{ onDismiss: onClose, threshold: 90, enabled: isMobile }}>
    <!-- 顶部状态栏 -->
    <div class="trash-header-bar">
        <div class="header-info">
            <span class="header-icon" aria-hidden="true">🗑️</span>
            <div class="header-text">
                <span class="header-sub ft__smaller ft__on-surface">
                    {text("trashHeaderDesc", "被删除的联系人在回收站安全缓冲 30 天，可随时一键恢复到数据库与名册中；超期自动永久清理。")}
                </span>
            </div>
        </div>

        <div class="header-actions">
            {#if entries.length > 0}
                <button
                    type="button"
                    class="b3-button b3-button--cancel btn-empty-trash"
                    onclick={handleEmpty}
                    disabled={emptying || Boolean(restoringId)}
                    title={text("emptyTrashBtnTip", "永久清空回收站内所有联系人")}
                >
                    <Trash2 size={13} class="lvct-icon-inline" />
                    {emptying ? text("emptyingTrash", "清空中…") : text("emptyTrashBtn", "清空回收站")}
                </button>
            {/if}
        </div>
    </div>

    <!-- 搜索与指标 -->
    <div class="trash-toolbar">
        <div class="search-input-box">
            <span class="search-icon"><Search size={14} /></span>
            <input
                class="b3-text-field fn__block"
                type="search"
                bind:value={searchQuery}
                placeholder={text("trashSearchPlaceholder", "搜索已删除联系人姓名、电话或分组…")}
            />
        </div>
        <span class="ft__smaller ft__on-surface-light trash-count-badge">
            {text("trashCountBadge", "回收站中：{n} 位联系人", { n: entries.length })}
        </span>
    </div>

    {#if successText}
        <div class="b3-snackbar--success" role="status" style="padding: 8px 12px; border-radius: 6px; font-size: 12px; margin-bottom: 8px; background: var(--b3-theme-primary-lightest); color: var(--b3-theme-on-background);">
            {successText}
        </div>
    {/if}
    {#if errorText}
        <div class="b3-snackbar--error" style="padding: 8px 12px; border-radius: 6px; font-size: 12px; margin-bottom: 8px;">
            {errorText}
        </div>
    {/if}

    {#if pendingDuplicateRestore}
        {@const dupCtx = pendingDuplicateRestore}
        {@const primaryDup = dupCtx.duplicates[0]}
        <div class="lvct-trash-dup-prompt" role="alertdialog" aria-label="恢复查重确认">
            <div class="ft__smaller">
                {text("c3_1254_contacts_trash_dupPrefix", "名册中已存在疑似相同联系人")} <b>{primaryDup.name}</b>{primaryDup.phone ? ` (${primaryDup.phone})` : ""}{text("c3_1254_contacts_trash_dupSuffix", "，请选择恢复方式：")}
            </div>
            <div class="ft__smaller ft__on-surface" style="margin: 6px 0 8px;">
                {mergeConfirmText(dupCtx.entry)}
            </div>
            <div class="lvct-trash-dup-actions">
                <button type="button" class="b3-button b3-button--cancel b3-button--small" onclick={() => (pendingDuplicateRestore = null)}>
                    {text("c3_1254_contacts_trash_cancelRestore", "取消恢复")}
                </button>
                <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => void executeRestoreWithResolution(dupCtx.entry, { duplicateResolution: "merge", mergeTargetDocId: primaryDup.docId })}>
                    {text("c3_1254_contacts_trash_mergeExisting", "并入已有联系人")}
                </button>
                <button type="button" class="b3-button b3-button--primary b3-button--small" onclick={() => void executeRestoreWithResolution(dupCtx.entry, { duplicateResolution: "restore_separate" })}>
                    {text("c3_1254_contacts_trash_restoreSeparate", "仍独立恢复")}
                </button>
            </div>
        </div>
    {/if}

    <!-- 列表区 -->
    <div class="trash-content-list">
        {#if loading}
            <ViewState compact loading title={text("trashLoading", "正在读取回收站列表…")} />
        {:else if filteredEntries.length === 0}
            <ViewState
                compact
                icon="check"
                title={searchQuery
                    ? text("trashNoMatch", "未找到符合搜索条件的已删除联系人。")
                    : text("trashEmptyAll", "🎉 回收站空空如也，所有联系人均在名册中安全运行。")}
                description={searchQuery ? undefined : text("trashEmptyDesc", "在名册或人物详情页删除联系人后，会在此处保留 30 天，误删随时可一键撤回。")}
            />
        {:else}
            <div class="trash-items-grid">
                {#each filteredEntries as entry (entry.id)}
                    {@const daysRemaining = daysUntilTrashExpiration(entry)}
                    <div class="trash-item-card">
                        <div class="trash-item-left">
                            <span class="trash-avatar">
                                {#if entry.snapshot.avatar}
                                    <img class="trash-avatar-img" src={resolveAvatarUrl(entry.snapshot.avatar)} alt={entry.name} />
                                {:else}
                                    {entry.name.slice(0, 1)}
                                {/if}
                            </span>
                            <div class="trash-item-main">
                                <div class="trash-item-title-row">
                                    <strong class="trash-item-name">{entry.name}</strong>
                                    {#if entry.snapshot.group}
                                        <span class="lvct-chip lvct-chip--group font-size-11">{entry.snapshot.group}</span>
                                    {/if}
                                    {#if entry.mergedIntoDocId}
                                        <span class="lvct-chip lvct-chip--tag font-size-11">{text("wb2_trashMergedBadge", "已并入「{name}」", { name: mergedTargetName(entry) })}</span>
                                    {:else}
                                        <span class="trash-days-pill {daysRemaining <= 3 ? 'is-urgent' : ''}">
                                            <Clock size={11} class="lvct-icon-inline" /> {text("trashDaysRemaining", "剩余 {n} 天", { n: daysRemaining })}
                                        </span>
                                    {/if}
                                </div>
                                <div class="trash-item-meta ft__smaller ft__on-surface-light">
                                    {#if entry.snapshot.phone}
                                        <span class="trash-meta-item">
                                            <Phone size={11} class="lvct-icon-inline" /> {entry.snapshot.phone}
                                        </span>
                                    {/if}
                                    <span class="trash-meta-item">
                                        {text("trashRemovedAt", "删除时间：{date}", { date: formatRemovedDate(entry.removedAt) })}
                                    </span>
                                    <span class="trash-meta-item" title={documentLocationTip(entry)}>
                                        {documentLocationText(entry)}
                                    </span>
                                </div>
                                {#if entry.snapshot.tags && entry.snapshot.tags.length > 0}
                                    <div class="trash-item-tags">
                                        {#each entry.snapshot.tags as tag, i (tag + ":" + i)}
                                            <span class="lvct-chip lvct-chip--tag font-size-11">#{tag}</span>
                                        {/each}
                                    </div>
                                {/if}
                            </div>
                        </div>

                        <div class="trash-item-actions">
                            {#if entry.mergedIntoDocId}
                                <span class="ft__smaller ft__on-surface">{text("wb2_trashMergedHint", "已并入主档，不会再次恢复成空壳")}</span>
                                {#if onOpenPerson}
                                    <button
                                        type="button"
                                        class="b3-button b3-button--outline b3-button--small btn-open-merged-target"
                                        style="min-height:44px;"
                                        onclick={() => { onClose(); onOpenPerson?.(entry.mergedIntoDocId!); }}
                                    >
                                        {text("wb2_trashOpenMergedTarget", "查看主档联系人")}
                                    </button>
                                {/if}
                            {:else}
                                <button
                                    type="button"
                                    class="b3-button b3-button--outline b3-button--small btn-restore-contact"
                                    onclick={() => void handleRestore(entry)}
                                    disabled={Boolean(restoringId) || emptying}
                                    title={text("restoreContactTip", "一键将联系人及历史数据完整恢复至数据库与名册")}
                                >
                                    <RotateCcw size={12} class="lvct-icon-inline" />
                                    {restoringId === entry.id ? text("restoringContact", "恢复中…") : text("restoreContactBtn", "恢复联系人")}
                                </button>
                            {/if}
                        </div>
                    </div>
                {/each}
            </div>
        {/if}
    </div>

    <!-- 底部操作栏 -->
    <div class="trash-footer">
        <span class="ft__smaller ft__on-surface-light">
            {text("trashFooterHint", "30 天缓冲期结束后，插件会清理超期快照；人物文档不会被删除，已归档到「已删除人脉」的文档会留在该文件夹，可手动移回。")}
        </span>
        <button type="button" class="b3-button b3-button--cancel" onclick={onClose}>
            {text("close", "关闭")}
        </button>
    </div>
</div>

<style>
    .lvct-trash-drawer {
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

    .lvct-trash-dup-prompt {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px 12px;
        border-radius: var(--lvct-r-md, 12px);
        background: var(--lvct-bg-app);
        border: 1px solid var(--lvct-accent-line, var(--lvct-color-border-200));
    }

    .lvct-trash-dup-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        justify-content: flex-end;
    }

    .trash-header-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 12px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--lvct-color-border-200, rgba(44, 28, 16, 0.05));
    }

    .header-info {
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .header-icon {
        font-size: 20px;
    }

    .header-text {
        display: flex;
        flex-direction: column;
    }

    .trash-toolbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
    }

    .search-input-box {
        position: relative;
        flex: 1 1 180px;
        min-width: 0;
        max-width: 320px;
        @media (max-width: 640px) {
            max-width: 100%;
            width: 100%;
        }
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

    .trash-content-list {
        overflow-y: auto;
        padding-right: 4px;
        min-height: 220px;
        max-height: 54vh;
        max-height: 54dvh;
        @media (max-width: 640px) {
            flex: 1;
            min-height: 0;
            max-height: none;
        }
    }

    .trash-items-grid {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .trash-item-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 16px;
        background: var(--lvct-bg-surface);
        border: 1px solid var(--lvct-border-subtle, var(--lvct-border-subtle));
        border-radius: var(--lvct-r-card, 16px);
        box-shadow: var(--lvct-shadow-1, 0 2px 8px rgba(0, 0, 0, 0.06));
        gap: 12px;
        transition: transform var(--lvct-dur-fast) var(--lvct-ease), box-shadow var(--lvct-dur-fast) var(--lvct-ease), border-color var(--lvct-dur-fast) var(--lvct-ease);

        @media (max-width: 640px) {
            flex-direction: column;
            align-items: stretch;
            gap: 10px;

            .trash-item-actions {
                display: flex;
                justify-content: flex-end;
                width: 100%;
                gap: 8px;
            }
        }

        &:hover {
            transform: translateY(-1px);
            box-shadow: 0 4px 14px rgba(28, 24, 21, 0.08);
            border-color: color-mix(in srgb, var(--lv-brand) 30%, var(--lvct-border-subtle));
        }
    }

    .trash-item-left {
        display: flex;
        align-items: center;
        gap: 12px;
        flex: 1;
        min-width: 0;
    }

    .trash-avatar {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        background: var(--lvct-border-subtle);
        color: var(--lvct-text-2);
        font-weight: 600;
        font-size: 14px;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        overflow: hidden;
    }

    .trash-avatar-img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        border-radius: inherit;
    }

    .trash-item-main {
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 0;
    }

    .trash-item-title-row {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
    }

    .trash-item-name {
        font-size: 14px;
        color: var(--lvct-text-2);
    }

    .trash-days-pill {
        font-size: 12px;
        padding: 1px 6px;
        border-radius: 999px;
        background: var(--lv-brand-soft, rgba(234, 88, 12, 0.1));
        color: var(--lvct-accent-text, #4756bc);
        display: inline-flex;
        align-items: center;
        gap: 2px;
    }

    .trash-days-pill.is-urgent {
        background: var(--lvct-danger-soft, rgba(239, 68, 68, 0.12));
        color: var(--lvct-danger, #ef4444);
        font-weight: 600;
    }

    .trash-item-meta {
        display: flex;
        align-items: center;
        gap: 12px;
        font-size: 12px;
    }

    .trash-meta-item {
        display: inline-flex;
        align-items: center;
        gap: 3px;
    }

    .trash-item-tags {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-wrap: wrap;
    }

    .trash-item-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
    }

    .btn-restore-contact {
        white-space: nowrap;
    }

    .trash-footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding-top: 8px;
        border-top: 1px solid var(--lvct-border-subtle);
        margin-top: 4px;
    }
</style>
