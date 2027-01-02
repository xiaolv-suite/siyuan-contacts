/**
 * T-P0-12 导入/渲染链路安全加固回归测试（对齐思源 v3.9.2-beta.1 公告）：
 * - business-card：主题/方向运行时白名单，SVG 不接受任意属性/id 注入；
 * - CSV / vCard / JSON 备份：体积、行数、列数、字段长度、卡片数、JSON 嵌套深度上限；
 * - doc-section：导入文本写回人物文档前打断 {{...}} JS 查询嵌入并转义内联 HTML；
 *   合法业务 SQL 嵌入仍保留且人物 ID 走白名单校验。
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
    CARD_ORIENTATIONS,
    CARD_THEMES,
    generateBusinessCardSvg,
    normalizeCardOrientation,
    normalizeCardTheme,
} from "../src/domain/business-card.ts";
import { parseCsvContacts, parseCsvRows } from "../src/domain/csv-contacts.ts";
import { parseFollowUpBackup } from "../src/domain/followup-backup.ts";
import { parseInteractionBackup } from "../src/domain/interaction-backup.ts";
import { parseInteractionBackupCompat, parseMigrationBundleCompat } from "../src/domain/compat-read-gate.ts";
import { parseVcfForImport } from "../src/domain/vcard.ts";
import {
    IMPORT_CSV_MAX_CHARS,
    IMPORT_CSV_MAX_COLUMNS,
    IMPORT_CSV_MAX_FIELD_CHARS,
    IMPORT_CSV_MAX_ROWS,
    IMPORT_JSON_MAX_CHARS,
    IMPORT_JSON_MAX_DEPTH,
    IMPORT_VCARD_MAX_CARDS,
    IMPORT_VCARD_MAX_CHARS,
    importJsonSafe,
} from "../src/domain/import-guards.ts";
import {
    anniversariesSectionMarkdown,
    exchangesSectionMarkdown,
    followupsSectionMarkdown,
    interactionSectionMarkdown,
    interactionSqlEmbedSectionMarkdown,
    profileSectionMarkdown,
} from "../src/domain/doc-section.ts";
import type { ContactSummary } from "../src/domain/person.ts";

function person(overrides: Partial<ContactSummary> = {}): ContactSummary {
    return {
        docId: "20260927000000-person1",
        itemId: "item-1",
        name: "张三",
        phone: "13800000000",
        email: "zhang@example.com",
        wechat: "zhang_wx",
        website: "",
        birthday: "1990-01-01",
        isLunar: false,
        group: "同事",
        tags: [],
        relatedItemIds: [],
        ...overrides,
    };
}

test("T-P0-12 business-card：主题/方向运行时白名单，任意值回落默认且不进入 SVG 属性或 id", () => {
    assert.deepEqual(CARD_THEMES, ["brand", "minimal", "dark"]);
    assert.deepEqual(CARD_ORIENTATIONS, ["horizontal", "vertical"]);
    assert.equal(normalizeCardTheme('brand" onload="alert(1)'), "brand");
    assert.equal(normalizeCardTheme("unknown"), "brand");
    assert.equal(normalizeCardTheme(null), "brand");
    assert.equal(normalizeCardTheme("dark"), "dark");
    assert.equal(normalizeCardOrientation('vertical" onload="x'), "horizontal");
    assert.equal(normalizeCardOrientation("vertical"), "vertical");

    const svg = generateBusinessCardSvg({
        person: person({ name: '<img src=x onerror="alert(1)">', tags: ['<script>alert(1)</script>'] }),
        theme: 'brand" onload="alert(1)' as never,
        orientation: 'vertical"><script>alert(1)</script>' as never,
    });
    assert.ok(svg.includes('viewBox="0 0 600 380"'), "非法方向回落横版");
    assert.ok(svg.includes('fill="url(#avatarGrad--brand)"'));
    assert.ok(!svg.includes("onload"));
    assert.ok(!svg.includes("<script>"));
    assert.ok(!svg.includes("<img"));
    assert.ok(svg.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
});

test("T-P0-12 CSV：体积、行数、列数、单元格长度超限一律拒绝", () => {
    assert.throws(() => parseCsvRows("a".repeat(IMPORT_CSV_MAX_CHARS + 1)), /超限/);
    const tooManyColumns = Array.from({ length: IMPORT_CSV_MAX_COLUMNS + 1 }, () => "x").join(",");
    assert.throws(() => parseCsvRows(`姓名,${tooManyColumns}`), /超限/);
    const longField = "x".repeat(IMPORT_CSV_MAX_FIELD_CHARS + 1);
    assert.throws(() => parseCsvRows(`姓名\n${longField}`), /超限/);
    const rows = ["姓名,电话"];
    for (let i = 0; i <= IMPORT_CSV_MAX_ROWS; i++) rows.push(`联系人${i},1380000${i}`);
    assert.throws(() => parseCsvContacts(rows.join("\n")), /超限/);
});

test("T-P0-12 vCard：体积上限与卡片数上限拒绝，不再无界展开", () => {
    assert.throws(() => parseVcfForImport("x".repeat(IMPORT_VCARD_MAX_CHARS + 1)), /超限/);
    const card = "BEGIN:VCARD\nVERSION:3.0\nFN:张三\nTEL:13800000000\nEND:VCARD\n";
    assert.ok(parseVcfForImport(card).length === 1, "合法单卡仍可导入");
    const many = card.repeat(IMPORT_VCARD_MAX_CARDS + 1);
    assert.throws(() => parseVcfForImport(many), /超限/);
});

test("T-P0-12 跟进备份：超大或超深 JSON 在 parse 前拒绝；合法备份与原有错误文案保持不变", () => {
    assert.throws(() => parseFollowUpBackup(" ".repeat(IMPORT_JSON_MAX_CHARS + 1)), /超限/);
    const deep = "[".repeat(IMPORT_JSON_MAX_DEPTH + 1) + "]".repeat(IMPORT_JSON_MAX_DEPTH + 1);
    assert.throws(() => parseFollowUpBackup(deep), /超限/);
    const deepStore = JSON.stringify({ schemaVersion: 1, rawStore: deep });
    assert.throws(() => parseFollowUpBackup(deepStore), /超限/);
    assert.throws(() => parseFollowUpBackup("not json"), /备份文件不是有效的 JSON/);

    const ok = parseFollowUpBackup(JSON.stringify({ schemaVersion: 1, items: [] }));
    assert.deepEqual(ok, []);
    const deepText = "[".repeat(IMPORT_JSON_MAX_DEPTH + 1) + "]".repeat(IMPORT_JSON_MAX_DEPTH + 1);
    assert.equal(importJsonSafe(deepText), false);
    assert.equal(importJsonSafe('{"a":"' + "[".repeat(100) + '"}'), true, "字符串内括号不计入深度");
    assert.equal(importJsonSafe('{"a":' + "[".repeat(IMPORT_JSON_MAX_DEPTH - 1) + "]".repeat(IMPORT_JSON_MAX_DEPTH - 1) + "}"), true);
});

test("T-P0-12 互动备份与迁移包：超大/超深 JSON 经兼容读门禁 fail-closed", () => {
    const huge = '{"schemaVersion":1,"events":[]}' + " ".repeat(IMPORT_JSON_MAX_CHARS);
    const hugeCompat = parseInteractionBackupCompat(huge);
    assert.equal(hugeCompat.ok, false);
    assert.equal(hugeCompat.code, "invalid-json");
    assert.match(String(hugeCompat.error), /超限/);
    assert.throws(() => parseInteractionBackup(huge), /备份不是有效的 JSON 文件/);

    const deep = '{"schemaVersion":1,"events":' + "[".repeat(IMPORT_JSON_MAX_DEPTH + 2) + "]".repeat(IMPORT_JSON_MAX_DEPTH + 2) + "}";
    const deepCompat = parseInteractionBackupCompat(deep);
    assert.equal(deepCompat.ok, false);
    assert.match(String(deepCompat.error), /超限/);

    const bundle = parseMigrationBundleCompat(deep);
    assert.equal(bundle.ok, false);
    assert.match(String(bundle.error), /超限/);

    const valid = parseInteractionBackupCompat('{"schemaVersion":1,"events":[],"tombstones":[]}');
    assert.equal(valid.ok, true, "正常小体积备份仍可兼容读");
});

test("T-P0-12 doc-section：恶意人物 ID 不生成 SQL 嵌入，合法业务 SQL 嵌入保留", () => {
    const bad = "20260927000000-abcde01' OR 1=1 --}}";
    assert.equal(interactionSqlEmbedSectionMarkdown(bad), "");
    assert.equal(interactionSqlEmbedSectionMarkdown("{{//!js fetch('https://evil')}}"), "");
    const good = interactionSqlEmbedSectionMarkdown("20260927000000-abcde01");
    assert.ok(good.includes("{{SELECT * FROM blocks"));
    assert.ok(good.includes("LIMIT 64}}"));
    assert.equal((good.match(/\{\{/g) ?? []).length, 1);
});

test("T-P0-12 doc-section：导入字段/跟进/往来/人情/纪念日写回人物文档前净化嵌入与内联 HTML", () => {
    const evil = '{{//!js fetch("https://evil")}}<img src=x onerror=alert(1)><script>x</script>';
    const profile = profileSectionMarkdown(person({
        name: evil,
        phone: evil,
        email: evil,
        group: evil,
        tags: [evil],
        profile: { work: evil, education: evil, family: evil, relationship: evil } as ContactSummary["profile"],
    }));
    assert.ok(!profile.includes("{{"));
    assert.ok(!profile.includes("}}"));
    assert.ok(!profile.includes("<img"));
    assert.ok(!profile.includes("<script"));
    assert.ok(profile.includes("&lt;img"));

    const followup = followupsSectionMarkdown([
        { id: "fu-1", personDocId: "20260927000000-person1", title: evil, dueDate: "2026-10-01", status: "open", createdAt: 1, updatedAt: 1 },
    ], "20260927000000-person1", "张三");
    assert.ok(!followup.includes("{{"));
    assert.ok(!followup.includes("<img"));

    const interaction = interactionSectionMarkdown([
        { id: "ev-1", personDocId: "20260927000000-person1", localDate: "2026-10-01", type: "call", source: "manual", note: `${evil}\n第二行` },
        { id: "ev-2", personDocId: "20260927000000-person1", localDate: "2026-10-01", type: "call", source: "manual", note: "恶意跳转", externalRef: "block:javascript:alert(1)" },
    ] as never);
    assert.ok(!interaction.includes("{{"));
    assert.ok(!interaction.includes("<img"));
    assert.ok(!interaction.includes("javascript:alert"));
    assert.ok(interaction.includes("<br />"), "受控换行标记保留");

    const exchange = exchangesSectionMarkdown([
        { id: "ex-1", direction: "receivable", description: evil, amount: 100, currency: "<b>¥</b>", status: "open", occurredOn: "2026-10-01" },
    ] as never);
    assert.ok(!exchange.includes("{{"));
    assert.ok(!exchange.includes("<b>"));

    const anniversary = anniversariesSectionMarkdown([
        { id: "an-1", title: evil, date: "2026-10-01", isLunar: false },
    ] as never);
    assert.ok(!anniversary.includes("{{"));
    assert.ok(!anniversary.includes("<img"));
});
