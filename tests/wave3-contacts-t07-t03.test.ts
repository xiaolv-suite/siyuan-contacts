/**
 * Wave 3 (T-W3-07 + T-W3-03) 综合回归测试：
 * 1) PersonDetail.svelte 子视图拆解 + AbortController 请求作用域防跨人/并发竞态；
 * 2) src/index.scss 去重瘦身 (>25%) + !important 只降不升棘轮验证；
 * 3) vCard rawExt 扩展属性往返保真（含 IAL 持久化/回读与安全防注入）+ ICS RFC 5545 VALARM；
 * 4) MCP 受控写入 confirmToken / PendingBaseline / rollbackToken 跨内核重启持久化恢复；
 * 5) MiniRelationRadar 无障碍 aria-label 与移动端 ≥12px 可读视图；
 * 6) T-W3-03 确定性 zip 打包（SOURCE_DATE_EPOCH / CalVer 12:00Z / 禁用 1980 纪元 / 双次构建逐字节一致）。
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as sass from "sass";

import { createKeyedRequestScope, createRequestScope } from "../src/domain/request-scope.ts";
import {
    buildVCardContactFromSummary,
    parseVcf,
    parseVcfForImport,
    parseVcfRawExtAttr,
    sanitizeVcfRawExtLines,
    serializeVcf,
    serializeVcfRawExtAttr,
    VCARD_RAW_EXT_ATTR,
} from "../src/domain/vcard.ts";
import {
    buildContactEventsForIcs,
    buildIcsValarmLines,
    normalizeIcsAlarmDays,
    serializeIcsCalendar,
    serializePersonAnniversariesToIcs,
} from "../src/domain/ical-export.ts";
import {
    MCP_WRITE_BACKUP_FILE,
    MCP_WRITE_STATE_FILE,
    normalizeMcpBackups,
} from "../src/domain/mcp-write.ts";
import { createLvContactsWriteRuntime } from "../src/kernel-contacts-write.ts";
import { createKernelReadonlyTransport, type KernelReadonlyApiLike } from "../src/api/kernel-readonly.ts";
import { createKernelWriteTransport } from "../src/api/kernel-write.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import {
    packDeterministicZip,
    resolveDeterministicBuildId,
    resolveReleaseZipMtime,
} from "../scripts/deterministic-zip.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

/* ============================== 1. PersonDetail 拆分与 AbortController ============================== */

test("T-W3-07(1): RequestScope 使用真实 AbortController 取消过期异步请求并隔离键域", () => {
    const scope = createRequestScope();
    const t1 = scope.next();
    assert.equal(t1.isCurrent(), true);
    assert.equal(t1.signal.aborted, false);

    const t2 = scope.next();
    assert.equal(t1.isCurrent(), false);
    assert.equal(t1.signal.aborted, true, "新请求必须立即中止前序 AbortSignal");
    assert.equal(t2.isCurrent(), true);
    assert.equal(t2.signal.aborted, false);

    scope.abort();
    assert.equal(t2.isCurrent(), false);
    assert.equal(t2.signal.aborted, true);

    const keyed = createKeyedRequestScope();
    const kInsights1 = keyed.next("insights");
    const kChannels1 = keyed.next("channels");
    assert.equal(kInsights1.isCurrent(), true);
    assert.equal(kChannels1.isCurrent(), true);

    const kInsights2 = keyed.next("insights");
    assert.equal(kInsights1.signal.aborted, true);
    assert.equal(kChannels1.signal.aborted, false, "其他加载域不受影响");
    assert.equal(kInsights2.isCurrent(), true);

    keyed.abortAll();
    assert.equal(kInsights2.signal.aborted, true);
    assert.equal(kChannels1.signal.aborted, true);
    assert.equal(kInsights2.isCurrent(), false);
    assert.equal(kChannels1.isCurrent(), false);
});

