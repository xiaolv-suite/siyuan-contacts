import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dialog = readFileSync(fileURLToPath(new URL("../src/components/people/QuickRecordDialog.svelte", import.meta.url)), "utf8");
const facade = readFileSync(fileURLToPath(new URL("../src/services/contact-facade-methods.ts", import.meta.url)), "utf8");

test("快捷记一笔：日记失败必须可见，成功提示与日记结果一致", () => {
    assert.match(dialog, /const wantDiary = writePlan\.daily && syncToDailyNote && Boolean\(pluginSettings\?\.notebookId\)/);
    assert.match(dialog, /const diaryRes = await appendInteractionToDailyNote/);
    assert.match(dialog, /未配置可用的日记本/, "创建/定位失败时说明未配置可用日记本");
    assert.match(dialog, /DailyNoteCreateUnknownError[\s\S]{0,200}?日记创建结果未知/);
    assert.match(dialog, /DailyNoteAppendError[\s\S]{0,300}?error\.message/, "创建失败/写入失败原因透传");
    assert.match(dialog, /title: diaryLevel === "success" \? undefined : "日记未写入"/);
    assert.match(dialog, /message: diaryMessage[\s\S]{0,80}?level: diaryLevel/, "卡片文案与日记结果一致");
    const appendAt = dialog.indexOf("await appendInteractionToDailyNote");
    const cardAt = dialog.indexOf("lvNotify.card({", appendAt);
    assert.ok(appendAt > 0 && cardAt > appendAt, "必须先等日记结果再给成功/失败提示");
});

test("facade 记录/改期路径不再静默吞日记失败", () => {
    assert.match(facade, /function notifyDiaryNotWritten\(error\?: unknown\): void/);
    assert.match(facade, /\.then\(\(diaryRes: unknown\) => \{\s*if \(!diaryRes\) notifyDiaryNotWritten\(\);/);
    assert.match(facade, /notifyDiaryNotWritten\(err\)/, "写入异常也要提示");
    assert.match(facade, /if \(!diaryRes\) notifyDiaryNotWritten\(\);[\s\S]{0,600}?catch \(err\) \{\s*notifyDiaryNotWritten\(err\)/, "改期跨天同样提示");
});
