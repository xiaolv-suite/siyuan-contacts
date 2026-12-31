<script lang="ts">
    import { Calendar } from "@lucide/svelte";
    import { requestErrorMessage } from "../../../shared/error-presenter";
    import { isImeComposing } from "../../../libs/core/lv-ime";
    import type { ContactSummary } from "../../../domain/person";
    import {
        ANNIVERSARY_CATEGORIES,
        ANNIVERSARY_CATEGORY_LABELS,
        DEFAULT_ANNIVERSARY_REMIND_OFFSETS,
        anniversaryRemindOffsets,
        newAnniversaryId,
        type AnniversaryCategory,
        type AnniversaryItem,
    } from "../../../domain/anniversaries.ts";
    import { toLocalDateKey } from "../../../domain/date-key.ts";

    let {
        person,
        anniversaries,
        loading = false,
        error = $bindable(""),
        busyAnnivId = $bindable(""),
        addingAnniv = $bindable(false),
        editingAnnivId = $bindable(""),
        onAnniversariesChange,
        onAddAnniversary,
        onUpdateAnniversary,
        onRemoveAnniversary,
        onExportAnniversariesIcs,
        onChanged,
        onSyncDocProfile,
        text,
    }: {
        person: ContactSummary;
        anniversaries: AnniversaryItem[];
        loading?: boolean;
        error?: string;
        busyAnnivId?: string;
        addingAnniv?: boolean;
        editingAnnivId?: string;
        onAnniversariesChange: (next: AnniversaryItem[]) => void;
        onAddAnniversary?: (item: AnniversaryItem) => Promise<AnniversaryItem[]>;
        onUpdateAnniversary?: (docId: string, annivId: string, patch: Partial<AnniversaryItem>) => Promise<AnniversaryItem[]>;
        onRemoveAnniversary: (annivId: string) => Promise<void>;
        onExportAnniversariesIcs?: (person: ContactSummary, items: readonly AnniversaryItem[]) => { filename: string; content: string };
        onChanged: () => void;
        onSyncDocProfile?: () => void;
        text: (key: string, fallback: string, values?: Record<string, string | number>) => string;
    } = $props();

    let newAnnivTitle = $state("");
    let newAnnivCategory = $state<AnniversaryCategory>("wedding");
    let newAnnivDate = $state(toLocalDateKey(new Date()));
    let newAnnivLunar = $state(false);
    let newAnnivLunarLeap = $state(false);
    let newAnnivOffsets = $state<number[]>([30, 14, 7, 1]);
    let editAnnivTitle = $state("");
    let editAnnivCategory = $state<AnniversaryCategory>("wedding");
    let editAnnivDate = $state("");
    let editAnnivLunar = $state(false);
    let editAnnivLunarLeap = $state(false);
    let editAnnivOffsets = $state<number[]>([]);

    $effect(() => {
        void person.docId;
        editingAnnivId = "";
        editAnnivTitle = "";
        editAnnivOffsets = [];
    });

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

    async function handleAddAnniversary() {
        if (!onAddAnniversary || addingAnniv || !newAnnivTitle.trim()) return;
        const targetDocId = person.docId;
        addingAnniv = true;
        error = "";
        try {
            const offsets = newAnnivOffsets.length ? [...newAnnivOffsets] : [7];
            const item: AnniversaryItem = {
                id: newAnniversaryId(),
                personDocId: targetDocId,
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
            if (person.docId === targetDocId) {
                onAnniversariesChange(list);
                newAnnivTitle = "";
                newAnnivLunarLeap = false;
                newAnnivOffsets = [...DEFAULT_ANNIVERSARY_REMIND_OFFSETS];
                onChanged();
                onSyncDocProfile?.();
            }
        } catch (err) {
            if (person.docId === targetDocId) error = requestErrorMessage(err);
        } finally {
            addingAnniv = false;
        }
    }

    async function handleSaveAnniversaryEdit(): Promise<void> {
        if (!onUpdateAnniversary || !editingAnnivId || Boolean(busyAnnivId) || !editAnnivTitle.trim()) return;
        const targetDocId = person.docId;
        const id = editingAnnivId;
        busyAnnivId = id;
        error = "";
        try {
            const offsets = editAnnivOffsets.length ? [...editAnnivOffsets].sort((a, b) => b - a) : [7];
            const list = await onUpdateAnniversary(targetDocId, id, {
                title: editAnnivTitle.trim(),
                category: editAnnivCategory,
                date: editAnnivDate,
                isLunar: editAnnivLunar,
                ...(editAnnivLunar && editAnnivLunarLeap ? { lunarLeap: true } : { lunarLeap: false }),
                remindDaysBefore: Math.max(...offsets),
                remindOffsets: offsets,
            });
            if (person.docId === targetDocId) {
                onAnniversariesChange(list);
                cancelEditAnniversary();
                onChanged();
                onSyncDocProfile?.();
            }
        } catch (err) {
            if (person.docId === targetDocId) error = requestErrorMessage(err);
        } finally {
            busyAnnivId = "";
        }
    }

    async function handleToggleAnnivRemind(anniv: AnniversaryItem) {
        if (!onUpdateAnniversary || Boolean(busyAnnivId)) return;
        const targetDocId = person.docId;
        busyAnnivId = anniv.id;
        const nextDisabled = !anniv.remindDisabled;
        try {
            const list = await onUpdateAnniversary(targetDocId, anniv.id, { remindDisabled: nextDisabled });
            if (person.docId === targetDocId) {
                onAnniversariesChange(list);
                onChanged();
                onSyncDocProfile?.();
            }
        } catch (err) {
            if (person.docId === targetDocId) error = requestErrorMessage(err);
        } finally {
            busyAnnivId = "";
        }
    }

    function handleExportIcs() {
        if (!onExportAnniversariesIcs) return;
        const res = onExportAnniversariesIcs(person, anniversaries);
        const blob = new Blob([res.content], { type: "text/calendar;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = res.filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
    }
</script>

<section class="lvct-detail__section lvct-detail__anniversaries">
    <div class="lvct-detail__section-head">
        <h4 style="margin: 0;">{text("c3_personDetailImportantDatesAnniversariesP0", "重要日期与纪念日 ({p0})", { p0: anniversaries.length })}</h4>
        {#if onExportAnniversariesIcs && (person.birthday || anniversaries.length > 0)}
            <button type="button" class="b3-button b3-button--text b3-button--small" style="margin-left: auto;" onclick={handleExportIcs}>
                <Calendar size={13} style="margin-right: 2px;" /> {text("exportIcsBtn", "导出 .ics 日历")}
            </button>
        {/if}
    </div>
    {#if error}<p class="ft__smaller lvct-text-danger" role="alert">{error}</p>{/if}
    <div class="lvct-detail__anniv-form fn__flex" style="flex-wrap: wrap; gap: 6px; margin: 6px 0;">
        <input
            class="b3-text-field fn__flex-1"
            type="text"
            placeholder="纪念日名称（如：相识周年、结婚纪念）"
            aria-label="纪念日名称"
            bind:value={newAnnivTitle}
            disabled={addingAnniv || loading}
            onkeydown={(e) => { if (isImeComposing(e)) return; if (e.key === "Enter") { e.preventDefault(); void handleAddAnniversary(); } }}
        />
        <select class="b3-select" aria-label="纪念日分类" bind:value={newAnnivCategory} disabled={addingAnniv || loading}>
            {#each ANNIVERSARY_CATEGORIES as cat (cat)}<option value={cat}>{ANNIVERSARY_CATEGORY_LABELS[cat].label}</option>{/each}
        </select>
        <input class="b3-text-field" type="date" aria-label="纪念日日期" bind:value={newAnnivDate} disabled={addingAnniv || loading} />
        <label class="fn__flex" style="align-items: center; gap: 4px; font-size: 12px;">
            <input type="checkbox" bind:checked={newAnnivLunar} disabled={addingAnniv || loading} />
            <span>{text("formLunar", "农历")}</span>
        </label>
        {#if newAnnivLunar}
            <label class="fn__flex" style="align-items: center; gap: 4px; font-size: 12px;">
                <input type="checkbox" bind:checked={newAnnivLunarLeap} disabled={addingAnniv || loading} />
                <span>{text("wb2_mergeLunarLeap", "闰月")}</span>
            </label>
        {/if}
        <div class="lvct-detail__anniv-offsets" style="display: flex; flex-wrap: wrap; gap: 4px 8px; width: 100%;" role="group" aria-label="提前筹备档位">
            {#each [30, 14, 7, 1] as offset (offset)}
                <label class="fn__flex" style="align-items: center; gap: 3px; font-size: 12px;">
                    <input type="checkbox" checked={newAnnivOffsets.includes(offset)} disabled={addingAnniv || loading} onchange={() => toggleAnnivOffset("new", offset)} />
                    <span>{text("c3_personDetailP0DaysAgo", "{p0}天前", { p0: offset })}</span>
                </label>
            {/each}
        </div>
        <button type="button" class="b3-button b3-button--outline" disabled={addingAnniv || loading || !newAnnivTitle.trim()} onclick={handleAddAnniversary}>{text("c3_personDetailAddAnniversary", "添加纪念日")}</button>
    </div>
    {#if anniversaries.length > 0}
        <ul class="lvct-detail__topics-list">
            {#each anniversaries as anniv (anniv.id)}
                <li class="lvct-detail__topic-item">
                    {#if editingAnnivId === anniv.id}
                        <div class="lvct-detail__anniv-edit" style="display: flex; flex-wrap: wrap; gap: 6px; width: 100%;">
                            <input class="b3-text-field fn__flex-1" bind:value={editAnnivTitle} disabled={Boolean(busyAnnivId)} aria-label="编辑纪念日名称" />
                            <select class="b3-select" bind:value={editAnnivCategory} disabled={Boolean(busyAnnivId)} aria-label="编辑纪念日分类">
                                {#each ANNIVERSARY_CATEGORIES as cat (cat)}<option value={cat}>{ANNIVERSARY_CATEGORY_LABELS[cat].label}</option>{/each}
                            </select>
                            <input class="b3-text-field" type="date" bind:value={editAnnivDate} disabled={Boolean(busyAnnivId)} aria-label="编辑纪念日日期" />
                            <label class="fn__flex" style="align-items: center; gap: 4px; font-size: 12px;"><input type="checkbox" bind:checked={editAnnivLunar} disabled={Boolean(busyAnnivId)} /><span>{text("formLunar", "农历")}</span></label>
                            {#if editAnnivLunar}
                                <label class="fn__flex" style="align-items: center; gap: 4px; font-size: 12px;"><input type="checkbox" bind:checked={editAnnivLunarLeap} disabled={Boolean(busyAnnivId)} /><span>{text("wb2_mergeLunarLeap", "闰月")}</span></label>
                            {/if}
                            <div class="lvct-detail__anniv-offsets" style="display: flex; flex-wrap: wrap; gap: 4px 8px; width: 100%;" role="group" aria-label="编辑提前筹备档位">
                                {#each [30, 14, 7, 1] as offset (offset)}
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
                            <button type="button" class="b3-button b3-button--cancel" aria-label="删除纪念日" disabled={Boolean(busyAnnivId)} onclick={() => void onRemoveAnniversary(anniv.id)}>×</button>
                        </span>
                    {/if}
                </li>
            {/each}
        </ul>
    {/if}
</section>