test("T-W3-07(1): PersonDetail.svelte 已拆出 8 个独立子视图并全量接入 AbortController 作用域", () => {
    const detail = read("src/components/people/PersonDetail.svelte");
    const lines = detail.split("\n").length;
    assert.ok(lines < 8000, `PersonDetail.svelte 应较 8,658 行显著瘦身，实际 ${lines} 行`);
    assert.match(detail, /createKeyedRequestScope/);
    assert.match(detail, /detailRequestScopes\.abortAll\(\)/);
    for (const sub of [
        "PersonGiftsSection.svelte",
        "PersonTopicsSection.svelte",
        "PersonAnniversariesSection.svelte",
        "PersonProjectsSection.svelte",
        "PersonFollowUpsSection.svelte",
        "PersonDeleteConfirmDialog.svelte",
        "PersonBacklinksSection.svelte",
        "PersonCardViewerModal.svelte",
    ]) {
        assert.ok(fs.existsSync(path.join(ROOT, "src/components/people/detail", sub)), `缺少拆分子视图 ${sub}`);
        assert.ok(detail.includes(sub.replace(/\.svelte$/, "")), `PersonDetail.svelte 必须使用 ${sub}`);
    }
});

/* ============================== 2. src/index.scss 瘦身 >25% + !important 棘轮 ============================== */

test("T-W3-07(2): src/index.scss 体积较 548,202 B 下降 >25%，!important 严格只降不升且编译纯净", () => {
    const BASELINE_BYTES = 548_202;
    const BASELINE_INDEX_IMPORTANT = 549;
    const BASELINE_NONKIT_SRC_IMPORTANT = 696;

    const indexPath = path.join(ROOT, "src/index.scss");
    const raw = fs.readFileSync(indexPath, "utf8");
    const bytes = Buffer.byteLength(raw, "utf8");
    const ratio = (BASELINE_BYTES - bytes) / BASELINE_BYTES;
    assert.ok(ratio > 0.25, `src/index.scss 瘦身幅度必须 >25%，实际 ${(ratio * 100).toFixed(2)}%（${bytes} B）`);

    const indexImps = (raw.match(/!important/gi) ?? []).length;
    assert.ok(indexImps < BASELINE_INDEX_IMPORTANT, `src/index.scss !important 必须低于基线 ${BASELINE_INDEX_IMPORTANT}，实际 ${indexImps}`);

    // 复核全 src/**（扣共享 lv-notice-kit.ts）!important 不得高于 696
    const exts = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".svelte", ".css", ".scss", ".less", ".html", ".vue"]);
    let nonKitImps = 0;
    const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (exts.has(path.extname(entry.name).toLowerCase())) {
                const rel = path.relative(path.join(ROOT, "src"), full).replace(/\\/g, "/");
                if (rel === "libs/lv-notice-kit.ts") continue;
                const text = fs.readFileSync(full, "utf8");
                nonKitImps += (text.match(/!important/gi) ?? []).length;
            }
        }
    };
    walk(path.join(ROOT, "src"));
    assert.ok(nonKitImps <= BASELINE_NONKIT_SRC_IMPORTANT, `非 kit src/** !important 不得高于 ${BASELINE_NONKIT_SRC_IMPORTANT}，实际 ${nonKitImps}`);

    const compiled = sass.compile(indexPath, { style: "compressed" }).css;
    assert.equal((compiled.match(/:has\(/g) ?? []).length, 0, "编译后 0 条 :has(");
    assert.equal((compiled.match(/(?:^|[,}\s]):root\b/g) ?? []).length, 0, "编译后 0 条 :root");
});

/* ============================== 3. vCard rawExt 保真 + ICS VALARM ============================== */

