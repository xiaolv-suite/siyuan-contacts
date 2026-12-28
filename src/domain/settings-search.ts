/**
 * 设置页全局搜索（快赢·设置搜索 contacts 仓）：纯检索目录与匹配/排序。
 *
 * 只读、无状态、不依赖 DOM / Svelte / 思源 API：
 * - 目录覆盖 6 个设置分区的 56 个主设置项/卡片/操作；
 * - 标题、描述复用既有 i18n 键，keywords 只放 ASCII 技术别名，不新增裸中文；
 * - NFKC + 小写 + 空白折叠；多 token AND；标题精确 > 前缀 > 包含 > 描述/别名/关键词；
 * - 同分按目录顺序稳定排序。
 */

export type SettingsSearchSectionId = "general" | "data" | "reminder" | "ai" | "bridge" | "about";

export interface SettingsSearchEntry {
    id: string;
    section: SettingsSearchSectionId;
    titleKey: string;
    descKey?: string;
    /** 仅用于匹配、不展示的既有 i18n 键（选项标签/补充说明）。 */
    extraKeys?: readonly string[];
    /** 技术别名/近义词（ASCII；大小写不敏感）。 */
    keywords?: readonly string[];
    /** 目标行在某种状态/版本下不渲染时的回退定位。 */
    fallbackId?: string;
}

export interface SettingsSearchHit {
    entry: SettingsSearchEntry;
    title: string;
    description: string;
    score: number;
}

