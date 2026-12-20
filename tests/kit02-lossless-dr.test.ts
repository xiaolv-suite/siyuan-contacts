import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import {
    exportDrBundleV2,
    restoreDrBundleV2,
    sanitizeValueForDr,
    scanForPlaintextSecrets,
    verifyDrBundleV2,
    type SiyuanMigrationTransport,
} from "../src/libs/core/lv-migration-dr.ts";
import { sanitizeSnapshotForVault } from "../src/domain/snapshot-vault.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function makeTransport() {
    const files = new Map<string, string>();
    const transport = {
        async getFileText(filePath: string): Promise<string> {
            const found = files.get(filePath);
            return found === undefined ? JSON.stringify({ code: 404 }) : found;
        },
        async putFile(filePath: string, contentString: string): Promise<unknown> {
            files.set(filePath, contentString);
            return { ok: true };
        },
        async sql(): Promise<Array<Record<string, unknown>>> {
            return [];
        },
        async appendBlock(): Promise<unknown> {
            return null;
        },
        async deleteBlock(): Promise<unknown> {
            return null;
        },
        async getBlockDOM(): Promise<null> {
            return null;
        },
        async batchSetBlockAttrs(): Promise<unknown> {
            return null;
        },
    };
    return { transport: transport as unknown as SiyuanMigrationTransport, files };
}

const ORDINARY_USER_DATA = {
    note: "task-list-template / risk-assessment-2025 / sk-live1234567890 / Bearer abcdef123456 / ghp_1234567890abcdef",
    apiKey: "user-api-key-field-value",
    token: "ghp_1234567890abcdef",
    secret: "secret field text from user data",
    credential: "credential field text",
    password: "password hint text",
    webhookUrl: "https://example.com/hook",
    key: "user key value",
    tokenCount: 42,
    nested: {
        label: "正常标签",
        secretNote: "task-list-template",
        key: "inner-key-value",
        list: ["risk-assessment-2025", "sk-proj-abc1234567890"],
    },
};

test("KIT-02：sanitizeValueForDr / sanitizeSnapshotForVault 无损保留普通文本与字段名", () => {
    const drResult = sanitizeValueForDr(ORDINARY_USER_DATA) as Record<string, unknown>;
    assert.deepEqual(drResult, ORDINARY_USER_DATA);
    assert.equal(JSON.stringify(drResult), JSON.stringify(ORDINARY_USER_DATA));
    assert.equal(drResult.apiKey, "user-api-key-field-value");
    assert.equal(drResult.token, "ghp_1234567890abcdef");
    assert.equal(drResult.credential, "credential field text");
    assert.equal(drResult.password, "password hint text");
    assert.equal(drResult.webhookUrl, "https://example.com/hook");
    assert.ok(!JSON.stringify(drResult).includes("[REDACTED_SECRET]"));

    const vaultResult = sanitizeSnapshotForVault(ORDINARY_USER_DATA) as Record<string, unknown>;
    assert.deepEqual(vaultResult, ORDINARY_USER_DATA);
    assert.equal(JSON.stringify(vaultResult), JSON.stringify(ORDINARY_USER_DATA));
    assert.ok(!JSON.stringify(vaultResult).includes("[REDACTED_SECRET]"));

    // 诊断扫描器不再把普通复合词误判为密钥
    assert.deepEqual(scanForPlaintextSecrets(JSON.stringify({ note: "task-list-template risk-assessment-2025" })), []);
    // 仍能识别独立成词的疑似真实 Key（仅诊断，不参与导出删改/阻断）
    assert.deepEqual(scanForPlaintextSecrets(JSON.stringify({ note: "key is sk-live1234567890" })), ["sk-live1234567890"]);
});

