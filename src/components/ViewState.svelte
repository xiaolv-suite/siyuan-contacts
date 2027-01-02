<script lang="ts">
    import type { Snippet } from "svelte";
    import { Cake, CalendarDays, Check, CheckCircle2, CircleAlert, Inbox, Settings, Upload, UserRoundPlus } from "@lucide/svelte";

    let {
        title,
        description = "",
        icon = "inbox",
        loading = false,
        error = false,
        compact = false,
        state,
        onRetry,
        retryLabel = "重试",
        retrying = false,
        actionLabel,
        onAction,
        children,
    }: {
        title: string;
        description?: string;
        icon?: string;
        loading?: boolean;
        error?: boolean;
        compact?: boolean;
        /** 显式状态机：loading / error(可重试) / empty(带主钮) / unconfigured(未配置) / ready(就绪) */
        state?: "loading" | "error" | "empty" | "unconfigured" | "ready";
        onRetry?: () => void;
        retryLabel?: string;
        retrying?: boolean;
        actionLabel?: string;
        onAction?: () => void;
        children?: Snippet;
    } = $props();

    // 兼容旧调用（loading/error/icon），同时把「报错」「未配置」「无数据」拆成互不混淆的显式状态。
    const resolvedState = $derived.by(() => {
        if (state) return state;
        if (loading) return "loading" as const;
        if (error) return "error" as const;
        if (icon === "unconfigured" || icon === "settings") return "unconfigured" as const;
        return "empty" as const;
    });
    const isError = $derived(resolvedState === "error");
    const isLoading = $derived(resolvedState === "loading");
</script>

<div
    class="lvct-empty"
    class:lvct-empty--compact={compact}
    class:lvct-empty--error={isError}
    class:lvct-empty--loading={isLoading}
    class:lvct-empty--unconfigured={resolvedState === "unconfigured"}
    class:lvct-empty--ready={resolvedState === "ready"}
    data-state={resolvedState}
    aria-busy={isLoading}
>
    <div role={isError ? "alert" : "status"} aria-live={isError ? "assertive" : "polite"} class="lvct-view-state__content">
        {#if isLoading}
            <div class="lvct-view-state__skeleton" aria-hidden="true">
                <span class="lvct-skeleton lvct-skeleton--l1"></span>
                <span class="lvct-skeleton lvct-skeleton--l2"></span>
                <span class="lvct-skeleton lvct-skeleton--l3"></span>
            </div>
        {:else}
            <div class="lvct-empty__icon" aria-hidden="true">
                {#if isError || icon === "!"}
                    <CircleAlert size={22} strokeWidth={1.6} />
                {:else if resolvedState === "unconfigured"}
                    <Settings size={21} strokeWidth={1.6} />
                {:else if resolvedState === "ready"}
                    <CheckCircle2 size={21} strokeWidth={1.6} />
                {:else if icon === "birthday"}
                    <Cake size={20} strokeWidth={1.6} />
                {:else if icon === "calendar"}
                    <CalendarDays size={20} strokeWidth={1.6} />
                {:else if icon === "check" || icon === "✓"}
                    <Check size={20} strokeWidth={1.6} />
                {:else if icon === "plus" || icon === "＋"}
                    <UserRoundPlus size={21} strokeWidth={1.6} />
                {:else if icon === "upload" || icon === "↥"}
                    <Upload size={21} strokeWidth={1.6} />
                {:else if icon === "success"}
                    <CheckCircle2 size={21} strokeWidth={1.6} />
                {:else if icon === "inbox"}
                    <Inbox size={21} strokeWidth={1.6} />
                {:else}
                    {icon}
                {/if}
            </div>
        {/if}
        <b>{title}</b>
        {#if description}<p>{description}</p>{/if}
    </div>
    {#if !isLoading}
        {#if children}
            <div class="lvct-empty__actions">{@render children()}</div>
        {:else if isError && onRetry}
            <div class="lvct-empty__actions">
                <button type="button" class="b3-button b3-button--outline" disabled={retrying} aria-busy={retrying} onclick={onRetry}>{retryLabel}</button>
            </div>
        {:else if actionLabel && onAction}
            <div class="lvct-empty__actions">
                <button type="button" class="b3-button b3-button--primary" onclick={onAction}>{actionLabel}</button>
            </div>
        {/if}
    {/if}
</div>
