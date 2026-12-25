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
    | "person-fields"
    | "add-person"
    | "capture"
    | "orgs-view"
    | "org-profile-editor"
    | "anniversaries-hub"
    | "trash-drawer"
    | "occasions-hub"
    | "review-report"
    | "import-dialog"
    | "pre-meeting-hub"
    | "cooling-radar"
    | "contact-merge-wizard"
    | "template-manager"
    | "quick-fill"
    | "tidy-drawer"
    | "init-wizard"
    | "profile-completion"
    | "exchanges-hub"
    | "selection-to-interaction"
    | "business-card"
    | "batch-lifecycle-stage"
    | "contact-organization";

export interface ContactsLowFreqChunkHostProps {
    name: ContactsLowFreqComponentName;
    props: Record<string, any>;
}
