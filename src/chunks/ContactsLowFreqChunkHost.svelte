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
    import type { ContactsLowFreqChunkHostProps } from "./contacts-lowfreq-types";

    let { initialProps }: { initialProps: ContactsLowFreqChunkHostProps } = $props();
    // svelte-ignore state_referenced_locally
    let current = $state<ContactsLowFreqChunkHostProps>({ name: initialProps.name, props: { ...initialProps.props } });

    export function updateProps(next: ContactsLowFreqChunkHostProps): void {
        current = { name: next.name, props: { ...next.props } };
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
{/if}
