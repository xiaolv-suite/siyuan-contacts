<script lang="ts">
    import type { ContactsPluginFacade } from "../../types";
    import type { ContactSummary } from "../../domain/person";
    import {
        INTERACTION_TYPES,
        INTERACTION_TYPE_LABELS,
        INTERACTION_DIRECTION_LABELS,
        supportsInteractionDirection,
        toLocalDateKey,
        type InteractionDirection,
        type InteractionType,
    } from "../../domain/interactions";
    import PersonPicker from "../people/PersonPicker.svelte";
    import { FACT_CATEGORY_META, type FactCategory } from "../../domain/doc-section";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { FileText, Mail, MessageCircle, Phone, Users, Utensils, Gift } from "@lucide/svelte";
    import { onMount } from "svelte";
    import { useCloseGuard } from "../close-guard";

    let {
        facade,
        people,
        defaultPersonId = "",
        onSaved,
        onClose,
    }: {
        facade: ContactsPluginFacade;
        people: readonly ContactSummary[];
        defaultPersonId?: string;
        onSaved: () => void | Promise<void>;
        onClose: () => void;
    } = $props();

    // svelte-ignore state_referenced_locally
    let selectedItemId = $state(defaultPersonId);
    let type = $state<InteractionType>("meeting");
    let direction = $state<InteractionDirection | undefined>(undefined);
    function setType(next: InteractionType) {
        type = next;
        if (!supportsInteractionDirection(next)) direction = undefined;
    }
    let date = $state(toLocalDateKey(new Date()));
    const todayStr = toLocalDateKey(new Date());
    const yesterdayStr = toLocalDateKey(new Date(Date.now() - 86400000));
    let note = $state("");
    let saveAsFact = $state(false);
    let factCategory = $state<FactCategory>("preference");
    let isTaboo = $state(false);
    let busy = $state(false);
    let interactionRecorded = $state(false);
    let pendingPersonDocId = $state("");
    let pendingExternalRef = $state("");
    let errorMessage = $state("");
    let textareaEl = $state<HTMLTextAreaElement | undefined>(undefined);

    const pickerItems = $derived(
        people.map((person) => ({
            id: person.itemId,
            label: person.name,
            hint: [person.group, person.phone || person.email, ...person.tags].filter(Boolean).join(" · ") || undefined,
            docId: person.docId,
            itemId: person.itemId,
            person,
        })),
    );

    const selectedPerson = $derived(people.find((p) => p.itemId === selectedItemId) ?? null);

    onMount(() => {
        if (!selectedItemId && people.length === 1) {
            selectedItemId = people[0].itemId;
        }
    });

    function applyChip(itype: InteractionType, text: string) {
        type = itype;
        note = text;
        textareaEl?.focus();
    }

    const guardedClose = useCloseGuard({
        busy: () => busy,
        dirty: () => !interactionRecorded && (note.trim().length > 0 || type !== "meeting" || date !== todayStr || Boolean(direction) || saveAsFact),
        save: async () => {
            const ok = await handleSubmit(false);
            if (!ok) throw new Error("mobile quick-record save failed");
        },
    });

    async function handleSubmit(closeAfter = true): Promise<boolean> {
        if (busy) return false;
        if (!selectedPerson) {
            errorMessage = "请先选择一位联系人";
            return false;
        }
        busy = true;
        errorMessage = "";
        try {
            const targetDate = date || todayStr;
            const occurredAt = targetDate === todayStr
                ? Date.now()
                : new Date(`${targetDate}T12:00:00`).getTime();
            if (pendingPersonDocId !== selectedPerson.docId) {
                pendingPersonDocId = selectedPerson.docId;
                interactionRecorded = false;
                pendingExternalRef = `mqr:${selectedPerson.docId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
            }
            if (!pendingExternalRef) {
                pendingExternalRef = `mqr:${selectedPerson.docId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
            }
            if (!interactionRecorded) {
                const recordDirection = supportsInteractionDirection(type) ? direction : undefined;
                await facade.recordInteraction(selectedPerson.docId, note.trim() || undefined, type, {
                    occurredAt,
                    externalRef: pendingExternalRef,
                    ...(recordDirection ? { direction: recordDirection } : {}),
                });
                interactionRecorded = true;
            }
            if (saveAsFact && note.trim() && facade.appendPersonFact) {
                await facade.appendPersonFact(selectedPerson.docId, {
                    text: note.trim(),
                    category: factCategory,
                    ...(factCategory === "preference" && isTaboo ? { isTaboo: true } : {}),
                    date: targetDate,
                });
            }
            await onSaved();
            if (closeAfter) onClose();
            return true;
        } catch (err) {
            errorMessage = requestErrorMessage(err);
            return false;
        } finally {
            busy = false;
        }
    }

    function handleTextareaKeydown(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return;
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
            event.preventDefault();
            void handleSubmit();
        }
    }
</script>

