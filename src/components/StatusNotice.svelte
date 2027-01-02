<script lang="ts">
    import { onDestroy } from "svelte";
    import { CheckCircle2, CircleAlert, X } from "@lucide/svelte";
    import { translateText } from "../domain/translation";
    import { lvSurfaceStack } from "../libs/lv-notice-kit";

    let {
        message,
        error = false,
        onDismiss,
        autoHide = true,
        actionLabel,
        onAction,
        actionDisabled = false,
        secondaryActionLabel,
        onSecondaryAction,
        secondaryActionDisabled = false,
        i18n,
    }: {
        message: string;
        error?: boolean;
        onDismiss?: () => void;
        autoHide?: boolean;
        actionLabel?: string;
        onAction?: () => void;
        actionDisabled?: boolean;
        secondaryActionLabel?: string;
        onSecondaryAction?: () => void;
        secondaryActionDisabled?: boolean;
        i18n?: Readonly<Record<string, string>>;
    } = $props();

    // 2026-11-21 i18n 债务收敛：关闭按钮 aria/title 走词条（原硬编码中文）
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let timer: ReturnType<typeof setTimeout> | undefined;
    let isHovered = $state(false);
    let noticeEl: HTMLDivElement | undefined = $state();
    let releaseSurface: (() => void) | null = null;
    let previousActive: HTMLElement | null = null;
    const surfaceId = `status_notice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // UI-11：可关闭通知条以 220 档进入统一浮层栈（低于弹窗 350、高于 kit 胶囊 100）。
    // Esc 仲裁时：更高层弹窗 / close-guard / 原生 .b3-dialog 在场一律让路（return false），
    // 不吞掉弹窗的 Esc；无更高层时由本通知消费 Esc 并回落焦点。
    const visibleWithDismiss = $derived(Boolean(message && onDismiss));

    function hasBlockingModal(): boolean {
        if (typeof document === "undefined") return false;
        const blockers = document.querySelectorAll<HTMLElement>(
            ".lvct-closeguard, .lvct-confirm-dialog-root, .lvct-card-viewer-modal, .b3-dialog"
        );
        for (const blocker of blockers) {
            if (!blocker.isConnected || blocker.classList.contains("fn__none") || blocker.closest(".fn__none, [hidden]")) continue;
            return true;
        }
        return false;
    }

    function dismissFromSurface(): boolean {
        if (!message || !onDismiss) return false;
        const top = lvSurfaceStack.top();
        if (top && top.id !== surfaceId) return false;
        if (hasBlockingModal()) return false;
        const active = typeof document !== "undefined" ? document.activeElement : null;
        const focusInNotice = Boolean(active instanceof HTMLElement && noticeEl?.contains(active));
        const shouldRestoreFocus = !active
            || active === document.body
            || active === document.documentElement
            || focusInNotice;
        onDismiss();
        if (shouldRestoreFocus && previousActive?.isConnected && previousActive !== document.body) {
            previousActive.focus({ preventScroll: true });
        }
        return true;
    }

    $effect(() => {
        if (!visibleWithDismiss) return;
        previousActive = typeof document !== "undefined" && document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        releaseSurface = lvSurfaceStack.push({
            id: surfaceId,
            type: "card",
            layer: "notice-card",
            priority: 220,
            dismiss: dismissFromSurface,
        });
        return () => {
            releaseSurface?.();
            releaseSurface = null;
        };
    });

    $effect(() => {
        clearTimeout(timer);
        if (message && !error && onDismiss && autoHide && !isHovered) {
            timer = setTimeout(onDismiss, 4000);
        }
    });
    onDestroy(() => {
        clearTimeout(timer);
        releaseSurface?.();
        releaseSurface = null;
        isHovered = false;
    });
</script>

{#if message}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
        bind:this={noticeEl}
        class="lvct-notice"
        class:lvct-notice--error={error}
        role={error ? "alert" : "status"}
        onmouseenter={() => (isHovered = true)}
        onmouseleave={() => (isHovered = false)}
        onfocusin={() => (isHovered = true)}
        onfocusout={(event) => {
            const current = event.currentTarget as HTMLElement | null;
            if (!current?.contains(document.activeElement)) isHovered = false;
        }}
    >
        {#if error}<CircleAlert size={16} strokeWidth={1.6} />{:else}<CheckCircle2 size={16} strokeWidth={1.6} />{/if}
        <span>{message}</span>
        {#if actionLabel && onAction}<button type="button" class="lvct-notice__action" disabled={actionDisabled} aria-disabled={actionDisabled} onclick={onAction}>{actionLabel}</button>{/if}
        {#if secondaryActionLabel && onSecondaryAction}<button type="button" class="lvct-notice__action lvct-notice__action--secondary" disabled={secondaryActionDisabled} aria-disabled={secondaryActionDisabled} onclick={onSecondaryAction}>{secondaryActionLabel}</button>{/if}
        {#if onDismiss}
            <button
                type="button"
                class="lvct-notice__dismiss-btn"
                aria-label={text("status.dismissAria", "关闭提示")}
                title={text("status.dismissAria", "关闭提示")}
                onclick={onDismiss}
            >
                <X size={13} strokeWidth={1.6} />
            </button>
        {/if}
    </div>
{/if}
