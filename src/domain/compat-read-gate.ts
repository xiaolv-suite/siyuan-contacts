/**
 * 小驴人脉 · 持久化边界兼容读门禁（kit #99 lv-boundary-schema）
 *
 * 统一收口 contacts 自管持久化/迁移/回滚/导入导出的 schemaVersion 边界：
 * - migration-manifest.json / legacy-one-doc.migrated.bak / lvct-migration-bundle /
 *   interaction-events.json 备份包 / xiaolv-dr-bundle-v2.json
 *
 * 仓内 git 历史核对（`git log --all -- src/...`，从首个公开提交 6a96008d 至当前）：
 * - migration-manifest.json：自首个提交起即为 schemaVersion 2（state/pendingCursor/completedDocIds），
 *   从未落盘过 v1；因此 compatVersions=[]，未知/未来版本一律 fail-closed。
 * - legacy-one-doc.migrated.bak：自首个提交起即为 schemaVersion 2 包络（payload.schemaVersion 2）；
 *   因此 compatVersions=[]，未知/未来版本一律 fail-closed。
 * - lvct-migration-bundle：自首个提交起 schemaVersion 恒为 1（历史差异是模块集合从 6 个扩展到 26 个，
 *   旧包缺少新模块是合法的 v1 兼容读，不需要版本迁移）；未知/未来版本 fail-closed。
 * - interaction-events.json 备份：schemaVersion 恒为 1，历史存在两种真实形态：
 *   早期裸事件库 `{schemaVersion, events, tombstones}` 与现行带 rawStore 的审计包络；
 *   两者均按 v1 兼容读，未来版本 fail-closed。
 * - xiaolv-dr-bundle-v2.json：contacts 仓内只有 v2（DR_BUNDLE_SCHEMA_VERSION=2，自引入起）；
 *   未知/未来版本 fail-closed（v1 从未存在，不伪造兼容）。
 *
 * 说明：kit `lv-migration-dr.ts` 中 8 态迁移状态机的 MigrationManifest 另带 schemaVersion 1|2，
 * 但那份状态机使用 fields（lockOwnerDeviceId/cursor/migratedBlockIds/...）与 contacts 自管
 * `migration-manifest.json`（state/pendingCursor/completedDocIds/...）结构完全不同，contacts 业务
 * 从未调用它读写该键；本门禁只校验 contacts 实际加载的持久化边界，不把两套结构混用。
 */
import {
    parseLvBoundaryJson,
    type LvBoundaryMigrator,
    type LvBoundaryParseResult,
    type LvBoundaryQuarantine,
    type LvSchema,
} from "../libs/core/lv-boundary-schema.ts";
import type { InteractionStore } from "./interactions.ts";
import type { DrBundleV2 } from "../libs/core/lv-migration-dr.ts";
import { IMPORT_LIMIT_MSG, importJsonSafe } from "./import-guards.ts";

// 结构化镜像 one-doc-migration 的落盘类型，避免 compat-read-gate 反向依赖 one-doc-migration
// 形成 madge 循环；字段与 OneDocMigrationManifest / OneDocMigrationBackupEnvelope 保持可赋值。
type CompatOneDocMigrationState =
    | "IDLE"
    | "PREFLIGHT_LOCK_CHECK"
    | "BACKUP_CREATED"
    | "DRY_RUN_PREVIEWED"
    | "MIGRATING_CHUNK"
    | "VERIFIED"
    | "COMMITTED_SCHEMA_V2"
    | "ROLLBACK_RESTORED";

interface CompatMigratedDocRecord {
    docId: string;
    name: string;
    fingerprint: string;
    blockHashes: Record<string, string>;
    migratedAt: number;
    legacyId: string;
}

interface CompatOneDocMigrationManifest {
    schemaVersion: 2;
    state: CompatOneDocMigrationState;
    updatedAt: number;
    lastBackupKey?: string;
    lastBackupSha256?: string;
    lastBackupExpiresAt?: number;
    pendingCursor: {
        processedDocIds: string[];
        failedDocIds: Record<string, string>;
        chunkIndex: number;
    };
    completedDocIds: Record<string, CompatMigratedDocRecord>;
    partialDocIds?: Record<string, CompatMigratedDocRecord>;
}

