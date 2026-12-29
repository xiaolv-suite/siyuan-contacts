<script lang="ts">
    import LvctDialog from "../../LvctDialog.svelte";

    let {
        personName,
        deleting,
        busy,
        errorText,
        canArchive,
        archiveDocument = $bindable(false),
        onClose,
        onConfirm,
        text,
    }: {
        personName: string;
        deleting: boolean;
        busy: boolean;
        errorText: string;
        canArchive: boolean;
        archiveDocument: boolean;
        onClose: () => void;
        onConfirm: () => Promise<void> | void;
        text: (key: string, fallback: string, values?: Record<string, string | number>) => string;
    } = $props();
</script>

<LvctDialog title={text("detailRemoveConfirmTitle", "", { name: personName })} beforeClose={() => Promise.resolve(!deleting)} {onClose}>
    <div class="lvct-form" style="padding: 12px 4px; display: flex; flex-direction: column; gap: 16px;">
        <div style="line-height: 1.6; color: var(--lvct-text-2); font-size: 13.5px;">
            {text("detailRemoveConfirmPrompt", "", { name: personName })}
            <p style="margin: 8px 0 0; font-size: 12px; color: var(--lvct-text-3);">
                {text("detailRemoveConfirmHint", "")}
            </p>
            {#if canArchive}
                <label style="display: flex; align-items: flex-start; gap: 8px; margin-top: 12px; padding: 10px 12px; border: 1px solid var(--b3-border-color); border-radius: 6px; cursor: pointer;">
                    <input type="checkbox" bind:checked={archiveDocument} disabled={deleting} style="margin-top: 2px;" />
                    <span>
                        <span style="color: var(--lvct-text-1); font-weight: 600;">
                            {text("detailRemoveArchiveToggle", "")}
                        </span>
                        <span style="display: block; margin-top: 4px; font-size: 12px; color: var(--lvct-text-3);">
                            {text("detailRemoveArchiveHint", "")}
                        </span>
                    </span>
                </label>
            {/if}
        </div>
        {#if errorText}
            <div class="lvct-form__error" role="alert">{errorText}</div>
        {/if}
        <div class="lvct-form__actions" style="margin-top: 8px; display: flex; justify-content: flex-end; gap: 10px;">
            <button class="b3-button b3-button--cancel" onclick={onClose} disabled={deleting}>
                {text("closeDialog", "")}
            </button>
            <button class="b3-button b3-button--error" onclick={onConfirm} disabled={deleting || busy}>
                {deleting ? text("detailRemoving", "") : text("detailRemoveConfirmTrash", "")}
            </button>
        </div>
    </div>
</LvctDialog>
