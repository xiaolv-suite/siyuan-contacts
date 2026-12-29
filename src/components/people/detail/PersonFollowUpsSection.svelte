<script lang="ts">
    import StatusNotice from "../../StatusNotice.svelte";
    import ViewState from "../../ViewState.svelte";
    import { dueLabel, type FollowUpItem, type SnoozeOption } from "../../../domain/followups";

    let {
        i18n,
        todayKey,
        openFollowUps,
        closedFollowUps,
        followUpsLoading,
        followUpBusy,
        followUpError,
        followUpActionError,
        followUpRefreshWarning,
        followUpFailedRequest,
        followUpRecorded,
        followUpTitle = $bindable(""),
        followUpDate = $bindable(""),
        showFollowUpCreator = $bindable(false),
        snoozeForId = $bindable(""),
        snoozeCustomDate = $bindable(""),
        onLoadFollowUps,
        onRetryFailedFollowUp,
        onClearFailedFollowUpRequest,
        onCreateFollowUp,
        onSnooze,
        onCompleteFollowUp,
        onCancelFollowUp,
        text,
    }: {
        i18n?: Readonly<Record<string, string>>;
        todayKey: string;
        openFollowUps: readonly FollowUpItem[];
        closedFollowUps: readonly FollowUpItem[];
        followUpsLoading: boolean;
        followUpBusy: boolean;
        followUpError: string;
        followUpActionError: string;
        followUpRefreshWarning: string;
        followUpFailedRequest: { title: string; dueDate: string } | null;
        followUpRecorded: boolean;
        followUpTitle: string;
        followUpDate: string;
        showFollowUpCreator: boolean;
        snoozeForId: string;
        snoozeCustomDate: string;
        onLoadFollowUps: () => Promise<boolean> | void;
        onRetryFailedFollowUp: () => Promise<void> | void;
        onClearFailedFollowUpRequest: () => void;
        onCreateFollowUp: () => Promise<void> | void;
        onSnooze: (item: FollowUpItem, option: SnoozeOption) => Promise<void> | void;
        onCompleteFollowUp: (item: FollowUpItem) => Promise<void> | void;
        onCancelFollowUp: (item: FollowUpItem) => Promise<void> | void;
        text: (key: string, fallback: string, values?: Record<string, string | number>) => string;
    } = $props();
</script>

