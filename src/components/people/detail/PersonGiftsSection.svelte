<script lang="ts">
    import { requestErrorMessage } from "../../../shared/error-presenter";
    import { isImeComposing } from "../../../libs/core/lv-ime";
    import {
        convertGiftIdeaToExchange,
        newGiftIdeaId,
        type GiftIdeaItem,
        type GiftIdeaStatus,
        type GiftIdeaType,
    } from "../../../domain/gift-ideas.ts";
    import { newExchangeRequestId } from "../../../services/exchanges";
    import type { ExchangeDirection, ExchangeKind } from "../../../domain/exchanges.ts";
    import { toLocalDateKey } from "../../../domain/date-key.ts";

    type GiftExchangePayload = {
        requestId: string;
        personDocId: string;
        kind: ExchangeKind;
        direction: ExchangeDirection;
        description: string;
        amount?: number;
        currency?: string;
        occurredOn: string;
        dueOn?: string;
        note?: string;
    };

    let {
        personDocId,
        giftIdeas,
        loading = false,
        error = $bindable(""),
        onGiftIdeasChange,
        onAddGiftIdea,
        onUpdateGiftIdea,
        onRemoveGiftIdea,
        onCreateExchange,
        onExchangeCreated,
        onChanged,
        text,
    }: {
        personDocId: string;
        giftIdeas: GiftIdeaItem[];
        loading?: boolean;
        error?: string;
        onGiftIdeasChange: (next: GiftIdeaItem[]) => void;
        onAddGiftIdea?: (item: GiftIdeaItem) => Promise<GiftIdeaItem[]>;
        onUpdateGiftIdea?: (docId: string, ideaId: string, patch: { status: GiftIdeaStatus }) => Promise<GiftIdeaItem[]>;
        onRemoveGiftIdea?: (docId: string, ideaId: string) => Promise<GiftIdeaItem[]>;
        onCreateExchange?: (input: GiftExchangePayload) => Promise<unknown>;
        onExchangeCreated?: () => void;
        onChanged: () => void;
        text: (key: string, fallback: string, values?: Record<string, string | number>) => string;
    } = $props();

    let newGiftTitle = $state("");
    let newGiftType = $state<GiftIdeaType>("idea");
    let newGiftPrice = $state<string | number>("");
    let newGiftOccasion = $state("");
    let addingGift = $state(false);
    let busyGiftId = $state("");
    let convertedGiftIds = $state<string[]>([]);

    $effect(() => {
        void personDocId;
        newGiftTitle = "";
        newGiftPrice = "";
        newGiftOccasion = "";
        convertedGiftIds = [];
    });

    async function handleAddGiftIdea() {
        if (!onAddGiftIdea || addingGift || !newGiftTitle.trim()) return;
        const targetDocId = personDocId;
        addingGift = true;
        error = "";
        try {
            const rawPrice = typeof newGiftPrice === "number"
                ? newGiftPrice
                : newGiftPrice.trim() ? Number(newGiftPrice.trim()) : undefined;
            const item: GiftIdeaItem = {
                id: newGiftIdeaId(),
                personDocId: targetDocId,
                type: newGiftType,
                status: "idea",
                title: newGiftTitle.trim(),
                priceEstimate: typeof rawPrice === "number" && Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : undefined,
                targetOccasion: newGiftOccasion.trim() || undefined,
                createdAt: Date.now(),
                updatedAt: Date.now(),
            };
            const list = await onAddGiftIdea(item);
            if (personDocId === targetDocId) {
                onGiftIdeasChange(list);
                newGiftTitle = "";
                newGiftPrice = "";
                newGiftOccasion = "";
                onChanged();
            }
        } catch (err) {
            if (personDocId === targetDocId) error = requestErrorMessage(err);
        } finally {
            addingGift = false;
        }
    }

    async function handleToggleGiftStatus(item: GiftIdeaItem) {
        if (!onUpdateGiftIdea || Boolean(busyGiftId)) return;
        const targetDocId = personDocId;
        busyGiftId = item.id;
        const nextStatus: GiftIdeaStatus = item.status === "idea"
            ? "purchased"
            : item.status === "purchased" ? "given" : "idea";
        try {
            const list = await onUpdateGiftIdea(targetDocId, item.id, { status: nextStatus });
            if (personDocId === targetDocId) {
                onGiftIdeasChange(list);
                onChanged();
            }
        } catch (err) {
            if (personDocId === targetDocId) error = requestErrorMessage(err);
        } finally {
            busyGiftId = "";
        }
    }

    async function handleConvertGiftToExchange(item: GiftIdeaItem) {
        if (!onCreateExchange || Boolean(busyGiftId) || convertedGiftIds.includes(item.id)) return;
        const targetDocId = personDocId;
        busyGiftId = item.id;
        error = "";
        const todayStr = toLocalDateKey(new Date());
        const exchange = convertGiftIdeaToExchange(item, todayStr);
        try {
            await onCreateExchange({
                requestId: newExchangeRequestId(),
                personDocId: exchange.personDocId,
                kind: exchange.kind,
                direction: exchange.direction,
                description: exchange.description,
                amount: exchange.amount,
                currency: exchange.currency,
                occurredOn: exchange.occurredOn,
                dueOn: exchange.dueOn,
                note: exchange.note,
            });
            if (item.status !== "given" && onUpdateGiftIdea) {
                const updated = await onUpdateGiftIdea(targetDocId, item.id, { status: "given" });
                if (personDocId === targetDocId) onGiftIdeasChange(updated);
            }
            if (personDocId === targetDocId) {
                convertedGiftIds = [...convertedGiftIds, item.id];
                onExchangeCreated?.();
            }
            onChanged();
        } catch (err) {
            if (personDocId === targetDocId) error = requestErrorMessage(err);
        } finally {
            busyGiftId = "";
        }
    }

    async function handleRemoveGiftIdea(ideaId: string) {
        if (!onRemoveGiftIdea || Boolean(busyGiftId)) return;
        const targetDocId = personDocId;
        busyGiftId = ideaId;
        try {
            const list = await onRemoveGiftIdea(targetDocId, ideaId);
            if (personDocId === targetDocId) {
                onGiftIdeasChange(list);
                onChanged();
            }
        } catch (err) {
            if (personDocId === targetDocId) error = requestErrorMessage(err);
        } finally {
            busyGiftId = "";
        }
    }
