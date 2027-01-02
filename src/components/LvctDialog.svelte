<script lang="ts">
    import { isImeComposing } from "../libs/core/lv-ime";
    import { onDestroy, onMount, tick } from "svelte";
    import type { Snippet } from "svelte";
    import { Maximize2, Minimize2, X } from "@lucide/svelte";
    import { createCloseScope } from "./close-guard";
    import { getFocusableElements } from "../shared/focusable-elements";
    import { acquireModalBodyClass } from "../shared/modal-host";
    import { translateText } from "../domain/translation";
    import { getContactsI18nMessages } from "../shared/i18n-runtime";
    import { dialogEscapeScope, registerDialogEscapeScope } from "../libs/dialog-escape-scope";
    import { lvSurfaceStack } from "../libs/lv-notice-kit";
    import {
        applyResizeDelta,
        clampDialogSize,
        clearSavedDialogSize,
        DEFAULT_DETAIL_DIALOG_CONSTRAINTS,
        readSavedDialogSize,
        writeSavedDialogSize,
        type DialogSize,
        type ResizeHandleEdge,
    } from "../domain/dialog-resize";

    let {
        title,
        closeLabel = "关闭",
        wide = false,
        modal = true,
        closeOnBackdrop = true,
        resizable = false,
        maximizable = false,
        sizeStorageKey = "",
        maskClass = "",
        panelClass = "",
        initialFocusSelector = "",
        allowTouchInputFocus = false,
        beforeClose,
        onClose,
        children,
        i18n,
    }: {
        title: string;
        closeLabel?: string;
        wide?: boolean;
        modal?: boolean;
        closeOnBackdrop?: boolean;
        resizable?: boolean;
        maximizable?: boolean;
        sizeStorageKey?: string;
        maskClass?: string;
        panelClass?: string;
        initialFocusSelector?: string;
        /** 用户显式点击打开的搜索类弹窗可 opt-in，触屏/窄屏也允许直接聚焦输入框。 */
        allowTouchInputFocus?: boolean;
        /** 子窗口可使用自身编辑器的守卫，避免被等待其结果的父窗口 busy 阻断。 */
        beforeClose?: () => Promise<boolean>;
        onClose: () => void;
        children: Snippet;
        i18n?: Readonly<Record<string, string>>;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n ?? getContactsI18nMessages(), key, fallback, values));

    let panel: HTMLDivElement | undefined = $state();
    let closing = false;
    let lastContentFocus: HTMLElement | null = null;
    let maximized = $state(false);
    let customSize = $state<DialogSize | null>(null);
    let resizing = $state(false);
    let isDesktop = $state(typeof window !== "undefined" ? window.innerWidth > 640 : true);
    let viewportMarginBottom: string | undefined = $state();
    let viewportMaxHeight: string | undefined = $state();
    let activeResizeCleanup: (() => void) | null = null;
    let releaseEscapeScope: (() => void) | null = null;
    let releaseSurface: (() => void) | null = null;
    const surfaceId = `lvct_dialog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const canClose = createCloseScope(() => panel);
    const titleId = `lvct-dialog-title-${Math.random().toString(36).slice(2)}`;
    const previousActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    function detectDesktop(): boolean {
        if (typeof window === "undefined") return false;
        if (panel?.closest('.lvct-workbench[data-narrow="true"], .lvct-mobile-dialog')) return false;
        return window.innerWidth > 640;
    }

    function currentViewport() {
        return {
            width: typeof window !== "undefined" ? window.innerWidth : 1280,
            height: typeof window !== "undefined" ? window.innerHeight : 800,
        };
    }

    function focusables(): HTMLElement[] {
        return panel ? getFocusableElements(panel) : [];
    }

    function toggleMaximize() {
        if (!maximizable || !detectDesktop()) return;
        maximized = !maximized;
    }

    function resetDialogSize() {
        maximized = false;
        customSize = null;
        if (sizeStorageKey && typeof window !== "undefined") {
            clearSavedDialogSize(window.localStorage, sizeStorageKey);
        }
    }

    function startResize(edge: ResizeHandleEdge, event: PointerEvent) {
        if (event.button !== 0 || !resizable || maximized || !detectDesktop() || !panel) return;
        event.preventDefault();
        event.stopPropagation();

        activeResizeCleanup?.();
        const startX = event.clientX;
        const startY = event.clientY;
        const rect = panel.getBoundingClientRect();
        const startSize: DialogSize = customSize ?? {
            width: Math.round(rect.width),
            height: Math.round(rect.height),
        };
        resizing = true;

        const onPointerMove = (moveEvent: PointerEvent) => {
            customSize = applyResizeDelta(
                startSize,
                edge,
                moveEvent.clientX - startX,
                moveEvent.clientY - startY,
                currentViewport(),
                DEFAULT_DETAIL_DIALOG_CONSTRAINTS,
            );
        };

        const finish = () => {
            cleanup();
            resizing = false;
            if (sizeStorageKey && customSize && typeof window !== "undefined") {
                writeSavedDialogSize(window.localStorage, sizeStorageKey, customSize);
            }
        };

        const cleanup = () => {
            window.removeEventListener("pointermove", onPointerMove);
            window.removeEventListener("pointerup", finish);
            window.removeEventListener("pointercancel", finish);
            activeResizeCleanup = null;
        };

        activeResizeCleanup = cleanup;
        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", finish);
        window.addEventListener("pointercancel", finish);
    }

    /** 供外层宿主（如移动端工作台捕获阶段 keydown）识别并只关闭本层弹窗；自身 handleKeydown 会排除该作用域。 */
    const ownEscapeScope = () => { void requestClose(); };

    async function requestClose() {
        if (closing) return;
        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const fields = [...(panel?.querySelectorAll<HTMLElement>(
            "input:not([disabled]), textarea:not([disabled]), select:not([disabled])",
        ) ?? [])];
        const editableFields = fields.filter((field) => field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement);
        const draftField = editableFields.find((field) => field.getAttribute("aria-label") === "新增别名")
            ?? editableFields.find((field) => String((field as HTMLInputElement).value ?? "").length > 0)
            ?? editableFields[0]
            ?? fields[0]
            ?? null;
        const restoreTarget = lastContentFocus?.isConnected
            ? lastContentFocus
            : active && panel?.contains(active) && !active.classList.contains("lvct-dialog-panel__close") ? active : draftField;
        closing = true;
        try {
            // B06：聚合作用域内全部脏项，弹一次三选一（保存并离开/放弃/取消）
            const allowed = await (beforeClose ? beforeClose() : canClose.requestClose());
            if (!allowed) {
                await tick();
                if (restoreTarget?.isConnected) {
                    // A draft can live inside a collapsed details block. Open
                    // its owning disclosure before asking the browser to focus it.
                    let disclosure = restoreTarget.parentElement?.closest("details");
                    while (disclosure) {
                        disclosure.open = true;
                        disclosure = disclosure.parentElement?.closest("details");
                    }
                    await tick();
                    restoreTarget.focus({ preventScroll: true });
                }
                return;
            }
            maximized = false;
            onClose();
        } finally {
            closing = false;
        }
    }

    function hasHigherBlockingOverlay(): boolean {
        if (typeof document === "undefined") return false;
        const panels = document.querySelectorAll(".lvct-dialog-panel");
        if (panel && panels.length > 0 && panels[panels.length - 1] !== panel) return true;
        const blockers = document.querySelectorAll<HTMLElement>(
            ".b3-dialog, .lvct-confirm-dialog-root, .lvct-closeguard, .lvct-card-viewer-modal"
        );
        for (const blocker of blockers) {
            if (panel && blocker.contains(panel)) continue;
            if (!blocker.isConnected || blocker.classList.contains("fn__none") || blocker.closest(".fn__none, [hidden]")) continue;
            return true;
        }
        return false;
    }

    function handleKeydown(event: KeyboardEvent) {
        // 中文/日文 IME 合成期（isComposing 或 keyCode === 229）整体让路，对齐 lv-focus-trap.ts 规范
        if (isImeComposing(event)) return;
        // 选人器等子浮层已处理 Esc 时，只收起该浮层。
        if (event.defaultPrevented) return;
        // 嵌套编辑窗口各自处理键盘焦点与 Esc。
        // 外层弹层不能抢走内层的按键，否则 Esc 会连关两层窗口。
        const activePanel = document.activeElement instanceof HTMLElement
            ? document.activeElement.closest(".lvct-dialog-panel")
            : null;
        if (activePanel && activePanel !== panel) return;
        if (hasHigherBlockingOverlay()) return;
        if (event.key === "Escape") {
            const targetEl = event.target instanceof HTMLElement ? event.target : null;
            const closeScope = targetEl ? dialogEscapeScope(targetEl) : undefined;
            if (closeScope && closeScope !== ownEscapeScope) {
                event.preventDefault();
                event.stopPropagation();
                closeScope();
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (maximized && detectDesktop()) {
                maximized = false;
                return;
            }
            void requestClose();
            return;
        }
        if (event.key !== "Tab" || !modal) return;
        // 焦点位于思源原生右键菜单 / 命令提示 / 悬浮菜单内时直接放行，对齐 lv-focus-trap.ts 规范
        const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (activeEl?.closest('.b3-menu, #commonMenu, .protyle-hint, [role="menu"]')) return;
        const items = focusables();
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }

    function handleWindowKeydown(event: KeyboardEvent) {
        if (panel && event.target instanceof Node && panel.contains(event.target)) return;
        handleKeydown(event);
    }

    /**
     * UI-11：lvSurfaceStack 350 档（弹窗 > 通知 220）。kit 的 window capture Esc 仲裁先命中
     * dismissTop，这里必须完整复刻自身 Esc 语义：子作用域/最大化/关闭守卫任一未决时返回
     * "keep" 保留在栈顶，防止通知条抢走弹窗 Esc 或守卫未决时误关下层。
     */
    /** 查找挂在 body 下、仍打开且注册了自身 Esc 作用域的子浮层（选人器等）。 */
    function openChildPopoverScope(): (() => void) | undefined {
        if (typeof document === "undefined") return undefined;
        const candidates = document.querySelectorAll<HTMLElement>(
            ".lvct-popover-portal, .lvct-picker__panel, [data-lvct-escape-scope]"
        );
        let found: (() => void) | undefined;
        for (const el of candidates) {
            if (!el.isConnected || el.classList.contains("fn__none") || el.closest(".fn__none, [hidden]")) continue;
            if (el === panel) continue;
            const scope = dialogEscapeScope(el);
            if (scope && scope !== ownEscapeScope) found = scope;
        }
        return found;
    }

    function hasOpenTransientLayer(): boolean {
        if (typeof document === "undefined") return false;
        const layers = document.querySelectorAll<HTMLElement>(".b3-menu, #commonMenu, .protyle-hint, [role='menu']");
        for (const layer of layers) {
            if (!layer.isConnected || layer.classList.contains("fn__none") || layer.closest(".fn__none, [hidden]")) continue;
            return true;
        }
        return false;
    }

    function dismissFromSurface(): boolean | "keep" {
        if (closing) return "keep";
        if (!panel || typeof document === "undefined") return false;
        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const activePanel = active ? active.closest(".lvct-dialog-panel") : null;
        if (activePanel && activePanel !== panel) return false;
        if (hasHigherBlockingOverlay()) return false;
        const closeScope = active ? dialogEscapeScope(active) : undefined;
        if (closeScope && closeScope !== ownEscapeScope) {
            closeScope();
            return "keep";
        }
        // 子浮层（如选人器）被 portal 到 body 时，焦点可能已回到弹窗内按钮；
        // 仍需先收起最上层子浮层，再轮到弹窗自身，避免 Esc 一步关掉两层。
        const childScope = openChildPopoverScope();
        if (childScope) {
            childScope();
            return "keep";
        }
        if (hasOpenTransientLayer()) return false;
        if (maximized && detectDesktop()) {
            maximized = false;
            return "keep";
        }
        void requestClose();
        return "keep";
    }

    function handleWindowCaptureEscape(event: KeyboardEvent) {
        if (event.key !== "Escape" || event.defaultPrevented || isImeComposing(event)) return;
        if (!maximized || !detectDesktop()) return;
        const activePanel = document.activeElement instanceof HTMLElement
            ? document.activeElement.closest(".lvct-dialog-panel")
            : null;
        if (activePanel && activePanel !== panel) return;
        if (hasHigherBlockingOverlay()) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target && target.closest('input, textarea, select, [contenteditable="true"], .lvct-picker__panel, .lvct-detail__more-tools[open], .lvct-card-viewer-modal, .lvct-confirm-dialog-root, .lvct-closeguard')) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        maximized = false;
    }

    onMount(() => {
        const releaseModalClass = acquireModalBodyClass();
        isDesktop = detectDesktop();
        if (resizable && sizeStorageKey && isDesktop && typeof window !== "undefined") {
            const loaded = readSavedDialogSize(
                window.localStorage,
                sizeStorageKey,
                currentViewport(),
                DEFAULT_DETAIL_DIALOG_CONSTRAINTS,
            );
            if (loaded) customSize = loaded;
        }
        void tick().then(() => {
            const preferred = initialFocusSelector && panel ? panel.querySelector<HTMLElement>(initialFocusSelector) : null;
            let target: HTMLElement | null | undefined = preferred && !preferred.hasAttribute("disabled") && !preferred.closest("[inert]") ? preferred : focusables()[0];
            const touchOrNarrow = typeof window !== "undefined" && (window.innerWidth <= 680 || window.matchMedia?.("(pointer: coarse)")?.matches === true);
            const inputLike = (el: HTMLElement | null | undefined): boolean => Boolean(el?.matches?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])"));
            if (!allowTouchInputFocus && touchOrNarrow && inputLike(target)) {
                target = focusables().find((item) => !inputLike(item)) ?? null;
                if (!target && panel) {
                    panel.tabIndex = -1;
                    target = panel;
                }
            }
            target?.focus();
        });
        if (panel) releaseEscapeScope = registerDialogEscapeScope(panel, ownEscapeScope);
        releaseSurface = lvSurfaceStack.push({
            id: surfaceId,
            type: "dialog",
            layer: "modal",
            priority: 350,
            dismiss: dismissFromSurface,
        });

        const handleWindowResize = () => {
            isDesktop = detectDesktop();
            if (!isDesktop) {
                maximized = false;
                return;
            }
            if (customSize) {
                customSize = clampDialogSize(customSize, currentViewport(), DEFAULT_DETAIL_DIALOG_CONSTRAINTS);
            }
        };

        // 移动端虚拟键盘避让 (visualViewport)：若外层工作台/全屏移动容器已通过 --lvct-vv-h 扣减高度，禁止内层二次扣减
        const updateViewport = () => {
            if (typeof window !== "undefined" && window.visualViewport && panel) {
                if (panel.closest(".lvct-workbench, .lvct-mobile-dialog")) {
                    viewportMarginBottom = undefined;
                    viewportMaxHeight = undefined;
                    return;
                }
                const offset = window.innerHeight - window.visualViewport.height;
                if (offset > 120) {
                    viewportMarginBottom = `${offset}px`;
                    viewportMaxHeight = `${window.visualViewport.height - 32}px`;
                } else {
                    viewportMarginBottom = undefined;
                    viewportMaxHeight = undefined;
                }
            }
        };
        if (typeof window !== "undefined") {
            window.addEventListener("keydown", handleWindowCaptureEscape, true);
            window.addEventListener("resize", handleWindowResize);
            if (window.visualViewport) {
                window.visualViewport.addEventListener("resize", updateViewport);
                window.visualViewport.addEventListener("scroll", updateViewport, { passive: true });
            }
        }

        return () => {
            releaseEscapeScope?.();
            releaseEscapeScope = null;
            releaseModalClass();
            releaseSurface?.();
            releaseSurface = null;
            activeResizeCleanup?.();
            if (typeof window !== "undefined") {
                window.removeEventListener("keydown", handleWindowCaptureEscape, true);
                window.removeEventListener("resize", handleWindowResize);
                if (window.visualViewport) {
                    window.visualViewport.removeEventListener("resize", updateViewport);
                    window.visualViewport.removeEventListener("scroll", updateViewport);
                }
            }
            if (previousActive?.isConnected) previousActive?.focus();
        };
    });

    onDestroy(() => {
        activeResizeCleanup?.();
    });
    let maskPointerDownTarget: EventTarget | null = null;
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<div
    class={`lvct-dialog-mask${maskClass ? ` ${maskClass}` : ""}`}
    role="presentation"
    onpointerdown={(event) => { maskPointerDownTarget = event.target; }}
    onpointerup={() => { setTimeout(() => { maskPointerDownTarget = null; }, 0); }}
    onpointercancel={() => { maskPointerDownTarget = null; }}
    onclick={(event) => {
        const target = maskPointerDownTarget;
        maskPointerDownTarget = null;
        if (closeOnBackdrop && event.target === event.currentTarget && (target === null || target === event.currentTarget)) void requestClose();
    }}
>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
        class:lvct-dialog-panel--wide={wide}
        class:lvct-dialog-panel--resizable={resizable && isDesktop}
        class:lvct-dialog-panel--resizing={resizing}
        class:lvct-dialog-panel--maximized={maximized && isDesktop}
        class={`lvct-dialog-panel${panelClass ? ` ${panelClass}` : ""}`}
        style:width={isDesktop && !maximized && customSize ? `${customSize.width}px` : undefined}
        style:height={isDesktop && !maximized && customSize ? `${customSize.height}px` : undefined}
        style:margin-bottom={viewportMarginBottom}
        style:max-height={viewportMaxHeight}
        role="dialog"
        tabindex="-1"
        aria-modal={modal ? "true" : undefined}
        aria-labelledby={titleId}
        bind:this={panel}
        onkeydown={handleKeydown}
        onfocusin={(event) => {
            const target = event.target;
            if (target instanceof HTMLElement && panel?.contains(target) && !target.classList.contains("lvct-dialog-panel__close")) {
                lastContentFocus = target;
            }
        }}
    >
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
            class="lvct-dialog-panel__header"
            ondblclick={(event) => {
                if (!maximizable || !detectDesktop()) return;
                const target = event.target as HTMLElement | null;
                if (target?.closest("button")) return;
                toggleMaximize();
            }}
        >
            <div class="lv-dialog-title-wrap">
                <span class="lv-dialog-title-badge" aria-hidden="true">{text("c3_1254_contacts_c4_072", "驴")}</span>
                <h2 id={titleId} class="lvct-dialog-panel__title">{title}</h2>
            </div>
            {#if maximizable && isDesktop}
                <button
                    class="lvct-dialog-panel__maximize"
                    type="button"
                    aria-label={maximized ? "还原窗口大小" : "最大化窗口"}
                    title={maximized ? "还原窗口大小 (Esc)" : "最大化窗口"}
                    aria-pressed={maximized}
                    onclick={toggleMaximize}
                >
                    {#if maximized}
                        <Minimize2 size={15} strokeWidth={1.6} aria-hidden="true" />
                    {:else}
                        <Maximize2 size={15} strokeWidth={1.6} aria-hidden="true" />
                    {/if}
                </button>
            {/if}
            <button class="lvct-dialog-panel__close" type="button" aria-label={closeLabel} title={closeLabel}
                onmousedown={(event) => {
                    const active = document.activeElement;
                    if (active instanceof HTMLElement && panel?.contains(active) && !active.classList.contains("lvct-dialog-panel__close")) lastContentFocus = active;
                    event.preventDefault();
                }}
                onclick={() => void requestClose()}>
                <X size={16} strokeWidth={1.6} aria-hidden="true" />
            </button>
        </div>
        <div class="lvct-dialog-panel__body">
            {@render children()}
        </div>
        {#if resizable && isDesktop && !maximized}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
                class="lvct-dialog-panel__resize-edge lvct-dialog-panel__resize-edge--e"
                aria-hidden="true"
                onpointerdown={(event) => startResize("e", event)}
            ></div>
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
                class="lvct-dialog-panel__resize-edge lvct-dialog-panel__resize-edge--w"
                aria-hidden="true"
                onpointerdown={(event) => startResize("w", event)}
            ></div>
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
                class="lvct-dialog-panel__resize-edge lvct-dialog-panel__resize-edge--s"
                aria-hidden="true"
                onpointerdown={(event) => startResize("s", event)}
            ></div>
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
                class="lvct-dialog-panel__resize-corner lvct-dialog-panel__resize-corner--se"
                title="拖拽调整窗口大小（双击恢复默认尺寸）"
                aria-hidden="true"
                onpointerdown={(event) => startResize("se", event)}
                ondblclick={resetDialogSize}
            ></div>
        {/if}
    </div>
</div>
