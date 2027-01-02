<script lang="ts">
    import OrgsView from "../components/org/OrgsView.svelte";
    import AddPersonDialog from "../components/people/AddPersonDialog.svelte";
    import PersonEditDialog from "../components/people/PersonEditDialog.svelte";
    import OccasionDialog from "../components/OccasionDialog.svelte";
    import AnniversariesHubDialog from "../components/dashboard/AnniversariesHubDialog.svelte";
    import OccasionsHubDialog from "../components/people/OccasionsHubDialog.svelte";
    import ReviewReportDialog from "../components/dashboard/ReviewReportDialog.svelte";
    import PreMeetingHubDialog from "../components/dashboard/PreMeetingHubDialog.svelte";
    import CoolingRadarDialog from "../components/dashboard/CoolingRadarDialog.svelte";
    import QuickFillDialog from "../components/people/QuickFillDialog.svelte";
    import TidyDrawer from "../components/people/TidyDrawer.svelte";
    import ExchangesHubDialog from "../components/dashboard/ExchangesHubDialog.svelte";
    import BatchLifecycleStageModal from "../components/people/BatchLifecycleStageModal.svelte";
    import ContactOrganizationDialog from "../components/org/ContactOrganizationDialog.svelte";
    import CreatorTrustView from "../components/CreatorTrustView.svelte";
    import PersonCareerTimeline from "../components/people/PersonCareerTimeline.svelte";
    import ExchangeReciprocityBalance from "../components/people/ExchangeReciprocityBalance.svelte";
    import type { ContactsLowFreqChunkHostProps } from "./contacts-lowfreq-types";

    let { initialProps }: { initialProps: ContactsLowFreqChunkHostProps } = $props();
    // svelte-ignore state_referenced_locally
    let current = $state<ContactsLowFreqChunkHostProps>({ name: initialProps.name, props: { ...initialProps.props } });
    // 低频弹窗（如新建联系人/模板管理/组织编辑）导出 requestClose，由主包父级经 LazyContactsLowFreq.requestClose 透传调用。
    let activeChild: { requestClose?: () => Promise<boolean> } | undefined = $state();

    export function updateProps(next: ContactsLowFreqChunkHostProps): void {
        current = { name: next.name, props: { ...next.props } };
    }

    export async function requestClose(): Promise<boolean> {
        const child = activeChild;
        if (child && typeof child.requestClose === "function") {
            try {
                return Boolean(await child.requestClose());
            } catch {
                return false;
            }
        }
        return true;
    }
</script>

{#if current.name === "orgs-view"}
    {@const chunkProps = current.props as any}
    <OrgsView {...chunkProps} />
{:else if current.name === "add-person"}
    {@const chunkProps = current.props as any}
    <AddPersonDialog bind:this={activeChild} {...chunkProps} />
{:else if current.name === "person-edit"}
    {@const chunkProps = current.props as any}
    <PersonEditDialog {...chunkProps} />
{:else if current.name === "occasion"}
    {@const chunkProps = current.props as any}
    <OccasionDialog {...chunkProps} />
{:else if current.name === "anniversaries-hub"}
    {@const chunkProps = current.props as any}
    <AnniversariesHubDialog {...chunkProps} />
{:else if current.name === "occasions-hub"}
    {@const chunkProps = current.props as any}
    <OccasionsHubDialog {...chunkProps} />
{:else if current.name === "review-report"}
    {@const chunkProps = current.props as any}
    <ReviewReportDialog {...chunkProps} />
{:else if current.name === "pre-meeting-hub"}
    {@const chunkProps = current.props as any}
    <PreMeetingHubDialog {...chunkProps} />
{:else if current.name === "cooling-radar"}
    {@const chunkProps = current.props as any}
    <CoolingRadarDialog {...chunkProps} />
{:else if current.name === "quick-fill"}
    {@const chunkProps = current.props as any}
    <QuickFillDialog {...chunkProps} />
{:else if current.name === "tidy-drawer"}
    {@const chunkProps = current.props as any}
    <TidyDrawer {...chunkProps} />
{:else if current.name === "exchanges-hub"}
    {@const chunkProps = current.props as any}
    <ExchangesHubDialog {...chunkProps} />
{:else if current.name === "batch-lifecycle-stage"}
    {@const chunkProps = current.props as any}
    <BatchLifecycleStageModal {...chunkProps} />
{:else if current.name === "contact-organization"}
    {@const chunkProps = current.props as any}
    <ContactOrganizationDialog {...chunkProps} />
{:else if current.name === "creator-trust"}
    {@const chunkProps = current.props as any}
    <CreatorTrustView {...chunkProps} />
{:else if current.name === "c"}
    {@const chunkProps = current.props as any}
    <PersonCareerTimeline {...chunkProps} />
{:else if current.name === "g"}
    {@const chunkProps = current.props as any}
    <ExchangeReciprocityBalance {...chunkProps} />
{/if}
