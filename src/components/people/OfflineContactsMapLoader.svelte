<script lang="ts">
    import { onDestroy, onMount, tick } from "svelte";
    import type { ContactSummary } from "../../domain/person";
    import type { MapPerspective } from "../../domain/offline-map";
    import type { ContactLocations } from "../../domain/china-regions";
    import { loadContactsChunk } from "../../libs/chunk-loader";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import ViewState from "../ViewState.svelte";

    let {
        contacts = [],
        groups = [],
        lastDaysAgoByDocId,
        redlinesByDocId = {},
        notebookId = "",
        settings = null,
        initialCity = "",
        initialPerspective = "smart",
        isMobile = false,
        onOpenDetail,
        onOpenDoc,
        onFilterCity,
        onSaveLocations,
        onLoadChannels,
        onSaveChannels,
        amapEnabled = false,
        onShowCityList,
    }: {
        contacts: readonly ContactSummary[];
        groups?: readonly string[];
        lastDaysAgoByDocId?: ReadonlyMap<string, number>;
        redlinesByDocId?: Record<string, string>;
        notebookId?: string;
        settings?: { notebookName?: string; rootPath?: string } | null;
        initialCity?: string;
        initialPerspective?: MapPerspective;
        isMobile?: boolean;
        onOpenDetail?: (person: ContactSummary) => void;
        onOpenDoc?: (docId: string) => void;
        onFilterCity?: (city: string, perspective?: MapPerspective) => void;
        onSaveLocations?: (docId: string, locations: ContactLocations) => Promise<void>;
        onLoadChannels?: (docId: string) => Promise<import("../../domain/person-channels").ContactChannel[]>;
        onSaveChannels?: (docId: string, channels: import("../../domain/person-channels").ContactChannel[]) => Promise<void>;
        amapEnabled?: boolean;
        onShowCityList?: () => void;
    } = $props();

    let mountTarget: HTMLDivElement | undefined = $state();
    let chunkLoading = $state(true);
    let chunkError = $state("");
    let alive = true;
    let loadSeq = 0;
    let mountedHandle: { update?(nextProps: Record<string, unknown>): void; destroy(): void } | null = null;

    function buildChunkProps(): Record<string, unknown> {
        return {
            contacts,
            groups,
            lastDaysAgoByDocId,
            redlinesByDocId,
            notebookId,
            settings,
            initialCity,
            initialPerspective,
            isMobile,
            onOpenDetail,
            onOpenDoc,
            onFilterCity,
            onSaveLocations,
            onLoadChannels,
            onSaveChannels,
            amapEnabled,
            onShowCityList,
        };
    }

    async function loadAndMount(): Promise<void> {
        const seq = ++loadSeq;
        chunkLoading = true;
        chunkError = "";
        try {
            const mod = await loadContactsChunk("offline-map");
            if (!alive || seq !== loadSeq) return;
            chunkLoading = false;
            await tick();
            if (!alive || seq !== loadSeq || !mountTarget) return;
            mountedHandle?.destroy();
            mountedHandle = mod.mount(mountTarget, buildChunkProps());
        } catch (err) {
            if (!alive || seq !== loadSeq) return;
            chunkError = `离线地图分包加载失败：${requestErrorMessage(err)}。请确认插件 chunks/offline-map.js 完整后重试。`;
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
    <ViewState loading={true} title="正在按需加载离线人脉地图…" description="首次打开地图视图时加载省市矢量与路径组件。" />
{:else if chunkError}
    <ViewState error={true} title="离线人脉地图加载失败" description={chunkError}>
        <button type="button" class="b3-button b3-button--outline" onclick={() => void loadAndMount()}>重试加载</button>
    </ViewState>
{:else}
    <div class="lvct-map-chunk-host" style="display:contents" bind:this={mountTarget}></div>
{/if}
