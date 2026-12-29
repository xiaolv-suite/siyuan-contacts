<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    /**
     * Selection-to-Interaction 划词转互动轻量浮层
     * 桌面端：Popover (~340px 视口防溢出)
     * 移动端：底部半屏抽屉 (Bottom Sheet)
     */
    import { onMount, tick } from "svelte";
    import type { ContactSummary } from "../../domain/person.ts";
    import { type InteractionType } from "../../domain/interactions.ts";
    import {
        inferInteractionTypeFromText,
        resolvePreselectedPerson,
        searchPeopleForSelection,
    } from "../../domain/selection-resolver.ts";
    import { lvLaunchpad } from "../../libs/lv-notice-kit";
    import { Link2, MessageCircle, Phone, Users, X } from "@lucide/svelte";
    import { acquireModalBodyClass } from "../../shared/modal-host";
    import { attachPopover } from "../../libs/popover";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { swipeDismiss } from "../../shared/swipe-dismiss.ts";
    import { translateText } from "../../domain/translation";

    let {
        initialText = "",
        blockId = "",
        people = [],
        isMobile = false,
        rect = null,
        onSave,
        onClose,
        i18n,
    }: {
        initialText?: string;
        blockId?: string;
        people: readonly ContactSummary[];
        isMobile?: boolean;
        rect?: { left: number; top: number; right: number; bottom: number; width: number; height: number } | null;
        onSave: (payload: { person: ContactSummary; note: string; type: InteractionType; blockId?: string }) => Promise<void>;
        onClose: () => void;
        i18n?: Readonly<Record<string, string>>;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    const selectablePeople = $derived.by(() => people.filter((p) => !p.isSelf));
    // svelte-ignore state_referenced_locally
    let note = $state(initialText.trim());
    // svelte-ignore state_referenced_locally
    let type = $state<InteractionType>(inferInteractionTypeFromText(initialText));
    // svelte-ignore state_referenced_locally
    let selectedPerson = $state<ContactSummary | null>(resolvePreselectedPerson(people.filter((p) => !p.isSelf), initialText));
    let searchQuery = $state("");
    // svelte-ignore state_referenced_locally
    let isChangingPerson = $state(!selectedPerson);
    let saving = $state(false);
    let errorMessage = $state("");

    let noteTextarea: HTMLTextAreaElement | undefined = $state();
    let searchInput: HTMLInputElement | undefined = $state();
    let popoverPanel: HTMLElement | undefined = $state();
    let backdropPointerDownTarget: EventTarget | null = null;

    const filteredCandidates = $derived.by(() => {
        if (!isChangingPerson) return [];
        return searchPeopleForSelection(selectablePeople, searchQuery).slice(0, 8);
    });

    const isSubmittable = $derived(
        Boolean(selectedPerson && note.trim() && !saving)
    );

    $effect(() => {
        if (isMobile || !popoverPanel) return;
        const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
        const vh = typeof window !== "undefined" ? window.innerHeight : 720;
        const fallbackWidth = 340;
        const fallbackHeight = 330;
        const fallbackRect = {
            left: Math.round((vw - fallbackWidth) / 2),
            top: Math.round((vh - fallbackHeight) / 2),
            right: Math.round((vw + fallbackWidth) / 2),
            bottom: Math.round((vh - fallbackHeight) / 2),
            width: fallbackWidth,
            height: 0,
        };
        const hasValidRect = Boolean(rect && (rect.width > 0 || rect.height > 0 || rect.left > 0 || rect.top > 0));
        const anchorRect = hasValidRect ? rect! : fallbackRect;
        const virtualAnchor = {
            getBoundingClientRect: () => anchorRect as DOMRect,
        } as HTMLElement;
        return attachPopover(popoverPanel, popoverPanel, onClose, {
            anchor: virtualAnchor,
            closeOnScroll: false,
            closeOnResize: false,
            disableOutsideClick: true,
        });
    });

    onMount(() => {
        const releaseModalClass = acquireModalBodyClass();
        const touchOrNarrow = isMobile
            || (typeof window !== "undefined" && (window.innerWidth <= 680 || window.matchMedia?.("(pointer: coarse)")?.matches === true));
        if (!touchOrNarrow) {
            void tick().then(() => {
                if (isChangingPerson) {
                    searchInput?.focus();
                } else {
                    noteTextarea?.focus();
                }
            });
        }
        return () => releaseModalClass();
    });

    function selectType(newType: InteractionType) {
        lvLaunchpad.haptic(8);
        type = newType;
    }

    function choosePerson(person: ContactSummary) {
        lvLaunchpad.haptic(8);
        selectedPerson = person;
        isChangingPerson = false;
        searchQuery = "";
        void tick().then(() => noteTextarea?.focus());
    }

    function startChangePerson() {
        lvLaunchpad.haptic(6);
        isChangingPerson = true;
        searchQuery = "";
        void tick().then(() => searchInput?.focus());
    }

    async function handleSubmit() {
        if (!isSubmittable || !selectedPerson) return;
        saving = true;
        errorMessage = "";
        try {
            await onSave({
                person: selectedPerson,
                note: note.trim(),
                type,
                blockId: blockId.trim() || undefined,
            });
        } catch (err) {
            errorMessage = requestErrorMessage(err);
        } finally {
            saving = false;
        }
    }

    function requestDismiss(): void {
        if (saving) return;
        onClose();
    }

    function handleKeydown(e: KeyboardEvent) {
        if (e.defaultPrevented || isImeComposing(e)) return;
        if (e.key === "Escape") {
            e.preventDefault();
            if (!saving) onClose();
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            if (isSubmittable) void handleSubmit();
        }
    }
</script>

<svelte:window onkeydown={handleKeydown} />

<div
    class="lvct-selection-backdrop lvct-dialog-mask"
    role="presentation"
    onpointerdown={(e) => { backdropPointerDownTarget = e.target; }}
    onpointerup={() => { setTimeout(() => { backdropPointerDownTarget = null; }, 0); }}
    onpointercancel={() => { backdropPointerDownTarget = null; }}
    onclick={(e) => {
        const target = backdropPointerDownTarget;
        backdropPointerDownTarget = null;
        if (e.target === e.currentTarget && (target === null || target === e.currentTarget)) requestDismiss();
    }}
>
    <div
        class="lvct-selection-modal"
        class:lvct-sheet={isMobile}
        class:lvct-selection-modal--mobile={isMobile}
        style={isMobile ? "" : "position: fixed; width: 340px; max-height: calc(100dvh - 24px); overflow-y: auto; z-index: var(--lv-z-modal, 1300);"}
        bind:this={popoverPanel}
        role="dialog"
        aria-label="人脉：记一笔互动"
        aria-modal="true"
        use:swipeDismiss={{ onDismiss: requestDismiss, threshold: 90, enabled: isMobile }}
    >
        {#if isMobile}
            <div class="lvct-sheet__handle" aria-hidden="true"></div>
        {/if}

        <div class="lvct-selection-modal__head">
            <div class="lvct-selection-modal__title">
                <Users size={15} strokeWidth={1.8} class="lvct-icon-inline" />
                <b>{text("c3_1254_contacts_c4_053", "人脉：记一笔互动")}</b>
            </div>
            <button
                type="button"
                class="lvct-selection-modal__close-btn"
                onclick={requestDismiss}
                disabled={saving}
                aria-label="关闭"
            ><X size={15} strokeWidth={1.8} /></button>
        </div>

        <div class="lvct-selection-modal__body">
            <!-- 目标联系人选择区 -->
            <div class="lvct-selection-modal__person-section">
                {#if selectedPerson && !isChangingPerson}
                    <div class="lvct-selection-modal__person-pill">
                        <span class="lvct-selection-modal__avatar">
                            {selectedPerson.name.slice(0, 1)}
                        </span>
                        <div class="lvct-selection-modal__person-info">
                            <b>{selectedPerson.name}</b>
                            {#if selectedPerson.group}
                                <span class="lvct-chip lvct-chip--group">{selectedPerson.group}</span>
                            {/if}
                        </div>
                        <button
                            type="button"
                            class="b3-button b3-button--text lvct-selection-modal__change-btn"
                            onclick={startChangePerson}
                        >{text("c3_1254_contacts_c4_054", "更换")}</button>
                    </div>
                {:else}
                    <div class="lvct-selection-modal__search-wrap">
                        <input
                            type="search"
                            class="b3-text-field fn__block lvct-selection-modal__search-input"
                            placeholder="搜索姓名或简拼 (如 whr / lz)..."
                            aria-label="搜索联系人"
                            bind:this={searchInput}
                            bind:value={searchQuery}
                        />
                        <div class="lvct-selection-modal__candidates" role="listbox">
                            {#if filteredCandidates.length === 0}
                                <div class="lvct-selection-modal__empty-candidate ft__smaller lvct-text-muted">
                                    {text("occNoMatchingPeople", "未找到匹配联系人")}
                                </div>
                            {:else}
                                {#each filteredCandidates as c (c.docId)}
                                    <button
                                        type="button"
                                        class="lvct-selection-modal__candidate-row"
                                        onclick={() => choosePerson(c)}
                                    >
                                        <span class="lvct-selection-modal__avatar-sm">{c.name.slice(0, 1)}</span>
                                        <span class="lvct-selection-modal__candidate-name">{c.name}</span>
                                        {#if c.group}
                                            <span class="lvct-chip lvct-chip--group">{c.group}</span>
                                        {/if}
                                    </button>
                                {/each}
                            {/if}
                        </div>
                    </div>
                {/if}
            </div>

            <!-- 互动方式 Chips -->
            <div class="lvct-selection-modal__types" role="group" aria-label="互动方式">
                <button
                    type="button"
                    class="lvct-selection-modal__type-chip"
                    class:lvct-selection-modal__type-chip--active={type === "meeting"}
                    onclick={() => selectType("meeting")}
                >
                    <Users size={13} strokeWidth={1.6} /> {text("c3_1254_contacts_c4_055", "面谈")}
                </button>
                <button
                    type="button"
                    class="lvct-selection-modal__type-chip"
                    class:lvct-selection-modal__type-chip--active={type === "call"}
                    onclick={() => selectType("call")}
                >
                    <Phone size={13} strokeWidth={1.6} /> {text("peoplePhone", "电话")}
                </button>
                <button
                    type="button"
                    class="lvct-selection-modal__type-chip"
                    class:lvct-selection-modal__type-chip--active={type === "message"}
                    onclick={() => selectType("message")}
                >
                    <MessageCircle size={13} strokeWidth={1.6} /> {text("peopleWechat", "微信")}
                </button>
            </div>

            <!-- 互动摘要文本框 -->
            <div class="lvct-selection-modal__note-section">
                <textarea
                    class="b3-text-field fn__block lvct-selection-modal__textarea"
                    rows="3"
                    placeholder="互动摘要内容（可直接编辑）..."
                    aria-label="互动摘要内容"
                    bind:this={noteTextarea}
                    bind:value={note}
                ></textarea>
                {#if blockId}
                    <div class="lvct-selection-modal__backlink-hint ft__smaller lvct-text-muted" style="display: inline-flex; align-items: center; gap: 4px;">
                        <Link2 size={12} strokeWidth={1.6} /> {text("c3_1254_contacts_c4_056", "自动附带源笔记块链接")}
                    </div>
                {/if}
            </div>

            {#if errorMessage}
                <div class="lvct-selection-modal__error ft__smaller lvct-text-danger" role="alert">
                    {errorMessage}
                </div>
            {/if}
        </div>

        <div class="lvct-selection-modal__foot">
            <button
                type="button"
                class="b3-button b3-button--cancel lvct-selection-modal__btn"
                onclick={requestDismiss}
                disabled={saving}
            >{text("dashCancel", "取消")}</button>
            <button
                type="button"
                class="b3-button b3-button--primary lvct-selection-modal__btn"
                disabled={!isSubmittable}
                onclick={handleSubmit}
            >
                {saving ? "记录中…" : "记入互动"}
            </button>
        </div>
    </div>
</div>
