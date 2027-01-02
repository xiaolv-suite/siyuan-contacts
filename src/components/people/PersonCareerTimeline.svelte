<script lang="ts">
    import { buildCareerTimeline } from "../../domain/career-timeline";
    import type { LightweightAffiliation } from "../../domain/lightweight-org";
    import type { PersonOrgMembershipView } from "../../services/org";
    import { translateText } from "../../domain/translation";

    let {
        memberships = [],
        lightweight = [],
        i18n,
        today,
    }: {
        memberships?: readonly PersonOrgMembershipView[];
        lightweight?: readonly LightweightAffiliation[];
        i18n?: Readonly<Record<string, string>>;
        today?: string;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string) =>
        translateText(i18n, key, fallback));
    const entries = $derived(buildCareerTimeline(memberships, lightweight, today));
</script>

{#if entries.length > 0}
    <section class="lvct-career-timeline" data-testid="career-timeline" aria-label={text("careerTimelineTitle", "换公司履历")}>
        <div class="lvct-career-timeline__head">
            <h4>{text("careerTimelineTitle", "换公司履历")}</h4>
            <span class="ft__smaller ft__on-surface">{entries.length} {text("careerTimelineUnit", "段经历")}</span>
        </div>
        <ol class="lvct-career-timeline__list">
            {#each entries as entry (entry.id)}
                <li class="lvct-career-timeline__item" class:is-current={entry.current} data-source={entry.source} data-status={entry.status}>
                    <span class="lvct-career-timeline__dot" aria-hidden="true"></span>
                    <div class="lvct-career-timeline__body">
                        <div class="lvct-career-timeline__row">
                            <strong class="lvct-career-timeline__org">{entry.orgName}</strong>
                            {#if entry.current}
                                <span class="lvct-chip lvct-chip--success">{text("careerTimelineCurrent", "当前")}</span>
                            {:else if entry.status === "former"}
                                <span class="lvct-chip lvct-chip--muted">{text("careerTimelineFormer", "曾任")}</span>
                            {/if}
                            {#if entry.durationLabel}
                                <span class="lvct-career-timeline__duration">{entry.durationLabel}</span>
                            {/if}
                        </div>
                        {#if entry.department || entry.title}
                            <div class="lvct-career-timeline__meta">{[entry.department, entry.title].filter(Boolean).join(" · ")}</div>
                        {/if}
                        <div class="lvct-career-timeline__period ft__smaller ft__on-surface">{entry.periodLabel}</div>
                        {#if entry.note}
                            <p class="lvct-career-timeline__note ft__smaller">{entry.note}</p>
                        {/if}
                    </div>
                </li>
            {/each}
        </ol>
    </section>
{/if}

<style>
    .lvct-career-timeline {
        margin: 4px 0 12px;
        padding: 10px 12px;
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 12px);
        background: var(--lvct-bg-surface);
    }
    .lvct-career-timeline__head {
        display: flex;
        align-items: baseline;
        gap: 8px;
        margin-bottom: 8px;
    }
    .lvct-career-timeline__head h4 {
        margin: 0;
        font-size: 13px;
        font-weight: 600;
    }
    .lvct-career-timeline__list {
        margin: 0;
        padding: 0;
        list-style: none;
        position: relative;
    }
    .lvct-career-timeline__item {
        position: relative;
        display: flex;
        gap: 10px;
        padding: 0 0 10px 0;
    }
    .lvct-career-timeline__item:last-child {
        padding-bottom: 0;
    }
    .lvct-career-timeline__item:not(:last-child)::before {
        content: "";
        position: absolute;
        left: 4px;
        top: 12px;
        bottom: 0;
        width: 1px;
        background: var(--lvct-border-subtle);
    }
    .lvct-career-timeline__dot {
        flex: 0 0 auto;
        width: 9px;
        height: 9px;
        margin-top: 4px;
        border-radius: 50%;
        background: var(--lvct-text-3, #9ca3af);
        box-shadow: 0 0 0 3px var(--lvct-bg-surface);
        z-index: 1;
    }
    .lvct-career-timeline__item.is-current .lvct-career-timeline__dot {
        background: var(--lvct-success, #10b981);
    }
    .lvct-career-timeline__body {
        min-width: 0;
        flex: 1 1 auto;
    }
    .lvct-career-timeline__row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
    }
    .lvct-career-timeline__org {
        font-size: 13px;
        color: var(--lvct-text-1);
        overflow-wrap: anywhere;
    }
    .lvct-career-timeline__duration {
        font-size: 12px;
        color: var(--lvct-text-2);
        font-variant-numeric: tabular-nums;
    }
    .lvct-career-timeline__meta {
        margin-top: 2px;
        font-size: 12px;
        color: var(--lvct-text-2);
    }
    .lvct-career-timeline__period {
        margin-top: 2px;
        font-variant-numeric: tabular-nums;
    }
    .lvct-career-timeline__note {
        margin: 3px 0 0;
        color: var(--lvct-text-2);
    }
</style>
