import test from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import {
    escapeVcf,
    unescapeVcf,
    splitUnescaped,
    normalizeVcfDate,
    serializeVcf,
    parseVcf,
} from "../src/domain/vcard.ts";
import {
    escapeIcsText,
    foldIcsLine,
    nextDayYmd,
    normalizeIcsAlarmDays,
    buildIcsValarmLines,
} from "../src/domain/ical-export.ts";
import { isValidKinshipRole, normalizeKinshipStore, normalizeKinshipStoreForWrite } from "../src/domain/kinship.ts";
import { relationContains, nextRelatedItemIds, relationRetryKey } from "../src/domain/relations.ts";

/**
 * W5-A3b fast-check 属性回归（固定 seed，可复现）：
 * - vCard：转义/反转义与未转义分隔符、BDAY 归一化、任意文本解析不抛异常、VCF 往返保真
 * - iCal：转义无裸换行、75 字节折叠往返、次日进位、VALARM 提前天数钳制与去重
 * - 关系归一化：亲属存储清洗幂等/角色合法/fail-closed，关系列表增减幂等与重试键稳定
 */
const FC_SEED = 20261231;
const FC_RUNS = 150;
const FC_OPTS = { seed: FC_SEED, numRuns: FC_RUNS };
const MS_PER_DAY = 86400000;
const enc = new TextEncoder();
const pad2 = (n: number) => String(n).padStart(2, "0");
const keyFromDayNumber = (dayNumber: number) => new Date(dayNumber * MS_PER_DAY).toISOString().slice(0, 10);
const unescapeRfc = (value: string) => value.replace(/\\(.)/g, (_, ch: string) => (ch === "n" || ch === "N" ? "\n" : ch));

test("W5-A3b contacts vCard：escape/unescape 归一往返、splitUnescaped 不切转义分隔符", () => {
    fc.assert(
        fc.property(fc.string({ maxLength: 100 }), (value) => {
            const escaped = escapeVcf(value);
            assert.equal(escaped.includes("\r"), false);
            assert.equal(escaped.includes("\n"), false);
            assert.equal(unescapeVcf(escaped), value.replace(/\r\n|\r/g, "\n"));
            assert.deepEqual(splitUnescaped(escaped, ";"), [escaped]);
            assert.deepEqual(splitUnescaped(escaped, ","), [escaped]);
        }),
        FC_OPTS,
    );
    fc.assert(
        fc.property(fc.string({ maxLength: 30 }), fc.string({ maxLength: 30 }), (left, right) => {
            const joined = `${escapeVcf(left)};${escapeVcf(right)}`;
            const parts = splitUnescaped(joined, ";");
            assert.equal(parts.length, 2);
            assert.equal(unescapeVcf(parts[0]), left.replace(/\r\n|\r/g, "\n"));
            assert.equal(unescapeVcf(parts[1]), right.replace(/\r\n|\r/g, "\n"));
        }),
        FC_OPTS,
    );
});

test("W5-A3b contacts vCard：normalizeVcfDate 紧凑/虚线/时间后缀一致，非法输入返回空串", () => {
    fc.assert(
        fc.property(fc.integer({ min: 365, max: 46000 }), (dayNumber) => {
            const key = keyFromDayNumber(dayNumber);
            const compact = key.replace(/-/g, "");
            assert.equal(normalizeVcfDate(compact), key);
            assert.equal(normalizeVcfDate(key), key);
            assert.equal(normalizeVcfDate(`${compact}T120000Z`), key);
            assert.equal(normalizeVcfDate(` ${key.toLowerCase()} `), key);
        }),
        FC_OPTS,
    );
    fc.assert(
        fc.property(fc.string({ maxLength: 40 }), (raw) => {
            const normalized = normalizeVcfDate(raw);
            assert.ok(normalized === "" || /^\d{4}-\d{2}-\d{2}$/.test(normalized));
        }),
        FC_OPTS,
    );
    assert.equal(normalizeVcfDate("--0520"), "");
    assert.equal(normalizeVcfDate("2026-02-30"), "");
});

