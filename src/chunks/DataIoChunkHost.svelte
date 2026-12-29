<script lang="ts">
    import VCardDialog from "../components/people/VCardDialog.svelte";
    import ImportDialog from "../components/people/ImportDialog.svelte";
    import CaptureDialog from "../components/capture/CaptureDialog.svelte";
    import SelectionToInteractionModal from "../components/capture/SelectionToInteractionModal.svelte";
    import BusinessCardModal from "../components/people/BusinessCardModal.svelte";
    import TrashDrawer from "../components/people/TrashDrawer.svelte";
    import InitWizard from "../components/InitWizard.svelte";
    import ProfileCompletionDialog from "../components/people/ProfileCompletionDialog.svelte";
    import ContactMergeWizard from "../components/people/ContactMergeWizard.svelte";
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

{#if current.name === "vcard"}
    {@const chunkProps = current.props as any}
    <VCardDialog {...chunkProps} />
{:else if current.name === "import-dialog"}
    {@const chunkProps = current.props as any}
    <ImportDialog {...chunkProps} />
{:else if current.name === "capture"}
    {@const chunkProps = current.props as any}
    <CaptureDialog {...chunkProps} />
{:else if current.name === "selection-to-interaction"}
    {@const chunkProps = current.props as any}
    <SelectionToInteractionModal {...chunkProps} />
{:else if current.name === "business-card"}
    {@const chunkProps = current.props as any}
    <BusinessCardModal {...chunkProps} />
{:else if current.name === "trash-drawer"}
    {@const chunkProps = current.props as any}
    <TrashDrawer {...chunkProps} />
{:else if current.name === "init-wizard"}
    {@const chunkProps = current.props as any}
    <InitWizard {...chunkProps} />
{:else if current.name === "profile-completion"}
    {@const chunkProps = current.props as any}
    <ProfileCompletionDialog {...chunkProps} />
{:else if current.name === "contact-merge-wizard"}
    {@const chunkProps = current.props as any}
    <ContactMergeWizard bind:this={activeChild} {...chunkProps} />
{/if}