export const SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
    // 通用
    { id: "themeScheme", section: "general", titleKey: "c3_settingsViewThemeColorScheme", descKey: "c3_settingsViewChooseThePluginSPrimaryAccentColorCard", keywords: ["theme", "color", "appearance", "palette"] },
    { id: "workspaceAvatar", section: "general", titleKey: "c3_settingsViewWorkspaceAvatar", descKey: "c3_settingsViewUsedOnlyForTheLvContactsBrandMark", keywords: ["avatar", "logo", "brand", "image"] },
    { id: "contactsNotebook", section: "general", titleKey: "c3_settingsViewContactsNotebook", descKey: "c3_settingsViewFixedDataAnchorInTheWorkspace", keywords: ["notebook", "anchor", "workspace"] },
    { id: "masterTable", section: "general", titleKey: "c3_settingsViewMasterContactsTable", descKey: "c3_settingsViewDatabaseHostDocument", keywords: ["database", "table", "host", "document"] },
    { id: "checkinBridge", section: "general", titleKey: "dashBridgeTitle", descKey: "dashBridgeMissingDesc", keywords: ["checkin", "bridge", "sync", "birthday", "anniversary"] },
    { id: "interactionWrite", section: "general", titleKey: "c3_settingsViewInteractionRecordLocation", descKey: "c3_settingsViewDeterminesWhereNewRecordsAreWrittenTheDefault", keywords: ["interaction", "write", "location", "diary", "profile"] },
    { id: "selfIdentity", section: "general", titleKey: "selfSectionTitle", descKey: "selfSectionDesc", keywords: ["self", "me", "identity", "profile"] },
    { id: "defaultView", section: "general", titleKey: "c3_settingsViewDefaultLandingPage", keywords: ["landing", "default", "page", "home"] },
    { id: "peopleSort", section: "general", titleKey: "c3_settingsViewDefaultContactSort", keywords: ["sort", "order", "contacts"] },
    { id: "peopleView", section: "general", titleKey: "c3_settingsViewDefaultContactView", keywords: ["view", "card", "table", "layout"] },
    { id: "graphMode", section: "general", titleKey: "c3_settingsViewDefaultGraphDataSource", descKey: "c3_settingsViewUsedWhenOpeningTheRelationshipGraphCanStill", keywords: ["graph", "relations", "references"] },
    { id: "nativeScope", section: "general", titleKey: "c3_settingsViewDefaultDocumentReferenceGraphScope", descKey: "c3_settingsViewOnlyAppliesWhenTheGraphDataSourceIs", keywords: ["graph", "scope", "references"] },
    { id: "contactDisplay", section: "general", titleKey: "c3_settingsViewContactDisplay", descKey: "c3_settingsViewColumnVisibilityAndOrderAreAdjustedInColumn", keywords: ["columns", "display", "fields", "reset"] },
    { id: "cardFields", section: "general", titleKey: "c3_settingsViewRosterCardDisplayFields", descKey: "c3_settingsViewChooseAuxiliaryFieldsToAlwaysShowOnRoster", keywords: ["card", "fields", "roster"] },
    { id: "openOnStartup", section: "general", titleKey: "c3_settingsViewOpenWorkbenchOnStartup", descKey: "c3_settingsViewAutomaticallyOpenTheContactsHomePageAfterSiYuan", keywords: ["startup", "open", "workbench", "launch"] },
    { id: "privacyShield", section: "general", titleKey: "c3_settingsViewPrivacyShieldForPrivateCardInfoWhenAway", descKey: "c3_settingsViewWhenEnabledPhoneWeChatAndEmailOnContact", keywords: ["privacy", "mask", "phone", "wechat", "email"] },
    { id: "amapAddressSearch", section: "general", titleKey: "settingsAmapAddressTitle", descKey: "settingsAmapAddressDesc", keywords: ["amap", "address", "map", "search", "location"] },
    { id: "amapKey", section: "general", titleKey: "settingsAmapKeyTitle", descKey: "settingsAmapKeyDesc", keywords: ["amap", "key", "token", "address", "api", "amap key", "api key"] },
    { id: "pinStarredFirst", section: "general", titleKey: "settingsPinStarredTitle", descKey: "settingsPinStarredDesc", keywords: ["pin", "star", "favorite"] },
    { id: "autoSortSections", section: "general", titleKey: "c3_settingsViewProfilePageModulesWithContentMoveUpEmpty", descKey: "c3_settingsViewWhenEnabledOnThePersonFullProfileTab", keywords: ["profile", "sort", "modules", "details"] },
    { id: "onboardingQuickStart", section: "general", titleKey: "onboardingSettingsTitle", descKey: "onboardingSettingsDesc", keywords: ["onboarding", "guide", "quick", "start"] },

    // 数据与字段
    { id: "dataHealth", section: "data", titleKey: "wc1_healthCardTitle", descKey: "wc1_healthCardDesc", keywords: ["health", "audit", "check", "self-heal"] },
    { id: "fieldHealthCheck", section: "data", titleKey: "c3_settingsViewFieldHealthCheck", descKey: "c3_settingsViewWeRecommendRunningACheckToConfirmThe", keywords: ["field", "health", "columns", "check"] },
    { id: "dataAudit", section: "data", titleKey: "c3_settingsViewDataCheckupReadOnlyInspection", descKey: "c3_settingsViewChecksDataQualityMissingKeyFieldsDanglingRelatio", keywords: ["audit", "checkup", "inspect", "data"] },
    { id: "managedBlockReview", section: "data", titleKey: "c3_settingsViewManagedBlockReview", descKey: "c3_settingsViewManagedBlocksThatDifferFromTheLatestTemplate", keywords: ["managed", "section", "review", "template"] },
    { id: "dataAnchors", section: "data", titleKey: "c3_settingsViewDataAnchors", descKey: "c3_settingsViewDocumentDatabaseBlockAndAttributeViewIDs", keywords: ["anchor", "rebind", "notebook", "database", "av"] },
    { id: "rebuildInteractions", section: "data", titleKey: "c3_settingsViewRebuildInteractionRecordsFromContactDocuments", descKey: "c3_settingsViewReadOnlyScansTheLvRecordAndInteractions", keywords: ["rebuild", "interactions", "records", "documents"] },
    { id: "historyTools", section: "data", titleKey: "wc1_historyToolsTitle", descKey: "wc1_historyToolsDesc", keywords: ["history", "upgrade", "migration", "rollback"] },
    { id: "oneDocMigration", section: "data", titleKey: "c3_settingsViewOneClickMigrateOldDataIntoOneProfile", descKey: "c3_settingsViewIdempotentlyMigrateExistingFreeTextRegionsCollab", fallbackId: "historyTools", keywords: ["migration", "legacy", "one-doc", "rollback"] },
    { id: "backupCard", section: "data", titleKey: "wc1_backupCardTitle", descKey: "wc1_backupCardDesc", keywords: ["backup", "restore", "export"] },
    { id: "vault", section: "data", titleKey: "c3_settingsViewCrossDeviceDisasterRecoveryDocumentFallbackResto", descKey: "c3_settingsViewContactNotesAndTheDatabaseAreStoredIn", keywords: ["vault", "backup", "snapshot", "restore", "cross-device"] },
    { id: "migrationBundle", section: "data", titleKey: "c3_settingsViewPluginDataMigrationBundle", descKey: "c3_settingsViewInteractionsFollowUpsCadenceSnoozedRemindersInta", keywords: ["migration", "bundle", "export", "restore", "backup"] },
    { id: "exportCenter", section: "data", titleKey: "c3_settingsViewExportCenter", descKey: "wc1_exportSemantics", keywords: ["export", "center"] },
    { id: "exportRoster", section: "data", titleKey: "c3_settingsViewFullRosterVCard", descKey: "c3_settingsViewStandardVCard30ImportableIntoAddressBooks", keywords: ["vcard", "vcf", "export", "roster"] },
    { id: "exportIcs", section: "data", titleKey: "c3_settingsViewFullAnniversariesCalendarICal", descKey: "c3_settingsViewStandardRFC5545ICalendarIcsAllContactBirthdays", keywords: ["ical", "ics", "calendar", "export", "anniversary"] },
    { id: "exportInteractions", section: "data", titleKey: "c3_settingsViewInteractionEventsJSON", descKey: "c3_settingsViewRawDataSnapshotsEventsAndTombstonesExcludesPerso", keywords: ["json", "export", "interactions", "backup"] },
    { id: "exportFollowUps", section: "data", titleKey: "c3_settingsViewFollowUpItemsJSON", descKey: "c3_settingsViewDateBasedContactPlansWithRawSnapshotsExcludes", keywords: ["json", "export", "followups"] },
    { id: "importInteractions", section: "data", titleKey: "c3_settingsViewMergeInteractionBackup", keywords: ["import", "merge", "backup", "interactions"] },
    { id: "importFollowUps", section: "data", titleKey: "c3_settingsViewChooseFollowUpBackupFile", descKey: "c3_settingsViewCurrentDataTakesPriorityByItemIDOnly", keywords: ["import", "merge", "followup", "backup"] },
    { id: "dataCleanup", section: "data", titleKey: "wc1_cleanupCardTitle", descKey: "wc1_cleanupCardDesc", keywords: ["cleanup", "duplicates", "trash", "tidy"] },
    { id: "trash", section: "data", titleKey: "c3_settingsViewContactRecycleBin", descKey: "c3_settingsViewWhenAContactIsRemovedFromTheRoster", keywords: ["trash", "recycle", "restore", "deleted"] },

    // 提醒
    { id: "dismissedReminders", section: "reminder", titleKey: "settingsDismissedHeading", keywords: ["dismissed", "reminder", "restore"] },
    { id: "birthdayWindow", section: "reminder", titleKey: "settingsBirthdayWindowLabel", descKey: "settingsBirthdayWindowHint", keywords: ["birthday", "window", "days"] },
    { id: "staleThreshold", section: "reminder", titleKey: "settingsStaleThresholdLabel", descKey: "settingsStaleThresholdHint", keywords: ["stale", "threshold", "days"] },
    { id: "reminderGrace", section: "reminder", titleKey: "settingsReminderGraceLabel", descKey: "settingsReminderGraceHint", keywords: ["grace", "reminder", "days"] },
    { id: "reminderSync", section: "reminder", titleKey: "syncRemindersTitle", descKey: "syncRemindersIntro", keywords: ["sync", "reminder", "checkin", "ics"] },

    // AI 与隐私
    { id: "aiEnabled", section: "ai", titleKey: "c3_settingsViewShowAIAnalysisEntries", descKey: "c3_settingsViewWhenOffAllEntriesSuchAsAnalyzeThis", keywords: ["ai", "privacy", "analysis"] },

    // 服务桥
    { id: "bridgeProfileGate", section: "bridge", titleKey: "settingsBridgeProfileTitleHuman", descKey: "settingsBridgeProfileDescHuman", keywords: ["bridge", "profile", "read", "birthday", "phone"] },
    { id: "bridgeWriteGate", section: "bridge", titleKey: "settingsBridgeWriteTitleHuman", descKey: "settingsBridgeWriteDescHuman", keywords: ["bridge", "write", "gate"] },
    { id: "mcpWriteGate", section: "bridge", titleKey: "c3_mcpWriteTitle", descKey: "c3_mcpWriteDesc", keywords: ["mcp", "write", "ai", "api"] },
    { id: "bridgeSync", section: "bridge", titleKey: "syncRemindersTitle", descKey: "syncRemindersIntro", keywords: ["sync", "bridge", "checkin", "ics"] },
    { id: "bridgeDeveloperInfo", section: "bridge", titleKey: "settingsBridgeDeveloperInfo", keywords: ["developer", "protocol", "lvcontacts", "capability"] },

    // 关于
    { id: "aboutVersion", section: "about", titleKey: "tabTitle", descKey: "c3_settingsViewDataOwnershipOneDocumentPerPersonDatabaseAs", keywords: ["about", "version"] },
    { id: "ecosystemStatus", section: "about", titleKey: "c3_settingsViewEcosystemWideCollaborationStatus", descKey: "c3_settingsViewConnectedToTheEcosystemWideHealthSelfCheck", keywords: ["ecosystem", "health", "status"] },
];