test("W5-A3b contacts vCard：serializeVcf → parseVcf 往返保真，畸形文本永不抛异常", () => {
    const safeText = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 ,;\\\\.]{0,24}$/).filter((s) => s.trim().length > 0);
    fc.assert(
        fc.property(
            safeText,
            safeText,
            fc.stringMatching(/^[0-9]{6,15}$/),
            fc.option(fc.integer({ min: 365, max: 46000 }).map(keyFromDayNumber), { nil: "" }),
            (name, note, phone, birthday) => {
                const contact = {
                    name,
                    note,
                    phone,
                    email: "demo@example.com",
                    website: "https://example.com",
                    birthday,
                    isLunar: false,
                    tags: ["朋友"],
                };
                const text = serializeVcf([contact]);
                const parsed = parseVcf(text);
                assert.equal(parsed.length, 1);
                assert.equal(parsed[0].name, name.trim());
                assert.equal(parsed[0].phone, phone);
                assert.equal(parsed[0].email, "demo@example.com");
                assert.equal(parsed[0].note, note.trim());
                assert.equal(parsed[0].birthday, birthday);
                assert.equal(parsed[0].isLunar, false);
                assert.deepEqual(parsed[0].tags, ["朋友"]);
            },
        ),
        FC_OPTS,
    );
    fc.assert(
        fc.property(fc.string({ maxLength: 200 }), (raw) => {
            const parsed = parseVcf(raw);
            assert.ok(Array.isArray(parsed));
            for (const contact of parsed) {
                assert.equal(typeof contact.name, "string");
                assert.ok(contact.name.trim().length > 0);
            }
        }),
        FC_OPTS,
    );
});

test("W5-A3b contacts iCal：escape/fold 不变量、nextDayYmd 公历进位、VALARM 钳制与去重", () => {
    fc.assert(
        fc.property(fc.string({ maxLength: 120 }), (value) => {
            const escaped = escapeIcsText(value);
            assert.equal(escaped.includes("\r"), false);
            assert.equal(escaped.includes("\n"), false);
            assert.equal(unescapeRfc(escaped), value.replace(/\r\n|\r/g, "\n"));
            const folded = foldIcsLine(value);
            assert.equal(folded.replace(/\r\n /g, ""), value);
            for (const part of folded.split("\r\n")) {
                assert.equal(enc.encode(part).length <= 75, true);
                assert.equal(part.includes("\r") || part.includes("\n"), false);
            }
        }),
        FC_OPTS,
    );
    fc.assert(
        fc.property(fc.integer({ min: 365, max: 46000 }), (dayNumber) => {
            const key = keyFromDayNumber(dayNumber);
            const ymd = key.replace(/-/g, "");
            assert.equal(nextDayYmd(ymd), keyFromDayNumber(dayNumber + 1).replace(/-/g, ""));
        }),
        FC_OPTS,
    );
    assert.equal(nextDayYmd("202612"), "202612");
    assert.equal(nextDayYmd("20261231"), "20270101");
    fc.assert(
        fc.property(
            fc.array(fc.oneof(fc.integer({ min: -200, max: 500 }), fc.constant(12.9), fc.constant(Number.NaN)), { maxLength: 12 }),
            (rawDays) => {
                const result = normalizeIcsAlarmDays({ alarmOffsets: rawDays });
                assert.deepEqual([...result].sort((a, b) => b - a), result, "must be descending");
                assert.equal(new Set(result).size, result.length, "must be unique");
                for (const day of result) {
                    assert.ok(Number.isInteger(day) && day >= 0 && day <= 365);
                }
                assert.deepEqual(normalizeIcsAlarmDays({ alarmOffsets: result }), result);
            },
        ),
        FC_OPTS,
    );
    fc.assert(
        fc.property(fc.integer({ min: -10, max: 400 }), (daysBefore) => {
            const lines = buildIcsValarmLines("重要日期", daysBefore);
            assert.equal(lines.length, 5);
            assert.equal(lines[0], "BEGIN:VALARM");
            assert.equal(lines[1], "ACTION:DISPLAY");
            assert.ok(lines[2].startsWith("DESCRIPTION:"));
            const clamped = Math.max(0, Math.min(365, Math.floor(daysBefore)));
            assert.equal(lines[3], clamped === 0 ? "TRIGGER;RELATED=START:PT9H" : `TRIGGER:-P${clamped}D`);
            assert.equal(lines[4], "END:VALARM");
        }),
        FC_OPTS,
    );
});