test("T-W3-07(3a): vCard parse → serialize → parse 往返保留未映射 rawExt，拒绝边界注入与超大二进制 PHOTO", () => {
    const bigPhoto = "A".repeat(1200);
    const vcf = [
        "BEGIN:VCARD",
        "VERSION:3.0",
        "FN:测试外联",
        "TEL;TYPE=CELL:13800138000",
        "X-CRM-ID:crm-9527",
        "X-SOCIALPROFILE;TYPE=linkedin:https://linkedin.example/in/demo",
        "ROLE:投资合伙人",
        `PHOTO;ENCODING=B;TYPE=JPEG:${bigPhoto}`,
        "END:VCARD",
    ].join("\r\n");

    for (const parse of [parseVcf, parseVcfForImport]) {
        const [contact] = parse(vcf);
        assert.ok(contact);
        assert.deepEqual(contact.rawExt, [
            "X-CRM-ID:crm-9527",
            "X-SOCIALPROFILE;TYPE=linkedin:https://linkedin.example/in/demo",
            "ROLE:投资合伙人",
        ]);
        const exported = serializeVcf([contact]);
        assert.ok(exported.includes("X-CRM-ID:crm-9527\r\n"));
        assert.ok(exported.includes("X-SOCIALPROFILE;TYPE=linkedin:https://linkedin.example/in/demo\r\n"));
        assert.ok(exported.includes("ROLE:投资合伙人\r\n"));
        assert.ok(!exported.includes("PHOTO;ENCODING=B"), "超大二进制 PHOTO 不进入 rawExt");

        const [reparsed] = parseVcf(exported);
        assert.deepEqual(reparsed.rawExt, contact.rawExt);
    }

    // 注入与脏数据防线
    const cleaned = sanitizeVcfRawExtLines([
        "BEGIN:VCARD",
        "END:VCARD",
        "VERSION:4.0",
        "X-BAD:line1\r\nEND:VCARD\r\nBEGIN:VCARD",
        "X-GOOD:ok",
        "PHOTO;BASE64:abcd",
    ]);
    assert.deepEqual(cleaned, ["X-GOOD:ok"]);

    // IAL 序列化 / 反序列化 / services 接线 / buildVCardContactFromSummary 端到端保真
    const encoded = serializeVcfRawExtAttr(["X-CRM-ID:crm-9527", "ROLE:投资合伙人"]);
    assert.deepEqual(parseVcfRawExtAttr(encoded), ["X-CRM-ID:crm-9527", "ROLE:投资合伙人"]);
    const vcardService = read("src/services/vcard.ts");
    assert.match(vcardService, /serializeVcfRawExtAttr\(contact\.rawExt\)/);
    assert.match(vcardService, /attrs\[VCARD_RAW_EXT_ATTR\]/);
    const rosterService = read("src/services/roster.ts");
    assert.match(rosterService, /parseVcfRawExtAttr/);
    assert.match(rosterService, /VCARD_RAW_EXT_ATTR/);

    const summary: ContactSummary = {
        docId: "20261229000001-rawext1",
        itemId: "item-raw-1",
        name: "测试外联",
        phone: "13800138000",
        email: "",
        wechat: "",
        website: "",
        birthday: "",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds: [],
        vcardRawExt: parseVcfRawExtAttr(encoded),
    };
    const vcfOut = serializeVcf([buildVCardContactFromSummary(summary)]);
    assert.ok(vcfOut.includes("X-CRM-ID:crm-9527\r\n"));
    assert.ok(vcfOut.includes("ROLE:投资合伙人\r\n"));
});

