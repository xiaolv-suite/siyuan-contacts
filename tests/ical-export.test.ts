import assert from "node:assert/strict";
import test from "node:test";
import {
    buildBatchIcsFilename,
    buildContactEventsForIcs,
    buildIcsFilename,
    escapeIcsText,
    foldIcsLine,
    serializeBatchAnniversariesToIcs,
    serializeIcsCalendar,
    serializePersonAnniversariesToIcs,
    type IcsEventItem,
} from "../src/domain/ical-export.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import type { AnniversaryItem } from "../src/domain/anniversaries.ts";

test("ical-export domain: escapeIcsText 转义与 foldIcsLine 75字节规范折行", () => {
    const raw = "第一行;第二行,第三行\\第四行\n新的一行";
    const escaped = escapeIcsText(raw);
    assert.equal(escaped, "第一行\\;第二行\\,第三行\\\\第四行\\n新的一行");

    const shortLine = "SUMMARY:生日纪念日";
    assert.equal(foldIcsLine(shortLine), shortLine);

    const longLine = "DESCRIPTION:" + "这是一段非常长非常长的日历事件描述文字测试内容用于检验RFC5545折行规范".repeat(3);
    const folded = foldIcsLine(longLine);
    assert.ok(folded.includes("\r\n "));
});

test("ical-export domain: serializeIcsCalendar 生成标准 VCALENDAR / VEVENT 结构", () => {
    const events: IcsEventItem[] = [
        {
            uid: "ev-01@lv-contacts",
            summary: "🎂 张三 的生日",
            description: "小驴人脉记录",
            startDateStr: "19900815",
            isAllDay: true,
            isYearly: true,
            categories: ["生日"],
        },
    ];

    const ics = serializeIcsCalendar(events, "测试日历");
    assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
    assert.ok(ics.includes("VERSION:2.0\r\n"));
    assert.ok(ics.includes("X-WR-CALNAME:测试日历\r\n"));
    assert.ok(ics.includes("BEGIN:VEVENT\r\n"));
    assert.ok(ics.includes("UID:ev-01@lv-contacts\r\n"));
    assert.ok(ics.includes("DTSTART;VALUE=DATE:19900815\r\n"));
    assert.ok(ics.includes("DTEND;VALUE=DATE:19900816\r\n"));
    assert.ok(ics.includes("RRULE:FREQ=YEARLY\r\n"));
    assert.ok(ics.includes("SUMMARY:🎂 张三 的生日\r\n"));
    assert.ok(ics.includes("TRANSP:TRANSPARENT\r\n"));
    assert.ok(ics.includes("END:VEVENT\r\n"));
    assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
});

test("ical-export domain: buildContactEventsForIcs 包含生日与纪念日，支持 0000 年份与免打扰排除", () => {
    const person: ContactSummary = {
        docId: "doc-1",
        itemId: "item-1",
        name: "李四",
        phone: "13800001111",
        email: "",
        wechat: "",
        website: "",
        birthday: "1985-05-20",
        isLunar: false,
        group: "好友",
        tags: [],
        relatedItemIds: [],
    };

    const annivs: AnniversaryItem[] = [
        {
            id: "anniv-1",
            personDocId: "doc-1",
            title: "结婚十周年",
            category: "wedding",
            date: "2016-10-10",
            isLunar: false,
            createdAt: 1000,
            updatedAt: 1000,
        },
        {
            id: "anniv-2",
            personDocId: "doc-1",
            title: "免打扰纪念日",
            category: "other",
            date: "0000-12-25",
            isLunar: false,
            remindDisabled: true, // 已关闭提醒，不导出
            createdAt: 1000,
            updatedAt: 1000,
        },
    ];

    const evs = buildContactEventsForIcs(person, annivs);
    assert.equal(evs.length, 2); // 1 生日 + 1 纪念日（第 2 个免打扰被排除）

    assert.equal(evs[0]?.startDateStr, "19850520");
    assert.ok(evs[0]?.summary.includes("李四 的生日"));

    assert.equal(evs[1]?.startDateStr, "20161010");
    assert.ok(evs[1]?.summary.includes("结婚十周年"));
});

test("ical-export domain: 单人物与批量序列化及文件名生成", () => {
    const person: ContactSummary = {
        docId: "doc-test",
        itemId: "item-test",
        name: "王五/总监",
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "1992-03-15",
        isLunar: true,
        group: "",
        tags: [],
        relatedItemIds: [],
    };

    const ics = serializePersonAnniversariesToIcs(person, []);
    assert.ok(ics.includes("🎂 王五/总监 的生日 (农历)"));

    const batchIcs = serializeBatchAnniversariesToIcs([{ person, anniversaries: [] }]);
    assert.ok(batchIcs.includes("BEGIN:VCALENDAR"));

    const filename = buildIcsFilename("王五/总监", "2026-10-29");
    assert.equal(filename, "小驴人脉_纪念日_王五_总监_2026-10-29.ics");

    const batchFilename = buildBatchIcsFilename("全量纪念日/导出", "2026-10-30");
    assert.equal(batchFilename, "小驴人脉_全量纪念日_导出_2026-10-30.ics");
});

