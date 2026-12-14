/**
 * RM4：主包按需取得低频分包里的迁移实现。
 * 设置页本身就在 contacts-lowfreq 分包内，调用时分包必已加载；
 * 跨机容灾快照走这里时按需加载分包，避免主包常驻整套迁移/合并逻辑。
 */
import { loadContactsChunk } from "../libs/chunk-loader";
import type { MigrationChunkServices } from "./migration-chunk-types";

export async function loadMigrationChunkServices(): Promise<MigrationChunkServices> {
    const chunk = await loadContactsChunk("contacts-lowfreq");
    const services = chunk.services as MigrationChunkServices | undefined;
    if (!services || typeof services.importMigrationBundle !== "function"
        || typeof services.exportMigrationBundle !== "function"
        || typeof services.previewMigrationImport !== "function") {
        throw new Error("低频分包未提供迁移服务，请刷新后重试");
    }
    return services;
}
