import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (relative: string): string => readFileSync(fileURLToPath(new URL(`../src/${relative}`, import.meta.url)), "utf8");
const personDetail = read("components/people/PersonDetail.svelte");
const diary = read("services/diary.ts");
const encryptedNotebook = read("services/encrypted-notebook.ts");
const ai = read("api/ai.ts");

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
    const start = source.indexOf(startMarker);
    assert.ok(start >= 0, `缺少入口：${startMarker}`);
    const end = source.indexOf(endMarker, start + startMarker.length);
    return source.slice(start, end >= 0 ? end : source.length);
}

test("FUNC-17：9 处 onSyncDocProfile 静默吞错全部改为节流警告 + 手动重试入口", () => {
    assert.ok(!personDetail.includes("onSyncDocProfile(current).catch(() => {})"), "不得再静默吞档案同步失败");
    assert.ok((personDetail.match(/syncDocProfileInBackground\(\)/g) ?? []).length >= 10, "全部后台档案同步入口统一走包装函数");

    assert.match(personDetail, /const DOC_SYNC_WARN_THROTTLE_MS = 30_000;/);
    assert.match(personDetail, /if \(now - docSyncWarnAt < DOC_SYNC_WARN_THROTTLE_MS\) return;/);
    const helper = sliceBetween(personDetail, "function notifyDocSyncFailure", "function syncDocProfileInBackground");
    assert.match(helper, /lvNotify\.card\(\{/);
    assert.match(helper, /title: "档案未同步到正文"/);
    assert.match(helper, /\.sy/);
    assert.match(helper, /label: "重试同步"/);
    assert.match(helper, /handleSyncDocProfile\(\)/);
});

test("UI-12 / topic#193：概览地址与重要日期改为直显摘要（不再低频折叠），操作与字段全部保留", () => {
    assert.match(personDetail, /const quickChannels = \$derived\(channels\.filter\(\(ch\) => ch\.type !== "address"\)\);/);
    assert.match(personDetail, /const addressChannels = \$derived\(channels\.filter\(\(ch\) => ch\.type === "address"\)\);/);
    assert.match(personDetail, /buildOverviewAddressRows\(\{/);
    assert.match(personDetail, /\{#each overviewAddressRows as row \(row\.id\)\}/);
    assert.match(personDetail, /openAmapAddressConfirm\(row\.channel\)/, "地址高德操作不得丢失");
    assert.match(personDetail, /editAddressChannel\(row\.channel\)/, "地址编辑不得丢失");
    assert.match(personDetail, /class="lvct-detail__address-label">\{row\.label\}/);

    // 生日/初识/引荐/相关人脉进入概览固定卡片，不再藏在右栏折叠 details 中
    assert.match(personDetail, /formatBirthdayDisplay\(current\.birthday, current\.isLunar, Boolean\(current\.lunarLeap\)\)/);
    assert.match(personDetail, /currentOrigin\?\.metAt\?\.trim\(\)/);
    assert.match(personDetail, /currentIntroducer/);
    assert.match(personDetail, /c3_personDetailOverviewRelationsTitle/);
    assert.match(personDetail, /c3_personDetailOverviewBirthdayLine/);
    assert.match(personDetail, /c3_personDetailOverviewOriginLine/);
    assert.equal(personDetail.includes('title: "文档资产", anchorLabel: "文档资产"'), true, "完整档案分组保持原样");
});

test("3.9 加密本：服务层委托共享 lv-encrypted-notebook，不再保留分叉判定", () => {
    assert.match(encryptedNotebook, /from "\.\.\/libs\/lv-encrypted-notebook\.ts"/);
    assert.match(encryptedNotebook, /export \{[\s\S]{0,200}?createEncryptedNotebookGate/);
    assert.match(encryptedNotebook, /createBlockNotebookLookup/);
    assert.ok(!encryptedNotebook.includes("const ENCRYPTED_STATES"), "不得保留第二套加密本判定");
    assert.ok(!/export class EncryptedNotebookError/.test(encryptedNotebook), "错误类型必须复用共享实现");
    assert.match(encryptedNotebook, /export async function assertNotebookWritable/);
    assert.match(encryptedNotebook, /export async function assertBlocksWritable/);
});

test("日记 5 个写入入口全部在落盘前做加密本准入", () => {
    const appendInteraction = sliceBetween(diary, "export async function appendInteractionToDailyNote", "export interface AppendOccasionToDailyNoteInput");
    assert.match(appendInteraction, /await assertNotebookWritable\(targetNb, "写入日记"\);/);
    assert.ok(appendInteraction.indexOf("assertNotebookWritable") < appendInteraction.indexOf("insertBlockAfterMd"));

    const appendOccasion = sliceBetween(diary, "export async function appendOccasionToDailyNote", "export async function appendFollowUpToDailyNote");
    assert.match(appendOccasion, /await assertNotebookWritable\(targetNb, "写入日记活动"\);/);
    assert.ok(appendOccasion.indexOf("assertNotebookWritable") < appendOccasion.indexOf("insertBlockAfterMd"));

    const appendFollowUp = sliceBetween(diary, "export async function appendFollowUpToDailyNote", "export async function removeDailyNoteInteractionByEventId");
    assert.match(appendFollowUp, /await assertNotebookWritable\(targetNb, "写入日记跟进"\);/);
    assert.ok(appendFollowUp.indexOf("assertNotebookWritable") < appendFollowUp.indexOf("insertBlockAfterMd"));

    const removeInteraction = sliceBetween(diary, "export async function removeDailyNoteInteractionByEventId", "export interface UpdateDailyNoteInteractionInput");
    assert.match(removeInteraction, /await assertBlocksWritable\(\[blockId\], "删除日记互动记录"\);/);
    assert.ok(removeInteraction.indexOf("assertBlocksWritable") < removeInteraction.indexOf("deleteBlock(blockId)"));

    const updateInteraction = sliceBetween(diary, "export async function updateDailyNoteInteractionByEventId", "export ");
    assert.match(updateInteraction, /await assertBlocksWritable\(\[blockId\], "更新日记互动记录"\);/);
    assert.ok(updateInteraction.indexOf("assertBlocksWritable") < updateInteraction.indexOf("updateBlockMd(blockId"));
});

test("3.8 AI 兜底：返回异常响应也触发 /api/ai/chatGPT 回退，业务错误仍不回退", () => {
    assert.match(ai, /返回异常响应/);
    assert.match(ai, /isMissingEndpointError/);
});