test("T-W3-07(3b): ICS 导出生成 RFC 5545 VALARM（支持提前天数、当天 09:00、多档偏移与禁用）且每行 ≤75 字节", () => {
    assert.deepEqual(normalizeIcsAlarmDays({ alarmDaysBefore: 3 }), [3]);
    assert.deepEqual(normalizeIcsAlarmDays({ alarmDaysBefore: 0 }), [0]);
    assert.deepEqual(normalizeIcsAlarmDays({ alarmDaysBefore: -1 }), []);
    assert.deepEqual(normalizeIcsAlarmDays({ alarmOffsets: [1, 7, 1, -2] }), [7, 1]);
    assert.deepEqual(buildIcsValarmLines("测试提醒", 0), [
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "DESCRIPTION:测试提醒",
        "TRIGGER;RELATED=START:PT9H",
        "END:VALARM",
    ]);

    const person: ContactSummary = {
        docId: "20261229000002-ics0001",
        itemId: "item-ics-1",
        name: "王小明",
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "1992-06-15",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds: [],
    };
    const annivs = [
        {
            id: "anniv-1",
            personDocId: person.docId,
            title: "合作签约周年纪念日超长标题用于验证七十五字节折行规则",
            category: "work" as const,
            date: "2022-09-01",
            isLunar: false,
            remindOffsets: [7, 1],
            createdAt: 1,
            updatedAt: 1,
        },
    ];

    const defaultIcs = serializePersonAnniversariesToIcs(person, annivs);
    assert.ok(defaultIcs.includes("BEGIN:VALARM\r\nACTION:DISPLAY\r\n"));
    assert.ok(defaultIcs.includes("TRIGGER:-P1D\r\nEND:VALARM"));
    assert.ok(defaultIcs.includes("TRIGGER:-P7D\r\nEND:VALARM"));
    for (const line of defaultIcs.split("\r\n")) {
        assert.ok(Buffer.byteLength(line, "utf8") <= 75, `ICS 行超 75 字节: ${line}`);
    }

    const sameDayIcs = serializePersonAnniversariesToIcs(person, [], { alarmDaysBefore: 0 });
    assert.ok(sameDayIcs.includes("TRIGGER;RELATED=START:PT9H\r\nEND:VALARM"));

    const disabledIcs = serializePersonAnniversariesToIcs(person, annivs, { alarmDaysBefore: -1 });
    assert.equal(disabledIcs.includes("BEGIN:VALARM"), false, "alarmDaysBefore < 0 应显式关闭 VALARM");

    // 纯 serializeIcsCalendar 传自定义 alarmDaysBefore
    const customIcs = serializeIcsCalendar([{
        uid: "u1@lv-contacts",
        summary: "重要回访",
        startDateStr: "20261001",
        isAllDay: true,
        isYearly: false,
        alarmDaysBefore: 3,
    }]);
    assert.ok(customIcs.includes("TRIGGER:-P3D\r\nEND:VALARM"));
    const evs = buildContactEventsForIcs(person, annivs, { alarmDaysBefore: 2 });
    assert.deepEqual(evs[0].alarmOffsets, [2]);
});

/* ============================== 4. MCP 写入跨重启持久化 + Radar A11y ============================== */

