/**
 * 四原语第二批 · contacts 持久化边界兼容读门禁（kit #99 lv-boundary-schema）
 *
 * 真快照 fixtures（tests/fixtures/compat-read/，生成方式见该目录 README.md）：
 * - migration-manifest-v2-committed.json：当前写出规整函数 normalizeMigrationManifestForWrite 产出的完整 v2 清单；
 * - migration-manifest-v2-legacy-continue.json：P1-11 崩溃续做真实历史清单形态（pendingCursor.totalPeople）；
 * - legacy-one-doc.migrated.bak：当前 buildMigrationBackupEnvelope 实际产出的 v2 包络；
 * - migration-bundle-v1-legacy-6-modules.json：早期六模块 v1 迁移包；
 * - migration-bundle-v1-current.json：当前 exportMigrationBundle 实际产出的 26 模块 v1 迁移包；
 * - interaction-backup-v1-bare.json / interaction-backup-v1-envelope.json：历史裸事件库与现行导出包络；
 * - dr-bundle-v2.json：当前 exportDrBundleV2 实际导出的 v2 DR 包。
 * 历史事实（git log --all）：contacts 各边界从未存在过两个及以上 schemaVersion，
 * 因此 compatVersions=[]，未知/未来版本一律 fail-closed；模块集合扩展属于 v1 内部兼容读。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";
import type { LvBoundaryQuarantineInput, LvSchema } from "../src/libs/core/lv-boundary-schema.ts";

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(
            "export function fetchPost(){throw new Error('兼容读门禁单测不应访问内核');}") };
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) return { shortCircuit: true, format: "module", source:
            ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText };
        return nextLoad(url, context);
    },
});
test.after(() => hooks.deregister());

const FIXTURES = fileURLToPath(new URL("./fixtures/compat-read", import.meta.url));
const readFixture = (name: string): string => readFileSync(path.join(FIXTURES, name), "utf8");

const compat = await import("../src/domain/compat-read-gate.ts");
const domain = await import("../src/domain/one-doc-migration.ts");
const interactionBackup = await import("../src/domain/interaction-backup.ts");
const migrationBundle = await import("../src/services/migration-bundle.ts");
const migrationDr = await import("../src/libs/core/lv-migration-dr.ts");

function recorder(): { calls: LvBoundaryQuarantineInput[]; quarantine: (input: LvBoundaryQuarantineInput) => string } {
    const calls: LvBoundaryQuarantineInput[] = [];
    return { calls, quarantine: (input) => { calls.push(input); return `quarantine/${input.source}-${input.code}.json`; } };
}

test("兼容读门禁：全部真实历史快照 fixtures 可读，当前写入/加载链路保持一致", () => {
    // migration-manifest v2：当前完整清单 + 历史续做形态（totalPeople 字段已不在类型中但真实落盘过）
    const committedText = readFixture("migration-manifest-v2-committed.json");
    const legacyText = readFixture("migration-manifest-v2-legacy-continue.json");
    const committed = compat.parseMigrationManifestCompat(committedText);
    assert.equal(committed.ok, true);
    assert.equal(committed.code, "ok");
    assert.equal(committed.value?.state, "COMMITTED_SCHEMA_V2");
    assert.equal(committed.value?.pendingCursor.processedDocIds.length, 1);
    assert.ok(committed.value?.completedDocIds["20261202000000-mig0001"]?.blockHashes["custom-lvct-projects"]);

    const legacy = JSON.parse(legacyText);
    assert.equal(legacy.pendingCursor.totalPeople, 1);
    const normalizedLegacy = domain.normalizeMigrationManifest(legacy);
    assert.equal(normalizedLegacy.state, "MIGRATING_CHUNK");
    assert.deepEqual(normalizedLegacy.pendingCursor.processedDocIds, []);
    assert.equal((normalizedLegacy.pendingCursor as unknown as { totalPeople?: number }).totalPeople, undefined);
    assert.equal(domain.normalizeMigrationManifestForWrite(legacy).state, "MIGRATING_CHUNK");
    const normalizedCommitted = domain.normalizeMigrationManifestForWrite(JSON.parse(committedText));
    assert.equal(normalizedCommitted.state, "COMMITTED_SCHEMA_V2");
    assert.equal(normalizedCommitted.completedDocIds["20261202000000-mig0001"]?.locationsWriteState, "verified");

    // legacy-one-doc.migrated.bak v2：SHA-256 与 30 天保留期校验继续生效
    const bakText = readFixture("legacy-one-doc.migrated.bak");
    const bak = JSON.parse(bakText);
    const verified = domain.verifyMigrationBackupEnvelope(bakText, bak.createdAt + 1000);
    assert.equal(verified.sha256, bak.sha256);
    assert.equal(verified.payload.people["20261202000000-mig0001"].name, "张三");
    assert.equal(compat.parseMigrationBackupCompat(bakText).ok, true);

    // lvct-migration-bundle v1：早期六模块旧包与当前 26 模块包均合法
    const legacyBundleText = readFixture("migration-bundle-v1-legacy-6-modules.json");
    const currentBundleText = readFixture("migration-bundle-v1-current.json");
    const legacyBundle = JSON.parse(legacyBundleText);
    assert.deepEqual(Object.keys(legacyBundle.modules), [
        "interactions", "followUps", "cadences", "reminderDismissals", "registry", "templates",
    ]);
    assert.equal(Object.keys(JSON.parse(currentBundleText).modules).length, 26);
    assert.equal(compat.parseMigrationBundleCompat(legacyBundleText).ok, true);
    assert.equal(compat.parseMigrationBundleCompat(currentBundleText).ok, true);
    const legacyPreviews = migrationBundle.previewMigrationImport(legacyBundleText);
    assert.deepEqual(legacyPreviews.map((item) => item.key), ["interactions"]);
    assert.equal(legacyPreviews[0].count, 1);
    const currentPreviews = migrationBundle.previewMigrationImport(currentBundleText);
    assert.equal(currentPreviews[0].key, "interactions");
    assert.equal(currentPreviews[0].count, 1);

    // interaction-events.json 备份 v1：历史裸事件库与现行 rawStore 包络均兼容
    const bareText = readFixture("interaction-backup-v1-bare.json");
    const envelopeText = readFixture("interaction-backup-v1-envelope.json");
    assert.equal(compat.parseInteractionBackupCompat(bareText).ok, true);
    assert.equal(compat.parseInteractionBackupCompat(envelopeText).ok, true);
    const bareStore = interactionBackup.parseInteractionBackup(bareText);
    const envelopeStore = interactionBackup.parseInteractionBackup(envelopeText);
    assert.equal(bareStore.events.length, 1);
    assert.deepEqual(bareStore.tombstones, ["ev-deleted-0001"]);
    assert.deepEqual(envelopeStore.events.map((event) => event.id), ["ev-20261201-0001"]);

    // DR bundle v2：门禁解析与 kit 校验一致
    const drText = readFixture("dr-bundle-v2.json");
    const drParsed = compat.parseDrBundleCompat(drText);
    assert.equal(drParsed.ok, true);
    assert.equal(drParsed.value?.schemaVersion, 2);
    assert.equal(drParsed.value?.exportedAt, "2027-01-01T00:00:00.000Z");
    const drVerified = migrationDr.verifyDrBundleV2(drText);
    assert.equal(drVerified.bundleSha256, drParsed.value?.bundleSha256);
});

test("manifest：未知/未来版本 fail-closed（读回退空态、写拒绝覆盖），隔离回调生效", () => {
    const committed = JSON.parse(readFixture("migration-manifest-v2-committed.json"));
    const future = { ...committed, schemaVersion: 3 };
    const rec = recorder();
    const parsed = compat.parseMigrationManifestCompat(JSON.stringify(future), { quarantine: rec.quarantine });
    assert.equal(parsed.ok, false);
    assert.equal(parsed.code, "schema-version-mismatch");
    assert.match(parsed.error, /未来版本 fail-closed/);
    assert.equal(parsed.quarantined, true);
    assert.equal(parsed.quarantinePath, "quarantine/migration-manifest.json-schema-version-mismatch.json");
    assert.equal(rec.calls[0].boundary, "storage-load");
    assert.equal(rec.calls[0].source, "migration-manifest.json");
    assert.equal(rec.calls[0].raw, JSON.stringify(future));

    const readRec = recorder();
    assert.equal(domain.normalizeMigrationManifest(future, { quarantine: readRec.quarantine }).state, "IDLE");
    assert.equal(readRec.calls.length, 1);
    assert.throws(() => domain.normalizeMigrationManifestForWrite(future), /迁移清单版本不受支持：3/);
    assert.throws(() => domain.normalizeMigrationManifestForWrite({ ...committed, schemaVersion: 1 }), /迁移清单版本不受支持：1/);
    assert.throws(() => domain.normalizeMigrationManifestForWrite({ schemaVersion: 2 }), /迁移清单 migration-manifest 格式损坏，拒绝覆盖/);
    assert.equal(domain.normalizeMigrationManifest({ schemaVersion: 2 }).state, "IDLE");
    assert.equal(domain.normalizeMigrationManifest("not-json").state, "IDLE");
});

test("迁移备份包：未来版本/未知结构 fail-closed，SHA 篡改与过期错误保持原语义", () => {
    const bakText = readFixture("legacy-one-doc.migrated.bak");
    const bak = JSON.parse(bakText);
    const futureText = JSON.stringify({ ...bak, schemaVersion: 3 });
    const rec = recorder();
    const parsed = compat.parseMigrationBackupCompat(futureText, { quarantine: rec.quarantine });
    assert.equal(parsed.ok, false);
    assert.equal(parsed.code, "schema-version-mismatch");
    assert.match(parsed.error, /未来版本 fail-closed/);
    assert.equal(parsed.quarantined, true);
    assert.equal(rec.calls.length, 1);

    const writeRec = recorder();
    assert.throws(
        () => domain.verifyMigrationBackupEnvelope(futureText, bak.createdAt, { quarantine: writeRec.quarantine }),
        /迁移备份包结构或版本损坏，已中止回滚（Fail-Closed）/,
    );
    assert.equal(writeRec.calls.length, 1);
    assert.throws(
        () => domain.verifyMigrationBackupEnvelope({ ...bak, schemaVersion: 1 }, bak.createdAt),
        /迁移备份包结构或版本损坏，已中止回滚（Fail-Closed）/,
    );
    assert.throws(
        () => domain.verifyMigrationBackupEnvelope({ ...bak, payload: { ...bak.payload, people: {} } }, bak.createdAt),
        /迁移备份包 SHA-256 校验失败/,
    );
    assert.throws(
        () => domain.verifyMigrationBackupEnvelope(bakText, bak.expiresAt + 1),
        /该迁移备份已超过 30 天保留期/,
    );
    assert.throws(() => domain.verifyMigrationBackupEnvelope("not-json"), /未找到有效的 30 天迁移备份/);
    assert.throws(() => domain.verifyMigrationBackupEnvelope("null"), /未找到有效的 30 天迁移备份/);
    assert.throws(() => domain.verifyMigrationBackupEnvelope(""), /未找到有效的 30 天迁移备份/);
});

test("迁移包：未来版本/未知存储键/损坏导出时间/未知模块 fail-closed，错误文案保持", () => {
    const legacyText = readFixture("migration-bundle-v1-legacy-6-modules.json");
    const legacy = JSON.parse(legacyText);
    const future = JSON.stringify({ ...legacy, schemaVersion: 2 });
    const rec = recorder();
    const parsed = compat.parseMigrationBundleCompat(future, { quarantine: rec.quarantine });
    assert.equal(parsed.ok, false);
    assert.equal(parsed.code, "schema-version-mismatch");
    assert.match(parsed.error, /未来版本 fail-closed/);
    assert.equal(parsed.quarantined, true);
    assert.equal(rec.calls[0].boundary, "import-file");
    assert.equal(rec.calls[0].source, "lvct-migration-bundle");

    assert.throws(() => migrationBundle.previewMigrationImport(future), /迁移包格式或版本不兼容，拒绝导入/);
    assert.throws(() => migrationBundle.previewMigrationImport(JSON.stringify({ ...legacy, schemaVersion: 0 })), /迁移包格式或版本不兼容，拒绝导入/);
    const { storageKey: _omit, ...withoutStorageKey } = legacy;
    assert.throws(() => migrationBundle.previewMigrationImport(JSON.stringify(withoutStorageKey)), /迁移包格式或版本不兼容，拒绝导入/);
    assert.throws(() => migrationBundle.previewMigrationImport(JSON.stringify({ ...legacy, storageKey: "other" })), /迁移包格式或版本不兼容，拒绝导入/);
    assert.throws(() => migrationBundle.previewMigrationImport(JSON.stringify({ ...legacy, exportedAt: 123 })), /迁移包导出时间字段损坏，拒绝导入/);
    assert.throws(() => migrationBundle.previewMigrationImport("{bad"), /迁移包不是合法 JSON/);
    assert.throws(() => migrationBundle.previewMigrationImport(""), /迁移包不是合法 JSON/);
    assert.throws(
        () => migrationBundle.previewMigrationImport(JSON.stringify({ ...legacy, modules: { ...legacy.modules, rogue: { schemaVersion: 1 } } })),
        /迁移包包含未知模块「rogue」，拒绝导入/,
    );
});

test("互动备份：未来版本 fail-closed，裸库/包络/rawStore 语义保持", () => {
    const bareText = readFixture("interaction-backup-v1-bare.json");
    const bare = JSON.parse(bareText);
    const future = JSON.stringify({ ...bare, schemaVersion: 2 });
    const rec = recorder();
    const parsed = compat.parseInteractionBackupCompat(future, { quarantine: rec.quarantine });
    assert.equal(parsed.ok, false);
    assert.equal(parsed.code, "schema-version-mismatch");
    assert.match(parsed.error, /未来版本 fail-closed/);
    assert.equal(parsed.quarantined, true);
    assert.equal(rec.calls.length, 1);

    const writeRec = recorder();
    assert.throws(
        () => interactionBackup.parseInteractionBackup(future, { quarantine: writeRec.quarantine }),
        /备份格式或版本不兼容/,
    );
    assert.equal(writeRec.calls.length, 1);
    assert.equal(compat.parseInteractionBackupCompat("bad").code, "invalid-json");
    assert.throws(() => interactionBackup.parseInteractionBackup("bad"), /备份不是有效的 JSON 文件/);
    assert.throws(() => interactionBackup.parseInteractionBackup("null"), /备份格式或版本不兼容/);
    assert.equal(interactionBackup.parseInteractionBackup(JSON.stringify({ ...bare, rawStore: "" })).events.length, 0);
    assert.throws(
        () => interactionBackup.parseInteractionBackup(JSON.stringify({ ...bare, rawStore: { ...bare, schemaVersion: 99 } })),
    );
});

test("DR 包：v2 可读，未来版本 fail-closed 且与 kit verify 一致", () => {
    const drText = readFixture("dr-bundle-v2.json");
    const dr = JSON.parse(drText);
    const future = JSON.stringify({ ...dr, schemaVersion: 3 });
    const rec = recorder();
    const parsed = compat.parseDrBundleCompat(future, { quarantine: rec.quarantine });
    assert.equal(parsed.ok, false);
    assert.equal(parsed.code, "schema-version-mismatch");
    assert.match(parsed.error, /未来版本 fail-closed/);
    assert.equal(parsed.quarantined, true);
    assert.equal(rec.calls[0].source, "xiaolv-dr-bundle-v2.json");
    assert.throws(() => migrationDr.verifyDrBundleV2(future), /Unsupported schemaVersion/);
    assert.throws(() => migrationDr.verifyDrBundleV2(JSON.stringify({ ...dr, schemaVersion: 1 })), /Unsupported schemaVersion/);
    const v1 = compat.parseDrBundleCompat(JSON.stringify({ ...dr, schemaVersion: 1 }));
    assert.equal(v1.ok, false);
    assert.equal(v1.code, "schema-version-mismatch");
});

test("串行版本链：compatVersions + buildSerialMigrator 逐级升版，断链/迁移失败 fail-closed 并隔离", () => {
    const v3Schema: LvSchema = {
        type: "object",
        required: ["schemaVersion", "state", "addedInV2", "addedInV3"],
        properties: {
            schemaVersion: { type: "literal", value: 3 },
            state: { type: "string" },
            addedInV2: { type: "boolean" },
            addedInV3: { type: "boolean" },
        },
        additionalProperties: false,
    };
    const steps: number[] = [];
    const migrate = compat.buildSerialMigrator({
        1: (value) => { steps.push(1); return { ...value, addedInV2: true }; },
        2: (value) => { steps.push(2); return { ...value, addedInV3: true }; },
    });
    const input = JSON.stringify({ schemaVersion: 1, state: "IDLE" });
    const migrated = compat.parseMigrationManifestCompat(input, { expectedSchemaVersion: 3, compatVersions: [1, 2], migrate, schema: v3Schema });
    assert.equal(migrated.ok, true);
    assert.deepEqual(steps, [1, 2]);
    assert.deepEqual(migrated.value, { schemaVersion: 3, state: "IDLE", addedInV2: true, addedInV3: true });

    const brokenRec = recorder();
    const broken = compat.parseMigrationManifestCompat(input, {
        expectedSchemaVersion: 3,
        compatVersions: [1],
        migrate,
        schema: v3Schema,
        quarantine: brokenRec.quarantine,
    });
    assert.equal(broken.ok, false);
    assert.equal(broken.code, "schema-version-mismatch");
    assert.match(broken.error, /兼容链在 v2 中断/);
    assert.equal(broken.quarantined, true);
    assert.equal(broken.quarantinePath, "quarantine/migration-manifest.json-schema-version-mismatch.json");

    const failedRec = recorder();
    const v2Schema: LvSchema = {
        type: "object",
        required: ["schemaVersion", "state", "addedInV2"],
        properties: {
            schemaVersion: { type: "literal", value: 2 },
            state: { type: "string" },
            addedInV2: { type: "boolean" },
        },
        additionalProperties: false,
    };
    const failed = compat.parseMigrationManifestCompat(input, {
        expectedSchemaVersion: 2,
        compatVersions: [1],
        migrate: () => { throw new Error("boom"); },
        schema: v2Schema,
        quarantine: failedRec.quarantine,
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.code, "schema-migration-failed");
    assert.match(failed.error, /迁移失败：boom/);
    assert.equal(failed.quarantined, true);
    assert.equal(failedRec.calls[0].code, "schema-migration-failed");

    const missing = compat.parseMigrationManifestCompat(input, {
        expectedSchemaVersion: 2,
        compatVersions: [1],
        migrate: compat.buildSerialMigrator({}),
        schema: v2Schema,
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, "schema-migration-failed");
    assert.match(missing.error, /no compat migration registered from v1/);
});
