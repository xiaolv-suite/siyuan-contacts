import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dialog = readFileSync(fileURLToPath(new URL("../src/components/people/QuickRecordDialog.svelte", import.meta.url)), "utf8");
const facade = readFileSync(fileURLToPath(new URL("../src/services/contact-facade-methods.ts", import.meta.url)), "utf8");

test("快捷记一笔：日记失败必须可见，成功提示与日记结果一致", () => {
    assert.match(dialog, /const wantDiary = writePlan\.daily && syncToDailyNote && Boolean\(pluginSettings\?\.notebookId\)/);
    assert.match(dialog, /const diaryWrite: Promise<\{ dailyDocId: string; blockId: string \} \| null> \| null = wantDiary/);
    assert.match(dialog, /const diaryOutcome: DiaryWriteOutcome \| null = diaryWrite/);
    assert.match(dialog, /未配置可用的日记本/, "创建/定位失败时说明未配置可用日记本");
    assert.match(dialog, /DailyNoteCreateUnknownError[\s\S]{0,200}?日记创建结果未知/);
    assert.match(dialog, /DailyNoteAppendError[\s\S]{0,300}?error\.message/, "创建失败/写入失败原因透传");
    assert.match(dialog, /title: diaryLevel === "success" \? undefined : "日记未写入"/);
    assert.match(dialog, /message: diaryMessage[\s\S]{0,80}?level: diaryLevel/, "卡片文案与日记结果一致");

    const diaryAt = dialog.indexOf("const diaryWrite: Promise");
    const factAt = dialog.indexOf("factWriteError = await persistFact(targetDate)");
    const cardAt = dialog.indexOf("lvNotify.card({", diaryAt);
    assert.ok(diaryAt > 0 && factAt > diaryAt && cardAt > factAt, "日记写入句柄与事实写入必须先于撤销卡片绑定");
    assert.ok(dialog.indexOf("savedFactId = newFact.id") < cardAt, "事实 ID 必须在撤销卡片发射前绑定，Undo 才能回滚事实段");
});

test("FUNC-11：Undo 先等日记写入完成再删块，静默失败改为明确警告并回滚打卡", () => {
    const undoAt = dialog.indexOf("onClick: async () => {");
    const awaitDiaryAt = dialog.indexOf("diaryResult = await diaryWrite", undoAt);
    const removeAt = dialog.indexOf("removeDailyNoteInteractionByEventId(eventId)", awaitDiaryAt);
    assert.ok(undoAt > 0 && awaitDiaryAt > undoAt && removeAt > awaitDiaryAt, "Undo 必须先 await 日记写入完成，再删日记块");
    assert.ok(!dialog.includes("removeDailyNoteInteractionByEventId(eventId).catch(() => {})"), "不得再静默吞日记删除失败");
    assert.match(dialog, /revokeCheckinEventForInteraction\(\{[\s\S]{0,200}?externalRef: checkinExternalRef/);
    assert.match(dialog, /partialIssues\.push\(/, "部分联动失败必须收集并弹出警告");
    assert.match(dialog, /title: "已撤销，但部分联动未完成"/);
});

test("打卡撤销竞态：先绑定写入句柄，Undo 等待写入完成后再回滚，并发只回滚一次", () => {
    const writeAt = dialog.indexOf("const checkinWrite: Promise<boolean> | null");
    const cardAt = dialog.indexOf("lvNotify.card({", writeAt);
    assert.ok(writeAt > 0 && cardAt > writeAt, "checkinWrite 必须在撤销卡片发射前绑定");

    const undoAt = dialog.indexOf("onClick: async () => {");
    const awaitCheckinAt = dialog.indexOf("checkinWritten = await checkinWrite", undoAt);
    const revokeAt = dialog.indexOf("revokeCheckinEventForInteraction({", undoAt);
    assert.ok(awaitCheckinAt > undoAt && revokeAt > awaitCheckinAt, "Undo 必须先 await checkinWrite，再调用打卡撤销桥");
    assert.match(dialog, /if \(undoInFlight \|\| undoCommitted\) return;/, "并发撤销只允许第一个进入");
    assert.match(dialog, /undoCommitted = true;/, "本地互动删除后必须锁定回滚，重复点击不再执行");

    const queueUses = dialog.match(/queueInteractionDocSync\(/g)?.length ?? 0;
    assert.ok(queueUses >= 3, "事实持久化、正向同步与撤销同步必须共用同一条串行队列");
    assert.match(dialog, /docSyncTail = run\.catch/, "串行队列失败不得阻塞后续同步");
});

test("facade 撤销互动同样等待打卡写入完成", () => {
    assert.match(facade, /rememberInteractionCheckinWrite\(this, eventId, checkinWrite\)/);
    const deleteAt = facade.indexOf("async deleteInteraction");
    const awaitAt = facade.indexOf("await awaitInteractionCheckinWrite(this, eventId)", deleteAt);
    const revokeAt = facade.indexOf("await revokeCheckinEventForInteraction({", awaitAt);
    assert.ok(deleteAt > 0 && awaitAt > deleteAt && revokeAt > awaitAt, "facade Undo 必须先等打卡写入完成再回滚");
});

test("facade 记录/改期路径不再静默吞日记失败", () => {
    assert.match(facade, /function notifyDiaryNotWritten\(error\?: unknown\): void/);
    assert.match(facade, /\.then\(\(diaryRes: unknown\) => \{\s*if \(!diaryRes\) notifyDiaryNotWritten\(\);/);
    assert.match(facade, /notifyDiaryNotWritten\(err\)/, "写入异常也要提示");
    assert.match(facade, /if \(!diaryRes\) notifyDiaryNotWritten\(\);[\s\S]{0,600}?catch \(err\) \{\s*notifyDiaryNotWritten\(err\)/, "改期跨天同样提示");
});

test("FUNC-17：头像/名片写入前先做加密本块准入（fail-closed）", () => {
    const avatarAt = facade.indexOf("async savePersonAvatar");
    const cardAt = facade.indexOf("async savePersonBusinessCard");
    assert.ok(avatarAt > 0 && cardAt > avatarAt);
    assert.match(facade.slice(avatarAt, avatarAt + 500), /await assertBlocksWritable\(\[personDocId\], runtimeText\("err\.admission\.action\.writeAvatar", "写入联系人头像"\)\);/);
    assert.match(facade.slice(cardAt, cardAt + 500), /await assertBlocksWritable\(\[personDocId\], runtimeText\("err\.admission\.action\.writeCard", "写入联系人名片"\)\);/);
    assert.ok(facade.indexOf("await assertBlocksWritable([personDocId]", avatarAt) < facade.indexOf("await setBlockAttrs(personDocId", avatarAt), "头像守卫必须早于 setBlockAttrs");
    assert.ok(facade.indexOf("await assertBlocksWritable([personDocId]", cardAt) < facade.indexOf("await setBlockAttrs(personDocId", cardAt), "名片守卫必须早于 setBlockAttrs");
});
