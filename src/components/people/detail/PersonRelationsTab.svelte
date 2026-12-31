<script lang="ts">
    import { FileText, List, Network, Pencil, Sparkles, User } from "@lucide/svelte";
    import ViewState from "../../ViewState.svelte";
    import MiniRelationRadar from "../MiniRelationRadar.svelte";
    import PersonPicker from "../PersonPicker.svelte";
    import { confirmDialog } from "../../../libs/confirm-dialog";
    import { createRelationGraphHostBridge } from "../../graph/graph-host-bridge";
    import {
        RELATION_CLOSENESS_LEVELS,
        RELATION_EDGE_TYPES,
        relationClosenessLabel,
        relationEdgeKey,
        relationEdgeTypeLabel,
        type RelationCloseness,
        type RelationEdgeMeta,
        type RelationEdgeType,
    } from "../../../domain/relation-meta";
    import type { ContactSummary } from "../../../domain/person";
    import type { PersonTieRecommendation } from "../../../domain/connections-discovery";

    let {
        current,
        relatedPeople = [],
        others = [],
        candidates = [],
        relationCandidates = [],
        recommendedTies = [],
        pendingRelationProjections = [],
        othersLoading = false,
        othersError = "",
        busy = false,
        onLoadOthers,
        onNavigate,
        onOpenPersonDoc,
        onClose,
        onMutateRelation,
        onRetryProjections,
        onEditRelation,
        onOpenGraph,
        text = (_k: string, fb: string, values?: Record<string, string | number>) =>
            fb.replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? `{${name}}`)),
    }: {
        current: ContactSummary;
        relatedPeople: ContactSummary[];
        others: ContactSummary[];
        candidates: ContactSummary[];
        relationCandidates: Array<{ id: string; label: string; subLabel?: string }>;
        recommendedTies: PersonTieRecommendation[];
        pendingRelationProjections: Array<{ docId: string; message?: string }>;
        othersLoading?: boolean;
        othersError?: string;
        busy?: boolean;
        onLoadOthers: () => void;
        onNavigate: (person: ContactSummary) => void;
        onOpenPersonDoc: (docId: string) => void;
        onClose: () => void;
        onMutateRelation: (action: "add" | "remove", target: ContactSummary) => void;
        onRetryProjections: () => void;
        onEditRelation?: (person: ContactSummary) => void;
        onOpenGraph?: (docId: string) => void;
        text?: (key: string, fallback: string, values?: Record<string, string | number>) => string;
    } = $props();

    let relationViewMode: "radar" | "list" = $state("radar");
    let relationPicker: any = $state(null);
    const relationBridge = createRelationGraphHostBridge();
    let relationMeta: Record<string, RelationEdgeMeta> = $state({});
    let editingEdgeDocId = $state("");
    let editType = $state<RelationEdgeType | "">("");
    let editCloseness = $state<RelationCloseness>("normal");
    let editNote = $state("");
    let editBusy = $state(false);
    let editError = $state("");
    let editSavedDocId = $state("");
    let metaVersion = 0;

    function errorMessage(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }

    async function loadRelationMeta(): Promise<void> {
        const version = ++metaVersion;
        try {
            const loaded = await relationBridge.loadRelationEdgeMeta();
            if (version === metaVersion) relationMeta = loaded ?? {};
        } catch {
            if (version === metaVersion) relationMeta = {};
        }
    }

    $effect(() => {
        // 关系列表或当前人物变化时重新读取边补充信息（类型/亲近程度）。
        current.docId;
        relatedPeople.map((person) => person.docId).join(",");
        void loadRelationMeta();
    });

    function metaFor(other: ContactSummary): RelationEdgeMeta | undefined {
        return relationMeta[relationEdgeKey(current.docId, other.docId)];
    }

    async function requestRemoveRelation(other: ContactSummary): Promise<void> {
        if (busy) return;
        const confirmed = await confirmDialog({
            title: text("wb1_removeRelationTitle", "解除关系"),
            message: text("wb1_removeRelationMsg", "确定解除与「{name}」的关系吗？", { name: other.name }),
            confirmLabel: text("wb1_removeRelationConfirm", "解除关系"),
            cancelLabel: text("cancel", "取消"),
            danger: true,
        });
        if (confirmed) onMutateRelation("remove", other);
    }

    async function handleEditRelation(other: ContactSummary): Promise<void> {
        if (busy) return;
        if (onEditRelation) {
            onEditRelation(other);
            return;
        }
        if (editingEdgeDocId === other.docId) {
            editingEdgeDocId = "";
            editError = "";
            return;
        }
        editSavedDocId = "";
        editError = "";
        editBusy = true;
        try {
            const loaded = await relationBridge.loadRelationEdgeMeta();
            relationMeta = loaded ?? {};
            const meta = loaded?.[relationEdgeKey(current.docId, other.docId)];
            editType = meta?.type ?? "";
            editCloseness = meta?.closeness ?? "normal";
            editNote = meta?.note ?? "";
            editingEdgeDocId = other.docId;
        } catch (error) {
            editError = errorMessage(error);
            editingEdgeDocId = other.docId;
        } finally {
            editBusy = false;
        }
    }

    async function saveEdgeRelation(other: ContactSummary): Promise<void> {
        if (editBusy) return;
        editBusy = true;
        editError = "";
        try {
            await relationBridge.saveRelationEdgeMeta(undefined, {
                sourceDocId: current.docId,
                targetDocId: other.docId,
                type: editType || undefined,
                closeness: editCloseness,
                note: editNote,
            });
            await loadRelationMeta();
            editSavedDocId = other.docId;
            editingEdgeDocId = "";
        } catch (error) {
            editError = errorMessage(error);
        } finally {
            editBusy = false;
        }
    }

    function handleOpenGraph(other: ContactSummary): void {
        if (onOpenGraph) {
            onOpenGraph(other.docId);
            return;
        }
        if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
            window.dispatchEvent(new CustomEvent("lvct-workbench-view", { detail: { view: "graph", centerDocId: other.docId } }));
        }
    }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -- tabpanel semantics are required for the tablist contract. -->