interface CompatOneDocMigrationBackupEnvelope {
    schemaVersion: 2;
    storageKey: "legacy-one-doc.migrated.bak";
    createdAt: number;
    expiresAt: number;
    sha256: string;
    payload: {
        schemaVersion: 2;
        createdAt: number;
        expiresAt: number;
        people: Record<string, {
            docId: string;
            name: string;
            previousLocationsAttr: string;
            previousLegacyLocationsAttr?: string;
            existingSectionAttrs: string[];
            existingSectionHashes?: Record<string, string>;
        }>;
    };
}

export const MIGRATION_MANIFEST_EXPECTED_SCHEMA_VERSION = 2;
export const MIGRATION_MANIFEST_COMPAT_VERSIONS: readonly number[] = [];
export const MIGRATION_BACKUP_EXPECTED_SCHEMA_VERSION = 2;
export const MIGRATION_BACKUP_COMPAT_VERSIONS: readonly number[] = [];
export const MIGRATION_BUNDLE_EXPECTED_SCHEMA_VERSION = 1;
export const MIGRATION_BUNDLE_COMPAT_VERSIONS: readonly number[] = [];
export const INTERACTION_BACKUP_EXPECTED_SCHEMA_VERSION = 1;
export const INTERACTION_BACKUP_COMPAT_VERSIONS: readonly number[] = [];
export const DR_BUNDLE_EXPECTED_SCHEMA_VERSION = 2;
export const DR_BUNDLE_COMPAT_VERSIONS: readonly number[] = [];

const MIGRATION_STATES: readonly string[] = [
    "IDLE",
    "PREFLIGHT_LOCK_CHECK",
    "BACKUP_CREATED",
    "DRY_RUN_PREVIEWED",
    "MIGRATING_CHUNK",
    "VERIFIED",
    "COMMITTED_SCHEMA_V2",
    "ROLLBACK_RESTORED",
];

const stringRecordSchema: LvSchema = {
    type: "object",
    additionalProperties: { type: "string" },
};

const pendingCursorSchema: LvSchema = {
    type: "object",
    properties: {
        processedDocIds: { type: "array", items: { type: "string" } },
        failedDocIds: stringRecordSchema,
        chunkIndex: { type: "number", integer: true, min: 0 },
        // 早期版本真实落盘字段（v42-wave1a 续做用例遗留 totalPeople），保留兼容读。
        totalPeople: { type: "number", integer: true, min: 0 },
    },
    additionalProperties: false,
};

export const migrationManifestSchema: LvSchema = {
    type: "object",
    required: ["schemaVersion", "state"],
    properties: {
        schemaVersion: { type: "literal", value: MIGRATION_MANIFEST_EXPECTED_SCHEMA_VERSION },
        state: { type: "enum", values: MIGRATION_STATES },
        updatedAt: { type: "number" },
        lastBackupKey: { type: "string" },
        lastBackupSha256: { type: "string" },
        lastBackupExpiresAt: { type: "number" },
        pendingCursor: pendingCursorSchema,
        completedDocIds: { type: "object", additionalProperties: true },
        partialDocIds: { type: "object", additionalProperties: true },
    },
    additionalProperties: false,
};

const migrationBackupPersonSchema: LvSchema = {
    type: "object",
    required: ["docId", "name", "previousLocationsAttr", "existingSectionAttrs"],
    properties: {
        docId: { type: "string", minLength: 1 },
        name: { type: "string" },
        previousLocationsAttr: { type: "string" },
        previousLegacyLocationsAttr: { type: "string" },
        existingSectionAttrs: { type: "array", items: { type: "string" } },
        existingSectionHashes: { type: "object", additionalProperties: { type: "string" } },
    },
    additionalProperties: true,
};

const migrationBackupPayloadSchema: LvSchema = {
    type: "object",
    required: ["schemaVersion", "createdAt", "expiresAt", "people"],
    properties: {
        schemaVersion: { type: "literal", value: MIGRATION_BACKUP_EXPECTED_SCHEMA_VERSION },
        createdAt: { type: "number" },
        expiresAt: { type: "number" },
        people: { type: "object", additionalProperties: migrationBackupPersonSchema },
        projectsStore: { type: "unknown", nullable: true },
        topicsStore: { type: "unknown", nullable: true },
        giftIdeasStore: { type: "unknown", nullable: true },
        scratchpadStore: { type: "unknown", nullable: true },
        cadencesStore: { type: "unknown", nullable: true },
        itinerariesStore: { type: "unknown", nullable: true },
        lifecycleStore: { type: "unknown", nullable: true },
        aliasesStore: { type: "unknown", nullable: true },
        relationshipLabelsStore: { type: "unknown", nullable: true },
        dismissalsStore: { type: "unknown", nullable: true },
        registryStore: { type: "unknown", nullable: true },
        exchangesStore: { type: "unknown", nullable: true },
        anniversariesStore: { type: "unknown", nullable: true },
        socialPreferencesStore: { type: "unknown", nullable: true },
        promisesStore: { type: "unknown", nullable: true },
    },
    additionalProperties: false,
};

