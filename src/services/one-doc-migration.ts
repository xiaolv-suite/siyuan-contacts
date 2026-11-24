/**
 * 老用户存量人脉数据「一人一档」幂等迁移与 30 天安全回滚服务
 */
import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model.ts";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage.ts";
import {
    deleteBlock,
    flushBlockIndex,
    readMarkedBlocks,
    readMarkedBlocksByRoots,
    setBlockAttrs,
    markedBlockContent,
} from "../api/blocks.ts";
import { queryBlockIal } from "../api/sql-coalescer.ts";
import { getRoster, invalidateRoster } from "./roster.ts";
import { loadPersonProjectsStore } from "../data/projects.ts";
import { loadTopicsStore } from "../data/topics.ts";
import { loadGiftIdeaStore } from "../data/gift-ideas.ts";
import { loadScratchpadStore } from "../data/person-scratchpad.ts";
import {
    PROFILE_SECTION_ATTR,
    PROJECTS_SECTION_ATTR,
    TOPICS_SECTION_ATTR,
    GIFT_IDEAS_SECTION_ATTR,
    SCRATCHPAD_SECTION_ATTR,
    syncFullPersonDocument,
} from "./doc-section.ts";
import {
    formatContactLocation,
    LOCATIONS_ATTR,
    serializeContactLocationsAttr,
} from "../domain/china-regions.ts";
import { sha256Hex } from "../domain/sha256.ts";
import {
    buildMigrationBackupEnvelope,
    computePersonMigrationFingerprint,
    DEFAULT_MIGRATION_CHUNK_SIZE,
    deterministicLegacyId,
    extractLegacyLocationsForMigration,
    MIGRATION_BACKUP_KEY,
    MIGRATION_MANIFEST_KEY,
    normalizeMigrationManifest,
    normalizeMigrationManifestForWrite,
    verifyMigrationBackupEnvelope,
    type OneDocMigrationBackupEnvelope,
    type OneDocMigrationDryRun,
    type OneDocMigrationManifest,
    type OneDocMigrationPlanItem,
    type OneDocMigrationResult,
    type OneDocMigrationRollbackResult,
    type PersonLegacyBackupSnapshot,
} from "../domain/one-doc-migration.ts";

const MIGRATED_SECTION_ATTRS = [
    PROFILE_SECTION_ATTR,
    PROJECTS_SECTION_ATTR,
    TOPICS_SECTION_ATTR,
    GIFT_IDEAS_SECTION_ATTR,
    SCRATCHPAD_SECTION_ATTR,
] as const;

function extractLocationAttrFromIal(ial: string | null | undefined): string {
    if (!ial) return "";
    const m = ial.match(/custom-lv-locations="([^"]*)"/);
    return m?.[1] ?? "";
}

async function inspectExistingSectionAttrs(docIds: readonly string[]): Promise<Record<string, Set<string>>> {
    const map: Record<string, Set<string>> = {};
    for (const id of docIds) map[id] = new Set();
    if (docIds.length === 0) return map;
    for (const attr of MIGRATED_SECTION_ATTRS) {
        const hits = await readMarkedBlocksByRoots(docIds, attr).catch(() => ({} as Record<string, string>));
        for (const docId of Object.keys(hits)) {
            if (!map[docId]) map[docId] = new Set();
            map[docId].add(attr);
        }
    }
    return map;
}

/**
 * Dry-Run 只读预检：扫描存量联系人与旧数据，计算待迁入清单（严格零写入）
 */