test("T-W3-07(4a): MCP 写入 confirmToken / PendingBaseline / rollbackToken 跨内核重启全链路持久化与防重放", async () => {
    const NB_ID = "20261229093001-nbopen1";
    const AV_ID = "20261229093002-av00001";
    const DB_BLOCK = "20261229093003-db00001";
    const DOC_ID = "20261229093004-doc0001";
    const ITEM_ID = "20261229093005-itm0001";
    const KEY_PHONE = "20261229093006-kphone1";
    const KEY_EMAIL = "20261229093007-kemail1";
    const KEY_WECHAT = "20261229093008-kwx0001";
    const KEY_GROUP = "20261229093009-kgrp001";
    const KEY_TAGS = "20261229093010-ktag001";

    let nowMs = 1_767_000_000_000;
    const files = new Map<string, string>([
        ["contacts-settings.json", JSON.stringify({
            schemaVersion: 1,
            notebookId: NB_ID,
            avId: AV_ID,
            dbBlockId: DB_BLOCK,
            fieldMap: {
                phone: KEY_PHONE,
                email: KEY_EMAIL,
                wechat: KEY_WECHAT,
                group: KEY_GROUP,
                tags: KEY_TAGS,
            },
            mcpWritesEnabled: true,
        })],
    ]);
    const liveRow = {
        phone: "13800001111",
        email: "old@example.com",
        wechat: "old_wx",
        group: "朋友",
        tags: ["旧标签"],
    };

    function bootKernelInstance() {
        const storage = {
            async get(filePath: string) {
                if (!files.has(filePath)) throw new Error("ENOENT");
                const content = files.get(filePath)!;
                return { async text() { return content; } };
            },
            async put(filePath: string, content: string) {
                files.set(filePath, content);
            },
        };
        const apiLike: KernelReadonlyApiLike = {
            storage,
            client: {
                async fetch(route: string, init?: { body?: string }) {
                    const body = init?.body ? JSON.parse(init.body) : {};
                    const ok = (data: unknown) => {
                        const envelope = { code: 0, msg: "", data };
                        return {
                            ok: true,
                            status: 200,
                            async text() { return JSON.stringify(envelope); },
                            async json() { return envelope; },
                        };
                    };
                    if (route === "/api/notebook/lsNotebooks") {
                        return ok({ notebooks: [{ id: NB_ID, name: "人脉", closed: false }] });
                    }
                    if (route === "/api/av/renderAttributeView") {
                        return ok({
                            view: {
                                columns: [],
                                rows: [{
                                    id: ITEM_ID,
                                    cells: [
                                        { value: { type: "block", block: { id: DOC_ID, content: "张三" } } },
                                        { value: { keyID: KEY_PHONE, phone: { content: liveRow.phone } } },
                                        { value: { keyID: KEY_EMAIL, email: { content: liveRow.email } } },
                                        { value: { keyID: KEY_WECHAT, text: { content: liveRow.wechat } } },
                                        { value: { keyID: KEY_GROUP, mSelect: liveRow.group ? [{ content: liveRow.group }] : [] } },
                                        { value: { keyID: KEY_TAGS, mSelect: liveRow.tags.map((t) => ({ content: t })) } },
                                    ],
                                }],
                            },
                        });
                    }
                    if (route === "/api/query/sql") {
                        return ok([{ id: DOC_ID, box: NB_ID }]);
                    }
                    if (route === "/api/av/setAttributeViewBlockAttr") {
                        if (body.keyID === KEY_PHONE) liveRow.phone = body.value?.phone?.content ?? "";
                        if (body.keyID === KEY_EMAIL) liveRow.email = body.value?.email?.content ?? "";
                        if (body.keyID === KEY_WECHAT) liveRow.wechat = body.value?.text?.content ?? "";
                        if (body.keyID === KEY_GROUP) liveRow.group = body.value?.mSelect?.[0]?.content ?? "";
                        if (body.keyID === KEY_TAGS) liveRow.tags = (body.value?.mSelect ?? []).map((x: { content: string }) => x.content);
                        return ok({});
                    }
                    return ok({});
                },
            },
        };
        const transport = createKernelReadonlyTransport(apiLike);
        const writeTransport = createKernelWriteTransport(apiLike);
        return createLvContactsWriteRuntime(transport, writeTransport, {
            now: () => nowMs,
            storage,
        });
    }

    // 1. 内核实例 #1：dryRun 预览签发 confirmToken 并落盘 mcp-write-state.json
    const rt1 = bootKernelInstance();
    const previewRes = await rt1.handler({
        action: "update_person",
        docId: DOC_ID,
        fields: { phone: "13900009999", group: "核心伙伴" },
    });
    assert.equal(previewRes.ok, true, `dryRun preview 应成功: ${JSON.stringify(previewRes)}`);
    const confirmToken = (previewRes.data as { confirmToken: string }).confirmToken;
    assert.ok(confirmToken);
    assert.ok(files.has(MCP_WRITE_STATE_FILE), "dryRun 后必须持久化 mcp-write-state.json");

    // 2. 模拟内核重启 → 全新实例 #2（内存为空，仅共享持久化 storage）
    const rt2 = bootKernelInstance();
    const confirmRes = await rt2.handler({
        action: "update_person",
        docId: DOC_ID,
        fields: { phone: "13900009999", group: "核心伙伴" },
        dryRun: false,
        confirmToken,
    });
    assert.equal(confirmRes.ok, true, `跨重启确认必须成功: ${JSON.stringify(confirmRes)}`);
    assert.equal(liveRow.phone, "13900009999");
    assert.equal(liveRow.group, "核心伙伴");
    const rollbackToken = (confirmRes.data as { rollbackToken: string }).rollbackToken;
    assert.ok(rollbackToken, "跨重启确认成功后必须签发并持久化 rollbackToken");

    const backupsAfterConfirm = normalizeMcpBackups(JSON.parse(files.get(MCP_WRITE_BACKUP_FILE) || "[]"));
    assert.equal(backupsAfterConfirm.length, 1);
    assert.equal(backupsAfterConfirm[0].rollbackToken, rollbackToken);

    // 3. 同一 confirmToken 重放必须被拒（一次性消费）
    const replayConfirm = await rt2.handler({
        action: "update_person",
        docId: DOC_ID,
        fields: { phone: "13900009999", group: "核心伙伴" },
        dryRun: false,
        confirmToken,
    });
    assert.equal(replayConfirm.ok, false);
    assert.equal(replayConfirm.error?.code, "CONFIRM_TOKEN_INVALID");

    // 4. 再次模拟内核重启 → 全新实例 #3 凭原 rollbackToken 回滚成功
    const rt3 = bootKernelInstance();
    const rollbackRes = await rt3.handler({
        action: "rollback_write",
        rollbackToken,
    });
    assert.equal(rollbackRes.ok, true, `跨重启回滚必须成功: ${JSON.stringify(rollbackRes)}`);
    assert.equal(liveRow.phone, "13800001111");
    assert.equal(liveRow.group, "朋友");

    // 5. 第三次重启 → 实例 #4 重放同一 rollbackToken 必须被拒
    const rt4 = bootKernelInstance();
    const replayRollback = await rt4.handler({
        action: "rollback_write",
        rollbackToken,
    });
    assert.equal(replayRollback.ok, false);
    assert.equal(replayRollback.error?.code, "ROLLBACK_TOKEN_INVALID");

    // 6. 跨重启并发冲突检测（CONFLICT_STALE 零写入）
    const prev2 = await rt4.handler({
        action: "update_person",
        docId: DOC_ID,
        fields: { phone: "13700001234" },
    });
    const tok2 = (prev2.data as { confirmToken: string }).confirmToken;
    liveRow.phone = "13600005678"; // 外部并发篡改
    const rt5 = bootKernelInstance();
    const staleRes = await rt5.handler({
        action: "update_person",
        docId: DOC_ID,
        fields: { phone: "13700001234" },
        dryRun: false,
        confirmToken: tok2,
    });
    assert.equal(staleRes.ok, false);
    assert.equal(staleRes.error?.code, "CONFLICT_STALE");
    assert.equal(liveRow.phone, "13600005678", "CONFLICT_STALE 时必须零写入");

    // 7. 跨重启过期令牌校验 + 写开关关闭 fail-closed
    const prev3 = await rt5.handler({
        action: "update_person",
        docId: DOC_ID,
        fields: { phone: "13500004321" },
    });
    const tok3 = (prev3.data as { confirmToken: string }).confirmToken;
    nowMs += 130_000;
    const rt6 = bootKernelInstance();
    const expiredRes = await rt6.handler({
        action: "update_person",
        docId: DOC_ID,
        fields: { phone: "13500004321" },
        dryRun: false,
        confirmToken: tok3,
    });
    assert.equal(expiredRes.ok, false);
    assert.equal(expiredRes.error?.code, "CONFIRM_TOKEN_INVALID");
});