<section class="lvct-detail__section">
    <h4>{text("fuSectionTitle", "")}</h4>
    {#if followUpActionError}
        <div class="lvct-form__error" role="alert">{text("fuActionFail", "", { msg: followUpActionError })}</div>
        {#if followUpFailedRequest}
            <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={onRetryFailedFollowUp}>
                {text("c3_personDetailRetryWithOriginalRequest", "使用原请求重试")}
            </button>
        {/if}
    {/if}
    {#if followUpRefreshWarning}
        <StatusNotice error message={followUpRefreshWarning} actionLabel={text("commonRetry", "")} onAction={() => void onLoadFollowUps()} {i18n} />
    {/if}
    {#if followUpError}
        <ViewState compact error title={text("fuLoadFailTitle", "")} description={followUpError}>
            <button type="button" class="b3-button b3-button--outline" onclick={onLoadFollowUps}>{text("commonRetry", "")}</button>
        </ViewState>
    {:else if followUpsLoading}
        <ViewState compact loading title={text("fuLoading", "")} />
    {:else}
        {#if openFollowUps.length === 0}
            <p class="ft__smaller ft__on-surface">{text("fuEmpty", "")}</p>
        {:else}
            <div class="lvct-detail__timeline">
                {#each openFollowUps as item (item.id)}
                    <div class="lvct-detail__timeline-row">
                        <span class="ft__on-surface">{item.dueDate}</span>
                        <span class="lvct-detail__timeline-note">{item.title || text("fuKeepInTouch", "")}</span>
                        {#if item.docMissing}<span class="lvct-chip lvct-bucket--stale">{text("fuDocMissing", "")}</span>{/if}
                        <span class="lvct-chip {item.dueDate < todayKey ? "lvct-bucket--stale" : ""}">{dueLabel(item.dueDate, todayKey)}</span>
                    </div>
                    {#if snoozeForId === item.id}
                        <div class="lvct-detail__snooze">
                            <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={() => onSnooze(item, "tomorrow")}>{text("fuSnoozeTomorrow", "")}</button>
                            <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={() => onSnooze(item, "threeDays")}>{text("fuSnoozeThreeDays", "")}</button>
                            <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={() => onSnooze(item, "nextMonday")}>{text("fuSnoozeNextMonday", "")}</button>
                            <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={() => onSnooze(item, "nextMonth")}>{text("fuSnoozeNextMonth", "")}</button>
                            <span class="lvct-detail__snooze-custom">
                                <input type="date" class="b3-text-field" aria-label={text("fuSnoozeDateLabel", "")} bind:value={snoozeCustomDate} />
                                <button type="button" class="b3-button b3-button--text" disabled={followUpBusy || !snoozeCustomDate} onclick={() => onSnooze(item, "custom")}>{text("fuSnoozeByDate", "")}</button>
                            </span>
                        </div>
                    {/if}
                    <div class="lvct-detail__followup-actions">
                        <button type="button" class="b3-button b3-button--outline" disabled={followUpBusy} onclick={() => { snoozeForId = snoozeForId === item.id ? "" : item.id; snoozeCustomDate = ""; }} aria-expanded={snoozeForId === item.id}>{text("fuPostpone", "")}</button>
                        <button type="button" class="b3-button b3-button--text" aria-label="完成跟进" title="完成跟进；不会自动记录互动" disabled={followUpBusy} onclick={() => onCompleteFollowUp(item)}>{text("fuComplete", "")}</button>
                        <button type="button" class="b3-button b3-button--cancel" disabled={followUpBusy} onclick={() => onCancelFollowUp(item)}>{text("fuCancelPlan", "")}</button>
                    </div>
                {/each}
            </div>
        {/if}
        {#if closedFollowUps.length > 0}
            <p class="ft__smaller ft__on-surface">{text("fuRecentlyClosed", "")}{closedFollowUps.slice(0, 3).map((item) => `${item.title || text("fuKeepInTouch", "")}（${item.status === "done" ? "已完成" : "已取消"}）`).join("、")}</p>
        {/if}
        {#if showFollowUpCreator}
            <div class="lvct-detail__record fn__flex">
                <input
                    class="b3-text-field fn__flex-1"
                    type="text"
                    placeholder={text("fuTitlePlaceholder", "")}
                    aria-label={text("fuTitleLabel", "")}
                    bind:value={followUpTitle}
                    oninput={onClearFailedFollowUpRequest}
                    disabled={followUpBusy}
                />
                <input type="date" class="b3-text-field" aria-label={text("fuDateLabel", "")} bind:value={followUpDate} onchange={onClearFailedFollowUpRequest} disabled={followUpBusy} />
                <button class="b3-button b3-button--text" disabled={followUpBusy} onclick={onCreateFollowUp}>
                    {followUpBusy ? text("fuAdding", "") : followUpRecorded ? text("fuAddAnother", "") : text("fuAddPlan", "")}
                </button>
                <button type="button" class="b3-button b3-button--cancel" onclick={() => (showFollowUpCreator = false)} disabled={followUpBusy}>{text("dashCollapse", "收起")}</button>
            </div>
        {:else}
            <div style="margin-top: 6px;">
                <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => (showFollowUpCreator = true)}>{text("c3_personDetailNewFollowUp", "+ 新建跟进")}</button>
            </div>
        {/if}
        {#if followUpFailedRequest && followUpFailedRequest.title === followUpTitle.trim() && followUpFailedRequest.dueDate === followUpDate}
            <StatusNotice error message="该跟进请求尚未完全核实。使用原请求重试会先核对已有记录，避免重复创建。" actionLabel="用原请求重试" onAction={onRetryFailedFollowUp} actionDisabled={followUpBusy} {i18n} />
        {/if}
    {/if}
</section>
