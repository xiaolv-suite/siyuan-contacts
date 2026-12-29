<script lang="ts">
    import { onDestroy } from "svelte";
    import { ExternalLink } from "@lucide/svelte";
    import { requestErrorMessage } from "../../../shared/error-presenter";
    import { isImeComposing } from "../../../libs/core/lv-ime";
    import { createRequestScope } from "../../../domain/request-scope.ts";
    import {
        getNextProjectStatus,
        getProjectStatusMeta,
        newProjectId,
        type PersonProjectItem,
    } from "../../../domain/projects.ts";
    import { searchDocuments, type DocumentSearchHit } from "../../../api/blocks";

    let {
        personDocId,
        projects,
        loading = false,
        error = $bindable(""),
        busyProjectId = $bindable(""),
        addingProj = $bindable(false),
        onProjectsChange,
        onAddProject,
        onUpdateProject,
        onRemoveProject,
        onOpenDoc,
        onChanged,
        text,
    }: {
        personDocId: string;
        projects: PersonProjectItem[];
        loading?: boolean;
        error?: string;
        busyProjectId?: string;
        addingProj?: boolean;
        onProjectsChange: (next: PersonProjectItem[]) => void;
        onAddProject?: (item: PersonProjectItem) => Promise<PersonProjectItem[]>;
        onUpdateProject?: (docId: string, projectId: string, patch: { status: PersonProjectItem["status"] }) => Promise<PersonProjectItem[]>;
        onRemoveProject: (projectId: string) => Promise<void>;
        onOpenDoc: (docId: string) => Promise<void>;
        onChanged: () => void;
        text: (key: string, fallback: string, values?: Record<string, string | number>) => string;
    } = $props();

    let newProjTitle = $state("");
    let newProjRole = $state("");
    let newProjDocId = $state("");
    let projectDocQuery = $state("");
    let projectDocHits = $state<DocumentSearchHit[]>([]);
    let projectDocSearching = $state(false);
    let projectDocSearchError = $state("");
    let projectDocTimer: ReturnType<typeof setTimeout> | null = null;
    let selectedProjectDoc = $state<DocumentSearchHit | null>(null);
    const searchScope = createRequestScope();

    onDestroy(() => {
        if (projectDocTimer) clearTimeout(projectDocTimer);
        searchScope.abort();
    });

    $effect(() => {
        void personDocId;
        searchScope.abort();
        newProjTitle = "";
        newProjRole = "";
        newProjDocId = "";
        selectedProjectDoc = null;
        projectDocQuery = "";
        projectDocHits = [];
        projectDocSearchError = "";
        projectDocSearching = false;
    });

    function handleProjectDocInput(value: string): void {
        projectDocQuery = value;
        if (projectDocTimer) clearTimeout(projectDocTimer);
        if (!value.trim()) {
            searchScope.abort();
            projectDocHits = [];
            projectDocSearchError = "";
            projectDocSearching = false;
            return;
        }
        projectDocTimer = setTimeout(() => void runProjectDocSearch(value), 220);
    }

    async function runProjectDocSearch(query: string): Promise<void> {
        const ticket = searchScope.next();
        projectDocSearching = true;
        projectDocSearchError = "";
        try {
            const hits = await searchDocuments(query.trim(), 8);
            if (ticket.isCurrent()) projectDocHits = hits;
        } catch (err) {
            if (ticket.isCurrent()) {
                projectDocHits = [];
                projectDocSearchError = requestErrorMessage(err);
            }
        } finally {
            if (ticket.isCurrent()) projectDocSearching = false;
        }
    }

    function handleOpenPersonDoc(docId: string): Promise<void> {
        return onOpenDoc(docId);
    }

    function selectProjectDoc(hit: DocumentSearchHit): void {
        selectedProjectDoc = hit;
        newProjDocId = hit.id;
        projectDocQuery = hit.content;
        projectDocHits = [];
        projectDocSearchError = "";
    }

    function clearProjectDoc(): void {
        selectedProjectDoc = null;
        newProjDocId = "";
        projectDocQuery = "";
        projectDocHits = [];
        projectDocSearchError = "";
    }

    async function handleAddProject() {
        if (!onAddProject || addingProj || !newProjTitle.trim()) return;
        const targetDocId = personDocId;
        addingProj = true;
        error = "";
        try {
            const item: PersonProjectItem = {
                id: newProjectId(),
                personDocId: targetDocId,
                title: newProjTitle.trim(),
                docId: selectedProjectDoc?.id || newProjDocId.trim() || undefined,
                status: "active",
                role: newProjRole.trim() || undefined,
                createdAt: Date.now(),
                updatedAt: Date.now(),
            };
            const list = await onAddProject(item);
            if (personDocId === targetDocId) {
                onProjectsChange(list);
                newProjTitle = "";
                newProjRole = "";
                newProjDocId = "";
                selectedProjectDoc = null;
                projectDocQuery = "";
                projectDocHits = [];
                onChanged();
            }
        } catch (err) {
            if (personDocId === targetDocId) error = requestErrorMessage(err);
        } finally {
            addingProj = false;
        }
    }

    async function handleToggleProjectStatus(proj: PersonProjectItem) {
        if (!onUpdateProject || Boolean(busyProjectId)) return;
        const targetDocId = personDocId;
        busyProjectId = proj.id;
        const nextStatus = getNextProjectStatus(proj.status);
        try {
            const list = await onUpdateProject(targetDocId, proj.id, { status: nextStatus });
            if (personDocId === targetDocId) {
                onProjectsChange(list);
                onChanged();
            }
        } catch (err) {
            if (personDocId === targetDocId) error = requestErrorMessage(err);
        } finally {
            busyProjectId = "";
        }
    }
