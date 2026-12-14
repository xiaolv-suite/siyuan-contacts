/**
 * RM4：低频分包暴露的迁移服务契约（类型-only；主包不因此引入迁移实现）。
 */
import type { Plugin } from "siyuan";
import type { MigrationImportResult, MigrationModulePreview } from "./migration-bundle";

export interface MigrationChunkServices {
    exportMigrationBundle(plugin: Plugin): Promise<string>;
    previewMigrationImport(text: string): MigrationModulePreview[];
    importMigrationBundle(plugin: Plugin, text: string): Promise<MigrationImportResult>;
}
