<script lang="ts">
    import SettingsView from "../components/SettingsView.svelte";
    import OrgManagerDialog from "../components/org/OrgManagerDialog.svelte";
    import OrganizationProfileEditor from "../components/org/OrganizationProfileEditor.svelte";
    import PersonFieldsEditor from "../components/people/PersonFieldsEditor.svelte";
    import OccupationEditorDialog from "../components/people/OccupationEditorDialog.svelte";
    import RegionExplorerDialog from "../components/people/RegionExplorerDialog.svelte";
    import SyncRemindersCard from "../components/SyncRemindersCard.svelte";
    import TemplateManager from "../components/people/TemplateManager.svelte";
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

{#if current.name === "settings"}
    {@const chunkProps = current.props as any}
    <SettingsView {...chunkProps} />
{:else if current.name === "org-manager"}
    {@const chunkProps = current.props as any}
    <OrgManagerDialog {...chunkProps} />
{:else if current.name === "org-profile-editor"}
    {@const chunkProps = current.props as any}
    <OrganizationProfileEditor bind:this={activeChild} {...chunkProps} />
{:else if current.name === "person-fields"}
    {@const chunkProps = current.props as any}
    <PersonFieldsEditor {...chunkProps} />
{:else if current.name === "occupation-editor"}
    {@const chunkProps = current.props as any}
    <OccupationEditorDialog {...chunkProps} />
{:else if current.name === "region-explorer"}
    {@const chunkProps = current.props as any}
    <RegionExplorerDialog {...chunkProps} />
{:else if current.name === "sync-reminders"}
    {@const chunkProps = current.props as any}
    <SyncRemindersCard {...chunkProps} />
{:else if current.name === "template-manager"}
    {@const chunkProps = current.props as any}
    <TemplateManager bind:this={activeChild} {...chunkProps} />
{/if}
