/**
 * Wave B / 线 B2 回归守门：合并回执、统一速记、独立纪念日提醒、详情头部/守卫与术语清理。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readPersonDetailSources } from "./person-detail-sources.ts";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
    isAnniversaryDismissed,
    isDismissed,
    normalizeDismissalStore,
    normalizeDismissalStoreForWrite,
    reminderDismissalKey,
} from "../src/domain/reminder-dismissals.ts";
import { dismissReminder, loadAllReminderDismissals, resumeReminder } from "../src/data/reminder-dismissals.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const DOC = "20260927000000-aaaaaaa";

test("独立纪念日提醒：按 anniversaryId 暂缓/恢复，绝不触碰 birthday", async () => {
    let stored: unknown = { schemaVersion: 1, dismissals: [] };
    const plugin = {
        loadData: async () => structuredClone(stored),
        saveData: async (_key: string, value: unknown) => { stored = structuredClone(value); },
    } as never;
    await dismissReminder(plugin, DOC, "birthday", "2026-12-31");
    await dismissReminder(plugin, DOC, "anniversary", "2026-12-31", "anniv-1", "结婚纪念日", "2026-12-30");
    await dismissReminder(plugin, DOC, "anniversary", "2026-12-31", "anniv-2", "相识纪念日", "2027-01-05");
    let all = await loadAllReminderDismissals(plugin);
    assert.equal(all.length, 3);
    assert.equal(isDismissed(all, DOC, "birthday", "2026-12-25"), true);
    assert.equal(isAnniversaryDismissed(all, DOC, "anniv-1", "2026-12-25"), true);
    assert.equal(isAnniversaryDismissed(all, DOC, "anniv-2", "2026-12-25"), true);
    assert.equal(isAnniversaryDismissed(all, DOC, "anniv-3", "2026-12-25"), false);
    assert.equal(isAnniversaryDismissed(all, DOC, "anniv-1", "2027-01-01"), false);

    await resumeReminder(plugin, DOC, "anniversary", "anniv-1");
    all = await loadAllReminderDismissals(plugin);
    assert.equal(isAnniversaryDismissed(all, DOC, "anniv-1", "2026-12-25"), false);
    assert.equal(isAnniversaryDismissed(all, DOC, "anniv-2", "2026-12-25"), true);
    assert.equal(isDismissed(all, DOC, "birthday", "2026-12-25"), true, "恢复纪念日不得误删生日提醒");

    await assert.rejects(() => dismissReminder(plugin, DOC, "anniversary", "", "", "缺 id"), /纪念日提醒缺少有效纪念日标识/);
    await assert.rejects(() => resumeReminder(plugin, DOC, "anniversary"), /纪念日提醒缺少有效纪念日标识/);
});

test("纪念日暂缓存储：严格校验 anniversaryId、按 id 去重、键与生日隔离", () => {
    const store = normalizeDismissalStore({
        schemaVersion: 1,
        dismissals: [
            { personDocId: DOC, kind: "birthday", until: "" },
            { personDocId: DOC, kind: "anniversary", until: "2026-12-31", anniversaryId: "anniv-1", anniversaryTitle: "结婚纪念日", anniversaryDate: "2026-12-30" },
            { personDocId: DOC, kind: "anniversary", until: "", anniversaryId: "anniv-2" },
            { personDocId: DOC, kind: "anniversary", until: "", anniversaryId: "" },
        ],
    });
    assert.equal(store.dismissals.length, 3);
    const keys = store.dismissals.map((entry) => reminderDismissalKey(entry));
    assert.ok(keys.includes(`${DOC}|birthday`));
    assert.ok(keys.includes(`${DOC}|anniversary|anniv-1`));
    assert.ok(keys.includes(`${DOC}|anniversary|anniv-2`));
    assert.throws(() => normalizeDismissalStoreForWrite({
        schemaVersion: 1,
        dismissals: [{ personDocId: DOC, kind: "anniversary", until: "" }],
    }), /纪念日暂缓缺少有效纪念日标识/);
    assert.throws(() => normalizeDismissalStoreForWrite({
        schemaVersion: 1,
        dismissals: [
            { personDocId: DOC, kind: "anniversary", until: "", anniversaryId: "anniv-1" },
            { personDocId: DOC, kind: "anniversary", until: "2026-12-31", anniversaryId: "anniv-1" },
        ],
    }), /重复记录/);
});

test("首页纪念日动作：独立提醒通道、菜单不再被 else-if 遮蔽、纪念日中心打开预填速记弹窗", () => {
    const dash = read("src/components/dashboard/DashboardView.svelte");
    assert.match(dash, /dismissAnniversaryReminder/);
    assert.match(dash, /resumeAnniversaryReminder/);
    assert.match(dash, /isAnniversaryDismissed/);
    assert.match(dash, /loadAllReminderDismissals/);
    assert.match(dash, /onLogInteraction: async \(person: ContactSummary, defaultNote\?: string\) => \{[\s\S]{0,900}openQuickRecordDialog/);
    // 独立动作块，不再用 else-if 遮蔽跟进/生日/纪念日
    assert.match(dash, /\{#if !isNeverCard\(card\) && card\.reasons\.some\(\(reason\) => reason\.kind === "stale"\)\}/);
    assert.match(dash, /\{#if card\.reasons\.some\(\(reason\) => reason\.kind === "birthday"\)\}/);
    assert.match(dash, /\{#if anniversaryReason\}/);
    assert.match(dash, /\{#if card\.reasons\.some\(\(reason\) => reason\.kind === "followup"\)\}/);
    // 手机空名册不同时渲染 QuickStartPanel 与禁用快捷卡
    assert.match(dash, /\{#if showQuickStart\}[\s\S]{0,1200}\{\/if\}[\s\S]{0,800}\{#if !showQuickStart\}[\s\S]{0,400}lvct-dash__mobile-quick-grid/);
});

test("统一速记 Composer：四入口复用、模板防覆写、空备注禁存要点、分态与 44px 触控", () => {
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /async function applyTemplateChip/);
    assert.match(composer, /if \(!existing\) \{\s*note = chipNote;/);
    assert.match(composer, /confirmDialog\(\{[\s\S]{0,300}quickRecordTemplateAppendMsg/);
    assert.match(composer, /quickRecordEmptyNoteCannotFact/);
    assert.match(composer, /factPendingRetry = \$state\(false\)/);
    assert.match(composer, /quickRecordInteractionSaved/);
    assert.match(composer, /quickRecordFactPending/);
    assert.match(composer, /min-height: 44px/);
    assert.match(composer, /showDiarySync/);
    assert.match(composer, /showFactOption/);
    assert.match(composer, /isTaboo/);
    for (const rel of [
        "src/components/people/QuickRecordDialog.svelte",
        "src/components/dashboard/MobileQuickRecordModal.svelte",
        "src/components/dashboard/DashboardView.svelte",
        "src/components/people/PersonDetail.svelte",
    ]) {
        assert.match(read(rel), /QuickRecordComposer/, `${rel} 必须复用统一速记 Composer`);
    }
    assert.equal((read("src/components/people/PersonDetail.svelte").match(/<QuickRecordComposer/g) ?? []).length, 1, "概览改为结构化速览后仅活动页保留统一 Composer");
});

test("合并向导与回收站：结构化未完成回执、重置默认、农历自定义生日、守卫与已并入去向", () => {
    const wizard = read("src/components/people/ContactMergeWizard.svelte");
    assert.match(wizard, /ContactMergeIncompleteError/);
    assert.match(wizard, /incomplete = \{ failures: error\.failures/);
    assert.match(wizard, /wb2_mergeCompletedSteps/);
    assert.match(wizard, /wb2_mergeRetryIncomplete/);
    assert.match(wizard, /function resetDefault\(\)/);
    assert.match(wizard, /wb2_mergeResetDefault/);
    assert.match(wizard, /customIsLunar/);
    assert.match(wizard, /customLunarLeap/);
    assert.match(wizard, /BirthDateCodec\.formatDisplay/);
    assert.match(wizard, /wb2_mergeUsePrimaryBirthday/);
    assert.match(wizard, /wb2_mergeUseSecondaryBirthday/);
    assert.doesNotMatch(wizard, /\.lvct-merge__title\s*\{\s*display:\s*none;/);
    assert.match(wizard, /useCloseGuard\(guardItem\)/);
    assert.match(wizard, /export function requestClose\(\): Promise<boolean>/);

    const people = read("src/components/people/PeopleView.svelte");
    assert.match(people, /mergeReceipt = \{/);
    assert.match(people, /warnings/);
    assert.match(people, /wb2_mergeReceiptWarnTitle/);
    assert.match(people, /wb2_mergeReceiptKnow/);
    assert.match(people, /wb2_mergeReceiptRetryLater/);
    assert.match(people, /beforeClose=\{\(\) => mergeWizardLazyRef\?\.requestClose\?\.\(\) \?\? Promise\.resolve\(true\)\}/);
    assert.doesNotMatch(people, /beforeClose=\{\(\) => Promise\.resolve\(true\)\} onClose=\{\(\) => \(mergeTarget = null\)\}/);

    const trash = read("src/components/people/TrashDrawer.svelte");
    assert.match(trash, /entry\.mergedIntoDocId/);
    assert.match(trash, /wb2_trashMergedBadge/);
    assert.match(trash, /wb2_trashMergedCannotRestore/);
    assert.match(trash, /wb2_trashOpenMergedTarget/);
    assert.match(read("src/chunks/DataIoChunkHost.svelte"), /<ContactMergeWizard bind:this=\{activeChild\}/);
});

test("详情头部/守卫：上一位下一位常驻、隐私提示、项目搜索、引荐人 PersonPicker、Tab3 守卫与星标错误", () => {
    const detail = readPersonDetailSources();
    assert.match(detail, /class="lvct-detail__header-nav"/);
    assert.match(detail, /wb2_detailPreviousAria/);
    assert.match(detail, /wb2_detailNextAria/);
    assert.match(detail, /wb2_privacyClickRevealHint/);
    assert.match(detail, /wb2_privacyRevealedHint/);
    assert.match(detail, /searchDocuments\(query\.trim\(\), 8\)/);
    assert.match(detail, /wb2_projectDocSearchPlaceholder/);
    assert.doesNotMatch(detail, /placeholder="关联文档 ID（可选）"/);
    assert.match(detail, /<PersonPicker[\s\S]{0,500}originPickerItems/);
    assert.match(detail, /wb2_guardChannelEdit/);
    assert.match(detail, /wb2_guardLightweightEdit/);
    assert.match(detail, /wb2_guardLocationEdit/);
    assert.match(detail, /wb2_guardAnnivEdit/);
    assert.match(detail, /wb2_guardProjectEdit/);
    assert.match(detail, /wb2_guardTagEdit/);
    assert.match(detail, /wb2_starFailed/);
    assert.match(detail, /async function handleToggleStar/);
});

test("引导/搜索/选区/术语清理：InitWizard、MobileGlobalSearch、SelectionToInteraction、ReviewReport、Capture、AddPerson", () => {
    const wizard = read("src/components/InitWizard.svelte");
    assert.match(wizard, /familyPending/);
    assert.match(wizard, /wizardStepFamilyPending/);
    assert.match(wizard, /if \(selfPending \|\| familyPending\) completedSettings = settings;/);
    assert.match(wizard, /disabled=\{running \|\| completedSettings !== null\}/);
    assert.match(wizard, /wb2_wizardNotebookReuseDesc/);

    const search = read("src/components/dashboard/MobileGlobalSearchModal.svelte");
    assert.match(search, /searchError/);
    assert.match(search, /wb2_globalSearchError/);
    assert.match(search, /role="alert"/);

    const selection = read("src/components/capture/SelectionToInteractionModal.svelte");
    assert.match(selection, /swipeDismiss/);
    assert.match(selection, /role="alert"/);
    assert.match(selection, /if \(saving\) return;/);
    assert.match(selection, /disabled=\{saving\}/);

    const review = read("src/components/dashboard/ReviewReportDialog.svelte");
    assert.doesNotMatch(review, /坏 JSON/);
    assert.doesNotMatch(review, /当前报告写入数/);
    assert.doesNotMatch(review, /targetIds\.join/);
    assert.match(review, /wb2_reviewRangeInvalid/);
    assert.match(review, /if \(!buildAuditReport \|\| auditLoading\) return;/);
    assert.match(review, /wb2_reviewAuditReadOnly/);

    const capture = read("src/components/capture/CaptureDialog.svelte");
    assert.match(capture, /applyFactToTargets\(\[\.\.\.checkedIds, \.\.\.\(result\.createdDocIds \?\? \[\]\)\]\)/);
    assert.match(capture, /async function retryFailedFacts/);
    assert.match(capture, /wb2_captureRetryFailedFacts/);
    assert.match(capture, /<details class="ft__smaller">[\s\S]{0,160}wb2_techDetails/);
    assert.doesNotMatch(capture, /人物目标（docId \/ itemId）/);

    const add = read("src/components/people/AddPersonDialog.svelte");
    assert.match(add, /removingOrgEntryKey !== null/);
    assert.match(add, /function isSelfProfileRequiredError/);
    assert.doesNotMatch(add, /errorText\.includes\("请先在设置中指定/);
    assert.match(add, /wb2_techDetails/);
});

test("i18n：B2 新增 wb2_* 键在 zh-CN 与 en 均存在且英文无中文", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json"));
    const en = JSON.parse(read("public/i18n/en.json"));
    const keys = new Set<string>();
    for (const rel of [
        "src/components/people/QuickRecordComposer.svelte",
        "src/components/people/PersonDetail.svelte",
        "src/components/people/ContactMergeWizard.svelte",
        "src/components/people/PeopleView.svelte",
        "src/components/people/TrashDrawer.svelte",
        "src/components/people/AddPersonDialog.svelte",
        "src/components/dashboard/DashboardView.svelte",
        "src/components/dashboard/AnniversariesHubDialog.svelte",
        "src/components/dashboard/CoolingRadarDialog.svelte",
        "src/components/dashboard/PreMeetingHubDialog.svelte",
        "src/components/dashboard/MobileGlobalSearchModal.svelte",
        "src/components/dashboard/ReviewReportDialog.svelte",
        "src/components/InitWizard.svelte",
        "src/components/capture/CaptureDialog.svelte",
    ]) {
        for (const match of read(rel).matchAll(/wb2_[A-Za-z0-9_]+/g)) keys.add(match[0]);
    }
    assert.ok(keys.size >= 60);
    for (const key of keys) {
        assert.equal(typeof zh[key], "string", `zh-CN 缺少 ${key}`);
        assert.equal(typeof en[key], "string", `en 缺少 ${key}`);
        assert.ok(!/[\u4e00-\u9fff]/.test(en[key]), `en.${key} 不应含中文`);
    }
});
