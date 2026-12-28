<script lang="ts">
    /**
     * 低频 UI 分包宿主（主包保留的轻量壳）：
     * 首次需要时加载 chunks/contacts-lowfreq.js，并按注册名挂载设置页或低频弹窗。
     * 组件所需的全部 props（含回调与宿主 onClose/hostCloseChannel）原样透传到分包。
     */
    import { onDestroy, onMount, tick } from "svelte";
    import ViewState from "./ViewState.svelte";
    import { loadContactsChunk } from "../libs/chunk-loader";
    import { withRemoteGuardOwner } from "./close-guard";
    import { requestErrorMessage } from "../shared/error-presenter";
    import type { ContactsLowFreqComponentName } from "../chunks/contacts-lowfreq-types";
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

    /** 透传低频弹窗导出的 requestClose（如新建联系人/模板管理/组织编辑的关闭守卫）。 */
    export function requestClose(): Promise<boolean> {
        if (!mountedHandle || typeof mountedHandle.requestClose !== "function") return Promise.resolve(true);
        return Promise.resolve(mountedHandle.requestClose()).catch(() => false);
    }

    function buildChunkProps(): Record<string, unknown> {
        return { name, props: { ...props, ...rest } };
    }

    async function loadAndMount(): Promise<void> {
        const seq = ++loadSeq;
        loading = true;
        error = "";
        try {
            const mod = await loadContactsChunk("contacts-lowfreq");
            if (!alive || seq !== loadSeq) return;
            loading = false;
            await tick();
            const target = mountTarget;
            if (!alive || seq !== loadSeq || !target) return;
            mountedHandle?.destroy();
            mountedHandle = withRemoteGuardOwner(target, () => mod.mount(target, buildChunkProps()));
        } catch (err) {
            if (!alive || seq !== loadSeq) return;
            error = `低频界面分包加载失败：${requestErrorMessage(err)}。请确认插件 chunks/contacts-lowfreq.js 完整后重试。`;
            loading = false;
        }
    }

    $effect(() => {
        const nextProps = buildChunkProps();
        if (mountedHandle && !loading && !error) {
            withRemoteGuardOwner(mountTarget, () => mountedHandle?.update?.(nextProps));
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