export async function previewOneDocMigration(
    plugin: Plugin,
    settings: ContactsSettings,
): Promise<OneDocMigrationDryRun> {
    const [rawManifest, rawBackup, people, projectsStore, topicsStore, giftIdeasStore, scratchpadStore] = await Promise.all([
        loadJsonStrict(plugin, MIGRATION_MANIFEST_KEY).catch(() => null),
        loadJsonStrict(plugin, MIGRATION_BACKUP_KEY).catch(() => null),
        getRoster(settings),
        loadPersonProjectsStore(plugin),
        loadTopicsStore(plugin),
        loadGiftIdeaStore(plugin),
        loadScratchpadStore(plugin),
    ]);

    const manifest = normalizeMigrationManifest(rawManifest);
    let hasValidBackup = false;
    let backupExpiresAt: number | undefined;
    if (rawBackup) {
        try {
            const verified = verifyMigrationBackupEnvelope(rawBackup);
            hasValidBackup = true;
            backupExpiresAt = verified.expiresAt;
        } catch {
            hasValidBackup = false;
        }
    }

    const docIds = people.map((p) => p.docId).filter(Boolean);
    const existingAttrsByDoc = await inspectExistingSectionAttrs(docIds);

    const items: OneDocMigrationPlanItem[] = [];
    let pendingCount = 0;
    let alreadySyncedCount = 0;

    for (const person of people) {
        if (!person.docId) continue;
        const locations = extractLegacyLocationsForMigration(person);
        const projects = projectsStore.projects[person.docId] ?? [];
        const topics = topicsStore.topics[person.docId] ?? [];
        const giftIdeas = giftIdeasStore.ideas[person.docId] ?? [];
        const scratchpads = scratchpadStore.notes[person.docId] ?? [];

        const fingerprint = computePersonMigrationFingerprint({
            person,
            locations,
            projects,
            topics,
            giftIdeas,
            scratchpads,
        });

        const existingAttrs = existingAttrsByDoc[person.docId] ?? new Set<string>();
        const needsLocationMigration = Boolean(
            (locations.resident || locations.hometown)
            && (!person.locations?.resident && !person.locations?.hometown),
        );
        const missingProjectsBlock = projects.length > 0 && !existingAttrs.has(PROJECTS_SECTION_ATTR);
        const missingTopicsBlock = topics.length > 0 && !existingAttrs.has(TOPICS_SECTION_ATTR);
        const missingGiftsBlock = giftIdeas.length > 0 && !existingAttrs.has(GIFT_IDEAS_SECTION_ATTR);
        const missingScratchpadBlock = scratchpads.length > 0 && !existingAttrs.has(SCRATCHPAD_SECTION_ATTR);

        const prevRecord = manifest.completedDocIds[person.docId];
        const alreadySynced = Boolean(
            prevRecord
            && prevRecord.fingerprint === fingerprint
            && !needsLocationMigration
            && !missingProjectsBlock
            && !missingTopicsBlock
            && !missingGiftsBlock
            && !missingScratchpadBlock,
        );

        if (alreadySynced) alreadySyncedCount += 1;
        else pendingCount += 1;

        items.push({
            docId: person.docId,
            name: person.name,
            legacyId: deterministicLegacyId(person.docId, "one-doc", fingerprint),
            needsLocationMigration,
            ...(locations.resident ? { residentPreview: formatContactLocation(locations.resident) } : {}),
            ...(locations.hometown ? { hometownPreview: formatContactLocation(locations.hometown) } : {}),
            projectsCount: projects.length,
            topicsCount: topics.length,
            giftIdeasCount: giftIdeas.length,
            scratchpadsCount: scratchpads.length,
            alreadySynced,
        });
    }

    return {
        state: manifest.state,
        totalPeople: items.length,
        pendingCount,
        alreadySyncedCount,
        hasValidBackup,
        ...(backupExpiresAt !== undefined ? { backupExpiresAt } : {}),
        items,
    };
}

/**
 * 幂等分批迁入「一人一档」思源文档流水线（支持断点续做、写失败保留 JSON、30 天备份）
 */
