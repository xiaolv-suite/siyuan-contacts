<script lang="ts">
    import type { CommonOrgBackground, CommonOrgPeer } from "../../../domain/org-membership";

    let {
        commonOrgs = [],
        commonOrgsLoading = false,
        commonOrgsFailed = false,
        onReload,
        onOpenOrganization,
        onNavigatePeer,
        text = (_k: string, fb: string) => fb,
    }: {
        commonOrgs: CommonOrgBackground[];
        commonOrgsLoading?: boolean;
        commonOrgsFailed?: boolean;
        onReload: () => void;
        onOpenOrganization?: (orgDocId: string) => void;
        onNavigatePeer: (peer: CommonOrgPeer) => void;
        text?: (key: string, fallback: string) => string;
    } = $props();
</script>

{#if commonOrgsLoading}
    <p class="ft__smaller ft__on-surface" role="status">正在读取背景信息…</p>
{/if}

{#if commonOrgs.length > 0 || commonOrgsFailed}
    <section class="lvct-detail__section">
        <div class="fn__flex" style="align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
            <h4 style="margin: 0;">{text("orgCommonTitle", "共同背景")}</h4>
            <span class="ft__smaller ft__on-surface">{text("orgCommonNote", "依据为组织成员记录；加入时间未知者只标「同组织」，不推断同期。")}</span>
        </div>
        {#if commonOrgsFailed}
            <p class="ft__smaller ft__on-surface" role="alert">{text("orgCommonFailed", "共同背景读取失败。")}</p>
            <button type="button" class="b3-button b3-button--outline" onclick={onReload}>重新读取共同背景</button>
        {:else}
            <div class="lvct-org-common-list">
                {#each commonOrgs as entry (entry.orgDocId)}
                    {@const isFamilyOrg = entry.orgName?.trim() === "家庭"}
                    <div class="lvct-org-common">
                        <div class="lvct-org-common__head">
                            <div class="lvct-org-common__title-group">
                                <span class="lvct-org-common__badge-icon">{isFamilyOrg ? "家" : "组"}</span>
                                <b>{entry.orgName}</b>
                                <span class="lvct-chip lvct-bucket--stale">{entry.peers.length} 人</span>
                            </div>
                            {#if onOpenOrganization}
                                <button class="b3-button b3-button--text lvct-org-common__open-org" onclick={() => onOpenOrganization?.(entry.orgDocId)}>{text("routeOpenOrganization", "查看组织")}</button>
                            {/if}
                        </div>
                        <div class="lvct-org-common__peers">
                            {#each entry.peers as peer (peer.docId)}
                                {@const isUnknownOverlap = peer.overlapText === "同在该组织（加入时间未知）"}
                                {@const subLabel = isFamilyOrg && isUnknownOverlap ? "家庭成员" : isUnknownOverlap ? "同组织成员（加入时间未知）" : peer.overlapText}
                                <div class="lvct-org-common__peer">
                                    <span class="lvct-org-common__avatar">{(peer.name || "?").trim().slice(0, 1)}</span>
                                    <div class="lvct-org-common__peer-info">
                                        <div class="lvct-org-common__peer-top">
                                            <span class="lvct-org-common__peer-name">{peer.name}</span>
                                            <span class="lvct-chip {peer.samePeriod ? "lvct-bucket--today" : "lvct-bucket--stale"}">
                                                {isFamilyOrg ? "家人" : peer.samePeriod ? text("orgCommonSamePeriod", "同期") : text("orgCommonSameOrg", "同组织")}
                                            </span>
                                        </div>
                                        <span class="ft__smaller ft__on-surface lvct-org-common__peer-sub" title={peer.overlapText}>{subLabel}</span>
                                    </div>
                                    {#if peer.contact}
                                        <button type="button" class="b3-button b3-button--text lvct-org-common__peer-btn"
                                            onclick={() => onNavigatePeer(peer)}>{text("orgCommonOpen", "查看详情")}</button>
                                    {/if}
                                </div>
                            {/each}
                        </div>
                    </div>
                {/each}
            </div>
        {/if}
    </section>
{/if}