test("KIT-02：exportDrBundleV2 → verify → restoreDrBundleV2 无损往返且明确密钥槽位仅作重绑提示", async () => {
    const { transport, files } = makeTransport();
    const storagePrefix = "/data/storage/petal/siyuan-contacts";
    const configuredSecretSlots = ["lv_ai_secret_tier2_apikey", "lv_ai_shared_config"];
    const plugins = { "siyuan-contacts": ORDINARY_USER_DATA };

    const { bundle, bundleJson } = await exportDrBundleV2(transport, {
        storagePrefix,
        configuredSecretSlots,
        plugins,
        refIds: ["doc-b", "doc-a"],
        nowIso: "2026-12-20T00:00:00.000Z",
    });

    assert.deepEqual(bundle.plugins["siyuan-contacts"], ORDINARY_USER_DATA);
    assert.equal(JSON.stringify(bundle.plugins["siyuan-contacts"]), JSON.stringify(ORDINARY_USER_DATA));
    assert.deepEqual(bundle.configuredSecretSlots, configuredSecretSlots);
    assert.ok(!bundleJson.includes("[REDACTED_SECRET]"));
    assert.ok(bundleJson.includes("task-list-template"));
    assert.ok(bundleJson.includes("risk-assessment-2025"));
    assert.ok(bundleJson.includes("sk-live1234567890"));

    const verified = verifyDrBundleV2(bundleJson);
    assert.deepEqual(verified.plugins["siyuan-contacts"], ORDINARY_USER_DATA);
    assert.deepEqual(verified.configuredSecretSlots, configuredSecretSlots);

    const restored = await restoreDrBundleV2(transport, bundleJson, {
        storagePrefix,
        currentPluginsState: {},
        nowTs: 1766188800000,
    });
    assert.equal(restored.restored, true);
    assert.equal(restored.status, "completed");
    assert.deepEqual(restored.restoredPlugins, ["siyuan-contacts"]);
    assert.deepEqual(restored.secretSlotsToRebind, configuredSecretSlots);

    const restoredRaw = files.get(`${storagePrefix}/restored-siyuan-contacts.json`);
    assert.ok(restoredRaw, "restore 应写出 restored-<plugin>.json 且无损字节");
    const restoredObj = JSON.parse(restoredRaw) as Record<string, unknown>;
    assert.deepEqual(restoredObj, ORDINARY_USER_DATA);
    assert.equal(JSON.stringify(restoredObj), JSON.stringify(ORDINARY_USER_DATA));
    assert.ok(!restoredRaw.includes("[REDACTED_SECRET]"));
});

test("KIT-02：public/lv-kit-vault.js 快照脱敏函数改为无损，快照路径不再被启发式明文扫描阻断", async () => {
    const vaultFile = path.join(ROOT, "public", "lv-kit-vault.js");
    const g = globalThis as unknown as { __LV_KIT_CHUNKS__?: Record<string, { init: (opts: Record<string, unknown>) => Record<string, unknown> }> };
    await import(pathToFileURL(vaultFile).href);
    const chunk = g.__LV_KIT_CHUNKS__?.["lv-kit-vault"];
    assert.ok(chunk && typeof chunk.init === "function", "lv-kit-vault chunk 应可初始化");
    const vault = chunk.init({}) as {
        sanitizeValueForVault: (value: unknown) => unknown;
        scanVaultForPlaintextSecrets: (raw: string) => string[];
    };
    const out = vault.sanitizeValueForVault(ORDINARY_USER_DATA) as Record<string, unknown>;
    assert.deepEqual(out, ORDINARY_USER_DATA);
    assert.equal(JSON.stringify(out), JSON.stringify(ORDINARY_USER_DATA));
    assert.deepEqual(vault.scanVaultForPlaintextSecrets(JSON.stringify({ note: "task-list-template risk-assessment-2025" })), []);

    const source = fs.readFileSync(vaultFile, "utf8");
    assert.ok(!source.includes("[REDACTED_SECRET]"), "vault chunk 不应再有有损脱敏替换");
    assert.ok(!source.includes('reason:"plaintext_secret_detected"'), "自动快照流程不应再以启发式明文模式阻断");
});