test("T-W3-07(4b): MiniRelationRadar 具备完整无障碍 aria-label、≥12px 字号与移动端 44px 可读视图", () => {
    const radar = read("src/components/people/MiniRelationRadar.svelte");
    assert.match(radar, /<svg[^>]*role="group"[^>]*aria-label=\{regionAriaLabel\}/);
    assert.match(radar, /<title>\{regionAriaLabel\}<\/title>/);
    assert.match(radar, /class="lvct-radar-node"[\s\S]{0,200}role="button"[\s\S]{0,200}aria-label=\{node\.ariaLabel\}/);
    assert.match(radar, /<Sparkles[^>]*aria-hidden="true"/);
    assert.match(radar, /@media \(max-width: 640px\)/);
    assert.match(radar, /\.lvct-radar-mobile__btn[\s\S]{0,260}min-height:\s*44px;/);

    const svgFontSizes = [...radar.matchAll(/font-size="([0-9.]+)"/g)].map((m) => Number(m[1]));
    assert.ok(svgFontSizes.length > 0);
    assert.ok(svgFontSizes.every((size) => size >= 12), `SVG 字号不得低于 12px: ${svgFontSizes.join(", ")}`);

    const cssFontSizes = [...radar.matchAll(/font-size:\s*([0-9.]+)px/g)].map((m) => Number(m[1]));
    assert.ok(cssFontSizes.length > 0);
    assert.ok(cssFontSizes.every((size) => size >= 12), `Radar CSS 字号不得低于 12px: ${cssFontSizes.join(", ")}`);

    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    for (const key of ["c3_radarRegionAria", "c3_radarNodeAria", "c3_radarMobileListAria"]) {
        assert.ok(zh[key], `zh-CN 缺 ${key}`);
        assert.ok(en[key], `en 缺 ${key}`);
        assert.doesNotMatch(en[key], /[\u4e00-\u9fff]/, `en.${key} 不应含中文`);
    }
});