</script>

<section class="lvct-detail__section lvct-detail__projects">
    <h4 style="margin: 0 0 6px 0;">{text("c3_personDetailCollaborativeProjectsTopicsP0", "协作项目与主题 ({p0})", { p0: projects.length })}</h4>
    {#if error}<p class="ft__smaller lvct-text-danger" role="alert">{error}</p>{/if}
    <div class="lvct-detail__anniv-form fn__flex" style="flex-wrap: wrap; gap: 6px; margin: 6px 0;">
        <input
            class="b3-text-field fn__flex-1"
            type="text"
            aria-label="项目或主题名称"
            placeholder="项目或主题名称"
            bind:value={newProjTitle}
            disabled={addingProj || loading}
            onkeydown={(e) => { if (isImeComposing(e)) return; if (e.key === "Enter") { e.preventDefault(); void handleAddProject(); } }}
        />
        <input class="b3-text-field" type="text" style="width: 120px;" placeholder="角色分工（可选）" bind:value={newProjRole} disabled={addingProj || loading} />
        <div class="lvct-detail__project-doc-picker" style="flex: 1 1 180px; min-width: 0; position: relative;">
            {#if selectedProjectDoc}
                <div class="lvct-chip" style="display: inline-flex; align-items: center; gap: 6px; max-width: 100%;">
                    <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">{selectedProjectDoc.content || selectedProjectDoc.hpath}</span>
                    <button type="button" class="lvct-detail__link-action" aria-label={text("wb2_projectDocClear", "清除关联文档")} onclick={clearProjectDoc}>×</button>
                </div>
            {:else}
                <input
                    class="b3-text-field fn__block"
                    type="search"
                    placeholder={text("wb2_projectDocSearchPlaceholder", "搜索并关联思源文档（可选）")}
                    aria-label={text("wb2_projectDocSearchAria", "搜索要关联的项目文档")}
                    value={projectDocQuery}
                    oninput={(e) => handleProjectDocInput((e.currentTarget as HTMLInputElement).value)}
                    disabled={addingProj || loading}
                />
                {#if projectDocSearching}
                    <p class="ft__smaller ft__on-surface" role="status">{text("wb2_projectDocSearching", "正在搜索文档…")}</p>
                {:else if projectDocSearchError}
                    <p class="ft__smaller lvct-text-danger" role="alert">{projectDocSearchError}</p>
                {:else if projectDocHits.length > 0}
                    <ul class="lvct-detail__project-doc-hits" role="listbox" aria-label={text("wb2_projectDocHitsAria", "匹配的文档")} style="list-style:none;margin:4px 0 0;padding:0;border:1px solid var(--lvct-border-subtle);border-radius:8px;max-height:160px;overflow:auto;">
                        {#each projectDocHits as hit (hit.id)}
                            <li>
                                <button type="button" class="b3-button b3-button--text b3-button--small" style="width:100%;justify-content:flex-start;text-align:left;min-height:44px;" onclick={() => selectProjectDoc(hit)}>
                                    {hit.content || hit.hpath}
                                </button>
                            </li>
                        {/each}
                    </ul>
                {:else if projectDocQuery.trim()}
                    <p class="ft__smaller ft__on-surface">{text("wb2_projectDocNoMatch", "未找到匹配文档，可留空不关联。")}</p>
                {/if}
            {/if}
        </div>
        <button type="button" class="b3-button b3-button--outline" disabled={addingProj || loading || !newProjTitle.trim()} onclick={handleAddProject}>{text("c3_personDetailAddProject", "添加项目")}</button>
    </div>
    {#if projects.length > 0}
        <ul class="lvct-detail__topic-list">
            {#each projects as proj (proj.id)}
                <li class="lvct-detail__topic-item lvct-detail__project-item">
                    <span class="lvct-detail__topic-text">
                        <button type="button" class="lvct-chip lvct-detail__project-status-btn {getProjectStatusMeta(proj.status).className}" disabled={Boolean(busyProjectId)} onclick={() => void handleToggleProjectStatus(proj)}>
                            {getProjectStatusMeta(proj.status).label}
                        </button>
                        <b>{proj.title}</b>
                        {#if proj.role}<span class="ft__smaller"> · {proj.role}</span>{/if}
                    </span>
                    <span class="lvct-detail__topic-actions">
                        {#if proj.docId}
                            <button type="button" class="b3-button b3-button--text" style="min-height: 44px;" title={text("wd1_openLinkedDocTip", "在思源中打开这个项目关联文档")} onclick={() => void handleOpenPersonDoc(proj.docId!)}>
                                <ExternalLink size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("wd1_openLinkedDoc", "打开关联文档")}
                            </button>
                        {/if}
                        <button type="button" class="b3-button b3-button--cancel" aria-label="删除项目关联" disabled={Boolean(busyProjectId)} onclick={() => void onRemoveProject(proj.id)}>×</button>
                    </span>
                </li>
            {/each}
        </ul>
    {/if}
</section>