test("ical-export domain: foldIcsLine 按 UTF-8 octets ≤75 折行且不劈开 emoji 代理对", () => {
    const utf8Bytes = (value: string) => Buffer.byteLength(value, "utf8");
    const assertFolded = (original: string, label: string) => {
        const folded = foldIcsLine(original);
        const physical = folded.split("\r\n");
        for (const [index, part] of physical.entries()) {
            assert.ok(utf8Bytes(part) <= 75, `${label}: 第 ${index} 物理行 ${utf8Bytes(part)} B 超过 75 B`);
            if (index > 0) assert.ok(part.startsWith(" "), `${label}: 续行必须以空格开头`);
        }
        assert.equal(folded.replace(/\r\n /g, ""), original, `${label}: 展开必须还原原逻辑行`);
        assert.equal(folded.includes("\uFFFD"), false, `${label}: 不得出现 U+FFFD`);
        assert.equal(new TextDecoder("utf-8", {fatal: true}).decode(new TextEncoder().encode(folded)), folded, `${label}: UTF-8 往返必须合法`);
        return folded;
    };
    const cjk = "DESCRIPTION:" + "林晚晴测试中文长描述".repeat(8);
    const foldedCjk = assertFolded(cjk, "cjk");
    assert.ok(foldedCjk.includes("\r\n "));
    // 59 个 a 时 emoji 恰好落在首行 75 B 边界；60 个 a 时整枚 emoji 必须进入续行。
    for (const count of [59, 60]) {
        const original = "DESCRIPTION:" + "a".repeat(count) + "🎂" + "z".repeat(10);
        const folded = assertFolded(original, `emoji-${count}`);
        assert.ok(folded.includes("🎂"));
        assert.ok(folded.split("\r\n").every((part) => !part.includes("\uFFFD")));
    }
    const exact75 = "SUMMARY:" + "a".repeat(67);
    assert.equal(utf8Bytes(exact75), 75);
    assert.equal(foldIcsLine(exact75), exact75, "恰好 75 B 不折行");
    assert.ok(foldIcsLine("SUMMARY:" + "a".repeat(68)).includes("\r\n "), "76 B 必须折行");
});

test("F3: escapeIcsText 将 CR、CRLF、LF 统一转义为 \\n", () => {
    assert.equal(escapeIcsText("甲\r乙\r\n丙\n丁"), "甲\\n乙\\n丙\\n丁");
    assert.equal(escapeIcsText("no-break"), "no-break");
});

test("ical-export domain: CATEGORIES 逐项转义后用未转义逗号连接", () => {
    const events: IcsEventItem[] = [
        {uid: "ev-cat-1", summary: "分类", startDateStr: "20260101", isAllDay: true, isYearly: false, categories: ["生日", "人脉"]},
        {uid: "ev-cat-2", summary: "特殊分类", startDateStr: "20260102", isAllDay: true, isYearly: false, categories: ["a,b", "c;d"]},
    ];
    const ics = serializeIcsCalendar(events, "分类测试");
    const logical = ics.replace(/\r\n /g, "").replace(/\r\n$/, "").split("\r\n");
    assert.deepEqual(logical.filter((line) => line.startsWith("CATEGORIES:")), [
        "CATEGORIES:生日,人脉",
        "CATEGORIES:a\\,b,c\\;d",
    ]);
    assert.equal(ics.includes("CATEGORIES:生日\\,人脉"), false, "列表分隔符不得被转义成单分类");
});

test("ical-export domain: 中文/emoji 重要日期导出所有物理行 ≤75 octets 且可展开往返", () => {
    const person: ContactSummary = {
        docId: "doc-1256",
        itemId: "item-1256",
        name: "林晚晴 / 测试（含表情 🎂）",
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "1990-05-18",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds: [],
    };
    const annivs: AnniversaryItem[] = [{
        id: "anniv-1256",
        personDocId: "doc-1256",
        title: "结婚纪念（含表情 🎂）",
        category: "wedding",
        date: "2016-10-10",
        isLunar: false,
        createdAt: 1,
        updatedAt: 1,
    }];
    const ics = serializePersonAnniversariesToIcs(person, annivs, {baseYear: 2026, expandYears: 2});
    const physical = ics.replace(/\r\n$/, "").split("\r\n");
    assert.ok(physical.length > 10);
    for (const [index, line] of physical.entries()) {
        assert.ok(Buffer.byteLength(line, "utf8") <= 75, `第 ${index} 物理行 ${Buffer.byteLength(line, "utf8")} B 超过 75 B`);
    }
    const logical = ics.replace(/\r\n /g, "").replace(/\r\n$/, "").split("\r\n");
    assert.equal(logical[0], "BEGIN:VCALENDAR");
    assert.equal(logical[logical.length - 1], "END:VCALENDAR");
    assert.equal(logical.filter((line) => line === "BEGIN:VEVENT").length, 2);
    assert.equal(logical.filter((line) => line.startsWith("CATEGORIES:")).every((line) => !line.includes("\\,")), true);
    assert.equal(ics.includes("\uFFFD"), false);
    assert.ok(ics.includes("🎂"));
});