export function normalizeSettingsSearchText(value: string): string {
    return String(value ?? "")
        .normalize("NFKC")
        .toLocaleLowerCase()
        .replace(/\s+/g, " ")
        .trim();
}

/** lookup 通常为 `(key) => translateText(i18n, key, "")`；只读，不修改目录。 */
export function searchSettings(lookup: (key: string) => string, rawQuery: string): SettingsSearchHit[] {
    const query = normalizeSettingsSearchText(rawQuery);
    if (!query) return [];
    const tokens = query.split(" ").filter(Boolean);
    const scored: Array<SettingsSearchHit & { order: number }> = [];
    for (const [order, entry] of SETTINGS_SEARCH_ENTRIES.entries()) {
        const titleRaw = lookup(entry.titleKey);
        const descriptionRaw = entry.descKey ? lookup(entry.descKey) : "";
        const title = normalizeSettingsSearchText(titleRaw);
        const description = normalizeSettingsSearchText(descriptionRaw);
        const extras = (entry.extraKeys ?? []).map((key) => normalizeSettingsSearchText(lookup(key)));
        const keywords = (entry.keywords ?? []).map((keyword) => normalizeSettingsSearchText(keyword));
        const searchable = [title, description, ...extras, ...keywords].join(" ");
        if (!tokens.every((token) => searchable.includes(token))) continue;

        let score = 0;
        if (title === query) score += 1200;
        else if (title.startsWith(query)) score += 700;
        else if (title.includes(query)) score += 450;
        if (description.includes(query)) score += 90;
        if (extras.some((text) => text.includes(query))) score += 80;
        if (keywords.some((text) => text.includes(query))) score += 70;
        for (const token of tokens) {
            if (title.includes(token)) score += 40;
            if (description.includes(token)) score += 12;
            if (extras.some((text) => text.includes(token))) score += 10;
            if (keywords.some((text) => text.includes(token))) score += 8;
        }
        scored.push({ entry, title: titleRaw, description: descriptionRaw, score, order });
    }
    return scored
        .sort((first, second) => second.score - first.score || first.order - second.order)
        .map(({ order: _order, ...hit }) => hit);
}
