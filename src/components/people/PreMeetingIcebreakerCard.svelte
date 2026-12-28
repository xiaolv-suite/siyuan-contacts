<script lang="ts">
    import { onDestroy } from "svelte";
    import { Check, Copy, MessageSquareQuote, ShieldAlert, Sparkles, Clock } from "@lucide/svelte";
    import type { ContactSummary } from "../../domain/person";
    import type { PreMeetingBrief } from "../../domain/pre-meeting-brief";
    import { formatPreMeetingBriefCallout, formatPreMeetingBriefText } from "../../domain/pre-meeting-brief";
    import { resolveAvatarUrl } from "../../shared/avatar-processor";
    import { copyPlainText } from "../../shared/clipboard";
    import { lvLaunchpad } from "../../libs/lv-notice-kit";
    import { translateText } from "../../domain/translation";
    import { getContactsI18nMessages } from "../../shared/i18n-runtime";

    let {
        person,
        brief,
        relationshipLabel = "",
        showIdentity = true,
        compact = false,
        loadingFacts = false,
        onOpenRecords,
        onCopyBrief,
        onCopyCallout,
    }: {
        person: ContactSummary;
        brief: PreMeetingBrief;
        relationshipLabel?: string;
        showIdentity?: boolean;
        compact?: boolean;
        loadingFacts?: boolean;
        onOpenRecords?: () => void;
        onCopyBrief?: () => Promise<void> | void;
        onCopyCallout?: () => Promise<void> | void;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(getContactsI18nMessages(), key, fallback, values));

    let openerCopied = $state(false);
    let briefCopied = $state(false);
    let calloutCopied = $state(false);
    let mobileExpanded = $state(false);
    let copyError = $state("");
    let openerTimer: ReturnType<typeof setTimeout> | null = null;
    let briefTimer: ReturnType<typeof setTimeout> | null = null;
    let calloutTimer: ReturnType<typeof setTimeout> | null = null;
    let alive = true;

    onDestroy(() => {
        alive = false;
        if (openerTimer) clearTimeout(openerTimer);
        if (briefTimer) clearTimeout(briefTimer);
        if (calloutTimer) clearTimeout(calloutTimer);
    });

    async function copyOpener() {
        if (!brief.icebreakerOpener) return;
        copyError = "";
        lvLaunchpad.haptic(10);
        try {
            await copyPlainText(brief.icebreakerOpener);
            if (!alive) return;
            openerCopied = true;
            if (openerTimer) clearTimeout(openerTimer);
            openerTimer = setTimeout(() => { if (alive) openerCopied = false; }, 2000);
        } catch (err) {
            if (alive) copyError = err instanceof Error ? err.message : String(err);
        }
    }

    async function copyFullBrief() {
        copyError = "";
        lvLaunchpad.haptic(10);
        try {
            if (onCopyBrief) {
                await onCopyBrief();
            } else {
                await copyPlainText(formatPreMeetingBriefText(brief));
            }
            if (!alive) return;
            briefCopied = true;
            if (briefTimer) clearTimeout(briefTimer);
            briefTimer = setTimeout(() => { if (alive) briefCopied = false; }, 2000);
        } catch (err) {
            if (alive) copyError = err instanceof Error ? err.message : String(err);
        }
    }

    async function copyCallout() {
        copyError = "";
        lvLaunchpad.haptic(10);
        try {
            if (onCopyCallout) {
                await onCopyCallout();
            } else {
                await copyPlainText(formatPreMeetingBriefCallout(brief));
            }
            if (!alive) return;
            calloutCopied = true;
            if (calloutTimer) clearTimeout(calloutTimer);
            calloutTimer = setTimeout(() => { if (alive) calloutCopied = false; }, 2000);
        } catch (err) {
            if (alive) copyError = err instanceof Error ? err.message : String(err);
        }
    }
</script>

<section
    class="lvct-icebreaker-card"
    class:lvct-icebreaker-card--compact={compact}
    class:lvct-icebreaker-card--mobile-expanded={mobileExpanded}
    aria-label="会前 3 分钟破冰速览"
