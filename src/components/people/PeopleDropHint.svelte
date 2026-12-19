<script lang="ts">
    /**
     * 联系人视图「拖入解析」提示层（拖入引导，不是独立功能弹窗）。
     * - Esc 经 lvSurfaceStack 300 档统一栈关闭；点遮罩空白、关闭按钮同样可关；
     * - 打开时焦点陷阱限制在提示卡内，关闭后下一轮任务把焦点还给打开前元素；
     * - pointer-events 可交互，关闭按钮 ≥44px；颜色/圆角/阴影全部走既有 tokens，无全局类。
     */
    import { onMount } from "svelte";
    import { Sparkles, X } from "@lucide/svelte";
    import { lvSurfaceStack } from "../../libs/lv-notice-kit";
    import { createFocusTrap } from "../../libs/lv-focus-trap";
    import { translateText } from "../../domain/translation";
    import { attachPeopleDropHintLayer, type PeopleDropHintLayer } from "./people-drop-hint-layer";

    let { onDismiss, i18n }: { onDismiss: () => void; i18n?: Readonly<Record<string, string>> } = $props();
    const text = $derived.by(() => (key: string, fallback: string) => translateText(i18n, key, fallback));
    let panelEl: HTMLDivElement | undefined = $state();
    let closeButtonEl: HTMLButtonElement | undefined = $state();
    let pointerDownOnBackdrop = false;
    let layer: PeopleDropHintLayer | undefined;

    onMount(() => {
        const panel = panelEl;
        if (!panel) return;
        const closeButton = closeButtonEl ?? null;
        layer = attachPeopleDropHintLayer({
            surfaceStack: { push: (handle) => lvSurfaceStack.push(handle) },
            activateTrap: () => {
                const trap = createFocusTrap(panel, {
                    initialFocus: closeButton,
                    restoreFocus: false,
                    fallbackToContainer: true,
                });
                trap.activate();
                return () => trap.release();
            },
            onDismiss: () => onDismiss(),
            getPreviousActive: () => {
                if (typeof document === "undefined") return null;
                const activeEl = document.activeElement;
                if (!(activeEl instanceof HTMLElement)) return null;
                if (activeEl === document.body || activeEl === document.documentElement) return null;
                return activeEl;
            },
            getActiveElement: () => {
                if (typeof document === "undefined") return null;
                const activeEl = document.activeElement;
                return activeEl instanceof HTMLElement ? activeEl : null;
            },
            isBody: (el) => typeof document !== "undefined" && (el === document.body || el === document.documentElement),
        });
        return () => layer?.dispose();
    });

    function dismiss(reason: "backdrop" | "close-button"): void {
        layer?.dismiss(reason);
    }
</script>

<div
    class="lvct-people__drop-overlay"
    role="presentation"
    onpointerdown={(event) => { pointerDownOnBackdrop = event.target === event.currentTarget; }}
    onpointercancel={() => { pointerDownOnBackdrop = false; }}
    onclick={(event) => {
        const onBlank = event.target === event.currentTarget;
        const startedOnBlank = pointerDownOnBackdrop;
        pointerDownOnBackdrop = false;
        if (onBlank && startedOnBlank) dismiss("backdrop");
    }}
>
    <div
        class="lvct-people__drop-card"
        bind:this={panelEl}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lvct-people-drop-title"
        aria-describedby="lvct-people-drop-desc"
        tabindex="-1"
    >
        <button
            type="button"
            class="lvct-people__drop-close"
            bind:this={closeButtonEl}
            aria-label={text("peopleDropHintCloseLabel", "关闭拖入解析提示")}
            title={text("peopleDropHintCloseLabel", "关闭拖入解析提示")}
            onclick={() => dismiss("close-button")}
        ><X size={16} strokeWidth={1.6} /></button>
        <Sparkles size={28} strokeWidth={1.6} class="lvct-text-brand" />
        <b id="lvct-people-drop-title">{text("peopleDropHintTitle", "释放以解析录入联系人")}</b>
        <p id="lvct-people-drop-desc">{text("peopleDropHintDesc", "将思源笔记中的段落、人员资料或名片文字拖入，即可智能解析并建档")}</p>
        <div class="lvct-people__drop-actions">
            <button type="button" class="b3-button b3-button--outline lvct-people__drop-dismiss" onclick={() => dismiss("close-button")}>{text("peopleDropHintDismiss", "知道了")}</button>
        </div>
    </div>
</div>