export const migrationBackupEnvelopeSchema: LvSchema = {
    type: "object",
    required: ["schemaVersion", "storageKey", "createdAt", "expiresAt", "sha256", "payload"],
    properties: {
        schemaVersion: { type: "literal", value: MIGRATION_BACKUP_EXPECTED_SCHEMA_VERSION },
        storageKey: { type: "literal", value: "legacy-one-doc.migrated.bak" },
        createdAt: { type: "number" },
        expiresAt: { type: "number" },
        sha256: { type: "string", pattern: /^[0-9a-f]{64}$/ },
        payload: migrationBackupPayloadSchema,
    },
    additionalProperties: false,
};

export const migrationBundleSchema: LvSchema = {
    type: "object",
    required: ["schemaVersion", "storageKey", "modules"],
    properties: {
        schemaVersion: { type: "literal", value: MIGRATION_BUNDLE_EXPECTED_SCHEMA_VERSION },
        storageKey: { type: "literal", value: "lvct-migration-bundle" },
        exportedAt: { type: "string" },
        coverage: { type: "unknown", nullable: true },
        modules: { type: "object", additionalProperties: true },
    },
    // 历史/未来导出可能附加非核心元数据字段；核心版本号与模块白名单仍严格校验。
    additionalProperties: true,
};

export const interactionBackupSchema: LvSchema = {
    type: "object",
    required: ["schemaVersion"],
    properties: {
        schemaVersion: { type: "literal", value: INTERACTION_BACKUP_EXPECTED_SCHEMA_VERSION },
        exportedAt: { type: "string" },
        storageKey: { type: "string" },
        rawStore: { type: "unknown", nullable: true },
        events: { type: "array", items: { type: "unknown" } },
        tombstones: { type: "array", items: { type: "unknown" } },
    },
    // 保留历史导出附加字段的兼容读；版本号仍由 literal 严格锁定 v1。
    additionalProperties: true,
};

export const drBundleV2Schema: LvSchema = {
    type: "object",
    required: [
        "schemaVersion",
        "exportedAt",
        "configuredSecretSlots",
        "pluginChecksums",
        "refMapDigest",
        "plugins",
        "bundleSha256",
    ],
    properties: {
        schemaVersion: { type: "literal", value: DR_BUNDLE_EXPECTED_SCHEMA_VERSION },
        exportedAt: { type: "string", minLength: 1 },
        configuredSecretSlots: { type: "array", items: { type: "string" } },
        pluginChecksums: { type: "object", additionalProperties: { type: "string" } },
        refMapDigest: { type: "string" },
        plugins: { type: "object", additionalProperties: true },
        bundleSha256: { type: "string", pattern: /^[0-9a-f]{64}$/ },
    },
    additionalProperties: false,
};

export interface CompatGateOptions {
    source?: string;
    quarantine?: LvBoundaryQuarantine;
    /** 仅测试/未来升级时可覆盖；默认使用各边界真实历史版本清单。 */
    compatVersions?: readonly number[];
    migrate?: LvBoundaryMigrator;
    expectedSchemaVersion?: number;
    schema?: LvSchema;
    schemaVersionField?: string;
}

function toRawJson(raw: unknown): unknown {
    if (raw === undefined || raw === null) return raw;
    if (typeof raw === "string") return raw;
    try {
        return JSON.stringify(raw);
    } catch {
        return String(raw);
    }
}

function parseCompat<T>(
    raw: unknown,
    defaultBoundary: "storage-load" | "import-file",
    defaultSource: string,
    defaultSchema: LvSchema,
    expectedDefault: number,
    compatDefault: readonly number[],
    options: CompatGateOptions,
    defaultMigration?: LvBoundaryMigrator,
): LvBoundaryParseResult<T> {
    const rawJson = toRawJson(raw);
    if (typeof rawJson === "string" && !importJsonSafe(rawJson)) {
        return { ok: false, code: "invalid-json", error: IMPORT_LIMIT_MSG } as LvBoundaryParseResult<T>;
    }
    return parseLvBoundaryJson<T>(rawJson, {
        boundary: defaultBoundary,
        source: options.source ?? defaultSource,
        schema: options.schema ?? defaultSchema,
        expectedSchemaVersion: options.expectedSchemaVersion ?? expectedDefault,
        schemaVersionField: options.schemaVersionField ?? "schemaVersion",
        compatVersions: options.compatVersions ?? compatDefault,
        migrate: options.migrate ?? defaultMigration,
        quarantine: options.quarantine,
    });
}

