// T-W3-03 尾项：小驴人脉确定性打包接线守卫（release/preflight/repro:audit）与 mtime 复核。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveReleaseZipMtime, packDeterministicZip } from "../scripts/deterministic-zip.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const packageJson = JSON.parse(read("package.json"));

test("T-W3-03 contacts: resolver 保持 SOURCE_DATE_EPOCH 优先与 CalVer lastDay 单调公式", () => {
    assert.equal(resolveReleaseZipMtime("2026.12.31", "").toISOString(), "2026-12-31T12:00:00.000Z");
    assert.equal(resolveReleaseZipMtime("2026.12.61", "").toISOString(), "2026-12-31T12:01:00.000Z");
    assert.equal(resolveReleaseZipMtime("2026.12.100", "").toISOString(), "2026-12-31T12:02:18.000Z");
    assert.equal(resolveReleaseZipMtime("2026.12.61", "1700000000").toISOString(), "2023-11-14T22:13:20.000Z");
});

test("T-W3-03 contacts: release zip-from-dist false；preflight 不用 Info-ZIP 覆盖 package.zip", () => {
    const release = read(".github/workflows/release.yml");
    assert.match(release, /zip-from-dist:\s*false/);
    assert.doesNotMatch(release, /zip-from-dist:\s*true/);
    const preflight = read(".github/workflows/linux-zip-preflight.yml");
    assert.doesNotMatch(preflight, /\bzip\s+-r\b/);
    assert.match(preflight, /pnpm build/);
    const vite = read("vite.config.ts");
    assert.match(vite, /resolveReleaseZipMtime\(pluginManifest\.version,\s*env\.SOURCE_DATE_EPOCH\)/);
    assert.match(vite, /deterministicZipPack\(\{[\s\S]*date:\s*releaseZipMtime/);
});

test("T-W3-03 contacts: repro:audit 双构建审计脚本已接入 package.json 与 CI post-test", () => {
    assert.equal(packageJson.scripts["repro:audit"], "node scripts/reproducible-build-audit.cjs");
    const script = read("scripts/reproducible-build-audit.cjs");
    assert.match(script, /for \(let round = 1; round <= 2; round \+= 1\)/);
    assert.ok(script.includes("dist/index.js"));
    assert.ok(script.includes("dist/index.css"));
    assert.ok(script.includes("package.zip"));
    assert.match(script, /createHash\(['"]sha256['"]\)/);
    const ci = read(".github/workflows/ci.yml");
    assert.match(ci, /post-test-commands:[\s\S]*pnpm run repro:audit/);
});

test("T-W3-03 contacts: packDeterministicZip 双次打包（改源文件 mtime）SHA 一致", async () => {
    const os = await import("node:os");
    const { createHash } = await import("node:crypto");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lv-contacts-det-"));
    const src = path.join(dir, "src");
    const out = path.join(dir, "out");
    fs.mkdirSync(path.join(src, "i18n"), { recursive: true });
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(src, "index.js"), "console.log('contacts');\n".repeat(40));
    fs.writeFileSync(path.join(src, "plugin.json"), JSON.stringify({ name: "siyuan-contacts", version: "2026.12.71" }));
    fs.writeFileSync(path.join(src, "i18n", "zh_CN.json"), JSON.stringify({ a: "人脉".repeat(30) }));
    const date = resolveReleaseZipMtime("2026.12.61", "");
    await packDeterministicZip({ inDir: src, outDir: out, outFileName: "p1.zip", date });
    const future = new Date(Date.now() + 120000);
    fs.utimesSync(path.join(src, "index.js"), future, future);
    fs.utimesSync(path.join(out, "p1.zip"), future, future);
    await packDeterministicZip({ inDir: src, outDir: out, outFileName: "p2.zip", date });
    const sha1 = createHash("sha256").update(fs.readFileSync(path.join(out, "p1.zip"))).digest("hex");
    const sha2 = createHash("sha256").update(fs.readFileSync(path.join(out, "p2.zip"))).digest("hex");
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(sha1, sha2, "修改源文件/输出 zip 的 mtime 后确定性打包仍必须同 SHA");
});
