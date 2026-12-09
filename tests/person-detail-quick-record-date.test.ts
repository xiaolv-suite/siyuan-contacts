import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = readFileSync(fileURLToPath(new URL("../src/components/people/PersonDetail.svelte", import.meta.url)), "utf8");

test("行内速记日期入口：概览与活动页均渲染日期行，提交携带 occurredAt", () => {
    assert.equal(src.match(/\{@render recordDateRow\(\)\}/g)?.length, 2, "概览与活动页速记都应出现日期行");
    assert.equal(src.match(/\{@render recordDirectionRow\(\)\}/g)?.length, 2, "概览与活动页速记都应出现方向行");
    assert.match(src, /type="date"[\s\S]{0,240}bind:value=\{recordDate\}/, "日期输入绑定 recordDate");
    assert.match(src, /max=\{recordToday\}/, "不允许选择未来日期");
    assert.match(src, /occurredAtFromDateKey\(targetDate\)/, "提交时把回填日期转为事件时刻");
    assert.match(src, /onRecord\(targetDocId, note \|\| undefined, recordType, \{ occurredAt, \.\.\.\(direction \? \{ direction \} : \{\}\) \}\)/, "记录互动时传入 occurredAt 与方向");
    assert.match(src, /今天[\s\S]{0,120}昨天[\s\S]{0,120}前天/, "提供今天/昨天/前天快捷回填");
});