<div class="lvct-form lvct-mobile-quick-record">
    {#if errorMessage}
        <div class="lvct-form__error" role="alert">{errorMessage}</div>
    {/if}

    <div class="lvct-form__item">
        <span>选择联系人</span>
        <PersonPicker
            items={pickerItems}
            value={selectedItemId}
            placeholder="点击选择联系人…"
            emptyText="暂无可选联系人"
            searchText="搜姓名/单位/地区/电话或拼音"
            ariaLabel="选择记录互动的联系人"
            disabled={busy}
            onSelect={(id) => {
                selectedItemId = id;
                errorMessage = "";
            }}
        />
    </div>

    <div class="lvct-form__item">
        <span>互动日期</span>
        <div class="lvct-mobile-quick-record__chips">
            <input type="date" class="b3-text-field" bind:value={date} disabled={busy} />
            <button type="button" class="b3-chip" class:b3-chip--primary={date === todayStr} disabled={busy} onclick={() => (date = todayStr)}>今天</button>
            <button type="button" class="b3-chip" class:b3-chip--primary={date === yesterdayStr} disabled={busy} onclick={() => (date = yesterdayStr)}>昨天</button>
        </div>
    </div>

    <div class="lvct-form__item">
        <span>互动方式</span>
        <div class="lvct-mobile-quick-record__chips">
            {#each INTERACTION_TYPES as itype (itype)}
                <button
                    type="button"
                    class="b3-chip"
                    class:b3-chip--primary={type === itype}
                    disabled={busy}
                    onclick={() => setType(itype)}
                >
                    {#if itype === "meeting"}<Users size={12} strokeWidth={1.6} />
                    {:else if itype === "call"}<Phone size={12} strokeWidth={1.6} />
                    {:else if itype === "message"}<MessageCircle size={12} strokeWidth={1.6} />
                    {:else if itype === "email"}<Mail size={12} strokeWidth={1.6} />
                    {:else if itype === "meal"}<Utensils size={12} strokeWidth={1.6} />
                    {:else if itype === "gift"}<Gift size={12} strokeWidth={1.6} />
                    {:else}<FileText size={12} strokeWidth={1.6} />{/if}
                    <span>{INTERACTION_TYPE_LABELS[itype].label}</span>
                </button>
            {/each}
        </div>
    </div>

    {#if supportsInteractionDirection(type)}
        {@const directionMeta = INTERACTION_DIRECTION_LABELS[type]}
        {#if directionMeta}
            <div class="lvct-form__item">
                <span>互动方向</span>
                <div class="lvct-mobile-quick-record__chips">
                    <button
                        type="button"
                        class="b3-chip"
                        class:b3-chip--primary={direction === "outbound"}
                        disabled={busy}
                        onclick={() => (direction = direction === "outbound" ? undefined : "outbound")}
                    >{directionMeta.outbound}</button>
                    <button
                        type="button"
                        class="b3-chip"
                        class:b3-chip--primary={direction === "inbound"}
                        disabled={busy}
                        onclick={() => (direction = direction === "inbound" ? undefined : "inbound")}
                    >{directionMeta.inbound}</button>
                </div>
            </div>
        {/if}
    {/if}

    <div class="lvct-form__item">
        <span>沟通要点（可选）</span>
        <div class="lvct-mobile-quick-record__chips" style="margin-bottom: 6px;">
            <button type="button" class="b3-chip" disabled={busy} onclick={() => applyChip("call", "电话沟通近况")}>电话沟通</button>
            <button type="button" class="b3-chip" disabled={busy} onclick={() => applyChip("message", "微信问候交流")}>微信问候</button>
            <button type="button" class="b3-chip" disabled={busy} onclick={() => applyChip("meeting", "线下见面交流")}>见面交流</button>
        </div>
        <textarea
            bind:this={textareaEl}
            class="b3-text-field fn__block"
            rows="3"
            placeholder="记下本次沟通重点、约定或忌口偏好…"
            bind:value={note}
            disabled={busy}
            onkeydown={handleTextareaKeydown}
        ></textarea>
        {#if facade.appendPersonFact}
            <label style="display: flex; align-items: center; gap: 6px; margin-top: 8px; font-size: 12.5px; cursor: pointer;">
                <input type="checkbox" bind:checked={saveAsFact} disabled={busy} />
                <span>顺带存为「记住的事 / 忌口偏好」</span>
            </label>
            {#if saveAsFact}
                <div class="lvct-mobile-quick-record__chips" style="margin-top: 6px;">
                    {#each (["preference", "quote", "background", "fact"] as const) as cat (cat)}
                        <button
                            type="button"
                            class="b3-chip"
                            class:b3-chip--primary={factCategory === cat}
                            disabled={busy}
                            onclick={() => { factCategory = cat; if (cat !== "preference") isTaboo = false; }}
                        >{FACT_CATEGORY_META[cat].label}</button>
                    {/each}
                    {#if factCategory === "preference"}
                        <label style="display: inline-flex; align-items: center; gap: 4px; font-size: 12px; margin-left: 4px;">
                            <input type="checkbox" bind:checked={isTaboo} disabled={busy} />
                            <span>标为忌口红线</span>
                        </label>
                    {/if}
                </div>
            {/if}
        {/if}
    </div>

    <div class="lvct-form__actions">
        <button type="button" class="b3-button b3-button--cancel" disabled={busy} onclick={() => void guardedClose(onClose)}>取消</button>
        <button type="button" class="b3-button b3-button--primary" disabled={busy || !selectedPerson} onclick={() => void handleSubmit()}>
            {busy ? "保存中…" : "保存互动"}
        </button>
    </div>
</div>
