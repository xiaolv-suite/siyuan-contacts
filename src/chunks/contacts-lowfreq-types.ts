/** 低频分包组件注册名（与各分组 ChunkHost 的 if 分支一一对应）。 */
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
    | "contact-organization"
    | "creator-trust";

export type ContactsLazyChunkName = "settings" | "data-io" | "hub";

export const CONTACTS_COMPONENT_CHUNK: Record<ContactsLowFreqComponentName, ContactsLazyChunkName> = {
    "settings": "settings",
    "org-manager": "settings",
    "org-profile-editor": "settings",
    "person-fields": "settings",
    "occupation-editor": "settings",
    "region-explorer": "settings",
    "sync-reminders": "settings",
    "template-manager": "settings",
    "vcard": "data-io",
    "import-dialog": "data-io",
    "capture": "data-io",
    "selection-to-interaction": "data-io",
    "business-card": "data-io",
    "trash-drawer": "data-io",
    "init-wizard": "data-io",
    "profile-completion": "data-io",
    "contact-merge-wizard": "data-io",
    "orgs-view": "hub",
    "add-person": "hub",
    "person-edit": "hub",
    "occasion": "hub",
    "anniversaries-hub": "hub",
    "occasions-hub": "hub",
    "review-report": "hub",
    "pre-meeting-hub": "hub",
    "cooling-radar": "hub",
    "quick-fill": "hub",
    "tidy-drawer": "hub",
    "exchanges-hub": "hub",
    "batch-lifecycle-stage": "hub",
    "contact-organization": "hub",
    "creator-trust": "hub",
};

export const CONTACTS_CHUNK_COMPONENTS: Record<ContactsLazyChunkName, readonly ContactsLowFreqComponentName[]> = {
    "settings": ["settings", "org-manager", "org-profile-editor", "person-fields", "occupation-editor", "region-explorer", "sync-reminders", "template-manager"],
    "data-io": ["vcard", "import-dialog", "capture", "selection-to-interaction", "business-card", "trash-drawer", "init-wizard", "profile-completion", "contact-merge-wizard"],
    "hub": ["orgs-view", "add-person", "person-edit", "occasion", "anniversaries-hub", "occasions-hub", "review-report", "pre-meeting-hub", "cooling-radar", "quick-fill", "tidy-drawer", "exchanges-hub", "batch-lifecycle-stage", "contact-organization", "creator-trust"],
};

export interface ContactsLowFreqChunkHostProps {
    name: ContactsLowFreqComponentName;
    props: Record<string, any>;
}
