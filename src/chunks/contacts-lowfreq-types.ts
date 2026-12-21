/** 低频分包组件注册名（与 chunks/ContactsLowFreqChunkHost.svelte 的 if 分支一一对应）。 */
export type ContactsLowFreqComponentName =
    | "settings"
    | "org-manager"
    | "person-edit"
    | "vcard"
    | "occasion"
    | "region-explorer"
    | "sync-reminders"
    | "occupation-editor"
    | "person-fields";

export interface ContactsLowFreqChunkHostProps {
    name: ContactsLowFreqComponentName;
    props: Record<string, any>;
}
