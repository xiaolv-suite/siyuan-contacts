<script lang="ts">
    import SettingsView from "../components/SettingsView.svelte";
    import OrgManagerDialog from "../components/org/OrgManagerDialog.svelte";
    import PersonEditDialog from "../components/people/PersonEditDialog.svelte";
    import VCardDialog from "../components/people/VCardDialog.svelte";
    import OccasionDialog from "../components/OccasionDialog.svelte";
    import RegionExplorerDialog from "../components/people/RegionExplorerDialog.svelte";
    import SyncRemindersCard from "../components/SyncRemindersCard.svelte";
    import OccupationEditorDialog from "../components/people/OccupationEditorDialog.svelte";
    import PersonFieldsEditor from "../components/people/PersonFieldsEditor.svelte";
    import AddPersonDialog from "../components/people/AddPersonDialog.svelte";
    import CaptureDialog from "../components/capture/CaptureDialog.svelte";
    import OrgsView from "../components/org/OrgsView.svelte";
    import OrganizationProfileEditor from "../components/org/OrganizationProfileEditor.svelte";
    import AnniversariesHubDialog from "../components/dashboard/AnniversariesHubDialog.svelte";
    import TrashDrawer from "../components/people/TrashDrawer.svelte";
    import OccasionsHubDialog from "../components/people/OccasionsHubDialog.svelte";
    import ReviewReportDialog from "../components/dashboard/ReviewReportDialog.svelte";
    import ImportDialog from "../components/people/ImportDialog.svelte";
    import PreMeetingHubDialog from "../components/dashboard/PreMeetingHubDialog.svelte";
    import CoolingRadarDialog from "../components/dashboard/CoolingRadarDialog.svelte";
    import ContactMergeWizard from "../components/people/ContactMergeWizard.svelte";
    import TemplateManager from "../components/people/TemplateManager.svelte";
    import QuickFillDialog from "../components/people/QuickFillDialog.svelte";
    import TidyDrawer from "../components/people/TidyDrawer.svelte";
    import InitWizard from "../components/InitWizard.svelte";
    import ProfileCompletionDialog from "../components/people/ProfileCompletionDialog.svelte";
    import ExchangesHubDialog from "../components/dashboard/ExchangesHubDialog.svelte";
    import SelectionToInteractionModal from "../components/capture/SelectionToInteractionModal.svelte";
    import BusinessCardModal from "../components/people/BusinessCardModal.svelte";
    import BatchLifecycleStageModal from "../components/people/BatchLifecycleStageModal.svelte";
    import ContactOrganizationDialog from "../components/org/ContactOrganizationDialog.svelte";
    import type { ContactsLowFreqChunkHostProps } from "./contacts-lowfreq-types";

    let { initialProps }: { initialProps: ContactsLowFreqChunkHostProps } = $props();
    // svelte-ignore state_referenced_locally
    let current = $state<ContactsLowFreqChunkHostProps>({ name: initialProps.name, props: { ...initialProps.props } });
    // 低频弹窗（如 AddPersonDialog / TemplateManager / OrganizationProfileEditor）导出 requestClose，
    // 由主包父级 LvctDialog 经 LazyContactsLowFreq.requestClose 透传调用，保持关闭守卫行为一致。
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

{#if current.name === "settings"}
    {@const chunkProps = current.props as any}
    <SettingsView {...chunkProps} />
{:else if current.name === "org-manager"}
    {@const chunkProps = current.props as any}
    <OrgManagerDialog {...chunkProps} />
{:else if current.name === "person-edit"}
    {@const chunkProps = current.props as any}
    <PersonEditDialog {...chunkProps} />
{:else if current.name === "vcard"}
    {@const chunkProps = current.props as any}
    <VCardDialog {...chunkProps} />
{:else if current.name === "occasion"}
    {@const chunkProps = current.props as any}
    <OccasionDialog {...chunkProps} />
{:else if current.name === "region-explorer"}
    {@const chunkProps = current.props as any}
    <RegionExplorerDialog {...chunkProps} />
{:else if current.name === "sync-reminders"}
    {@const chunkProps = current.props as any}
    <SyncRemindersCard {...chunkProps} />
{:else if current.name === "occupation-editor"}
    {@const chunkProps = current.props as any}
    <OccupationEditorDialog {...chunkProps} />
{:else if current.name === "person-fields"}
    {@const chunkProps = current.props as any}
    <PersonFieldsEditor {...chunkProps} />
{:else if current.name === "add-person"}
    {@const chunkProps = current.props as any}
    <AddPersonDialog bind:this={activeChild} {...chunkProps} />
{:else if current.name === "capture"}
    {@const chunkProps = current.props as any}
    <CaptureDialog {...chunkProps} />
{:else if current.name === "orgs-view"}
    {@const chunkProps = current.props as any}
    <OrgsView {...chunkProps} />
{:else if current.name === "org-profile-editor"}
    {@const chunkProps = current.props as any}
    <OrganizationProfileEditor bind:this={activeChild} {...chunkProps} />
{:else if current.name === "anniversaries-hub"}
    {@const chunkProps = current.props as any}
    <AnniversariesHubDialog {...chunkProps} />
{:else if current.name === "trash-drawer"}
    {@const chunkProps = current.props as any}
    <TrashDrawer {...chunkProps} />
{:else if current.name === "occasions-hub"}
    {@const chunkProps = current.props as any}
    <OccasionsHubDialog {...chunkProps} />
{:else if current.name === "review-report"}
    {@const chunkProps = current.props as any}
    <ReviewReportDialog {...chunkProps} />
{:else if current.name === "import-dialog"}
    {@const chunkProps = current.props as any}
    <ImportDialog {...chunkProps} />
{:else if current.name === "pre-meeting-hub"}
    {@const chunkProps = current.props as any}
    <PreMeetingHubDialog {...chunkProps} />
{:else if current.name === "cooling-radar"}
    {@const chunkProps = current.props as any}
    <CoolingRadarDialog {...chunkProps} />
{:else if current.name === "contact-merge-wizard"}
    {@const chunkProps = current.props as any}
    <ContactMergeWizard bind:this={activeChild} {...chunkProps} />
{:else if current.name === "template-manager"}
    {@const chunkProps = current.props as any}
    <TemplateManager bind:this={activeChild} {...chunkProps} />
{:else if current.name === "quick-fill"}
    {@const chunkProps = current.props as any}
    <QuickFillDialog {...chunkProps} />
{:else if current.name === "tidy-drawer"}
    {@const chunkProps = current.props as any}
    <TidyDrawer {...chunkProps} />
{:else if current.name === "init-wizard"}
    {@const chunkProps = current.props as any}
    <InitWizard {...chunkProps} />
{:else if current.name === "profile-completion"}
    {@const chunkProps = current.props as any}
    <ProfileCompletionDialog {...chunkProps} />
{:else if current.name === "exchanges-hub"}
    {@const chunkProps = current.props as any}
    <ExchangesHubDialog {...chunkProps} />
{:else if current.name === "selection-to-interaction"}
    {@const chunkProps = current.props as any}
    <SelectionToInteractionModal {...chunkProps} />
{:else if current.name === "business-card"}
    {@const chunkProps = current.props as any}
    <BusinessCardModal {...chunkProps} />
{:else if current.name === "batch-lifecycle-stage"}
    {@const chunkProps = current.props as any}
    <BatchLifecycleStageModal {...chunkProps} />
{:else if current.name === "contact-organization"}
    {@const chunkProps = current.props as any}
    <ContactOrganizationDialog {...chunkProps} />
{/if}