/* ============================== 5. T-W3-03 确定性打包 ============================== */

test("T-W3-03: resolveReleaseZipMtime 与 packDeterministicZip 禁用 1980 纪元并保证双次打包 SHA-256 逐字节一致", async () => {
    // 1. SOURCE_DATE_EPOCH 优先
    const fromEnv = resolveReleaseZipMtime("2026.12.60", "1767000000");
    assert.equal(fromEnv.getTime(), 1_767_000_000 * 1000);
    assert.ok(fromEnv.getUTCFullYear() >= 2020, "禁止使用 1980 纪元");

    // 2. CalVer 常规与跨天 patch（如 2026.12.60 > 31）稳定单调且非 1980
    const d15 = resolveReleaseZipMtime("2026.12.15", "");
    assert.equal(d15.toISOString(), "2026-12-15T12:00:00.000Z");

    const d60 = resolveReleaseZipMtime("2026.12.60", "");
    const d61 = resolveReleaseZipMtime("2026.12.61", "");
    assert.equal(d60.getUTCFullYear(), 2026);
    assert.equal(d60.getUTCMonth(), 11);
    assert.equal(d60.getUTCDate(), 31);
    assert.ok(d61.getTime() > d60.getTime(), "溢出 patch 保持单调递增");

    // 3. 确定性 buildId
    const b1 = resolveDeterministicBuildId("2026.12.60", false, d60);
    const b2 = resolveDeterministicBuildId("2026.12.60", false, d60);
    assert.equal(b1, b2);

    // 4. 临时目录双次打包逐字节一致
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lvct-detzip-"));
    try {
        const srcDir = path.join(tmp, "dist");
        fs.mkdirSync(path.join(srcDir, "sub"), { recursive: true });
        fs.writeFileSync(path.join(srcDir, "b.txt"), "hello world\n", "utf8");
        fs.writeFileSync(path.join(srcDir, "a.txt"), "alpha\n", "utf8");
        fs.writeFileSync(path.join(srcDir, "sub", "c.json"), '{"ok":true}\n', "utf8");

        await packDeterministicZip({ inDir: srcDir, outDir: tmp, outFileName: "p1.zip", date: d60 });
        await new Promise((r) => setTimeout(r, 30));
        // 故意修改源文件 mtime，确定性打包必须仍产生逐字节相同 zip
        const future = new Date(Date.now() + 60_000);
        fs.utimesSync(path.join(srcDir, "a.txt"), future, future);
        await packDeterministicZip({ inDir: srcDir, outDir: tmp, outFileName: "p2.zip", date: d60 });

        const sha1 = createHash("sha256").update(fs.readFileSync(path.join(tmp, "p1.zip"))).digest("hex");
        const sha2 = createHash("sha256").update(fs.readFileSync(path.join(tmp, "p2.zip"))).digest("hex");
        assert.equal(sha1, sha2, "连续两次确定性打包 SHA-256 必须逐字节一致");
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
