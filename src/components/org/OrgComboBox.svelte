<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    import { tick } from "svelte";
    import { ChevronDown, Plus, X } from "@lucide/svelte";
    import { getFrontend } from "siyuan";
    import { attachPopover } from "../../libs/popover";
    import { registerDialogEscapeScope } from "../../libs/dialog-escape-scope";
    import { translateText } from "../../domain/translation";
    import {
        buildOrgComboCandidates,
        type LightweightAffiliation,
        type OrgComboCandidate,
    } from "../../domain/lightweight-org";

    let {
        formalOrgs = [],
        people = [],
        value = "",
        selectedFormalDocId = "",
        disabled = false,
        placeholder = "输入单位/学校名称，或下拉选已有机构…",
        ariaLabel = "单位或机构名称",
        onChange,
        onCreateFormal,
        i18n,
    }: {
        formalOrgs?: readonly { docId: string; name: string; archived?: boolean }[];
        people?: readonly { lightweightOrgs?: readonly LightweightAffiliation[] }[];
        value?: string;
        selectedFormalDocId?: string;
        disabled?: boolean;
        placeholder?: string;
        ariaLabel?: string;
        onChange: (selection: { company: string; formalOrgDocId: string; source: "formal" | "lightweight" }) => void;
        onCreateFormal?: (initialName: string) => void | Promise<void>;
        i18n?: Readonly<Record<string, string>>;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let open = $state(false);
    let highlightedIndex = $state(-1);
    let wrapEl: HTMLElement | undefined = $state();
    let anchorEl: HTMLElement | undefined = $state();
    let panelEl: HTMLElement | undefined = $state();
    let inputEl: HTMLInputElement | undefined = $state();
    const comboId = `lvct-org-combo-${Math.random().toString(36).slice(2, 9)}`;
    const frontend = getFrontend();
    const isMobileFrontend = frontend === "mobile" || frontend === "browser-mobile";

    const candidates = $derived(buildOrgComboCandidates(formalOrgs, people, value));
    const exactMatch = $derived(
        Boolean(value.trim()) && candidates.some((c) => c.name.trim().toLowerCase() === value.trim().toLowerCase()),
    );

    $effect(() => {
        if (!open || !panelEl || !wrapEl) return;
        return attachPopover(panelEl, wrapEl, close, {
            anchor: anchorEl ?? inputEl,
            closeOnScroll: !isMobileFrontend,
            closeOnResize: !isMobileFrontend,
        });
    });

    $effect(() => {
        if (disabled) open = false;
    });

    $effect(() => {
        if (!open || !wrapEl) return;
        const closeAndFocus = () => {
            close();
            void tick().then(() => inputEl?.focus({ preventScroll: true }));
        };
        const unregWrap = registerDialogEscapeScope(wrapEl, closeAndFocus);
        const unregPanel = panelEl ? registerDialogEscapeScope(panelEl, closeAndFocus) : undefined;
        return () => {
            unregPanel?.();
            unregWrap();
        };
    });

    function close(): void {
        open = false;
        highlightedIndex = -1;
    }

    function openPanel(): void {
        if (disabled) return;
        open = true;
        highlightedIndex = candidates.length > 0 ? 0 : -1;
    }

    function handleInput(event: Event): void {
        const nextVal = (event.currentTarget as HTMLInputElement).value;
        if (!open) open = true;
        highlightedIndex = -1;
        onChange({
            company: nextVal,
            formalOrgDocId: "",
            source: "lightweight",
        });
    }

    function selectCandidate(candidate: OrgComboCandidate): void {
        if (candidate.source === "formal" && candidate.docId) {
            onChange({
                company: candidate.name,
                formalOrgDocId: candidate.docId,
                source: "formal",
            });
        } else {
            onChange({
                company: candidate.name,
                formalOrgDocId: "",
                source: "lightweight",
            });
        }
        close();
    }

    function clearSelection(): void {
        onChange({
            company: "",
            formalOrgDocId: "",
            source: "lightweight",
        });
        void tick().then(() => inputEl?.focus({ preventScroll: true }));
    }

    function handleKeydown(event: KeyboardEvent): void {
        if (isImeComposing(event)) return;
        if (event.key === "ArrowDown") {
            event.preventDefault();
            if (!open) {
                openPanel();
                return;
            }
            if (candidates.length > 0) {
                highlightedIndex = (highlightedIndex + 1) % candidates.length;
            }
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) {
                openPanel();
                return;
            }
            if (candidates.length > 0) {
                highlightedIndex = highlightedIndex <= 0 ? candidates.length - 1 : highlightedIndex - 1;
            }
        } else if (event.key === "Enter" && open) {
            if (highlightedIndex >= 0 && highlightedIndex < candidates.length) {
                event.preventDefault();
                event.stopPropagation();
                selectCandidate(candidates[highlightedIndex]);
            } else {
                close();
            }
        } else if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            close();
        }
    }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="lvct-org-combo" bind:this={wrapEl} onkeydown={handleKeydown}>
    <div class="lvct-org-combo__input-wrap" bind:this={anchorEl}>
        <input
            bind:this={inputEl}
            type="text"
            class="b3-text-field lvct-org-combo__input"
            role="combobox"
            aria-label={ariaLabel}
            aria-expanded={open}
            aria-controls={open ? comboId : undefined}
            aria-autocomplete="list"
            autocomplete="off"
            {placeholder}
            {value}
            {disabled}
            onfocus={openPanel}
            oninput={handleInput}
        />
        {#if selectedFormalDocId}
            <span class="lvct-org-combo__mode-badge is-formal">{text("c3_1254_contacts_org_051", "正式机构")}</span>
        {:else if value.trim()}
            <span class="lvct-org-combo__mode-badge is-lightweight">{text("c3_1254_contacts_org_052", "轻量单位")}</span>
        {/if}
        {#if value}
            <button
                type="button"
                class="lvct-org-combo__icon-btn"
                aria-label="清空单位输入"
                {disabled}
                onclick={clearSelection}
            ><X size={13} strokeWidth={1.6} /></button>
        {/if}
        <button
            type="button"
            class="lvct-org-combo__icon-btn"
            aria-label="展开已有机构和单位候选"
            {disabled}
            onclick={() => (open ? close() : openPanel())}
        ><ChevronDown size={14} strokeWidth={1.6} /></button>
    </div>

    {#if open}
        <div
            id={comboId}
            class="lvct-picker__panel lvct-org-combo__panel"
            role="listbox"
            aria-label="单位与机构候选列表"
            data-lvct-escape-scope="popover"
            bind:this={panelEl}
        >
            {#if value.trim() && !exactMatch}
                <button
                    type="button"
                    class="lvct-org-combo__option lvct-org-combo__option--direct"
                    onclick={() => {
                        onChange({ company: value.trim(), formalOrgDocId: "", source: "lightweight" });
                        close();
                    }}
                >
                    <span class="lvct-org-combo__option-name">{text("c3_1254_contacts_org_053", "直接使用轻量单位「")}{value.trim()}」</span>
                    <span class="lvct-org-combo__badge is-lightweight">{text("c3_1254_contacts_org_054", "无需新建机构文档")}</span>
                </button>
            {/if}

            {#if candidates.length > 0}
                <div class="lvct-org-combo__list">
                    {#each candidates as candidate, index (candidate.id)}
                        <button
                            type="button"
                            role="option"
                            aria-selected={selectedFormalDocId ? candidate.docId === selectedFormalDocId : candidate.name === value.trim()}
                            class="lvct-org-combo__option"
                            class:is-highlighted={index === highlightedIndex}
                            onmouseenter={() => (highlightedIndex = index)}
                            onclick={() => selectCandidate(candidate)}
                        >
                            <span class="lvct-org-combo__option-name">
                                {candidate.name}
                                {#if candidate.archived}<small class="ft__smaller ft__on-surface">{text("c3_1254_contacts_org_055", "（已归档）")}</small>{/if}
                            </span>
                            {#if candidate.source === "formal"}
                                <span class="lvct-org-combo__badge is-formal">{text("c3_1254_contacts_org_051", "正式机构")}</span>
                            {:else}
                                <span class="lvct-org-combo__badge is-reuse">
                                    {text("c3_1254_contacts_org_056", "复用已有名称")}{candidate.usageCount && candidate.usageCount > 1 ? ` · ${candidate.usageCount}人` : ""}
                                </span>
                            {/if}
                        </button>
                    {/each}
                </div>
            {:else if !value.trim()}
                <p class="lvct-org-combo__empty">{text("c3_1254_contacts_org_057", "暂无已有机构或轻量单位，直接输入名称即可保存。")}</p>
            {/if}

            {#if onCreateFormal}
                <div class="lvct-org-combo__footer">
                    <button
                        type="button"
                        class="b3-button b3-button--text b3-button--small"
                        onclick={() => {
                            const name = value.trim();
                            close();
                            void onCreateFormal(name);
                        }}
                    >
                        <Plus size={13} strokeWidth={1.6} /> {text("c3_1254_contacts_org_058", "新建正式机构文档")}{value.trim() ? `「${value.trim()}」` : ""}
                    </button>
                </div>
            {/if}
        </div>
    {/if}
</div>