export async function executeOneDocMigration(
    plugin: Plugin,
    settings: ContactsSettings,
    options?: {
        chunkSize?: number;
        onProgress?: (current: number, total: number, docId: string) => void;
        shouldAbort?: () => boolean;
    },
): Promise<OneDocMigrationResult> {
    const chunkSize = Math.max(1, Math.min(200, options?.chunkSize ?? DEFAULT_MIGRATION_CHUNK_SIZE));

    return withStoreLock(MIGRATION_MANIFEST_KEY, async () => {
        // 1. PREFLIGHT_LOCK_CHECK：穿透读取 manifest（loadJsonStrict 已自动清 plugin.data[key]）
        const rawManifest = await loadJsonStrict(plugin, MIGRATION_MANIFEST_KEY);
        const manifest: OneDocMigrationManifest = normalizeMigrationManifestForWrite(rawManifest);
        manifest.state = "PREFLIGHT_LOCK_CHECK";
        manifest.updatedAt = Date.now();

        const [people, projectsStore, topicsStore, giftIdeasStore, scratchpadStore] = await Promise.all([
            getRoster(settings),
            loadPersonProjectsStore(plugin),
            loadTopicsStore(plugin),
            loadGiftIdeaStore(plugin),
            loadScratchpadStore(plugin),
        ]);

        const docIds = people.map((p) => p.docId).filter(Boolean);
        const existingAttrsByDoc = await inspectExistingSectionAttrs(docIds);

        // 2. BACKUP_CREATED：若无未完成的续做备份，则生成 SHA-256 30 天冷备
        let backupEnvelope: OneDocMigrationBackupEnvelope | null = null;
        if (manifest.state === "PREFLIGHT_LOCK_CHECK" && manifest.lastBackupKey === MIGRATION_BACKUP_KEY) {
            try {
                const existingBak = await loadJsonStrict(plugin, MIGRATION_BACKUP_KEY);
                if (existingBak && manifest.pendingCursor.processedDocIds.length > 0) {
                    backupEnvelope = verifyMigrationBackupEnvelope(existingBak);
                }
            } catch {
                backupEnvelope = null;
            }
        }

        if (!backupEnvelope) {
            const peopleBackups: Record<string, PersonLegacyBackupSnapshot> = {};
            for (const person of people) {
                if (!person.docId) continue;
                const ial = await queryBlockIal(person.docId).catch(() => null);
                peopleBackups[person.docId] = {
                    docId: person.docId,
                    name: person.name,
                    previousLocationsAttr: extractLocationAttrFromIal(ial),
                    existingSectionAttrs: [...(existingAttrsByDoc[person.docId] ?? [])],
                };
            }
            backupEnvelope = buildMigrationBackupEnvelope({
                people: peopleBackups,
                projectsStore,
                topicsStore,
                giftIdeasStore,
                scratchpadStore,
            });
            await saveJsonVerified(plugin, MIGRATION_BACKUP_KEY, backupEnvelope);
        }

        manifest.state = "BACKUP_CREATED";
        manifest.lastBackupKey = MIGRATION_BACKUP_KEY;
        manifest.lastBackupSha256 = backupEnvelope.sha256;
        manifest.lastBackupExpiresAt = backupEnvelope.expiresAt;
        manifest.updatedAt = Date.now();
        await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest);

        // 3. MIGRATING_CHUNK：按 chunkSize 分批幂等迁移
        manifest.state = "MIGRATING_CHUNK";
        let migrated = 0;
        let skipped = 0;
        const failedDetails: Array<{ docId: string; name: string; error: string }> = [];
        const total = people.length;

        for (let start = 0; start < total; start += chunkSize) {
            if (options?.shouldAbort?.()) break;
            const chunk = people.slice(start, start + chunkSize);

            for (let idx = 0; idx < chunk.length; idx++) {
                if (options?.shouldAbort?.()) break;
                const person = chunk[idx];
                if (!person.docId) continue;
                const globalIndex = start + idx;
                options?.onProgress?.(globalIndex + 1, total, person.docId);

                const locations = extractLegacyLocationsForMigration(person);
                const projects = projectsStore.projects[person.docId] ?? [];
                const topics = topicsStore.topics[person.docId] ?? [];
                const giftIdeas = giftIdeasStore.ideas[person.docId] ?? [];
                const scratchpads = scratchpadStore.notes[person.docId] ?? [];

                const fingerprint = computePersonMigrationFingerprint({
                    person,
                    locations,
                    projects,
                    topics,
                    giftIdeas,
                    scratchpads,
                });

                const existingAttrs = existingAttrsByDoc[person.docId] ?? new Set<string>();
                const prevRecord = manifest.completedDocIds[person.docId];
                const needsLocationWrite = Boolean(
                    (locations.resident || locations.hometown)
                    && (!person.locations?.resident && !person.locations?.hometown),
                );
                const missingDocSections =
                    (projects.length > 0 && !existingAttrs.has(PROJECTS_SECTION_ATTR))
                    || (topics.length > 0 && !existingAttrs.has(TOPICS_SECTION_ATTR))
                    || (giftIdeas.length > 0 && !existingAttrs.has(GIFT_IDEAS_SECTION_ATTR))
                    || (scratchpads.length > 0 && !existingAttrs.has(SCRATCHPAD_SECTION_ATTR));

                if (prevRecord && prevRecord.fingerprint === fingerprint && !needsLocationWrite && !missingDocSections) {
                    skipped += 1;
                    continue;
                }

                try {
                    const serializedLocs = serializeContactLocationsAttr(locations);
                    if (serializedLocs && needsLocationWrite) {
                        await setBlockAttrs(person.docId, { [LOCATIONS_ATTR]: serializedLocs });
                    }

                    const enrichedPerson = {
                        ...person,
                        locations,
                    };
                    await syncFullPersonDocument(plugin, enrichedPerson);

                    const blockHashes: Record<string, string> = {};
                    for (const attr of MIGRATED_SECTION_ATTRS) {
                        const blocks = await readMarkedBlocks(person.docId, attr).catch(() => []);
                        if (blocks.length === 1) {
                            blockHashes[attr] = sha256Hex(markedBlockContent(blocks[0].markdown, attr));
                        }
                    }

                    manifest.completedDocIds[person.docId] = {
                        docId: person.docId,
                        name: person.name,
                        fingerprint,
                        blockHashes,
                        migratedAt: Date.now(),
                        legacyId: deterministicLegacyId(person.docId, "one-doc", fingerprint),
                    };
                    delete manifest.pendingCursor.failedDocIds[person.docId];
                    if (!manifest.pendingCursor.processedDocIds.includes(person.docId)) {
                        manifest.pendingCursor.processedDocIds.push(person.docId);
                    }
                    migrated += 1;
                } catch (err) {
                    const message = err instanceof Error ? err.message : String(err);
                    manifest.pendingCursor.failedDocIds[person.docId] = message;
                    failedDetails.push({ docId: person.docId, name: person.name, error: message });
                }
            }

            manifest.pendingCursor.chunkIndex = Math.floor(start / chunkSize) + 1;
            manifest.updatedAt = Date.now();
            await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest);
        }

        if (failedDetails.length === 0 && !options?.shouldAbort?.()) {
            manifest.state = "COMMITTED_SCHEMA_V2";
        } else {
            manifest.state = "VERIFIED";
        }
        manifest.updatedAt = Date.now();
        await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest);
        await flushBlockIndex().catch(() => {});
        invalidateRoster();

        return {
            state: manifest.state,
            total,
            migrated,
            skipped,
            failed: failedDetails.length,
            failedDetails,
            backupKey: MIGRATION_BACKUP_KEY,
            backupSha256: backupEnvelope.sha256,
            backupExpiresAt: backupEnvelope.expiresAt,
        };
    });
}