<section id="lvct-detail-panel-relations" role="tabpanel" aria-labelledby="lvct-detail-tab-relations" tabindex="0">
    <div class="fn__flex" style="align-items: center; justify-content: space-between; margin-bottom: 8px;">
        <h4 style="margin: 0;">{text("c3_1254_contacts_c2_122", "相关人（")}{relatedPeople.length}）</h4>
        {#if relatedPeople.length > 0}
            <div class="lvct-seg" role="group" aria-label="关系展示方式">
                <button
                    type="button"
                    class="lvct-seg__item"
                    class:lvct-seg__item--active={relationViewMode === "radar"}
                    aria-pressed={relationViewMode === "radar"}
                    onclick={() => (relationViewMode = "radar")}
                ><Network size={12} strokeWidth={1.6} /> <span>{text("c3_1254_contacts_c2_123", "关系雷达")}</span></button>
                <button
                    type="button"
                    class="lvct-seg__item"
                    class:lvct-seg__item--active={relationViewMode === "list"}
                    aria-pressed={relationViewMode === "list"}
                    onclick={() => (relationViewMode = "list")}
                ><List size={12} strokeWidth={1.6} /> <span>{text("c3_1254_contacts_c2_124", "清单")}</span></button>
            </div>
        {/if}
    </div>
    {#if othersLoading}
        <ViewState compact loading title="正在加载相关人" />
    {:else if othersError}
        <ViewState compact error title="相关人加载失败" description={othersError}>
            <button class="b3-button b3-button--outline" onclick={onLoadOthers}>{text("commonRetry", "重试")}</button>
        </ViewState>
    {:else if relatedPeople.length === 0}
        <ViewState compact title="还没有建立关系"
            description={candidates.length > 0 ? "选择一位联系人，建立你们之间的关系。" : "先在联系人页添加其他人物，再回来建立关系。"}>
            {#if candidates.length > 0}
                <button class="b3-button b3-button--outline" onclick={() => relationPicker?.openPicker()}>{text("ui.pickerTitle", "选择联系人")}</button>
            {:else}
                <button class="b3-button b3-button--outline" onclick={onClose}>{text("settingsBack", "返回工作台")}</button>
            {/if}
        </ViewState>
    {:else}
        {#if relationViewMode === "radar"}
            <MiniRelationRadar
                {current}
                related={relatedPeople}
                {relationMeta}
                {text}
                onNavigate={(p) => void onNavigate(p)}
            />
        {/if}
        <div class="lvct-detail__relations">
            {#each relatedPeople as other (other.itemId)}
                {@const meta = metaFor(other)}
                <div class="lvct-detail__relation-row">
                    <span class="lvct-detail__relation">
                        <button
                            type="button"
                            class="lvct-detail__relation-name"
                            onclick={() => void onNavigate(other)}
                            title={text("wb1_navigatePersonTip", "切换到 {name} 的完整档案", { name: other.name })}
                        >{other.name}</button>
                        <button
                            type="button"
                            class="lvct-detail__relation-action"
                            title={text("wb1_openPersonDocTip", "在思源编辑器中打开 {name} 的人物文档", { name: other.name })}
                            aria-label={text("wb1_openPersonDocTip", "在思源编辑器中打开 {name} 的人物文档", { name: other.name })}
                            onclick={() => onOpenPersonDoc(other.docId)}
                        ><FileText size={12} strokeWidth={1.6} /></button>
                        <button
                            type="button"
                            class="lvct-detail__relation-remove"
                            title={text("wb1_removeRelationTitle", "解除关系")}
                            aria-label={text("wb1_removeRelationTitle", "解除关系")}
                            disabled={busy}
                            onclick={() => void requestRemoveRelation(other)}
                        >×</button>
                    </span>
                    {#if meta?.type || meta?.closeness}
                        <span class="lvct-detail__relation-tags">
                            {#if meta?.type}<span class="lvct-chip lvct-chip--tag font-size-11">{relationEdgeTypeLabel(meta.type)}</span>{/if}
                            {#if meta?.closeness}<span class="lvct-chip font-size-11">{relationClosenessLabel(meta.closeness)}</span>{/if}
                        </span>
                    {/if}
                    <span class="lvct-detail__relation-actions">
                        <button
                            type="button"
                            class="b3-button b3-button--small b3-button--text lvct-detail__relation-action"
                            disabled={busy || editBusy}
                            onclick={() => void handleEditRelation(other)}
                            title={text("wb1_editRelationTip", "编辑与 {name} 的关系类型、亲近程度与备注", { name: other.name })}
                        ><Pencil size={11} strokeWidth={1.6} /> {text("wb1_editRelation", "编辑关系")}</button>
                        <button
                            type="button"
                            class="b3-button b3-button--small b3-button--text lvct-detail__relation-action"
                            onclick={() => handleOpenGraph(other)}
                            title={text("wb1_openInGraphTip", "在关系图谱中查看 {name}", { name: other.name })}
                        ><Network size={11} strokeWidth={1.6} /> {text("wb1_openInGraph", "在图谱中查看")}</button>
                    </span>
                    {#if editingEdgeDocId === other.docId}
                        <div class="lvct-detail__relation-editor" role="group" aria-label={text("wb1_editRelationTitle", "编辑关系")}>
                            <label class="lvct-detail__relation-field">
                                <span>{text("edgeTypeLabel", "关系类型")}</span>
                                <select class="b3-select" bind:value={editType} disabled={editBusy || busy}>
                                    <option value="">{text("edgeTypeUnset", "未设置")}</option>
                                    {#each RELATION_EDGE_TYPES as item (item.key)}
                                        <option value={item.key}>{item.zh}</option>
                                    {/each}
                                </select>
                            </label>
                            <label class="lvct-detail__relation-field">
                                <span>{text("edgeClosenessLabel", "亲近程度")}</span>
                                <select class="b3-select" bind:value={editCloseness} disabled={editBusy || busy}>
                                    {#each RELATION_CLOSENESS_LEVELS as item (item.key)}
                                        <option value={item.key}>{item.zh}</option>
                                    {/each}
                                </select>
                            </label>
                            <label class="lvct-detail__relation-field lvct-detail__relation-field--wide">
                                <span>{text("edgeNoteLabel", "备注")}</span>
                                <input class="b3-text-field" type="text" bind:value={editNote} disabled={editBusy || busy} placeholder={text("wb1_edgeNotePlaceholder", "仅保存在插件旁路数据，不改文档正文")} />
                            </label>
                            {#if editError}<p class="lvct-form__error" role="alert">{editError}</p>{/if}
                            <div class="lvct-detail__relation-editor-foot">
                                <button type="button" class="b3-button b3-button--outline b3-button--small" disabled={editBusy} onclick={() => { editingEdgeDocId = ""; editError = ""; }}>{text("cancel", "取消")}</button>
                                <button type="button" class="b3-button b3-button--primary b3-button--small" disabled={editBusy || busy} onclick={() => void saveEdgeRelation(other)}>{editBusy ? text("common.saving", "保存中…") : text("common.save", "保存")}</button>
                            </div>
                        </div>
                    {/if}
                    {#if editSavedDocId === other.docId && !editError}
                        <span class="ft__smaller ft__success" role="status">{text("wb1_relationSaved", "关系补充信息已保存")}</span>
                    {/if}
                </div>
            {/each}
        </div>
    {/if}

    {#if recommendedTies.length > 0}
        <div class="lvct-detail__recommended-ties" role="region" aria-label="潜在交集伙伴推荐">
            <div class="lvct-detail__recommended-ties-head">
                <span class="lvct-detail__recommended-ties-title">
                    <Sparkles size={13} class="lvct-icon-inline" style="color: var(--lvct-accent-text, #4756bc);" />
                    <b>{text("detailRecommendedTiesTitle", "潜在交集伙伴（推荐建立关联）")}</b>
                </span>
                <span class="ft__smaller ft__on-surface">{text("detailRecommendedTiesSub", "基于同场活动、共同组织或共同好友推断")}</span>
            </div>
            <div class="lvct-detail__recommended-ties-grid">
                {#each recommendedTies as tie (tie.id)}
                    <div class="lvct-detail__tie-card">
                        <div class="lvct-detail__tie-info">
                            <button
                                type="button"
                                class="b3-button b3-button--text lvct-detail__tie-name"
                                onclick={() => void onNavigate(tie.targetPerson)}
                                title={text("wb1_navigatePersonTip", "切换到 {name} 的完整档案", { name: tie.targetPerson.name })}
                            >
                                <User size={13} class="lvct-icon-inline" /> {tie.targetPerson.name}
                            </button>
                            <div class="lvct-detail__tie-reasons">
                                {#each tie.reasons as reason, i (reason + ":" + i)}
                                    <span class="lvct-chip lvct-chip--tag font-size-11">{reason}</span>
                                {/each}
                            </div>
                        </div>
                        <div class="lvct-detail__tie-actions">
                            <button
                                type="button"
                                class="b3-button b3-button--small b3-button--outline lvct-detail__tie-add-btn"
                                disabled={busy}
                                onclick={() => void onMutateRelation("add", tie.targetPerson)}
                                title={text("detailAddRelationHint", "与当前人物建立正式双向关联")}
                            >
                                + {text("detailAddRelation", "建立关联")}
                            </button>
                        </div>
                    </div>
                {/each}
            </div>
        </div>
    {/if}

    <div class="lvct-detail__add fn__flex">
        <PersonPicker
            bind:this={relationPicker}
            items={relationCandidates}
            ariaLabel="选择要添加关系的联系人"
            placeholder={candidates.length === 0 ? "没有可添加的联系人" : "搜索并选择联系人…"}
            emptyText={candidates.length === 0 ? "没有可添加的联系人" : "没有匹配的联系人"}
            disabled={busy || othersLoading || !!othersError}
            onSelect={(itemId) => {
                const other = others.find((item) => item.itemId === itemId);
                if (other) onMutateRelation("add", other);
            }}
        />
    </div>
    <p class="ft__smaller ft__on-surface">{text("c3_1254_contacts_c2_125", "关系为双向：添加后对方的「被相关人」列会自动出现你。")}</p>
    {#if pendingRelationProjections.length > 0}
        <div role="alert" class="lvct-form__error">
            <p>{text("relationProjectionPending", "关系已保存，但部分联系人文档尚未同步确认。")}</p>
            <ul>{#each pendingRelationProjections as item (item.docId)}<li>{item.docId}：{item.message}</li>{/each}</ul>
            <button type="button" class="b3-button b3-button--outline" disabled={busy} onclick={onRetryProjections}>{text("relationProjectionRetry", "只重试未完成文档")}</button>
        </div>
    {/if}
</section>

<style>
    .lvct-detail__relation-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        padding: 4px 0;
    }
    .lvct-detail__relation-tags {
        display: inline-flex;
        flex-wrap: wrap;
        gap: 4px;
    }
    .lvct-detail__relation-actions {
        display: inline-flex;
        flex-wrap: wrap;
        gap: 4px;
        margin-left: auto;
    }
    .lvct-detail__relation-action {
        min-height: 44px;
        min-width: 44px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
    }
    .lvct-detail__relation-editor {
        flex: 1 1 100%;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        padding: 8px;
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-md, 12px);
        background: var(--lvct-bg-elevated);
    }
    .lvct-detail__relation-field {
        display: flex;
        flex-direction: column;
        gap: 3px;
        flex: 1 1 140px;
        min-width: 0;
        font-size: var(--lvct-fs-caption);
        color: var(--lvct-text-2);
    }
    .lvct-detail__relation-field--wide {
        flex-basis: 100%;
    }
    .lvct-detail__relation-editor-foot {
        flex: 1 1 100%;
        display: flex;
        justify-content: flex-end;
        gap: 6px;
    }
    .lvct-detail__relation-editor-foot > :global(.b3-button) {
        min-height: 44px;
    }
</style>
