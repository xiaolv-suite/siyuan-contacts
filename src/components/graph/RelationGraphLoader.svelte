<script lang="ts">
    import { onDestroy, onMount, tick } from "svelte";
    import type { ContactsSettings } from "../../domain/model";
    import type { PeopleSortMode, ViewPreferences } from "../../domain/preferences";
    import type { ContactSummary } from "../../domain/person";
    import type { ContactsPluginFacade } from "../../types";
    import { loadContactsChunk } from "../../libs/chunk-loader";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { translateText } from "../../domain/translation";
    import ViewState from "../ViewState.svelte";
    import { createRelationGraphHostBridge } from "./graph-host-bridge";

    let {
        settings,
        revision = 0,
        facade,
        preferences,
        onPreferencesChange,
        onOpenDetail,
        onOpenPeople,
        onOpenCreatePerson,
        onOpenOrgs,
        onExploreCity,
        initialCenterDocId = "",
        initialOrgDocId = "",
    }: {
        settings: ContactsSettings;
        revision?: number;
        facade: ContactsPluginFacade;
        preferences: ViewPreferences;
        onPreferencesChange: (next: ViewPreferences) => Promise<ViewPreferences>;
        onOpenDetail: (person: ContactSummary, initialTab?: "overview" | "activity" | "records" | "relations") => void;
        onOpenPeople: (focus?: { itemIds: readonly string[]; label: string; sort?: PeopleSortMode }) => void;
        onOpenCreatePerson?: () => void;
        onOpenOrgs: (orgDocId?: string) => void;
        onExploreCity?: (city: string) => void;
        initialCenterDocId?: string;
        initialOrgDocId?: string;
    } = $props();

    const hostBridge = createRelationGraphHostBridge();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(facade.i18n, key, fallback, values));
    let mountTarget: HTMLDivElement | undefined = $state();
    let chunkLoading = $state(true);
    let chunkError = $state("");
    let alive = true;
    let loadSeq = 0;
    let mountedHandle: { update?(nextProps: Record<string, unknown>): void; destroy(): void } | null = null;

    function buildChunkProps(): Record<string, unknown> {
        return {
            settings,
            revision,
            facade,
            i18n: facade.i18n,
            preferences,
            onPreferencesChange,
            onOpenDetail,
            onOpenPeople,
            onOpenCreatePerson,
            onOpenOrgs,
            onExploreCity,
            initialCenterDocId,
            initialOrgDocId,
            hostBridge,
        };
    }

    async function loadAndMount(): Promise<void> {
        const seq = ++loadSeq;
        chunkLoading = true;
        chunkError = "";
        try {
            const mod = await loadContactsChunk("relation-graph");
            if (!alive || seq !== loadSeq) return;
            chunkLoading = false;
            await tick();
            if (!alive || seq !== loadSeq || !mountTarget) return;
            mountedHandle?.destroy();
            mountedHandle = mod.mount(mountTarget, buildChunkProps());
        } catch (err) {
            if (!alive || seq !== loadSeq) return;
            chunkError = `关系图谱分包加载失败：${requestErrorMessage(err)}。请确认插件 chunks/relation-graph.js 完整后重试。`;
            chunkLoading = false;
        }
    }

    $effect(() => {
        const nextProps = buildChunkProps();
        if (mountedHandle && !chunkLoading && !chunkError) {
            mountedHandle.update?.(nextProps);
        }
    });

    onMount(() => {
        void loadAndMount();
    });

    onDestroy(() => {
        alive = false;
        loadSeq += 1;
        mountedHandle?.destroy();
        mountedHandle = null;
    });
</script>

{#if chunkLoading}
    <ViewState loading={true} title="正在按需加载关系图谱…" description="首次打开关系图谱时加载 Cytoscape 引擎与画布组件。" />
{:else if chunkError}
    <ViewState error={true} title="关系图谱加载失败" description={chunkError}>
        <button type="button" class="b3-button b3-button--outline" onclick={() => void loadAndMount()}>{text("offlineMapLoaderRetry", "重试加载")}</button>
    </ViewState>
{:else}
    <div class="lvct-graph-chunk-host" bind:this={mountTarget}></div>
{/if}
