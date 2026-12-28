<script lang="ts">
    /** E-28 跟进列表按人物/当前组织/部门/来源文档分组的多视角总览面板 */
    import type { FollowUpItem } from "../domain/followups";
    import { groupFollowUps, type FollowUpGroup } from "../domain/followups";
    import { translateText } from "../domain/translation";
    import { Layers } from "@lucide/svelte";

    let {
        i18n,
        items,
        personNameByDocId,
        orgNameByDocId,
        departmentByDocId,
        sourceLabelByFollowUpId,
        onOpenPerson,
    }: {
        i18n?: Readonly<Record<string, string>>;
        items: readonly FollowUpItem[];
        personNameByDocId: ReadonlyMap<string, string>;
        orgNameByDocId?: ReadonlyMap<string, string>;
        departmentByDocId?: ReadonlyMap<string, string>;
        sourceLabelByFollowUpId?: ReadonlyMap<string, string>;
        /** 点击条目时按人物文档 ID 打开详情 */
        onOpenPerson?: (docId: string) => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    const groups: FollowUpGroup[] = $derived(groupFollowUps(items, personNameByDocId, {
        orgNameByDocId,
        departmentByDocId,
        sourceLabelByFollowUpId,
    }));
    const openCount = $derived(items.filter((item) => item.status === "open").length);
    let selectedPerspective: "all" | "person" | "org" | "department" | "source" = $state("all");
    const displayedGroups = $derived.by(() => {
        if (selectedPerspective === "all") return groups;
        return groups.filter((g) => g.key === selectedPerspective);
    });
</script>

<details class="lvct-fu-group" aria-label={text("fuGroupTitle", "按视角分组")}>
    <summary class="lvct-fu-group__summary">
        <Layers size={14}/>
        <span>{text("fuGroupTitle", "按视角分组")}</span>
        <span class="ft__smaller ft__on-surface">
            {text("fuGroupCount", "{open} 条待办 / {total} 条", { open: openCount, total: items.length })}
        </span>
    </summary>
    {#if groups.length === 0}
        <p class="ft__smaller ft__on-surface">{text("fuGroupEmpty", "当前没有可分组的跟进事项。")}</p>
    {:else}
        <div class="lvct-fu-group__perspectives" role="tablist" aria-label="切换分组视角">
            <button
                type="button"
                role="tab"
                class="b3-button b3-button--text lvct-fu-group__pill"
                class:lvct-fu-group__pill--active={selectedPerspective === "all"}
                aria-selected={selectedPerspective === "all"}
                onclick={() => { selectedPerspective = "all"; }}
            >{text("graphTimelineAll", "全部")}</button>
            <button
                type="button"
                role="tab"
                class="b3-button b3-button--text lvct-fu-group__pill"
                class:lvct-fu-group__pill--active={selectedPerspective === "person"}
                aria-selected={selectedPerspective === "person"}
                onclick={() => { selectedPerspective = "person"; }}
            >{text("c3_1254_contacts_c4_068", "按人物")}</button>
            {#if orgNameByDocId && orgNameByDocId.size > 0}
                <button
                    type="button"
                    role="tab"
                    class="b3-button b3-button--text lvct-fu-group__pill"
                    class:lvct-fu-group__pill--active={selectedPerspective === "org"}
                    aria-selected={selectedPerspective === "org"}
                    onclick={() => { selectedPerspective = "org"; }}
                >{text("c3_1254_contacts_c4_069", "按组织")}</button>
            {/if}
            {#if departmentByDocId && departmentByDocId.size > 0}
                <button
                    type="button"
                    role="tab"
                    class="b3-button b3-button--text lvct-fu-group__pill"
                    class:lvct-fu-group__pill--active={selectedPerspective === "department"}
                    aria-selected={selectedPerspective === "department"}
                    onclick={() => { selectedPerspective = "department"; }}
                >{text("c3_1254_contacts_c4_070", "按部门")}</button>
            {/if}
            {#if sourceLabelByFollowUpId && sourceLabelByFollowUpId.size > 0}
                <button
                    type="button"
                    role="tab"
                    class="b3-button b3-button--text lvct-fu-group__pill"
                    class:lvct-fu-group__pill--active={selectedPerspective === "source"}
                    aria-selected={selectedPerspective === "source"}
                    onclick={() => { selectedPerspective = "source"; }}
                >{text("c3_1254_contacts_c4_071", "按文档")}</button>
            {/if}
        </div>
        <div class="lvct-fu-group__list">
            {#each displayedGroups as group (group.key + ":" + group.label)}
                <div class="lvct-fu-group__group">
                    <div class="lvct-fu-group__label">
                        {group.label}
                        <span class="lvct-fu-group__badge">{group.items.length}</span>
                    </div>
                    <ul>
                        {#each group.items as item (item.id)}
                            <li>
                                <button
                                    type="button"
                                    class="b3-button b3-button--text"
                                    disabled={!onOpenPerson}
                                    onclick={() => onOpenPerson?.(item.personDocId)}
                                >{personNameByDocId.get(item.personDocId) ?? item.personDocId}</button>
                                <span class="ft__smaller ft__on-surface">{item.title || text("dashKeepInTouch", "保持联系")} · {item.dueDate}</span>
                                <span
                                    class={`lvct-fu-group__status lvct-fu-group__status--${item.status}`}
                                    data-status={item.status}
                                >{item.status === "open" ? text("fuStatusOpen", "待办") : item.status === "done" ? text("fuStatusDone", "已完成") : text("fuStatusCancelled", "已取消")}</span>
                            </li>
                        {/each}
                    </ul>
                </div>
            {/each}
        </div>
    {/if}
</details>

<style>
.lvct-fu-group {
    margin-top: 8px;
    border-top: 1px dashed var(--lvct-border-subtle, rgba(0,0,0,0.08));
    padding-top: 8px;
}
.lvct-fu-group__summary {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    padding: 4px 0;
}
.lvct-fu-group__perspectives {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 6px 0 8px 0;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--lvct-border-subtle, rgba(0,0,0,0.06));
}
.lvct-fu-group__pill {
    padding: 3px 10px;
    font-size: 12px;
    border-radius: var(--lv-r-pill, 9999px);
    color: var(--lvct-text-2);
    background: transparent;
    opacity: 0.8;
    transition: transform 0.15s ease, background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease, color 0.15s ease, opacity 0.15s ease;
}
.lvct-fu-group__pill--active {
    background: var(--lvct-btn-primary-bg);
    color: var(--lvct-btn-primary-fg);
    opacity: 1;
    font-weight: 600;
}
.lvct-fu-group__list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 4px;
}
.lvct-fu-group__label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    font-size: 12px;
}
.lvct-fu-group__badge {
    display: inline-block;
    min-width: 20px;
    text-align: center;
    font-size: 12px;
    font-weight: 600;
    border-radius: var(--lv-r-pill, 9999px);
    background: color-mix(in srgb, var(--lv-brand) 12%, transparent);
    color: var(--lvct-accent-text);
    padding: 1px 6px;
}
.lvct-fu-group__group ul {
    margin: 2px 0 0 0;
    padding: 0 0 0 14px;
    list-style: none;
}
.lvct-fu-group__group li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 0;
}
.lvct-fu-group__status {
    font-size: 12px;
    font-weight: 500;
    border-radius: var(--lv-r-pill, 9999px);
    padding: 1px 8px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: transparent;
    border: 1px solid var(--lvct-color-border-200);
}
.lvct-fu-group__status::before {
    content: "";
    display: inline-block;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: currentColor;
    flex-shrink: 0;
    forced-color-adjust: none;
}
.lvct-fu-group__status--open {
    color: var(--lvct-accent-text);
    border-color: color-mix(in srgb, var(--lv-brand) 30%, transparent);
}
.lvct-fu-group__status--done {
    color: var(--lvct-success);
    border-color: color-mix(in srgb, var(--lvct-success) 30%, transparent);
}
.lvct-fu-group__status--cancelled {
    color: var(--lvct-text-3);
    border-color: var(--lvct-border-subtle);
}
</style>
