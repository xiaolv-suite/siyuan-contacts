<script lang="ts">
    import { CreditCard } from "@lucide/svelte";
    import { resolveAvatarUrl } from "../../../shared/avatar-processor.ts";

    let {
        personName,
        businessCardUrl,
        zIndex,
        onReplace,
        onClose,
        text,
    }: {
        personName: string;
        businessCardUrl: string;
        zIndex: number;
        onReplace: () => void;
        onClose: () => void;
        text: (key: string, fallback: string, values?: Record<string, string | number>) => string;
    } = $props();

    let maskPointerDownTarget: EventTarget | null = null;
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
    class="lvct-card-viewer-modal"
    style={`z-index: ${zIndex}`}
    onpointerdown={(e) => { maskPointerDownTarget = e.target; }}
    onpointerup={() => { setTimeout(() => { maskPointerDownTarget = null; }, 0); }}
    onpointercancel={() => { maskPointerDownTarget = null; }}
    onclick={(e) => {
        const target = maskPointerDownTarget;
        maskPointerDownTarget = null;
        if (e.target === e.currentTarget && (target === null || target === e.currentTarget)) onClose();
    }}
>
    <div class="lvct-card-viewer-dialog" onclick={(e) => e.stopPropagation()}>
        <div class="lvct-card-viewer-header">
            <div class="fn__flex" style="align-items: center; gap: 8px;">
                <CreditCard size={16} />
                <span style="font-weight: 600;">{text("c3_personDetailP0PhysicalBusinessCard", "{p0} 的实体纸质名片", { p0: personName })}</span>
            </div>
            <div class="fn__flex" style="align-items: center; gap: 6px;">
                <button
                    type="button"
                    class="b3-button b3-button--outline b3-button--small"
                    onclick={onReplace}
                >
                    {text("c3_personDetailReplaceCard", "更换名片")}
                </button>
                <button
                    type="button"
                    class="b3-button b3-button--text b3-button--small lvct-card-viewer__close-btn"
                    aria-label="关闭查看器"
                    onclick={onClose}
                    title="关闭查看器"
                >
                    ✕
                </button>
            </div>
        </div>
        <div class="lvct-card-viewer-body">
            <img src={resolveAvatarUrl(businessCardUrl)} alt={`${personName} 的实体名片`} class="lvct-card-viewer-img" />
        </div>
    </div>
</div>