>
    {#if showIdentity}
        <header class="lvct-icebreaker-card__header">
            <div class="lvct-icebreaker-card__avatar" data-group={person.group || "未分组"}>
                {#if person.avatar}
                    <img src={resolveAvatarUrl(person.avatar)} alt={person.name} class="lvct-avatar-img" />
                {:else}
                    <span>{person.name.slice(0, 1)}</span>
                {/if}
            </div>
            <div class="lvct-icebreaker-card__identity">
                <div class="lvct-icebreaker-card__name-row">
                    <strong>{person.name}</strong>
                    {#if relationshipLabel}
                        <span class="lvct-icebreaker-card__role-pill">{relationshipLabel}</span>
                    {/if}
                    {#if person.group}
                        <span class="lvct-icebreaker-card__circle-pill">{person.group}</span>
                    {/if}
                </div>
                <p class="lvct-icebreaker-card__meta">
                    {brief.relationshipCircle} · {brief.statusSummary}
                </p>
            </div>
        </header>
    {/if}

    <div class="lvct-icebreaker-card__toolbar">
        <span class="lvct-icebreaker-card__kicker">
            <Sparkles size={13} strokeWidth={1.7} /> {text("c3_1254_contacts_c2_069", "会前 3 分钟破冰速览")}
        </span>
        <div class="lvct-icebreaker-card__actions">
            <button type="button" class="lvct-detail__link-action" onclick={() => void copyFullBrief()}>
                {#if briefCopied}<Check size={11.5} strokeWidth={1.7} /> {text("c3_1254_contacts_c2_070", "已复制速览")}{:else}<Copy size={11.5} strokeWidth={1.6} /> {text("c3_1254_contacts_c2_071", "复制速览")}{/if}
            </button>
            <button type="button" class="lvct-detail__link-action" onclick={() => void copyCallout()}>
                {#if calloutCopied}<Check size={11.5} strokeWidth={1.7} /> {text("c3_1254_contacts_c2_072", "已复制引述")}{:else}{text("c3_1254_contacts_c2_073", "引述块")}{/if}
            </button>
            {#if onOpenRecords}
                <button type="button" class="lvct-detail__link-action" onclick={onOpenRecords}>{text("c3_1254_contacts_c2_074", "管理 →")}</button>
            {/if}
            {#if compact}
                <button
                    type="button"
                    class="lvct-detail__link-action lvct-icebreaker-card__mobile-toggle"
                    aria-expanded={mobileExpanded}
                    onclick={() => (mobileExpanded = !mobileExpanded)}
                >{mobileExpanded ? "收起" : "展开"}</button>
            {/if}
        </div>
    </div>

    {#if brief.upcomingMilestoneText || brief.taboos.length > 0 || brief.dietAndPreferences.length > 0}
        <div class="lvct-icebreaker-card__chips" role="list" aria-label="偏好、禁忌与近期节点">
            {#if brief.upcomingMilestoneText}
                <span class="lvct-icebreaker-card__chip lvct-icebreaker-card__chip--milestone" role="listitem">
                    🎉 {brief.upcomingMilestoneText}
                </span>
            {/if}
            {#each brief.taboos as taboo, idx (`taboo-${idx}`)}
                <span class="lvct-icebreaker-card__chip lvct-icebreaker-card__chip--taboo" role="listitem">
                    <ShieldAlert size={11.5} strokeWidth={1.7} /> {taboo.replace(/^🚫\s*/, "")}
                </span>
            {/each}
            {#each brief.dietAndPreferences as pref, idx (`pref-${idx}`)}
                <span class="lvct-icebreaker-card__chip lvct-icebreaker-card__chip--pref" role="listitem">
                    {pref}
                </span>
            {/each}
        </div>
    {/if}

    <div class="lvct-icebreaker-card__body-collapsible">
    <div class="lvct-icebreaker-card__section">
        <div class="lvct-icebreaker-card__section-title">
            <Clock size={12} strokeWidth={1.6} /> {text("c3_1254_contacts_c2_075", "最近互动摘要（近 3 条）")}
        </div>
        {#if brief.recentInteractions.length > 0}
            <ul class="lvct-icebreaker-card__timeline">
                {#each brief.recentInteractions as item (item.id)}
                    <li>
                        <span class="lvct-icebreaker-card__date">{item.daysDesc || item.localDate} · {item.typeLabel}</span>
                        <span class="lvct-icebreaker-card__note">{item.summary}</span>
                    </li>
                {/each}
            </ul>
        {:else}
            <p class="lvct-icebreaker-card__empty">{text("c3_1254_contacts_c2_076", "暂无往期互动记录，可用下方开场白发起初次破冰。")}</p>
        {/if}
    </div>

    {#if brief.pendingPromises.length > 0 || brief.topics.length > 0 || brief.openExchanges.length > 0}
        <div class="lvct-icebreaker-card__highlights">
            {#if brief.pendingPromises.length > 0}
                <div><b>{text("promisesPendingSub", "待履约")}</b><span>{brief.pendingPromises.slice(0, 2).join("；")}</span></div>
            {/if}
            {#if brief.topics.length > 0}
                <div><b>{text("c3_1254_contacts_c2_077", "谈资")}</b><span>{brief.topics.slice(0, 2).join("；")}</span></div>
            {/if}
            {#if brief.openExchanges.length > 0}
                <div><b>{text("c3_1254_contacts_c2_078", "未结人情")}</b><span>{brief.openExchanges.slice(0, 2).join("；")}</span></div>
            {/if}
        </div>
    {/if}

    {#if loadingFacts}
        <p class="lvct-icebreaker-card__empty" role="status">{text("c3_1254_contacts_c2_079", "正在同步补充记忆要点…")}</p>
    {/if}

    <div class="lvct-icebreaker-card__opener">
        <div class="lvct-icebreaker-card__opener-head">
            <span><MessageSquareQuote size={12.5} strokeWidth={1.6} /> {text("c3_1254_contacts_c2_080", "个性化开场白")}</span>
            <button
                type="button"
                class="b3-button b3-button--outline b3-button--small lvct-icebreaker-card__copy-opener"
                onclick={() => void copyOpener()}
            >
                {#if openerCopied}
                    <Check size={12} strokeWidth={1.7} /> {text("c3_1254_contacts_c2_081", "已复制开场白")}
                {:else}
                    <Copy size={12} strokeWidth={1.6} /> {text("c3_1254_contacts_c2_082", "一键复制开场白")}
                {/if}
            </button>
        </div>
        <p class="lvct-icebreaker-card__opener-text">{brief.icebreakerOpener}</p>
    </div>
    </div>

    {#if copyError}
        <p class="lvct-form__error" role="alert">{copyError}</p>
    {/if}
</section>