</script>

<section class="lvct-detail__section lvct-detail__gifts-section" aria-labelledby="lvct-gifts-title">
    <div class="lvct-detail__section-head">
        <h4 id="lvct-gifts-title" style="margin: 0;">{text("giftsTitle", "")} ({giftIdeas.length})</h4>
    </div>
    {#if error}<p class="ft__smaller lvct-text-danger" role="alert">{error}</p>{/if}
    <div class="lvct-detail__topics-input-row">
        <select class="b3-select" bind:value={newGiftType} aria-label={text("giftsTypeAria", "")}>
            <option value="idea">{text("giftsTypeIdea", "")}</option>
            <option value="preference">{text("giftsTypePref", "")}</option>
        </select>
        <input
            class="b3-text-field fn__flex-1"
            type="text"
            placeholder={newGiftType === "idea" ? text("giftsPlaceholderIdea", "") : text("giftsPlaceholderPref", "")}
            aria-label={text("giftsTitleAria", "")}
            bind:value={newGiftTitle}
            disabled={addingGift || loading}
            onkeydown={(event) => { if (isImeComposing(event)) return; if (event.key === "Enter") { event.preventDefault(); void handleAddGiftIdea(); } }}
        />
        {#if newGiftType === "idea"}
            <input class="b3-text-field" style="width: 80px;" type="number" inputMode="numeric" min="0" placeholder="预算￥" bind:value={newGiftPrice} disabled={addingGift || loading} />
        {/if}
        <button type="button" class="b3-button b3-button--outline" disabled={addingGift || loading || !newGiftTitle.trim()} onclick={handleAddGiftIdea}>
            {addingGift ? text("giftsAdding", "") : text("giftsAddBtn", "")}
        </button>
    </div>
    {#if giftIdeas.length > 0}
        <ul class="lvct-detail__topics-list">
            {#each giftIdeas as idea (idea.id)}
                <li class="lvct-detail__topic-item">
                    <span class="lvct-detail__topic-text">
                        <span class={`lvct-chip ${idea.type === "idea" ? "lvct-bucket--soon" : "lvct-bucket--today"}`}>{idea.type === "idea" ? "点子" : "偏好"}</span>
                        {idea.title}{#if idea.priceEstimate}（￥{idea.priceEstimate}）{/if}
                    </span>
                    <span class="lvct-detail__topic-actions">
                        {#if idea.type === "idea"}
                            <button type="button" class="b3-button b3-button--text" disabled={Boolean(busyGiftId)} onclick={() => void handleToggleGiftStatus(idea)}>
                                {idea.status === "idea" ? "构思中" : idea.status === "purchased" ? "已采购" : "已送出 ✓"}
                            </button>
                            {#if idea.status === "given" && onCreateExchange}
                                <button type="button" class="b3-button b3-button--outline" disabled={Boolean(busyGiftId) || convertedGiftIds.includes(idea.id)} onclick={() => void handleConvertGiftToExchange(idea)}>
                                    {convertedGiftIds.includes(idea.id) ? "已入账" : "转入账本"}
                                </button>
                            {/if}
                        {/if}
                        <button type="button" class="b3-button b3-button--cancel" disabled={Boolean(busyGiftId)} onclick={() => void handleRemoveGiftIdea(idea.id)}>×</button>
                    </span>
                </li>
            {/each}
        </ul>
    {/if}
</section>