/** migration-manifest.json：当前/唯一历史版本 v2，未知或未来版本 fail-closed。 */
export function parseMigrationManifestCompat(
    raw: unknown,
    options: CompatGateOptions = {},
): LvBoundaryParseResult<CompatOneDocMigrationManifest> {
    return parseCompat<CompatOneDocMigrationManifest>(
        raw,
        "storage-load",
        "migration-manifest.json",
        migrationManifestSchema,
        MIGRATION_MANIFEST_EXPECTED_SCHEMA_VERSION,
        MIGRATION_MANIFEST_COMPAT_VERSIONS,
        options,
    );
}

/** legacy-one-doc.migrated.bak：当前/唯一历史版本 v2 包络，未知或未来版本 fail-closed。 */
export function parseMigrationBackupCompat(
    raw: unknown,
    options: CompatGateOptions = {},
): LvBoundaryParseResult<CompatOneDocMigrationBackupEnvelope> {
    return parseCompat<CompatOneDocMigrationBackupEnvelope>(
        raw,
        "storage-load",
        "legacy-one-doc.migrated.bak",
        migrationBackupEnvelopeSchema,
        MIGRATION_BACKUP_EXPECTED_SCHEMA_VERSION,
        MIGRATION_BACKUP_COMPAT_VERSIONS,
        options,
    );
}

/** lvct-migration-bundle 迁移包：唯一历史版本 v1（旧包可缺新模块），未知/未来版本 fail-closed。 */
export function parseMigrationBundleCompat(
    raw: unknown,
    options: CompatGateOptions = {},
): LvBoundaryParseResult<unknown> {
    return parseCompat<unknown>(
        raw,
        "import-file",
        "lvct-migration-bundle",
        migrationBundleSchema,
        MIGRATION_BUNDLE_EXPECTED_SCHEMA_VERSION,
        MIGRATION_BUNDLE_COMPAT_VERSIONS,
        options,
    );
}

/** interaction-events.json 备份：唯一历史版本 v1（裸库/包络两种真实形态），未知/未来版本 fail-closed。 */
export function parseInteractionBackupCompat(
    raw: unknown,
    options: CompatGateOptions = {},
): LvBoundaryParseResult<Record<string, unknown>> {
    return parseCompat<Record<string, unknown>>(
        raw,
        "import-file",
        "interaction-events.json",
        interactionBackupSchema,
        INTERACTION_BACKUP_EXPECTED_SCHEMA_VERSION,
        INTERACTION_BACKUP_COMPAT_VERSIONS,
        options,
    );
}

/** xiaolv-dr-bundle-v2.json：唯一版本 v2，未知/未来版本 fail-closed。 */
export function parseDrBundleCompat(
    raw: unknown,
    options: CompatGateOptions = {},
): LvBoundaryParseResult<DrBundleV2> {
    return parseCompat<DrBundleV2>(
        raw,
        "import-file",
        "xiaolv-dr-bundle-v2.json",
        drBundleV2Schema,
        DR_BUNDLE_EXPECTED_SCHEMA_VERSION,
        DR_BUNDLE_COMPAT_VERSIONS,
        options,
    );
}

/**
 * 串行版本链辅助：供后续版本升级时把 compatVersions 按升序逐版迁移到 expected。
 * 每个步骤委托 lv-boundary-schema 的 migrate(fromVersion, value)；当前 contacts 各边界无更早历史版本，
 * compatVersions 为空，此函数作为统一出口便于后续扩展与单测验证串行链行为。
 */
export function buildSerialMigrator(
    steps: Readonly<Record<number, (value: unknown) => Record<string, unknown>>>,
): LvBoundaryMigrator {
    return (fromVersion, value) => {
        const step = steps[fromVersion];
        if (!step) throw new Error(`no compat migration registered from v${fromVersion}`);
        if (!value || typeof value !== "object" || Array.isArray(value)) {
            throw new TypeError(`compat migration v${fromVersion} input must be an object`);
        }
        return step(value);
    };
}

export type { InteractionStore };