/**
 * 30 天内安全回滚：校验 SHA-256 备份包，恢复结构化属性，并检查文档块指纹——
 * 若用户手工修改过正文则保留原文仅剥离迁移标记并列冲突清单。
 */
export async function rollbackOneDocMigration(
    plugin: Plugin,
    _settings?: ContactsSettings,
): Promise<OneDocMigrationRollbackResult> {
    return withStoreLock(MIGRATION_MANIFEST_KEY, async () => {
        const rawBackup = await loadJsonStrict(plugin, MIGRATION_BACKUP_KEY);
        const envelope = verifyMigrationBackupEnvelope(rawBackup);
        const manifest = normalizeMigrationManifestForWrite(await loadJsonStrict(plugin, MIGRATION_MANIFEST_KEY));

        let restoredCount = 0;
        let removedBlocksCount = 0;
        const userModifiedPreserved: Array<{ docId: string; name: string; attr: string; reason: string }> = [];

        for (const snapshot of Object.values(envelope.payload.people)) {
            await setBlockAttrs(snapshot.docId, {
                [LOCATIONS_ATTR]: snapshot.previousLocationsAttr || "",
            }).catch(() => {});

            const migratedRec = manifest.completedDocIds[snapshot.docId];
            const existedSet = new Set(snapshot.existingSectionAttrs);

            if (migratedRec) {
                for (const attr of MIGRATED_SECTION_ATTRS) {
                    if (existedSet.has(attr)) continue;
                    const blocks = await readMarkedBlocks(snapshot.docId, attr).catch(() => []);
                    if (blocks.length !== 1) continue;
                    const currentHash = sha256Hex(markedBlockContent(blocks[0].markdown, attr));
                    const expectedHash = migratedRec.blockHashes[attr];
                    if (expectedHash && currentHash === expectedHash) {
                        await deleteBlock(blocks[0].id).catch(() => {});
                        removedBlocksCount += 1;
                    } else {
                        // 正文已被用户手工修改：保留正文，仅剥离迁移属性标记并列入冲突清单
                        await setBlockAttrs(blocks[0].id, { [attr]: "" }).catch(() => {});
                        userModifiedPreserved.push({
                            docId: snapshot.docId,
                            name: snapshot.name,
                            attr,
                            reason: "迁移后正文已被用户手工编辑，已保留正文并剥离迁移标记",
                        });
                    }
                }
                delete manifest.completedDocIds[snapshot.docId];
            }
            restoredCount += 1;
        }

        manifest.state = "ROLLBACK_RESTORED";
        manifest.pendingCursor = { processedDocIds: [], failedDocIds: {}, chunkIndex: 0 };
        manifest.updatedAt = Date.now();
        await saveJsonVerified(plugin, MIGRATION_MANIFEST_KEY, manifest);
        await flushBlockIndex().catch(() => {});
        invalidateRoster();

        return {
            state: manifest.state,
            restoredCount,
            removedBlocksCount,
            userModifiedPreserved,
        };
    });
}
