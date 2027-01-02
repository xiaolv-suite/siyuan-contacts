<script lang="ts">
    import type { ExchangeRecord } from "../../domain/exchanges";
    import { summarizeExchangeReciprocity, reciprocityStatusLabel } from "../../domain/exchange-reciprocity";
    import { translateText } from "../../domain/translation";

    let {
        records = [],
        i18n,
    }: {
        records?: readonly ExchangeRecord[];
        i18n?: Readonly<Record<string, string>>;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string) =>
        translateText(i18n, key, fallback));
    const reciprocity = $derived(summarizeExchangeReciprocity(records));
</script>

{#if records.length > 0}
    <div class="lvct-reciprocity-balance" data-testid="exchange-reciprocity" data-status={reciprocity.status} role="group" aria-label={text("exchangeReciprocityTitle", "礼尚平衡")}>
        <div class="lvct-reciprocity-balance__cell">
            <span class="lvct-reciprocity-balance__label">{text("exchangeReciprocityTitle", "礼尚平衡")}</span>
            <span class="lvct-reciprocity-balance__value">{reciprocityStatusLabel(reciprocity.status)}</span>
        </div>
        <div class="lvct-reciprocity-balance__cell">
            <span class="lvct-reciprocity-balance__label">{text("exchangeReciprocityOpen", "对方欠我 / 我欠对方")}</span>
            <span class="lvct-reciprocity-balance__value">{reciprocity.openReceivableCount} / {reciprocity.openPayableCount} {text("c3_1254_contacts_c2_092", "笔")}</span>
        </div>
        <div class="lvct-reciprocity-balance__cell">
            <span class="lvct-reciprocity-balance__label">{text("exchangeReciprocityTotals", "有效")} / {text("exchangeReciprocitySettled", "已结清")}</span>
            <span class="lvct-reciprocity-balance__value">{reciprocity.activeCount} / {reciprocity.settledCount} {text("c3_1254_contacts_c2_092", "笔")}</span>
        </div>
    </div>
{/if}

<style>
    .lvct-reciprocity-balance {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0;
        margin: -6px 0 14px;
        padding: 8px 0;
        border-bottom: 1px solid var(--lvct-border-subtle);
    }
    .lvct-reciprocity-balance__cell {
        flex: 1 1 auto;
        min-width: 90px;
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 0 12px;
        position: relative;
    }
    .lvct-reciprocity-balance__cell:not(:last-child)::after {
        content: "";
        position: absolute;
        right: 0;
        top: 20%;
        bottom: 20%;
        width: 1px;
        background: var(--lvct-border-subtle);
    }
    .lvct-reciprocity-balance__label {
        font-size: 12px;
        color: var(--lvct-text-2);
        font-weight: 500;
    }
    .lvct-reciprocity-balance__value {
        font-size: 14px;
        font-weight: 700;
        color: var(--lvct-text-1);
        font-variant-numeric: tabular-nums;
    }
</style>