test("W5-A3b contacts 关系归一化：亲属存储清洗幂等、角色合法，错版本写入 fail-closed", () => {
    const roleArb = fc.oneof(
        fc.constantFrom("parent", "spouse", "sibling", "child", "relative"),
        fc.string({ maxLength: 12 }),
        fc.constant(undefined),
    );
    const memberArb = fc.record({
        id: fc.oneof(fc.string({ maxLength: 12 }), fc.constant(undefined)),
        personDocId: fc.oneof(fc.string({ maxLength: 12 }), fc.constant(undefined)),
        role: roleArb,
        name: fc.string({ maxLength: 20 }),
        createdAt: fc.oneof(fc.integer({ min: -10, max: 10_000_000 }), fc.constant(undefined)),
        note: fc.string({ maxLength: 20 }),
    });
    fc.assert(
        fc.property(
            fc.constantFrom(1, 2, "1", null, undefined),
            fc.dictionary(fc.stringMatching(/^[a-z0-9_-]{1,8}$/), fc.array(memberArb, { maxLength: 5 }), { maxKeys: 4 }),
            (schemaVersion, kinships) => {
                const raw = schemaVersion === undefined ? { kinships } : { schemaVersion, kinships };
                const normalized = normalizeKinshipStore(raw);
                assert.equal(normalized.schemaVersion, 1);
                for (const list of Object.values(normalized.kinships)) {
                    assert.ok(Array.isArray(list) && list.length > 0);
                    for (const member of list) {
                        assert.ok(member.personDocId.trim().length > 0);
                        assert.equal(isValidKinshipRole(member.role), true);
                        assert.ok(member.name.trim().length > 0);
                        assert.ok(member.id.trim().length > 0);
                        assert.ok(member.createdAt > 0);
                    }
                }
                assert.deepEqual(normalizeKinshipStore(normalized), normalized, "normalization must be idempotent");
                if (schemaVersion !== undefined && schemaVersion !== 1) {
                    assert.throws(() => normalizeKinshipStoreForWrite(raw), /亲属关系存储版本不支持/);
                } else {
                    assert.deepEqual(normalizeKinshipStoreForWrite(normalized), normalized);
                }
            },
        ),
        FC_OPTS,
    );
    fc.assert(
        fc.property(
            fc.array(fc.stringMatching(/^[a-z0-9-]{1,8}$/), { maxLength: 8 }),
            fc.stringMatching(/^[a-z0-9-]{1,8}$/),
            (ids, itemId) => {
                const added = nextRelatedItemIds("add", ids, itemId);
                assert.equal(relationContains(added.relatedItemIds, itemId), true);
                assert.equal(new Set(added.relatedItemIds).size, added.relatedItemIds.length);
                assert.equal(added.changed, !ids.includes(itemId));
                const addedAgain = nextRelatedItemIds("add", added.relatedItemIds, itemId);
                assert.equal(addedAgain.changed, false);
                assert.deepEqual(addedAgain.relatedItemIds, added.relatedItemIds);
                const removed = nextRelatedItemIds("remove", added.relatedItemIds, itemId);
                assert.equal(relationContains(removed.relatedItemIds, itemId), false);
                assert.equal(removed.changed, true);
                const removedAgain = nextRelatedItemIds("remove", removed.relatedItemIds, itemId);
                assert.equal(removedAgain.changed, false);
                assert.equal(relationRetryKey("doc-1", added.relatedItemIds), `relation-projection:doc-1:${added.relatedItemIds.join(",")}`);
            },
        ),
        FC_OPTS,
    );
});
