<script lang="ts">
    /**
     * 低频 UI 分包宿主（主包保留的轻量壳）：
     * 首次需要时按组件分组加载 chunks/settings.js、chunks/data-io.js 或 chunks/hub.js，
     * 并按注册名挂载设置页或低频弹窗。组件所需的全部 props（含回调与宿主 onClose/hostCloseChannel）原样透传到分包。
     */
    import { onDestroy, onMount, tick } from "svelte";
    import ViewState from "./ViewState.svelte";
    import { loadContactsChunk } from "../libs/chunk-loader";
    import { withRemoteGuardOwner } from "./close-guard";
    import { requestErrorMessage } from "../shared/error-presenter";
    import { CONTACTS_COMPONENT_CHUNK, type ContactsLazyChunkName, type ContactsLowFreqComponentName } from "../chunks/contacts-lowfreq-types";
    import { translateText } from "../domain/translation";

    let {
        name,
        props = {},
        loadingTitle = "正在按需加载界面…",
        loadingDescription = "首次打开时加载对应组件，之后复用已缓存的分包。",
        errorTitle = "界面加载失败",
        i18n,
        ...rest
    }: {
        name: ContactsLowFreqComponentName;
        props?: Record<string, unknown>;
        loadingTitle?: string;
        loadingDescription?: string;
        errorTitle?: string;
        [key: string]: unknown;
        i18n?: Readonly<Record<string, string>>;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let mountTarget: HTMLDivElement | undefined = $state();
    let loading = $state(true);
    let error = $state("");
    let alive = true;
    let loadSeq = 0;
    let mountedHandle: { update?(next: Record<string, unknown>): void; requestClose?(): Promise<boolean>; destroy(): void } | null = null;
    let loadedChunk: ContactsLazyChunkName | "" = "";
    let requestedChunk: ContactsLazyChunkName | "" = "";

    /** 透传低频弹窗导出的 requestClose（如新建联系人/模板管理/组织编辑的关闭守卫）。 */
    export function requestClose(): Promise<boolean> {
        if (!mountedHandle || typeof mountedHandle.requestClose !== "function") return Promise.resolve(true);
        return Promise.resolve(mountedHandle.requestClose()).catch(() => false);
    }

    function buildChunkProps(): Record<string, unknown> {
        return { name, props: { ...props, ...rest } };
    }

    async function loadAndMount(): Promise<void> {
        const chunkName = CONTACTS_COMPONENT_CHUNK[name];
        if (!chunkName) {
            loading = false;
            error = `未知低频组件：${name}`;
            return;
        }
        if (loadedChunk === chunkName && mountedHandle && !error) return;
        const seq = ++loadSeq;
        requestedChunk = chunkName;
        loading = true;
        error = "";
        mountedHandle?.destroy();
        mountedHandle = null;
        try {
            const mod = await loadContactsChunk(chunkName);
            if (!alive || seq !== loadSeq) return;
            loading = false;
            await tick();
            const target = mountTarget;
            if (!alive || seq !== loadSeq || !target) return;
            mountedHandle = withRemoteGuardOwner(target, () => mod.mount(target, buildChunkProps()));
            loadedChunk = chunkName;
        } catch (err) {
            if (!alive || seq !== loadSeq) return;
            loadedChunk = "";
            error = `低频界面分包加载失败：${requestErrorMessage(err)}。请确认插件 chunks/${chunkName}.js 完整后重试。`;
            loading = false;
        }
    }

    $effect(() => {
        const chunkName = CONTACTS_COMPONENT_CHUNK[name];
        if (!chunkName) return;
        const nextProps = buildChunkProps();
        if (mountedHandle && loadedChunk === chunkName && !loading && !error) {
            withRemoteGuardOwner(mountTarget, () => mountedHandle?.update?.(nextProps));
            return;
        }
        if (!loading && !error && requestedChunk !== chunkName) {
            void loadAndMount();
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

{#if loading}
    <ViewState loading={true} title={loadingTitle} description={loadingDescription} />
{:else if error}
    <ViewState error={true} title={errorTitle} description={error}>
        <button type="button" class="b3-button b3-button--outline" onclick={() => void loadAndMount()}>{text("offlineMapLoaderRetry", "重试加载")}</button>
    </ViewState>
{:else}
    <div class="lvct-lowfreq-chunk-host" bind:this={mountTarget}></div>
{/if}

<style>
    .lvct-lowfreq-chunk-host {
        display: contents;
    }
</style>
