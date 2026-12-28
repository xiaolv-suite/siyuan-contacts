import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = readFileSync(fileURLToPath(new URL("../src/components/people/PersonDetail.svelte", import.meta.url)), "utf8");
const composer = readFileSync(fileURLToPath(new URL("../src/components/people/QuickRecordComposer.svelte", import.meta.url)), "utf8");

test("行内速记日期入口：概览与活动页统一复用 Composer，提交携带 occurredAt", () => {
    assert.equal(src.match(/<QuickRecordComposer/g)?.length, 1, "概览改为纯浏览后，活动页速记仍复用统一 Composer，顶部「记一笔」跳活动页聚焦");
    assert.match(src, /bind:date=\{recordDate\}/, "日期输入绑定 recordDate");
    assert.match(composer, /type="date"[\s\S]{0,240}bind:value=\{date\}/, "Composer 日期输入绑定 date");
    assert.match(composer, /max=\{todayStr\}/, "不允许选择未来日期");
    assert.match(src, /occurredAtFromDateKey\(targetDate\)/, "提交时把回填日期转为事件时刻");
    assert.match(src, /onRecord\(targetDocId, note \|\| undefined, recordType, \{ occurredAt, \.\.\.\(direction \? \{ direction \} : \{\}\) \}\)/, "记录互动时传入 occurredAt 与方向");
    assert.match(composer, /quickRecordToday[\s\S]{0,260}quickRecordYesterday[\s\S]{0,260}quickRecordDayBefore/, "提供今天/昨天/前天快捷回填");
});
