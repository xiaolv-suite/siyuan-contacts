/**
 * 迁移包常量（轻量模块）：主包与低频分包共用，避免为读取常量而静态引入整个迁移实现。
 * RM4：迁移实现已下沉到 contacts-lowfreq 分包，主包只保留类型与常量。
 */

export const MIGRATION_BUNDLE_STORAGE_KEY = "lvct-migration-bundle";

export const MIGRATION_COVERAGE = [
    { key: "interaction-events.json", status: "included", module: "interactions" },
    { key: "follow-ups.json", status: "included", module: "followUps" },
    { key: "person-cadences.json", status: "included", module: "cadences" },
    { key: "reminder-dismissals.json", status: "included", module: "reminderDismissals" },
    { key: "person-registry.json", status: "included", module: "registry" },
    { key: "interaction-templates.json", status: "included", module: "templates" },
    { key: "exchange-records.json", status: "included", module: "exchanges" },
    { key: "person-aliases.json", status: "included", module: "aliases" },
    { key: "self-identity.json", status: "included", module: "selfIdentity" },
    { key: "org-membership.json", status: "included", module: "orgMemberships" },
    { key: "organization-profiles.json", status: "included", module: "organizationProfiles" },
    { key: "person-relationship-labels.json", status: "included", module: "relationshipLabels" },
    { key: "person-topics.json", status: "included", module: "topics" },
    { key: "gift-ideas.json", status: "included", module: "giftIdeas" },
    { key: "occasions.json", status: "included", module: "occasions" },
    { key: "person-anniversaries.json", status: "included", module: "anniversaries" },
    { key: "person-promises.json", status: "included", module: "promises" },
    { key: "person-kinship.json", status: "included", module: "kinships" },
    { key: "person-projects.json", status: "included", module: "projects" },
    { key: "person-itineraries.json", status: "included", module: "itineraries" },
    { key: "person-scratchpads.json", status: "included", module: "scratchpads" },
    { key: "person-social-preferences.json", status: "included", module: "socialPreferences" },
    { key: "person-lifecycle-stage.json", status: "included", module: "lifecycleStage" },
    { key: "person-origins.json", status: "included", module: "personOrigins" },
    { key: "relation-edge-meta.json", status: "included", module: "relationEdgeMeta" },
    { key: "managed-section-hashes.json", status: "included", module: "sectionHashes" },
    { key: "org-projection-checkpoints.json", status: "excluded", reason: "本工作区未完成文档投影请求，不跨库重放" },
    { key: "organization-operations.json", status: "excluded", reason: "本工作区组织创建/改名操作断点，不跨库重放" },
    { key: "bridge-requests.json", status: "excluded", reason: "本工作区外部桥请求断点，不跨库重放" },
    { key: "view-preferences.json", status: "excluded", reason: "个人界面配置" },
    { key: "trash-bin.json", status: "excluded", reason: "本工作区软删除缓冲，跨库重放会误恢复已在新库重建的联系人" },
    { key: "contacts-settings.json", status: "excluded", reason: "数据库锚点需显式重绑" },
] as const;
